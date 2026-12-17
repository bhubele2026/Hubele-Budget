// ⭐ (SAVINGS) MONEY HELD IN CHECKING, AS THE FORECAST LEDGER SEES IT.
//
// An active goal that is `reserved_in_checking` and not backed by an account holds
// `manual_current_amount` in the checking account. The ledger takes that money
// out of the curve's STARTING balance, once (`curveStartBalance`, avalanche-core),
// so the lows, the weekly avalanche payment and "can we afford this" all start net
// of it. `bankToday` stays the bank's own figure.
//
// A goal fed by a paycheck (`paycheck_item_id`, `per_paycheck_amount`,
// `per_paycheck_from`) is credited when that paycheck's deposit lands. The credit
// is written by `creditDueSavings` after each sync, but the deposit is in the
// bank balance from the moment its row exists — so the ledger counts every
// credit that is DUE (evidenced, not yet written) as held already. Same rule,
// same inputs: once the credit is written it stops being "due" and the held
// balance carries it, and the curve does not move.
//
// A deposit is evidence when it is a tier-1/2 pair of the paycheck item's
// occurrence (`evidencePairs`: pending or posted — Plaid's available balance
// already holds a pending deposit) or the household answered the occurrence
// `matched`/`partial` to it. One credit per (goal, occurrence), undone ones
// included (`goal_moves_paycheck_uq`): pending → posted credits once, and an
// undone credit is never credited again.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, goalMovesTable, goalsTable, transactionsTable } from "@workspace/db";

export interface SavingsFeeder {
  goalId: string;
  name: string;
  paycheckItemId: string;
  perPaycheckCents: number;
  fromISO: string;
  /** Occurrence dates that already have a paycheck move (undone ones included). */
  taken: Set<string>;
}
export interface SavingsDue {
  goalId: string;
  occurrenceDate: string;
  txnId: string;
  cents: number;
}
export interface LedgerSavings {
  /** Σ the held goals' stored balances, cents. */
  baseHeldCents: number;
  /** Σ credits evidenced but not yet written, cents. */
  dueCents: number;
  /** What the curve's start gives up: base + due. */
  heldCents: number;
  feeders: SavingsFeeder[];
  due: SavingsDue[];
  /** The goal the spine names: a paycheck-fed one first, else the highest priority. Null when none holds. */
  primary: { goalId: string; name: string } | null;
}

export const NO_SAVINGS: LedgerSavings = Object.freeze({
  baseHeldCents: 0,
  dueCents: 0,
  heldCents: 0,
  feeders: [],
  due: [],
  primary: null,
}) as LedgerSavings;

const cents = (v: string | number | null | undefined): number => Math.round((Number(v ?? 0) || 0) * 100);

/** The occurrence date of a plan key `<itemId>|<date>`. */
const occurrenceOfKey = (planKey: string): string => planKey.slice(planKey.lastIndexOf("|") + 1);

export interface DueInputs {
  feeders: readonly SavingsFeeder[];
  evidencePairs: readonly { planKey: string; planItemId: string; txnId: string; txnAmount: number }[];
  resolutions: readonly {
    recurringItemId: string | null;
    occurrenceDate: string | null;
    status: string;
    matchedTxnId: string | null;
  }[];
  /** Transactions the matched answers point at: id → { signed amount, Plaid account id }. */
  answeredTxns: ReadonlyMap<string, { amount: number; plaidAccountId: string | null }>;
  snapshotExternalId: string | null;
}

/** ⭐ Pure: the credits due now. One per (goal, occurrence), never one already taken. */
export function dueCreditsOf(i: DueInputs): SavingsDue[] {
  const out: SavingsDue[] = [];
  for (const f of i.feeders) {
    const seen = new Set<string>();
    const add = (occ: string, txnId: string) => {
      if (!occ || occ < f.fromISO || f.taken.has(occ) || seen.has(occ)) return;
      seen.add(occ);
      out.push({ goalId: f.goalId, occurrenceDate: occ, txnId, cents: f.perPaycheckCents });
    };
    for (const p of i.evidencePairs) {
      if (p.planItemId === f.paycheckItemId && p.txnAmount > 0) add(occurrenceOfKey(p.planKey), p.txnId);
    }
    for (const r of i.resolutions) {
      if (r.recurringItemId !== f.paycheckItemId || !r.occurrenceDate || !r.matchedTxnId) continue;
      if (r.status !== "matched" && r.status !== "partial") continue;
      const t = i.answeredTxns.get(r.matchedTxnId);
      if (!t || !(t.amount > 0)) continue;
      if (i.snapshotExternalId && t.plaidAccountId !== i.snapshotExternalId) continue;
      add(r.occurrenceDate, r.matchedTxnId);
    }
  }
  return out.sort((a, b) => (a.occurrenceDate < b.occurrenceDate ? -1 : a.occurrenceDate > b.occurrenceDate ? 1 : a.goalId < b.goalId ? -1 : 1));
}

/** The held goals and what they are owed, read from the database. */
export async function buildLedgerSavings(args: {
  householdId: string;
  evidencePairs: DueInputs["evidencePairs"];
  resolutions: DueInputs["resolutions"];
  snapshotExternalId: string | null;
}): Promise<LedgerSavings> {
  const goals = await db
    .select()
    .from(goalsTable)
    .where(
      and(
        eq(goalsTable.householdId, args.householdId),
        eq(goalsTable.status, "active"),
        eq(goalsTable.reservedInChecking, true),
        isNull(goalsTable.plaidAccountId),
      ),
    )
    .orderBy(desc(goalsTable.priority), asc(goalsTable.createdAt), asc(goalsTable.id));
  if (goals.length === 0) return NO_SAVINGS;
  let baseHeldCents = 0;
  for (const g of goals) baseHeldCents += Math.max(0, cents(g.manualCurrentAmount));

  const feederGoals = goals.filter((g) => g.paycheckItemId && cents(g.perPaycheckAmount) > 0 && g.perPaycheckFrom);
  const feeders: SavingsFeeder[] = [];
  let due: SavingsDue[] = [];
  if (feederGoals.length > 0) {
    const moves = await db
      .select({ goalId: goalMovesTable.goalId, occurrenceDate: goalMovesTable.occurrenceDate })
      .from(goalMovesTable)
      .where(
        and(
          inArray(
            goalMovesTable.goalId,
            feederGoals.map((g) => g.id),
          ),
          eq(goalMovesTable.kind, "paycheck"),
        ),
      );
    for (const g of feederGoals) {
      feeders.push({
        goalId: g.id,
        name: g.name,
        paycheckItemId: g.paycheckItemId!,
        perPaycheckCents: cents(g.perPaycheckAmount),
        fromISO: g.perPaycheckFrom!,
        taken: new Set(moves.filter((m) => m.goalId === g.id && m.occurrenceDate).map((m) => m.occurrenceDate!)),
      });
    }
    const items = new Set(feeders.map((f) => f.paycheckItemId));
    const answered = args.resolutions.filter(
      (r) => r.recurringItemId && items.has(r.recurringItemId) && r.matchedTxnId && (r.status === "matched" || r.status === "partial"),
    );
    const answeredTxns = new Map<string, { amount: number; plaidAccountId: string | null }>();
    const ids = [...new Set(answered.map((r) => r.matchedTxnId!))];
    if (ids.length > 0) {
      const rows = await db
        .select({ id: transactionsTable.id, amount: transactionsTable.amount, plaidAccountId: transactionsTable.plaidAccountId })
        .from(transactionsTable)
        .where(and(eq(transactionsTable.householdId, args.householdId), inArray(transactionsTable.id, ids)));
      for (const t of rows) answeredTxns.set(t.id, { amount: Number(t.amount) || 0, plaidAccountId: t.plaidAccountId });
    }
    due = dueCreditsOf({
      feeders,
      evidencePairs: args.evidencePairs,
      resolutions: answered,
      answeredTxns,
      snapshotExternalId: args.snapshotExternalId,
    });
  }
  const dueCents = due.reduce((a, d) => a + d.cents, 0);
  const lead = feeders[0] ? goals.find((g) => g.id === feeders[0]!.goalId)! : goals[0]!;
  return {
    baseHeldCents,
    dueCents,
    heldCents: baseHeldCents + dueCents,
    feeders,
    due,
    primary: { goalId: lead.id, name: lead.name },
  };
}

/** Upcoming paydays on which the raise goes to Savings: plan occurrences on the curve with no credit yet. */
export function savingsDepositsOf(
  savings: LedgerSavings,
  items: readonly { kind: string; itemId?: string; amount: number; date: string; occurrenceDate?: string }[],
  fromISO: string,
  toISO: string,
): { date: string; amount: string; label: string }[] {
  const out: { date: string; amount: string; label: string }[] = [];
  for (const f of savings.feeders) {
    const dueOcc = new Set(savings.due.filter((d) => d.goalId === f.goalId).map((d) => d.occurrenceDate));
    for (const it of items) {
      if (it.kind !== "plan" || it.itemId !== f.paycheckItemId || !(it.amount > 0)) continue;
      const occ = it.occurrenceDate ?? it.date;
      if (occ < f.fromISO || f.taken.has(occ) || dueOcc.has(occ)) continue;
      if (it.date < fromISO || it.date > toISO) continue;
      out.push({ date: it.date, amount: (f.perPaycheckCents / 100).toFixed(2), label: `Raise to ${f.name}` });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** ⭐ `spine.savings`: held money, what is left to spend, and any shortfall against the bank balance. Null when no goal holds. */
export function spineSavingsOf(sv: LedgerSavings, signal: { bankToday: string | null; savingsDeposits: { date: string }[] }) {
  if (!sv.primary) return null;
  const bank = signal.bankToday == null ? null : Math.round(Number(signal.bankToday) * 100);
  const lead = sv.feeders[0];
  return {
    goalId: sv.primary.goalId,
    name: sv.primary.name,
    held: (sv.heldCents / 100).toFixed(2),
    spendable: bank == null ? null : ((bank - sv.heldCents) / 100).toFixed(2),
    short: bank == null ? null : (Math.max(0, sv.heldCents - bank) / 100).toFixed(2),
    perPaycheck: ((lead?.perPaycheckCents ?? 0) / 100).toFixed(2),
    nextOn: signal.savingsDeposits[0]?.date ?? null,
  };
}

