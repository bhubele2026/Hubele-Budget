import { followRotatedAccountId, type PrefExecutor } from "./upsertPlaidAccount";
import { and, eq, inArray } from "drizzle-orm";
import {
  budgetCategoriesTable,
  db,
  debtBalanceHistoryTable,
  debtsTable,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
} from "@workspace/db";
import { SYNTHETIC_ACCOUNT_ID } from "./syntheticSeedIds";
import { dedupeTransactionsForAccount } from "./dedupeTransactions";

export type DedupeReport = {
  groupsScanned: number;
  duplicatesRemoved: number;
  transactionsRepointed: number;
  debtsRepointed: number;
  snapshotRepointed: boolean;
  syntheticDropped: boolean;
  // (#429, WP9b) Balance snapshots (`forecast_settings.accountSnapshots`
  // entries) that moved onto the account that stays INSIDE a merge: the
  // merged account's reading is now the survivor's. The only way a reading
  // ever moves; the sync names it in its `account_merge` log line.
  accountSnapshotsRepointed: number;
  // (#429, WP9b) `accountSnapshots` keys dropped because their
  // `plaid_accounts` row no longer exists at all (a reading for an account
  // that is gone, which nothing reads). Never moved onto another account.
  accountSnapshotsPruned: number;
  // (#452) Number of duplicate `transactions` rows collapsed by the
  // post-merge row-level dedupe pass that runs in the same
  // transaction. Optional so callers from before #452 keep type-
  // checking; the implementation always populates it.
  transactionsDeduped?: number;
  // (#452) Number of `forecast_resolutions.matched_txn_id` rows
  // repointed onto a survivor transaction during the row-level
  // dedupe pass.
  transactionResolutionsRepointed?: number;
};

type AcctRow = typeof plaidAccountsTable.$inferSelect;
type AcctSnapshotEntry = {
  balance: string;
  at: string;
  source: "manual" | "plaid";
  name: string | null;
  mask: string | null;
};
type AcctSnapshotMap = Record<string, AcctSnapshotEntry>;

// `plaid_accounts.id` is a uuid; a map key that is not one cannot name an
// account (and must not reach the uuid column in a query).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// (#429) Pick the entry with the newer `at` timestamp; falls back to
// `incoming` when timestamps are unparseable or equal so a fresher
// loser entry wins over a stale survivor entry.
function pickFresherSnapshot(
  existing: AcctSnapshotEntry | undefined,
  incoming: AcctSnapshotEntry,
): AcctSnapshotEntry {
  if (!existing) return incoming;
  const ea = Date.parse(existing.at);
  const ia = Date.parse(incoming.at);
  if (Number.isFinite(ea) && Number.isFinite(ia) && ea > ia) return existing;
  return incoming;
}

/**
 * (#410) Merge duplicate `plaid_accounts` rows for a single user.
 *
 * Duplicates are grouped by `(institutionName, mask)` (case-insensitive).
 * For each group with >1 row we pick a survivor (the row currently
 * referenced by `forecast_settings.bankSnapshotAccountId` if any, else
 * the most-recently-created row), repoint `transactions.plaidAccountId`
 * (keyed off Plaid's external `account_id` text), `debts.plaidAccountId`
 * (uuid → row id), and the `forecast_settings.bankSnapshotAccountId`
 * pointer onto the survivor, then delete the loser rows.
 *
 * Also collapses the synthetic Chase ··0000 seed row (#298) when a real
 * Chase row exists for the same user: the snapshot pointer is moved to
 * the real row and the synthetic is removed so it stops appearing in
 * the picker as "Chase ··0000 · snapshot".
 */
export async function dedupePlaidAccountsForUser(
  userId: string,
): Promise<DedupeReport> {
  const report: DedupeReport = {
    groupsScanned: 0,
    duplicatesRemoved: 0,
    transactionsRepointed: 0,
    debtsRepointed: 0,
    snapshotRepointed: false,
    syntheticDropped: false,
    accountSnapshotsRepointed: 0,
    accountSnapshotsPruned: 0,
    transactionsDeduped: 0,
    transactionResolutionsRepointed: 0,
  };

  return await db.transaction(async (tx) => {
    const [settings] = await tx
      .select()
      .from(forecastSettingsTable)
      .where(eq(forecastSettingsTable.userId, userId));
    const snapshotAccountId = settings?.bankSnapshotAccountId ?? null;
    // (#429) Track per-account snapshot map mutations across all
    // merges in this transaction so we can persist a single update
    // at the end. Starts as a shallow copy of the persisted map.
    let acctSnapshots: AcctSnapshotMap = {
      ...((settings?.accountSnapshots as AcctSnapshotMap | null) ?? {}),
    };
    let acctSnapshotsDirty = false;

    const rows = await tx
      .select({
        acct: plaidAccountsTable,
        institutionName: plaidItemsTable.institutionName,
      })
      .from(plaidAccountsTable)
      .leftJoin(
        plaidItemsTable,
        eq(plaidAccountsTable.itemId, plaidItemsTable.id),
      )
      .where(eq(plaidAccountsTable.userId, userId));

    type Bundle = { acct: AcctRow; institutionName: string | null };
    const all: Bundle[] = rows.map((r) => ({
      acct: r.acct,
      institutionName: r.institutionName,
    }));

    // Group by (institution, mask, accountName). Skip rows missing a
    // mask: we can't tell those apart safely, leave them as-is.
    //
    // (#754) The key intentionally includes the account name. Amex
    // masks are only 4 digits and two genuinely distinct products
    // (e.g. Platinum Card® ··1009 and Delta SkyMiles® Gold ··1009)
    // can collide on (institution, mask). Without the name they would
    // be merged here and one card's transactions would be silently
    // rewritten onto the other. The re-link case (same institution,
    // same mask, same name, different external account_id) is still
    // deduped correctly because both rows share the same name string.
    const groups = new Map<string, Bundle[]>();
    for (const b of all) {
      if (!b.acct.mask) continue;
      const acctName = (b.acct.name ?? b.acct.officialName ?? "")
        .toLowerCase()
        .trim();
      const key = `${(b.institutionName ?? "").toLowerCase()}|${b.acct.mask.toLowerCase()}|${acctName}`;
      const arr = groups.get(key);
      if (arr) arr.push(b);
      else groups.set(key, [b]);
    }
    // Two kinds of account (a card and a checking account) never merge. A row from an older link
    // that stored no type is read as the typed row it twins, not as a third kind.
    for (const [key, arr] of [...groups.entries()]) {
      const parts = splitByKind(arr, (b) => b.acct.type);
      if (parts.length <= 1) continue;
      groups.delete(key);
      parts.forEach((part, i) => groups.set(`${key}|${i}`, part));
    }

    const repointSnapshotTo = async (newId: string): Promise<void> => {
      await tx
        .update(forecastSettingsTable)
        .set({ bankSnapshotAccountId: newId, updatedAt: new Date() })
        .where(eq(forecastSettingsTable.userId, userId));
    };

    const mergeLoserIntoSurvivor = async (
      survivor: Bundle,
      loser: Bundle,
    ): Promise<void> => {
      // The owner's per-card names, tiers, cadence and payoff choice follow the merged card.
      await followRotatedAccountId(
        loser.acct.householdId ?? survivor.acct.householdId ?? "",
        loser.acct.accountId,
        survivor.acct.accountId,
        { ex: tx as unknown as PrefExecutor, skipTransactions: true },
      );
      // transactions.plaidAccountId is the external Plaid account_id text.
      if (loser.acct.accountId !== survivor.acct.accountId) {
        const updatedTxns = await tx
          .update(transactionsTable)
          .set({ plaidAccountId: survivor.acct.accountId })
          .where(
            and(
              eq(transactionsTable.userId, userId),
              eq(transactionsTable.plaidAccountId, loser.acct.accountId),
            ),
          )
          .returning({ id: transactionsTable.id });
        report.transactionsRepointed += updatedTxns.length;
      }
      // debts.plaidAccountId is the row uuid. The DB enforces
      // `debts_plaid_account_unique`, so if the survivor already has
      // its own debt row we cannot blindly repoint the loser's debt
      // onto the survivor's account id (the unique constraint would
      // fire and the whole transaction would roll back, leaving the
      // user's duplicate state unhealed). When that happens, repoint
      // the loser-debt's manual transactions onto the survivor-debt
      // and delete the loser-debt row instead. (#416)
      const [survivorDebt] = await tx
        .select({ id: debtsTable.id })
        .from(debtsTable)
        .where(
          and(
            eq(debtsTable.userId, userId),
            eq(debtsTable.plaidAccountId, survivor.acct.id),
          ),
        );
      const loserDebts = await tx
        .select({ id: debtsTable.id })
        .from(debtsTable)
        .where(
          and(
            eq(debtsTable.userId, userId),
            eq(debtsTable.plaidAccountId, loser.acct.id),
          ),
        );
      if (survivorDebt && loserDebts.length > 0) {
        const loserIds = loserDebts.map((d) => d.id);
        // Repoint manual transactions onto the survivor-debt.
        await tx
          .update(transactionsTable)
          .set({ debtId: survivorDebt.id })
          .where(
            and(
              eq(transactionsTable.userId, userId),
              inArray(transactionsTable.debtId, loserIds),
            ),
          );
        // Repoint debt_balance_history rows onto the survivor-debt
        // BEFORE deleting loser-debt (FK is `on delete cascade`, so
        // a naive delete would drop the user's balance history).
        // The (userId, debtId, day) unique constraint means we must
        // skip any (debtId, day) that already exists on the
        // survivor — keep the survivor's row in that case and drop
        // the loser's row when it cascades. (#416)
        const survivorHistoryDays = await tx
          .select({ recordedOn: debtBalanceHistoryTable.recordedOn })
          .from(debtBalanceHistoryTable)
          .where(
            and(
              eq(debtBalanceHistoryTable.userId, userId),
              eq(debtBalanceHistoryTable.debtId, survivorDebt.id),
            ),
          );
        const survivorDays = new Set(
          survivorHistoryDays.map((r) => String(r.recordedOn)),
        );
        const loserHistory = await tx
          .select({
            id: debtBalanceHistoryTable.id,
            recordedOn: debtBalanceHistoryTable.recordedOn,
          })
          .from(debtBalanceHistoryTable)
          .where(
            and(
              eq(debtBalanceHistoryTable.userId, userId),
              inArray(debtBalanceHistoryTable.debtId, loserIds),
            ),
          );
        const repointableIds = loserHistory
          .filter((r) => !survivorDays.has(String(r.recordedOn)))
          .map((r) => r.id);
        if (repointableIds.length > 0) {
          await tx
            .update(debtBalanceHistoryTable)
            .set({ debtId: survivorDebt.id })
            .where(
              and(
                eq(debtBalanceHistoryTable.userId, userId),
                inArray(debtBalanceHistoryTable.id, repointableIds),
              ),
            );
        }
        // Repoint debt-linked budget_categories onto the
        // survivor-debt. The (userId, debtId) unique constraint
        // means at most one category may be repointed; if the
        // survivor already has one, the loser's category cascades
        // away when its debt is deleted. (#416)
        const [survivorCategory] = await tx
          .select({ id: budgetCategoriesTable.id })
          .from(budgetCategoriesTable)
          .where(
            and(
              eq(budgetCategoriesTable.userId, userId),
              eq(budgetCategoriesTable.debtId, survivorDebt.id),
            ),
          );
        if (!survivorCategory) {
          const loserCategories = await tx
            .select({ id: budgetCategoriesTable.id })
            .from(budgetCategoriesTable)
            .where(
              and(
                eq(budgetCategoriesTable.userId, userId),
                inArray(budgetCategoriesTable.debtId, loserIds),
              ),
            );
          if (loserCategories.length > 0) {
            // Promote the first loser-category to the survivor-debt;
            // any remaining loser-categories cascade with the debt
            // delete (and would have collided on the unique anyway).
            await tx
              .update(budgetCategoriesTable)
              .set({ debtId: survivorDebt.id })
              .where(eq(budgetCategoriesTable.id, loserCategories[0]!.id));
          }
        }
        await tx
          .delete(debtsTable)
          .where(
            and(
              eq(debtsTable.userId, userId),
              inArray(debtsTable.id, loserIds),
            ),
          );
        report.debtsRepointed += loserDebts.length;
      } else if (loserDebts.length > 0) {
        const updatedDebts = await tx
          .update(debtsTable)
          .set({ plaidAccountId: survivor.acct.id, updatedAt: new Date() })
          .where(
            and(
              eq(debtsTable.userId, userId),
              eq(debtsTable.plaidAccountId, loser.acct.id),
            ),
          )
          .returning({ id: debtsTable.id });
        report.debtsRepointed += updatedDebts.length;
      }
      // Snapshot pointer (per-user, uuid).
      if (settings?.bankSnapshotAccountId === loser.acct.id) {
        await repointSnapshotTo(survivor.acct.id);
        report.snapshotRepointed = true;
      }
      // (#429) Per-account snapshot JSON map: keyed by `plaid_accounts.id`.
      // Move `acctSnapshots[loserId]` onto `acctSnapshots[survivorId]`
      // (preferring the entry with the newer `at` timestamp when the
      // survivor already owns one), then drop the loser key. Without
      // this, a survivor whose id has no entry in the map renders the
      // "Unavailable" placeholder on the Chase page even though
      // Money in / Money out are correct.
      //
      // (WP9b) This merge is the ONLY place a reading moves from one account
      // to another. Counted only when the merged account's reading is what the
      // account that stays now shows (when the survivor's own reading is
      // newer, nothing moved); the sync names the move in its `account_merge`
      // log line (`accountMergeSummary`).
      const loserSnap = acctSnapshots[loser.acct.id];
      if (loserSnap) {
        const winning = pickFresherSnapshot(
          acctSnapshots[survivor.acct.id],
          loserSnap,
        );
        if (winning === loserSnap) report.accountSnapshotsRepointed += 1;
        acctSnapshots[survivor.acct.id] = winning;
        delete acctSnapshots[loser.acct.id];
        acctSnapshotsDirty = true;
      }
      await tx
        .delete(plaidAccountsTable)
        .where(eq(plaidAccountsTable.id, loser.acct.id));
      // (#452) After the loser's transactions have been repointed onto
      // the survivor's external account_id, the survivor may now own
      // two `transactions` rows (one from each former Plaid item) for
      // the same real posting. Run the row-level dedupe in the same
      // transaction so the cleanup is atomic with the account merge —
      // never leaves the user briefly looking at a doubled ledger.
      const txnReport = await dedupeTransactionsForAccount(
        userId,
        survivor.acct.accountId,
        tx,
      );
      report.transactionsDeduped =
        (report.transactionsDeduped ?? 0) + txnReport.duplicatesRemoved;
      report.transactionResolutionsRepointed =
        (report.transactionResolutionsRepointed ?? 0) +
        txnReport.resolutionsRepointed;
      report.duplicatesRemoved += 1;
    };

    for (const arr of groups.values()) {
      if (arr.length <= 1) continue;
      report.groupsScanned += 1;
      arr.sort((a, b) => {
        const aSnap = a.acct.id === snapshotAccountId ? 0 : 1;
        const bSnap = b.acct.id === snapshotAccountId ? 0 : 1;
        if (aSnap !== bSnap) return aSnap - bSnap;
        const at = a.acct.createdAt?.getTime() ?? 0;
        const bt = b.acct.createdAt?.getTime() ?? 0;
        return bt - at;
      });
      // Two accounts that the SAME item's latest account list from the bank
      // both named are two accounts, however alike (same last four, same
      // name): never each other's duplicate. Only a row on ANOTHER item, or
      // one the latest list no longer names, can be a re-link twin; each
      // survivor takes at most one twin per other item. A row never listed
      // (listed_at null) keeps the earlier behaviour.
      const itemNewest = new Map<string, number>();
      for (const b of all) {
        const t = b.acct.listedAt?.getTime();
        if (t != null && t > (itemNewest.get(b.acct.itemId) ?? 0)) itemNewest.set(b.acct.itemId, t);
      }
      const listedNow = (b: Bundle): boolean => {
        const t = b.acct.listedAt?.getTime();
        return t != null && t >= (itemNewest.get(b.acct.itemId) ?? 0) - 10 * 60_000;
      };
      const listed = arr.filter(listedNow);
      const stale = arr.filter((b) => !listedNow(b));
      if (listed.length === 0) {
        const survivor = arr[0];
        for (let i = 1; i < arr.length; i++) await mergeLoserIntoSurvivor(survivor, arr[i]);
        continue;
      }
      const lanes = new Map<string, Bundle[]>();
      for (const b of listed) {
        const lane = lanes.get(b.acct.itemId);
        if (lane) lane.push(b);
        else lanes.set(b.acct.itemId, [b]);
      }
      const laneList = [...lanes.values()];
      for (const l of laneList) {
        l.sort((x, y) => (x.acct.createdAt?.getTime() ?? 0) - (y.acct.createdAt?.getTime() ?? 0) || (x.acct.id < y.acct.id ? -1 : 1));
      }
      laneList.sort((x, y) => {
        const xs = x.some((b) => b.acct.id === snapshotAccountId) ? 0 : 1;
        const ys = y.some((b) => b.acct.id === snapshotAccountId) ? 0 : 1;
        if (xs !== ys) return xs - ys;
        return y.length - x.length;
      });
      // Never a guess. Rows fold into each other only when the match is certain: every live lane
      // holds EXACTLY ONE row of this kind (a re-link's twin), and old rows the latest list no longer
      // names fold only into a single live row. Two alike cards on a lane, or three alike in all,
      // are left exactly as they are (history, names and payoff choice stay on the row they were on).
      const lead = laneList[0]!;
      if (laneList.every((l) => l.length === 1)) {
        for (const other of laneList.slice(1)) await mergeLoserIntoSurvivor(lead[0]!, other[0]!);
      }
      if (listed.length === 1 || (laneList.length > 1 && laneList.every((l) => l.length === 1))) {
        for (const old of stale) await mergeLoserIntoSurvivor(lead[0]!, old);
      }
    }

    // (#410) Collapse the synthetic Chase ··0000 seed row when a real
    // Chase checking row exists. We treat any non-synthetic checking
    // row whose institution is Chase as the survivor; the synthetic's
    // snapshot pointer (and any test-data transactions / debts) move
    // onto it and the synthetic itself is deleted.
    const synthetic = all.find(
      (b) => b.acct.accountId === SYNTHETIC_ACCOUNT_ID,
    );
    if (synthetic) {
      const realChase = all.find(
        (b) =>
          b.acct.id !== synthetic.acct.id &&
          (b.institutionName ?? "").toLowerCase() === "chase" &&
          (b.acct.subtype === "checking" ||
            b.acct.type === "depository" ||
            b.acct.subtype === "savings"),
      );
      // Re-fetch survivor so we don't try to repoint onto a row that
      // was already deleted by the (institution, mask) pass above.
      if (realChase) {
        const [stillThere] = await tx
          .select({ id: plaidAccountsTable.id })
          .from(plaidAccountsTable)
          .where(eq(plaidAccountsTable.id, realChase.acct.id));
        const [synthStillThere] = await tx
          .select({ id: plaidAccountsTable.id })
          .from(plaidAccountsTable)
          .where(eq(plaidAccountsTable.id, synthetic.acct.id));
        if (stillThere && synthStillThere) {
          await mergeLoserIntoSurvivor(realChase, synthetic);
          report.syntheticDropped = true;
        }
      }
    }

    // (#429 → WP9b) Trailing prune: drop `accountSnapshots` keys whose
    // `plaid_accounts` row no longer exists at all — a reading for an account
    // that is gone, which nothing reads (every reader looks a reading up by a
    // live account's id). ⛔ A reading is NEVER moved onto another account
    // here, not by last four and not by name: it moves only inside
    // `mergeLoserIntoSurvivor`, when its account is merged into that twin (the
    // merge the sync logs as `account_merge`). The salvage that used to run
    // here could put a removed Chase ··5526 reading on Capital One ··5526,
    // unlogged, on every sync. Liveness is by id across every user, so a
    // household member's account, whose reading sits in the owner's map,
    // keeps it. Idempotent: a clean map is a no-op.
    const mapKeys = Object.keys(acctSnapshots);
    if (mapKeys.length > 0) {
      const uuidKeys = mapKeys.filter((k) => UUID_RE.test(k));
      const live =
        uuidKeys.length === 0
          ? []
          : await tx
              .select({ id: plaidAccountsTable.id })
              .from(plaidAccountsTable)
              .where(inArray(plaidAccountsTable.id, uuidKeys));
      const liveIds = new Set(live.map((r) => r.id));
      for (const key of mapKeys) {
        if (liveIds.has(key)) continue;
        delete acctSnapshots[key];
        acctSnapshotsDirty = true;
        report.accountSnapshotsPruned += 1;
      }
    }

    if (acctSnapshotsDirty) {
      await tx
        .update(forecastSettingsTable)
        .set({ accountSnapshots: acctSnapshots, updatedAt: new Date() })
        .where(eq(forecastSettingsTable.userId, userId));
    }

    return report;
  });
}

// (WP9) `runAutoDedupeIfNeeded` (the once-per-user heal on a page read, #411)
// and `markAutoDedupeRan` (its gate stamp) are gone: twin accounts are merged
// only when a bank sync runs (lib/plaidSync.ts syncPlaidItem), never on a page
// read. `forecast_settings.auto_dedupe_ran_at` stays in the schema, unread
// (additive-only migrations: a later release may drop it).


/**
 * Split rows that share an institution, mask and name by their kind (account type, or subtype).
 * A row with no kind at all (an older link) belongs with the typed rows: with one kind present it
 * joins that group; with two or more it is ambiguous and stays on its own, never merged.
 */
export function splitByKind<T>(rows: readonly T[], kindOf: (r: T) => string | null | undefined): T[][] {
  const kinds = new Map<string, T[]>();
  const blank: T[] = [];
  for (const r of rows) {
    const k = (kindOf(r) ?? "").trim().toLowerCase();
    if (!k) blank.push(r);
    else {
      const arr = kinds.get(k);
      if (arr) arr.push(r);
      else kinds.set(k, [r]);
    }
  }
  const groups = [...kinds.values()];
  if (groups.length === 0) return blank.length ? [blank] : [];
  if (groups.length === 1) return [[...groups[0]!, ...blank]];
  return blank.length ? [...groups, ...blank.map((b) => [b])] : groups;
}
