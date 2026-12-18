import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, notInArray } from "drizzle-orm";
import { db, debtsTable, plaidAccountsTable, transactionsTable } from "@workspace/db";
import { addDaysISO } from "@workspace/avalanche-core";
import { syncDebtLedgerEvents } from "./debtLedger";
import { householdTodayISO } from "./householdClock";
import { logger } from "./logger";

export {
  CONFIRM_MAX_DAYS, CLAIM_LOOKBACK_DAYS, SAME_PAYMENT_MAX_DAYS, pairClaimsWithBankRows, pairManualPayments,
  type Claim, type BankRow, type ClaimConfirmation,
} from "./paymentPairing";
import {
  CONFIRM_MAX_DAYS, CLAIM_LOOKBACK_DAYS, pairClaimsWithBankRows, type Claim, type BankRow, type ClaimConfirmation,
} from "./paymentPairing";

/**
 * The household's bank rows: Plaid rows on a depository account. Shared with
 * the debt plan's "confirmed" read model so both mean the same thing.
 */
export async function depositoryAccountIds(householdId: string): Promise<string[]> {
  const rows = await db
    .select({ accountId: plaidAccountsTable.accountId })
    .from(plaidAccountsTable)
    .where(and(eq(plaidAccountsTable.householdId, householdId), eq(plaidAccountsTable.type, "depository")));
  return rows.map((r) => r.accountId);
}

export async function confirmDebtPaymentClaims(
  householdId: string,
): Promise<{ confirmed: ClaimConfirmation[]; reverted: number }> {
  const t = transactionsTable;
  // A confirmation whose bank row is gone (FK SET NULL) is a claim again.
  const reverted = await db
    .update(t)
    .set({ paymentState: "claimed" })
    .where(and(eq(t.householdId, householdId), eq(t.paymentState, "confirmed"), isNull(t.confirmedByTxnId)))
    .returning({ id: t.id });

  const open = await db
    .select({ id: t.id, debtId: t.debtId, occurredOn: t.occurredOn, amount: t.amount })
    .from(t)
    .where(
      and(
        eq(t.householdId, householdId),
        eq(t.paymentState, "claimed"),
        isNotNull(t.debtId),
        gte(t.occurredOn, addDaysISO(householdTodayISO(), -CLAIM_LOOKBACK_DAYS)),
      ),
    );
  if (open.length === 0) return { confirmed: [], reverted: reverted.length };
  const claims: Claim[] = open.map((c) => ({
    id: c.id,
    debtId: c.debtId!,
    occurredOn: c.occurredOn,
    amount: Number(c.amount) || 0,
  }));

  const accounts = await depositoryAccountIds(householdId);
  if (accounts.length === 0) return { confirmed: [], reverted: reverted.length };
  const dates = claims.map((c) => c.occurredOn).sort();
  const lo = addDaysISO(dates[0]!, -CONFIRM_MAX_DAYS);
  const hi = addDaysISO(dates[dates.length - 1]!, CONFIRM_MAX_DAYS);
  const taken = db
    .select({ id: t.confirmedByTxnId })
    .from(t)
    .where(and(eq(t.householdId, householdId), isNotNull(t.confirmedByTxnId)));
  const rows = await db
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
        inArray(t.plaidAccountId, accounts),
        lt(t.amount, "0"),
        gte(t.occurredOn, lo),
        lte(t.occurredOn, hi),
        notInArray(t.id, taken),
      ),
    );
  const debts = await db
    .select({ id: debtsTable.id, name: debtsTable.name })
    .from(debtsTable)
    .where(eq(debtsTable.householdId, householdId));
  const pairs = pairClaimsWithBankRows(
    claims,
    rows.map((r) => ({
      id: r.id,
      occurredOn: r.occurredOn,
      amount: Number(r.amount) || 0,
      description: r.description,
      debtId: r.debtId,
      pending: r.pending,
      isExternalCardPayment: r.isExternalCardPayment,
      pfcDetailed: r.pfcDetailed,
    })),
    new Map(debts.map((d) => [d.id, d.name] as const)),
  );
  const confirmed: ClaimConfirmation[] = [];
  for (const p of pairs) {
    try {
      const done = await db
        .update(t)
        .set({ paymentState: "confirmed", confirmedByTxnId: p.bankTxnId })
        .where(and(eq(t.id, p.claimId), eq(t.householdId, householdId), eq(t.paymentState, "claimed")))
        .returning({ id: t.id });
      if (done.length > 0) confirmed.push(p);
    } catch (err) {
      // A concurrent pass took the bank row first (unique index): skip it.
      logger.warn({ err, claimId: p.claimId }, "[debt-plan] claim confirmation skipped");
    }
  }
  return { confirmed, reverted: reverted.length };
}

/**
 * (PR-D) The one-line hook at the end of `syncPlaidItem`: classify the synced
 * rows onto the liability ledger, then pair open claims with bank rows.
 * Best-effort — a failure is logged and never fails the sync.
 */
export async function afterPlaidSyncDebtPass(
  householdId: string,
  plaidTransactionIds: readonly string[],
): Promise<void> {
  try {
    await syncDebtLedgerEvents(householdId, { plaidTransactionIds });
    await confirmDebtPaymentClaims(householdId);
  } catch (err) {
    logger.error({ err, householdId }, "[debt-plan] post-sync debt pass failed");
  }
}
