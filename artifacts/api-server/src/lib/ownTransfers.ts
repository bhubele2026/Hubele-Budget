// OWN-ACCOUNT TRANSFERS, written onto the rows (the pairing itself is
// `pairOwnAccountTransfers` in avalanche-core). Money moved between two of the
// household's own bank accounts is never spending, income or a refund; this
// marks both rows with the app's existing transfer flag, so every reader (the
// weekly and monthly figures, the budget, the Watch, the funnel) already
// counts them as the transfer they are, with no second mechanism.
//
// Run after every sync (best-effort) and when the main bank moves. Idempotent:
// the same rows give the same pairs, and a second run writes nothing. A pair
// that no longer holds (a row removed, a pending row replaced) is cleared; a
// row a person flagged by hand (`is_transfer_user_overridden`) is never touched
// and never offered to the pairing.

import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { db, plaidAccountsTable, transactionsTable } from "@workspace/db";
import { pairOwnAccountTransfers, type OwnTransferRow } from "@workspace/avalanche-core";
import { addDaysISO, householdTodayISO } from "./householdClock";
import { findSupersededPending } from "./supersededPending";

/** How far back the pairing looks. A transfer older than this is left as it is filed. */
export const OWN_TRANSFER_LOOKBACK_DAYS = 120;

export interface OwnTransferSyncResult {
  paired: number;
  cleared: number;
}

export async function syncOwnAccountTransfers(
  householdId: string,
  opts: { today?: string } = {},
): Promise<OwnTransferSyncResult> {
  const today = opts.today ?? householdTodayISO();
  const since = addDaysISO(today, -OWN_TRANSFER_LOOKBACK_DAYS);
  const accounts = await db
    .select({ accountId: plaidAccountsTable.accountId })
    .from(plaidAccountsTable)
    .where(
      and(
        eq(plaidAccountsTable.householdId, householdId),
        sql`lower(coalesce(${plaidAccountsTable.type}, '')) = 'depository'`,
      ),
    );
  const externalIds = accounts.map((a) => a.accountId).filter((v): v is string => !!v);
  const t = transactionsTable;

  // Rows already marked, whatever their age: a mark that no longer holds is cleared.
  const marked = await db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.householdId, householdId), isNotNull(t.ownTransferPairId)));

  let candidates: Array<{
    id: string;
    plaidAccountId: string | null;
    amount: string;
    occurredOn: string;
    isTransferUserOverridden: boolean;
    pending: boolean;
  }> = [];
  if (externalIds.length >= 2) {
    candidates = await db
      .select({
        id: t.id,
        plaidAccountId: t.plaidAccountId,
        amount: t.amount,
        occurredOn: t.occurredOn,
        isTransferUserOverridden: t.isTransferUserOverridden,
        pending: t.pending,
      })
      .from(t)
      .where(
        and(
          eq(t.householdId, householdId),
          inArray(t.plaidAccountId, externalIds),
          gte(t.occurredOn, since),
        ),
      );
  }
  const none: OwnTransferSyncResult = { paired: 0, cleared: 0 };
  if (candidates.length === 0 && marked.length === 0) return none;

  // A pending row a posted row replaced, or an expired hold, counts nowhere: it never pairs.
  const hasPending = candidates.some((c) => c.pending);
  const dead = hasPending ? await findSupersededPending(householdId) : null;
  const rows: OwnTransferRow[] = [];
  for (const c of candidates) {
    if (c.isTransferUserOverridden || !c.plaidAccountId) continue;
    if (dead && (dead.replacedIds.has(c.id) || dead.expiredIds.has(c.id))) continue;
    rows.push({
      id: c.id,
      accountKey: c.plaidAccountId,
      cents: Math.round(Number(c.amount) * 100),
      date: c.occurredOn,
    });
  }
  const pairs = pairOwnAccountTransfers(rows);

  // Which rows hold which partner now.
  const ids = [...new Set([...marked.map((m) => m.id), ...pairs.keys()])];
  const current = ids.length
    ? await db
        .select({ id: t.id, partner: t.ownTransferPairId })
        .from(t)
        .where(and(eq(t.householdId, householdId), inArray(t.id, ids)))
    : [];
  const partnerNow = new Map(current.map((c) => [c.id, c.partner] as const));

  let paired = 0;
  let cleared = 0;
  await db.transaction(async (tx) => {
    for (const [id, partner] of [...pairs.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (partnerNow.get(id) === partner) continue;
      await tx
        .update(t)
        .set({ isTransfer: true, ownTransferPairId: partner })
        .where(and(eq(t.id, id), eq(t.isTransferUserOverridden, false)));
      paired += 1;
    }
    for (const m of marked) {
      if (pairs.has(m.id)) continue;
      // The sync's own heuristic marks nothing as a transfer (#666), so a pair that lapses is a plain row again.
      await tx
        .update(t)
        .set({ isTransfer: false, ownTransferPairId: null })
        .where(and(eq(t.id, m.id), eq(t.isTransferUserOverridden, false)));
      cleared += 1;
    }
  });
  return { paired, cleared };
}
