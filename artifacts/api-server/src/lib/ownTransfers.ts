// OWN-ACCOUNT TRANSFERS, written onto the rows (the pairing itself is
// `pairOwnAccountTransfers` in avalanche-core). Money moved between two of the
// household's own bank accounts is never spending, income or a refund; this
// marks both rows with the app's existing transfer flag, so every reader (the
// weekly and monthly figures, the budget, the Watch, the funnel) already
// counts them as the transfer they are, with no second mechanism.
//
// Run after every sync (best-effort). It is not run when the main bank moves:
// a move changes which account the figures follow, not which rows are transfers.
// Idempotent: the same rows give the same pairs, and a second run writes nothing.
//
// WHEN IT RUNS AT ALL
//   - Only with two or more depository accounts, and only once a bank account
//     has been linked AFTER own-account transfers shipped (`before_own_transfers`,
//     migration 0266, is false on it). A household whose accounts were all there
//     at the release changes no stored row: deploying is a no-op.
//   - Only rows dated on or after the day that second account was first listed.
//     Months before the household had two banks are never read or rewritten.
//   - Only inside the lookback window. A mark older than the window, or on an
//     account that is no longer listed, is never touched (past months stay put).
//
// WHICH ROWS MAY PAIR
//   - Evidence on at least one side (Plaid's transfer category, the word
//     "transfer", or the other account named): equal cents alone is not enough.
//   - Never a row filed on an income or expense category, a card payment, a debt
//     row, a row a person flagged by hand, or a pending row that was replaced.

import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { budgetCategoriesTable, db, plaidAccountsTable, transactionsTable } from "@workspace/db";
import {
  OWN_TRANSFER_DAYS,
  ownTransferEvidence,
  pairOwnAccountTransfers,
  type OwnTransferRow,
} from "@workspace/avalanche-core";
import { addDaysISO, householdDayOf, householdTodayISO } from "./householdClock";
import { findSupersededPending } from "./supersededPending";

/** How far back the pairing looks. A transfer older than this is left as it is filed. */
export const OWN_TRANSFER_LOOKBACK_DAYS = 120;

export interface OwnTransferSyncResult {
  paired: number;
  cleared: number;
}

/** The first day own-account pairing may look at, or null while it is off for this household. */
export function ownTransferStart(
  accounts: ReadonlyArray<{ createdAt: Date | null; beforeOwnTransfers: boolean }>,
): string | null {
  if (accounts.length < 2) return null;
  const byCreated = [...accounts].sort(
    (a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  );
  const fresh = byCreated.filter((a) => !a.beforeOwnTransfers);
  if (fresh.length === 0) return null; // everything was linked before the release: stay off
  // With older accounts already there, the first new one is the second bank; otherwise the second account listed.
  const second = fresh.length < byCreated.length ? fresh[0]! : byCreated[1]!;
  return second.createdAt ? householdDayOf(second.createdAt) : null;
}

export async function syncOwnAccountTransfers(
  householdId: string,
  opts: { today?: string } = {},
): Promise<OwnTransferSyncResult> {
  const none: OwnTransferSyncResult = { paired: 0, cleared: 0 };
  const t = transactionsTable;

  // A person's override ends a row's pairing for good: drop its stale pair id (a second run finds none).
  await db
    .update(t)
    .set({ ownTransferPairId: null })
    .where(
      and(
        eq(t.householdId, householdId),
        eq(t.isTransferUserOverridden, true),
        isNotNull(t.ownTransferPairId),
      ),
    );

  const today = opts.today ?? householdTodayISO();
  const accounts = await db
    .select({
      accountId: plaidAccountsTable.accountId,
      name: plaidAccountsTable.name,
      mask: plaidAccountsTable.mask,
      createdAt: plaidAccountsTable.createdAt,
      beforeOwnTransfers: plaidAccountsTable.beforeOwnTransfers,
    })
    .from(plaidAccountsTable)
    .where(
      and(
        eq(plaidAccountsTable.householdId, householdId),
        sql`lower(coalesce(${plaidAccountsTable.type}, '')) = 'depository'`,
      ),
    );
  const start = ownTransferStart(accounts);
  if (!start) return none; // off: fewer than two banks, or nothing linked since the release
  const externalIds = accounts.map((a) => a.accountId).filter((v): v is string => !!v);
  if (externalIds.length < 2) return none;

  // The window: the lookback, and never before the second bank was listed.
  const lookback = addDaysISO(today, -OWN_TRANSFER_LOOKBACK_DAYS);
  const since = start > lookback ? start : lookback;
  // Partners sit up to OWN_TRANSFER_DAYS earlier; they are read but never written outside the window.
  const readFrom = addDaysISO(since, -OWN_TRANSFER_DAYS);
  const readFromBounded = readFrom < start ? start : readFrom;

  const candidates = await db
    .select({
      id: t.id,
      plaidAccountId: t.plaidAccountId,
      amount: t.amount,
      description: t.description,
      occurredOn: t.occurredOn,
      isTransferUserOverridden: t.isTransferUserOverridden,
      pending: t.pending,
      categoryId: t.categoryId,
      debtId: t.debtId,
      isExternalCardPayment: t.isExternalCardPayment,
      paymentState: t.paymentState,
      pfcPrimary: t.pfcPrimary,
      ownTransferPairId: t.ownTransferPairId,
    })
    .from(t)
    .where(
      and(
        eq(t.householdId, householdId),
        inArray(t.plaidAccountId, externalIds),
        gte(t.occurredOn, readFromBounded),
      ),
    );
  if (candidates.length === 0) return none;

  // Income and expense categories: a row filed there by a person or a rule is that, not a move.
  const filed = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name })
    .from(budgetCategoriesTable)
    .where(
      and(
        eq(budgetCategoriesTable.householdId, householdId),
        inArray(budgetCategoriesTable.kind, ["income", "expense"]),
      ),
    );
  const filedCats = new Set(
    filed.filter((c) => c.name.trim().toLowerCase() !== "transfer").map((c) => c.id),
  );

  // A pending row a posted row replaced, or an expired hold, counts nowhere: it never pairs.
  const hasPending = candidates.some((c) => c.pending);
  const dead = hasPending ? await findSupersededPending(householdId) : null;
  const names = accounts
    .filter((a): a is typeof a & { accountId: string } => !!a.accountId)
    .map((a) => ({ key: a.accountId, name: a.name, mask: a.mask }));
  const rows: OwnTransferRow[] = [];
  for (const c of candidates) {
    if (c.isTransferUserOverridden || !c.plaidAccountId) continue;
    if (dead && (dead.replacedIds.has(c.id) || dead.expiredIds.has(c.id))) continue;
    if (c.categoryId && filedCats.has(c.categoryId)) continue;
    if (c.debtId || c.isExternalCardPayment || c.paymentState) continue;
    if ((c.pfcPrimary ?? "").toUpperCase() === "LOAN_PAYMENTS") continue;
    rows.push({
      id: c.id,
      accountKey: c.plaidAccountId,
      cents: Math.round(Number(c.amount) * 100),
      date: c.occurredOn,
      evidence: ownTransferEvidence(
        { accountKey: c.plaidAccountId, description: c.description, pfcPrimary: c.pfcPrimary },
        names,
      ),
    });
  }
  const pairs = pairOwnAccountTransfers(rows);
  const dateOf = new Map(candidates.map((c) => [c.id, c.occurredOn] as const));
  const partnerNow = new Map(candidates.map((c) => [c.id, c.ownTransferPairId] as const));

  let paired = 0;
  let cleared = 0;
  await db.transaction(async (tx) => {
    for (const [id, partner] of [...pairs.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      // Only rows inside the window are written; an older row keeps whatever it carries.
      if ((dateOf.get(id) ?? "") < since) continue;
      if (partnerNow.get(id) === partner) continue;
      await tx
        .update(t)
        .set({ isTransfer: true, ownTransferPairId: partner })
        .where(and(eq(t.id, id), eq(t.isTransferUserOverridden, false)));
      paired += 1;
    }
    for (const c of candidates) {
      // Cleared only when the row is inside the window, still listed (it was read through a listed
      // account), and its pairing no longer holds: the partner is gone, or the pair no longer qualifies.
      if (!c.ownTransferPairId || c.isTransferUserOverridden) continue;
      if (c.occurredOn < since || pairs.has(c.id)) continue;
      // The sync's own heuristic marks nothing as a transfer (#666), so a pair that lapses is a plain row again.
      await tx
        .update(t)
        .set({ isTransfer: false, ownTransferPairId: null })
        .where(and(eq(t.id, c.id), eq(t.isTransferUserOverridden, false)));
      cleared += 1;
    }
  });
  return { paired, cleared };
}
