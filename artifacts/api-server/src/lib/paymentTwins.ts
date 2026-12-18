// ⭐ (F1 item 3) ONE PAYMENT, COUNTED ONCE. A payment the household recorded by
// hand ("Payment — <debt>", a claim: `source = 'manual'`, tagged to the debt,
// `payment_state` claimed / confirmed) and the bank's own row for the same
// payment are ONE payment. Cash already knows it (`bankLedger`, `ledgerCashRows`:
// a confirmed claim adds 0, the bank row is the payment). The spend readers
// (Budget's month, the avalanche actuals, the dashboard's month, household
// spending) did not: they summed both rows.
//
// THE RULE. A pair is (claim, twin). The twin is the bank row:
//   - LINKED: the claim is `confirmed` and `confirmed_by_txn_id` names it (the
//     confirm pass wrote it, `confirmDebtPaymentClaims`);
//   - UNLINKED: `pairManualPayments` finds it at read time (same card or debt,
//     same amount to the cent, within 3 days, one to one) before anyone merges.
// ONE of the two counts, under the envelope the hand-recorded payment was
// filed in: the TWIN is skipped, and the claim counts. (A claim with no
// category files nowhere, so then the twin counts and the claim is skipped.)
// Cash is untouched: this module is read by spend readers only.
//
// Read-time only: nothing is written here. The "same payment" fix (a Needs-you
// Fix row) writes the link; until then the unlinked pair still counts once.

import { and, eq, gte, inArray, isNotNull, lt, lte, ne, notInArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, debtsTable, transactionsTable } from "@workspace/db";
import { addDaysISO, SUPERSEDE_MAX_DAYS } from "@workspace/avalanche-core";
import {
  pairManualPayments,
  SAME_PAYMENT_MAX_DAYS,
  type BankRow,
  type Claim,
  type ClaimConfirmation,
} from "./paymentPairing";
import { findSupersededPendingForRange, type DbReader } from "./supersededPending";

export interface PaymentPair {
  claimId: string;
  twinId: string;
  linked: boolean;
  /** The claim's own filing; null when it has none. */
  claimCategoryId: string | null;
}

export interface PaymentTwins {
  pairs: PaymentPair[];
  /** The ids that count nowhere in a spend reader: the twin (or, for an unfiled claim, the claim). */
  skipIds: Set<string>;
}

/** The pair's row that does NOT count: the twin, unless the claim files nowhere. */
export const skippedOf = (p: Pick<PaymentPair, "claimId" | "twinId" | "claimCategoryId">): string =>
  p.claimCategoryId ? p.twinId : p.claimId;

export function twinsOf(pairs: readonly PaymentPair[]): PaymentTwins {
  return { pairs: [...pairs], skipIds: new Set(pairs.map(skippedOf)) };
}

const unlinkedPair = (f: ClaimConfirmation, claimCategoryId: string | null): PaymentPair => ({
  claimId: f.claimId,
  twinId: f.bankTxnId,
  linked: false,
  claimCategoryId,
});

/**
 * The household's payment pairs touching [from, to] (3 days either side are read
 * for the unlinked pairing). Skip ids outside the range are harmless: a reader
 * only meets the rows it read.
 */
export async function loadPaymentTwins(
  householdId: string,
  from: string,
  to: string,
  reader: DbReader = db,
): Promise<PaymentTwins> {
  const t = transactionsTable;
  const twin = alias(transactionsTable, "payment_twin");

  // ── Linked: a confirmed claim and the bank row that confirmed it.
  const linked = await reader
    .select({ claimId: t.id, twinId: twin.id, claimCategoryId: t.categoryId })
    .from(t)
    .innerJoin(twin, eq(twin.id, t.confirmedByTxnId))
    .where(
      and(
        eq(t.householdId, householdId),
        eq(t.paymentState, "confirmed"),
        isNotNull(t.debtId),
        or(
          and(gte(t.occurredOn, from), lte(t.occurredOn, to)),
          and(gte(twin.occurredOn, from), lte(twin.occurredOn, to)),
        ),
      ),
    );
  const pairs: PaymentPair[] = linked.map((r) => ({ ...r, linked: true }));

  // ── Unlinked: claims still `claimed`, and bank rows nothing has confirmed.
  const lo = addDaysISO(from, -SAME_PAYMENT_MAX_DAYS);
  const hi = addDaysISO(to, SAME_PAYMENT_MAX_DAYS);
  const claims = await reader
    .select({ id: t.id, debtId: t.debtId, occurredOn: t.occurredOn, amount: t.amount, categoryId: t.categoryId })
    .from(t)
    .where(
      and(
        eq(t.householdId, householdId),
        eq(t.paymentState, "claimed"),
        isNotNull(t.debtId),
        lt(t.amount, "0"),
        gte(t.occurredOn, lo),
        lte(t.occurredOn, hi),
      ),
    );
  if (claims.length > 0) {
    const taken = reader
      .select({ id: t.confirmedByTxnId })
      .from(t)
      .where(and(eq(t.householdId, householdId), isNotNull(t.confirmedByTxnId)));
    const rows = await reader
      .select({
        id: t.id,
        occurredOn: t.occurredOn,
        amount: t.amount,
        description: t.description,
        debtId: t.debtId,
        pending: t.pending,
        isExternalCardPayment: t.isExternalCardPayment,
        pfcDetailed: t.pfcDetailed,
      })
      .from(t)
      .where(
        and(
          eq(t.householdId, householdId),
          isNotNull(t.plaidAccountId),
          ne(t.source, "manual"),
          lt(t.amount, "0"),
          gte(t.occurredOn, lo),
          lte(t.occurredOn, hi),
          notInArray(t.id, taken),
        ),
      );
    if (rows.length > 0) {
      const debts = await reader
        .select({ id: debtsTable.id, name: debtsTable.name })
        .from(debtsTable)
        .where(eq(debtsTable.householdId, householdId));
      const found = pairManualPayments(
        claims.map((c): Claim => ({ id: c.id, debtId: c.debtId!, occurredOn: c.occurredOn, amount: Number(c.amount) || 0 })),
        rows.map(
          (r): BankRow => ({
            id: r.id,
            occurredOn: r.occurredOn,
            amount: Number(r.amount) || 0,
            description: r.description,
            debtId: r.debtId,
            pending: r.pending,
            isExternalCardPayment: r.isExternalCardPayment,
            pfcDetailed: r.pfcDetailed,
          }),
        ),
        new Map(debts.map((d) => [d.id, d.name] as const)),
      );
      const catOf = new Map(claims.map((c) => [c.id, c.categoryId] as const));
      for (const f of found) pairs.push(unlinkedPair(f, catOf.get(f.claimId) ?? null));
    }
  }
  return twinsOf(await throughSupersede(householdId, pairs, reader));
}

/**
 * ⭐ (F1 review fix 4) A TWIN THAT WAS A PENDING BANK ROW. When the posted row replaced it
 * (`lib/supersededPending.ts`), the pending row already counts nowhere and the POSTED row is the bank's
 * payment: it is the twin (it inherited the pending row's filing). Without this the posted row counted
 * beside the claim and could come back to Needs you. Read only; a pair whose twin is not pending (the
 * usual case) costs one small query and no pairing.
 */
async function throughSupersede(householdId: string, pairs: PaymentPair[], reader: DbReader): Promise<PaymentPair[]> {
  if (pairs.length === 0) return pairs;
  const t = transactionsTable;
  const pendingTwins = await reader
    .select({ id: t.id, occurredOn: t.occurredOn })
    .from(t)
    .where(and(eq(t.householdId, householdId), eq(t.pending, true), inArray(t.id, pairs.map((p) => p.twinId))));
  if (pendingTwins.length === 0) return pairs;
  const days = pendingTwins.map((r) => r.occurredOn).sort();
  const answer = await findSupersededPendingForRange(householdId, days[0]!, addDaysISO(days[days.length - 1]!, SUPERSEDE_MAX_DAYS), reader);
  const postedFor = new Map<string, string>();
  for (const [postedId, replaced] of answer.replacedBy) postedFor.set(replaced.id, postedId);
  return pairs.map((p) => (postedFor.has(p.twinId) ? { ...p, twinId: postedFor.get(p.twinId)! } : p));
}

/** SQL: leave these rows out of a sum. Undefined when there is nothing to leave out. */
export function notSkipped(skipIds: ReadonlySet<string>) {
  return skipIds.size > 0 ? notInArray(transactionsTable.id, [...skipIds]) : undefined;
}

/**
 * The supersede answer a spend reader passes on, with the skipped rows counted
 * nowhere (they ride on `expiredIds`: the one set every spend reader already
 * leaves out). A copy; the cached answer is never touched.
 */
export function withSkipped<T extends { expiredIds: Set<string> }>(supersede: T, skipIds: ReadonlySet<string>): T {
  if (skipIds.size === 0) return supersede;
  return { ...supersede, expiredIds: new Set([...supersede.expiredIds, ...skipIds]) };
}

/**
 * ⭐ (F1 item 3) BOTH ROWS OF A CONFIRMED PAIR — the claim and the bank row that
 * confirmed it — leave Needs you: the question is answered (they are one
 * payment, the link exists). Read by `readUnresolvedBankRows` and the queue.
 */
export async function loadConfirmedPairIds(householdId: string, from: string, to: string): Promise<Set<string>> {
  // (F1 review fix 4) The replaced pending twin AND the posted row that replaced it both leave Needs you.
  const t = transactionsTable;
  const twin = alias(transactionsTable, "confirmed_twin");
  const rows = await db
    .select({ claimId: t.id, twinId: twin.id })
    .from(t)
    .innerJoin(twin, eq(twin.id, t.confirmedByTxnId))
    .where(
      and(
        eq(t.householdId, householdId),
        eq(t.paymentState, "confirmed"),
        isNotNull(t.debtId),
        or(and(gte(t.occurredOn, from), lte(t.occurredOn, to)), and(gte(twin.occurredOn, from), lte(twin.occurredOn, to))),
      ),
    );
  const through = await throughSupersede(
    householdId,
    rows.map((r) => ({ ...r, linked: true, claimCategoryId: null })),
    db,
  );
  return new Set([...rows.flatMap((r) => [r.claimId, r.twinId]), ...through.map((p) => p.twinId)]);
}
