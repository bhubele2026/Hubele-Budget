// ⭐ (SAVINGS) EVERY CHANGE TO A GOAL'S HELD BALANCE — one `goal_moves` row, in the same transaction.
//
//   credit   `creditDueSavings` (after each sync, beside the bank auto-sort): for each paycheck the ledger evidences
//            and no move has taken, + per_paycheck_amount. Idempotent: `goal_moves_paycheck_uq` allows one per
//            (goal, occurrence), undone ones included, so a re-run, a pending → posted pair and an undone credit
//            never credit twice.
//   spend    a charge that ALREADY left checking is paid from the held money: the held balance drops by the charge
//            (never more than the charge or than what is held). The charge lowered the bank by the same amount, so
//            the curve's start (bank − held) is exactly where it was before the charge.
//   adjust   a signed correction with a reason.
//   undo     reverses one move and stamps it; the row stays.
// Nothing here raises spendable cash except `spend` and a correction the household makes.
import { and, desc, eq, isNull, notExists, sql } from "drizzle-orm";
import { db, forecastSettingsTable, goalMovesTable, goalsTable, transactionsTable, type Goal, type GoalMove } from "@workspace/db";
import { addDaysISO } from "@workspace/avalanche-core";
import { computeCashSignalDetailed } from "./cashSignal";
import { POSITION_HORIZON_DAYS } from "./moneyPosition";
import { resolveSnapshotAccount } from "./resolveSnapshotAccount";
import { inForecastWhere } from "./forecastInclusion";
import { householdTodayISO } from "./householdClock";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class SavingsInputError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

const money = (c: number): string => (c / 100).toFixed(2);
const toCents = (v: string | number | null | undefined): number => Math.round((Number(v ?? 0) || 0) * 100);
export const SPEND_CANDIDATE_LIMIT = 50;
export const SPEND_CANDIDATE_DAYS = 60;
export const MOVES_DEFAULT_LIMIT = 50;
export const MOVES_MAX_LIMIT = 200;

async function lockGoal(tx: Tx, householdId: string, goalId: string): Promise<Goal> {
  const rows = await tx
    .select()
    .from(goalsTable)
    .where(and(eq(goalsTable.id, goalId), eq(goalsTable.householdId, householdId)))
    .for("update");
  if (!rows[0]) throw new SavingsInputError("No such goal", 404);
  return rows[0];
}

async function setHeld(tx: Tx, goalId: string, newCents: number): Promise<void> {
  await tx
    .update(goalsTable)
    .set({ manualCurrentAmount: money(newCents), updatedAt: new Date() })
    .where(eq(goalsTable.id, goalId));
}

/** The Plaid account id of the household's checking account (the snapshot account), or null. */
export async function checkingExternalId(householdId: string, ownerUserId: string): Promise<string | null> {
  const [s] = await db
    .select({ id: forecastSettingsTable.bankSnapshotAccountId, mask: forecastSettingsTable.bankSnapshotMask })
    .from(forecastSettingsTable)
    .where(eq(forecastSettingsTable.userId, ownerUserId));
  const r = await resolveSnapshotAccount({
    householdId,
    bankSnapshotAccountId: s?.id ?? null,
    bankSnapshotMask: s?.mask ?? null,
  });
  return r.externalId ?? null;
}

/** ⭐ Write every credit the ledger says is due. Safe to run any number of times. Returns how many it wrote. */
export async function creditDueSavings(householdId: string, ownerUserId: string): Promise<number> {
  const { ledger } = await computeCashSignalDetailed(householdId, ownerUserId, { horizonDays: POSITION_HORIZON_DAYS });
  if (ledger.savings.due.length === 0) return 0;
  const today = ledger.todayISO;
  let wrote = 0;
  for (const d of ledger.savings.due) {
    await db.transaction(async (tx) => {
      const g = await lockGoal(tx, householdId, d.goalId).catch(() => null);
      if (!g || g.status !== "active" || !g.reservedInChecking || g.plaidAccountId) return;
      const [m] = await tx
        .insert(goalMovesTable)
        .values({
          householdId,
          goalId: d.goalId,
          kind: "paycheck",
          amount: money(d.cents),
          movedOn: today,
          occurrenceDate: d.occurrenceDate,
          txnId: d.txnId,
          createdBy: "sync",
        })
        .onConflictDoNothing()
        .returning({ id: goalMovesTable.id });
      if (!m) return;
      await setHeld(tx, d.goalId, toCents(g.manualCurrentAmount) + d.cents);
      wrote++;
    });
  }
  return wrote;
}

export async function spendFromGoal(args: {
  householdId: string;
  ownerUserId: string;
  goalId: string;
  txnId: string;
  amount?: string | null;
  actor: string | null;
}): Promise<{ move: GoalMove; goalId: string }> {
  const ext = await checkingExternalId(args.householdId, args.ownerUserId);
  const [t] = await db
    .select()
    .from(transactionsTable)
    .where(and(eq(transactionsTable.id, args.txnId), eq(transactionsTable.householdId, args.householdId)));
  if (!t) throw new SavingsInputError("No such charge", 404);
  const out = -toCents(t.amount);
  if (!ext || t.plaidAccountId !== ext || out <= 0) {
    throw new SavingsInputError("Only money that already left checking can be paid from Savings");
  }
  const want = args.amount != null ? toCents(args.amount) : out;
  if (!(want > 0)) throw new SavingsInputError("The amount must be above zero");
  try {
    return await db.transaction(async (tx) => {
      const g = await lockGoal(tx, args.householdId, args.goalId);
      if (g.status !== "active" || !g.reservedInChecking || g.plaidAccountId) {
        throw new SavingsInputError("This goal holds no money in checking");
      }
      const held = Math.max(0, toCents(g.manualCurrentAmount));
      const take = Math.min(want, out, held);
      if (take <= 0) throw new SavingsInputError("Nothing is held to pay this with");
      const [move] = await tx
        .insert(goalMovesTable)
        .values({
          householdId: args.householdId,
          goalId: g.id,
          kind: "spent",
          amount: money(-take),
          movedOn: householdTodayISO(),
          txnId: t.id,
          createdBy: args.actor,
        })
        .returning();
      await setHeld(tx, g.id, held - take);
      return { move: move!, goalId: g.id };
    });
  } catch (e) {
    const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") {
      throw new SavingsInputError("This charge was already paid from this goal", 409);
    }
    throw e;
  }
}

export async function adjustGoal(args: {
  householdId: string;
  goalId: string;
  amount: string;
  reason: string;
  actor: string | null;
}): Promise<{ move: GoalMove; goalId: string }> {
  const delta = toCents(args.amount);
  if (delta === 0) throw new SavingsInputError("The amount cannot be zero");
  return db.transaction(async (tx) => {
    const g = await lockGoal(tx, args.householdId, args.goalId);
    const held = toCents(g.manualCurrentAmount);
    if (held + delta < 0) throw new SavingsInputError("That would take the held balance below zero");
    const [move] = await tx
      .insert(goalMovesTable)
      .values({
        householdId: args.householdId,
        goalId: g.id,
        kind: "adjust",
        amount: money(delta),
        movedOn: householdTodayISO(),
        reason: args.reason.trim(),
        createdBy: args.actor,
      })
      .returning();
    await setHeld(tx, g.id, held + delta);
    return { move: move!, goalId: g.id };
  });
}

export async function undoGoalMove(args: {
  householdId: string;
  goalId: string;
  moveId: string;
  actor: string | null;
}): Promise<{ move: GoalMove; goalId: string }> {
  return db.transaction(async (tx) => {
    const g = await lockGoal(tx, args.householdId, args.goalId);
    const [m] = await tx
      .select()
      .from(goalMovesTable)
      .where(
        and(
          eq(goalMovesTable.id, args.moveId),
          eq(goalMovesTable.goalId, g.id),
          eq(goalMovesTable.householdId, args.householdId),
        ),
      )
      .for("update");
    if (!m) throw new SavingsInputError("No such move", 404);
    if (m.undoneAt) throw new SavingsInputError("That move is already undone");
    const held = toCents(g.manualCurrentAmount);
    const next = held - toCents(m.amount);
    if (next < 0) throw new SavingsInputError("Undoing it would take the held balance below zero");
    const [move] = await tx
      .update(goalMovesTable)
      .set({ undoneAt: new Date(), undoneBy: args.actor })
      .where(eq(goalMovesTable.id, m.id))
      .returning();
    await setHeld(tx, g.id, next);
    return { move: move!, goalId: g.id };
  });
}

/** The goal's moves, newest first, bounded. */
export async function listGoalMoves(householdId: string, goalId: string, limit?: number) {
  const n = Math.min(MOVES_MAX_LIMIT, Math.max(1, Math.trunc(limit ?? MOVES_DEFAULT_LIMIT) || MOVES_DEFAULT_LIMIT));
  const rows = await db
    .select({ m: goalMovesTable, label: transactionsTable.description })
    .from(goalMovesTable)
    .leftJoin(transactionsTable, eq(transactionsTable.id, goalMovesTable.txnId))
    .where(and(eq(goalMovesTable.goalId, goalId), eq(goalMovesTable.householdId, householdId)))
    .orderBy(desc(goalMovesTable.createdAt), desc(goalMovesTable.id))
    .limit(n);
  return { moves: rows.map((r) => moveView(r.m, r.label)), limit: n };
}

export function moveView(m: GoalMove, txnLabel: string | null = null) {
  return {
    id: m.id,
    goalId: m.goalId,
    kind: m.kind as "paycheck" | "spent" | "adjust",
    amount: m.amount,
    movedOn: m.movedOn,
    occurrenceDate: m.occurrenceDate,
    txnId: m.txnId,
    txnLabel,
    reason: m.reason,
    createdAt: m.createdAt.toISOString(),
    undoneAt: m.undoneAt ? m.undoneAt.toISOString() : null,
  };
}

/** Recent money-out rows on checking that no live spend of this goal uses: bounded, SQL-filtered, newest first. */
export async function listSpendCandidates(householdId: string, ownerUserId: string, goalId: string) {
  const ext = await checkingExternalId(householdId, ownerUserId);
  if (!ext) return [];
  const today = householdTodayISO();
  const rows = await db
    .select({
      id: transactionsTable.id,
      date: transactionsTable.occurredOn,
      description: transactionsTable.description,
      amount: transactionsTable.amount,
      pending: transactionsTable.pending,
    })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.householdId, householdId),
        eq(transactionsTable.plaidAccountId, ext),
        sql`${transactionsTable.amount} < 0`,
        inForecastWhere(today),
        sql`${transactionsTable.occurredOn} >= ${addDaysISO(today, -SPEND_CANDIDATE_DAYS)}`,
        sql`${transactionsTable.occurredOn} <= ${today}`,
        notExists(
          db
            .select({ one: sql`1` })
            .from(goalMovesTable)
            .where(
              and(
                eq(goalMovesTable.goalId, goalId),
                eq(goalMovesTable.txnId, transactionsTable.id),
                eq(goalMovesTable.kind, "spent"),
                isNull(goalMovesTable.undoneAt),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(transactionsTable.occurredOn), desc(transactionsTable.createdAt))
    .limit(SPEND_CANDIDATE_LIMIT);
  return rows.map((r) => ({
    txnId: r.id,
    date: r.date,
    description: r.description,
    amount: (-toCents(r.amount) / 100).toFixed(2),
    pending: !!r.pending,
  }));
}
