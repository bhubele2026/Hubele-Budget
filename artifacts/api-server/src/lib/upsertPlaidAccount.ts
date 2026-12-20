// (#754) Shared upsert helper for `plaid_accounts` rows.
//
// This file is the single source of truth for "given one Plaid /accounts
// payload entry, materialize the right plaid_accounts row". Two callers
// use it:
//
//   1. POST /plaid/exchange — the link / re-link path. Walks every
//      account in the freshly minted item and persists it.
//   2. POST /plaid/sync (via `refreshPlaidAccountsForItem`) — the
//      "Refresh from Plaid" button. Refreshes the account directory
//      BEFORE `pruneOrphanPlaidTransactionsForHousehold` runs, so a row
//      that was previously deleted by the old dedupe bug gets recreated
//      from Plaid's truth and its historical transactions stop looking
//      like orphans.
//
// The tiered candidate selection is the #754 fix: two physical cards can
// legitimately share a mask under the same institution (e.g. Amex
// Platinum Card® ··1009 and Amex Delta SkyMiles® Gold Card ··1009).
// Matching candidates on mask alone routes the second card's ingest onto
// the first card's row and silently overwrites it. Selection is strictly
// tiered to stay deterministic when the candidate set is mixed:
//   Tier 1 (preferred): incoming has a name AND a candidate's normalized
//     name equals it exactly.
//   Tier 2 (legacy fallback): no Tier 1 hits AND incoming has a name —
//     adopt only candidates whose name is empty (rows that pre-date name
//     capture).
//   Tier 3 (incoming has no name at all): allow every mask match. We
//     can't disambiguate further without a name, and this preserves the
//     legacy re-link path.
import { and, eq, sql } from "drizzle-orm";
import { householdTodayISO } from "./householdClock";
import { secondBankEnabled } from "./secondBank";
import {
  db,
  householdsTable,
  plaidAccountsTable,
  plaidItemsTable,
  settingsTable,
  transactionsTable,
} from "@workspace/db";
import { plaid } from "./plaid";

export interface PlaidApiAccount {
  account_id: string;
  name?: string | null;
  official_name?: string | null;
  mask?: string | null;
  type?: string | null;
  subtype?: string | null;
}

export type PlaidAccountUpsertOutcome =
  | "inserted"
  | "updated-same-item"
  | "updated-cross-item"
  | "noop-no-changes"
  | "skipped";

export interface PlaidAccountUpsertResult {
  outcome: PlaidAccountUpsertOutcome;
  rowId: string;
  accountId: string;
}

interface UpsertOpts {
  householdId: string;
  userId: string;
  itemRowId: string;
  // Resolved institutionName for the target item — used to disambiguate
  // cross-item candidates so we only collapse re-links onto the same
  // institution's prior row.
  institutionName: string | null;
  account: PlaidApiAccount;
  /**
   * `plaid_accounts.id`s already taken by an earlier account of the SAME Plaid
   * response. Two accounts in one response are always two accounts, even with
   * the same mask and the same name, so a row one of them took is never
   * offered to another. `upsertPlaidAccountsFromApi` keeps this for a response.
   */
  claimedRowIds?: Set<string>;
  /**
   * Another new account of the SAME response has this account's mask and name. Which of two
   * lookalike rows is which cannot be told from what the bank lists, so the match is not guessed:
   * each is added as its own account and the older rows keep their history where it is.
   */
  hasLookalikeInResponse?: boolean;
  /**
   * The OWNER just linked this (a new bank through Link, or "add another account from this bank"):
   * a new account is created with `before_own_transfers = false`, the only way own-account pairing
   * can switch on. Every other insert path leaves it true.
   */
  ownerLinking?: boolean;
  /** "Add another account from this bank" (and nothing else): a new card is then monthly by default until the owner says otherwise. */
  addingAccounts?: boolean;
  /**
   * The in-sync accounts refresh (the webhook path). It may ADD an account missing from its OWN
   * item, and refresh one the item already has. It never moves a row between items, never matches
   * by last four and name, never adds a look-alike of an account another item lists, and so never
   * rewrites a row's history. Only an owner-started Sync or Link does those.
   */
  insertOnly?: boolean;
}

export function normalizeName(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().trim();
}

const CARD_PREF_KEYS = ["amexCardNames", "amexCardBrands", "amexCardCadence", "amexCardPayoffMode"] as const;
export type PrefExecutor = Pick<typeof db, "select" | "update">;
type Executor = PrefExecutor;

/** The owner's settings row for a household. */
async function ownerPrefs(ex: Executor, householdId: string) {
  const [h] = await ex.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
  if (!h) return null;
  const [row] = await ex.select({ preferences: settingsTable.preferences }).from(settingsTable).where(eq(settingsTable.userId, h.owner));
  const prefs = row?.preferences as Record<string, unknown> | null | undefined;
  return prefs ? { owner: h.owner, prefs } : null;
}

/**
 * A card moved to a new Plaid account_id (a re-link, or a merge of twins): what is keyed on the old
 * text follows it. `skipTransactions` is for a merge that has already repointed the rows itself.
 */
export async function followRotatedAccountId(
  householdId: string,
  oldId: string,
  newId: string,
  opts: { ex?: Executor; skipTransactions?: boolean } = {},
): Promise<void> {
  if (!householdId || !oldId || oldId === newId) return;
  const ex = opts.ex ?? db;
  if (!opts.skipTransactions) {
    await ex
      .update(transactionsTable)
      .set({ plaidAccountId: newId })
      .where(and(eq(transactionsTable.householdId, householdId), eq(transactionsTable.plaidAccountId, oldId)));
  }
  // The owner's per-card names, tiers, billing cadence and payoff choice are keyed by the external id.
  const o = await ownerPrefs(ex, householdId);
  if (!o) return;
  let dirty = false;
  const next: Record<string, unknown> = { ...o.prefs };
  for (const key of CARD_PREF_KEYS) {
    const m = o.prefs[key];
    if (m && typeof m === "object" && oldId in (m as Record<string, unknown>) && !(newId in (m as Record<string, unknown>))) {
      const { [oldId]: v, ...rest } = m as Record<string, unknown>;
      next[key] = { ...rest, [newId]: v };
      dirty = true;
    }
  }
  if (dirty) {
    await ex.update(settingsTable).set({ preferences: next, updatedAt: new Date() }).where(eq(settingsTable.userId, o.owner));
  }
}

const parkedKey = (mask: string | null | undefined, name: string | null | undefined): string =>
  `parked:${(mask ?? "").trim()}|${normalizeName(name)}`;

/**
 * A bank connection is being removed: the owner's per-card settings (names, tiers, cadence, payoff
 * choice) for its cards are parked under last four + name, so the same card linked again takes them
 * back. A card whose last four and name are shared by another card of the item is not parked (which
 * is which cannot be told).
 */
export async function parkCardPrefs(
  householdId: string,
  accounts: ReadonlyArray<{ accountId: string | null; mask: string | null; name: string | null }>,
): Promise<void> {
  const o = await ownerPrefs(db, householdId);
  if (!o) return;
  const count = new Map<string, number>();
  for (const a of accounts) count.set(parkedKey(a.mask, a.name), (count.get(parkedKey(a.mask, a.name)) ?? 0) + 1);
  let dirty = false;
  const next: Record<string, unknown> = { ...o.prefs };
  for (const a of accounts) {
    if (!a.accountId || !a.mask) continue;
    const pk = parkedKey(a.mask, a.name);
    if ((count.get(pk) ?? 0) !== 1) continue;
    for (const key of CARD_PREF_KEYS) {
      const m = next[key];
      if (m && typeof m === "object" && a.accountId in (m as Record<string, unknown>)) {
        const { [a.accountId]: v, ...rest } = m as Record<string, unknown>;
        next[key] = { ...rest, [pk]: v };
        dirty = true;
      }
    }
  }
  if (dirty) await db.update(settingsTable).set({ preferences: next, updatedAt: new Date() }).where(eq(settingsTable.userId, o.owner));
}

/** A card was added: take back what was parked for its last four and name, if anything. */
async function adoptParkedCardPrefs(householdId: string, accountId: string, mask: string | null | undefined, name: string | null | undefined): Promise<void> {
  if (!mask) return;
  const o = await ownerPrefs(db, householdId);
  if (!o) return;
  const pk = parkedKey(mask, name);
  let dirty = false;
  const next: Record<string, unknown> = { ...o.prefs };
  for (const key of CARD_PREF_KEYS) {
    const m = o.prefs[key];
    if (m && typeof m === "object" && pk in (m as Record<string, unknown>) && !(accountId in (m as Record<string, unknown>))) {
      const { [pk]: v, ...rest } = m as Record<string, unknown>;
      next[key] = { ...rest, [accountId]: v };
      dirty = true;
    }
  }
  if (dirty) await db.update(settingsTable).set({ preferences: next, updatedAt: new Date() }).where(eq(settingsTable.userId, o.owner));
}

export async function upsertPlaidAccountFromApi(
  opts: UpsertOpts,
): Promise<PlaidAccountUpsertResult> {
  const { householdId, userId, itemRowId, institutionName, account: a } = opts;
  const claimed = opts.claimedRowIds ?? new Set<string>();

  // Step 0: the same Plaid account_id is the same account, whatever else
  // changed. It is the strongest evidence there is, so it is read first and
  // never routed onto a lookalike.
  const [exact] = await db
    .select({ id: plaidAccountsTable.id, itemId: plaidAccountsTable.itemId })
    .from(plaidAccountsTable)
    .where(eq(plaidAccountsTable.accountId, a.account_id));
  if (opts.insertOnly && exact && exact.itemId !== itemRowId) {
    // Another item lists this account: only an owner-started Sync or Link may move it.
    return { outcome: "skipped", rowId: exact.id, accountId: a.account_id };
  }
  if (exact && !claimed.has(exact.id)) {
    await db
      .update(plaidAccountsTable)
      .set({
        itemId: itemRowId,
        name: a.name ?? null,
        officialName: a.official_name ?? null,
        mask: a.mask ?? null,
        type: a.type ?? null,
        subtype: a.subtype ?? null,
        listedAt: new Date(),
      })
      .where(eq(plaidAccountsTable.id, exact.id));
    claimed.add(exact.id);
    return {
      outcome: exact.itemId === itemRowId ? "updated-same-item" : "updated-cross-item",
      rowId: exact.id,
      accountId: a.account_id,
    };
  }

  // Step 1: look for candidates by mask.
  if (a.mask) {
    const candidates = await db
      .select({
        id: plaidAccountsTable.id,
        accountId: plaidAccountsTable.accountId,
        itemId: plaidAccountsTable.itemId,
        name: plaidAccountsTable.name,
        officialName: plaidAccountsTable.officialName,
        type: plaidAccountsTable.type,
        createdAt: plaidAccountsTable.createdAt,
        institutionName: plaidItemsTable.institutionName,
      })
      .from(plaidAccountsTable)
      .leftJoin(
        plaidItemsTable,
        eq(plaidAccountsTable.itemId, plaidItemsTable.id),
      )
      .where(
        and(
          eq(plaidAccountsTable.householdId, householdId),
          eq(plaidAccountsTable.mask, a.mask),
        ),
      );

    // Not the same account: one an earlier account of this response took, one
    // of another kind (a card is never a checking account), or one whose
    // official name says it is another product. Stable order, so the same
    // inputs always choose the same row.
    const incomingOfficial = normalizeName(a.official_name);
    const eligible = candidates
      .filter((c) => !claimed.has(c.id))
      .filter((c) => !a.type || !c.type || a.type === c.type)
      .filter((c) => {
        const co = normalizeName(c.officialName);
        return !incomingOfficial || !co || incomingOfficial === co || normalizeName(c.name) === normalizeName(a.name ?? a.official_name);
      })
      .sort((x, y) => (x.createdAt?.getTime() ?? 0) - (y.createdAt?.getTime() ?? 0) || (x.id < y.id ? -1 : 1));

    const incomingName = normalizeName(a.name ?? a.official_name);
    let candidatesByName: typeof candidates;
    if (incomingName === "") {
      // Tier 3: nameless incoming — allow every mask match.
      candidatesByName = eligible;
    } else {
      const exactName = eligible.filter(
        (c) => normalizeName(c.name ?? c.officialName) === incomingName,
      );
      if (exactName.length > 0) {
        // Tier 1: prefer exact-name matches.
        candidatesByName = exactName;
      } else {
        // Tier 2: fall back to empty-name legacy rows only.
        candidatesByName = eligible.filter(
          (c) => normalizeName(c.name ?? c.officialName) === "",
        );
      }
    }

    if (opts.insertOnly) {
      // A look-alike already on file (this item or another) is that account: never add its twin here.
      // One exception, on THIS connection only: a single row of this item that fits is the same account under a
      // changed id, and is repaired (id, balance and history follow it). A row on another connection is never moved.
      const sameItemRepair = candidatesByName.filter((c) => c.itemId === itemRowId);
      if (sameItemRepair.length === 1 && !opts.hasLookalikeInResponse) {
        candidatesByName = sameItemRepair;
      } else {
        const twin = eligible[0];
        if (twin) return { outcome: "skipped", rowId: twin.id, accountId: a.account_id };
        candidatesByName = [];
      }
    }
    // Two or more rows that fit and two or more incoming accounts that look the same: no guess.
    if (opts.hasLookalikeInResponse && candidatesByName.length >= 2) candidatesByName = [];

    const targetInstitution = (institutionName ?? "").toLowerCase();
    const sameItem = candidatesByName.find((c) => c.itemId === itemRowId);
    const crossItem = candidatesByName.find(
      (c) =>
        c.itemId !== itemRowId &&
        (c.institutionName ?? "").toLowerCase() === targetInstitution &&
        targetInstitution !== "",
    );
    const existing = sameItem ?? crossItem ?? null;
    if (existing) {
      await db
        .update(plaidAccountsTable)
        .set({
          itemId: itemRowId,
          accountId: a.account_id,
          name: a.name ?? null,
          officialName: a.official_name ?? null,
          type: a.type ?? null,
          subtype: a.subtype ?? null,
          listedAt: new Date(),
        })
        .where(eq(plaidAccountsTable.id, existing.id));
      claimed.add(existing.id);
      // The account keeps its row, its history and its names: what was keyed on its old id follows it.
      await followRotatedAccountId(householdId, existing.accountId, a.account_id);
      return {
        outcome:
          existing.itemId === itemRowId
            ? "updated-same-item"
            : "updated-cross-item",
        rowId: existing.id,
        accountId: a.account_id,
      };
    }
  }

  // Step 2: nothing matched — a new account.
  // An account first stored on a household that already has accounts (a card, or a second bank) never
  // imports anything dated before its link month, on any sync. The household's first accounts, and the
  // first bank account (the main bank), keep their whole history.
  const others = await db
    .select({ id: plaidAccountsTable.id, type: plaidAccountsTable.type })
    .from(plaidAccountsTable)
    .where(and(eq(plaidAccountsTable.householdId, householdId), sql`${plaidAccountsTable.accountId} is not null`));
  const prior = others.filter((o) => !claimed.has(o.id));
  const firstBank = (a.type ?? "") === "depository" && !prior.some((o) => o.type === "depository");
  // The second-bank path is off until the Forecast reads more than one bank: a bank account is stored only as the
  // household's first. Anything else (a savings or checking account at a card issuer, a second bank) is skipped.
  if ((a.type ?? "") === "depository" && !firstBank && !secondBankEnabled()) {
    return { outcome: "skipped", rowId: "", accountId: a.account_id };
  }
  // A row recreated for an account the household's ledger ALREADY holds rows for, stored before this month (the
  // account row was deleted and comes back), is an EXISTING account: no floor, and it counts as one that was there
  // before this feature. Rows stored this month (a first sync whose account list failed) do not make it existing.
  const monthStart = `${householdTodayISO().slice(0, 7)}-01`;
  const [oldRows] = await db
    .select({ id: transactionsTable.id })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.householdId, householdId),
        eq(transactionsTable.plaidAccountId, a.account_id),
        sql`${transactionsTable.createdAt} < ${monthStart}::timestamptz`,
      ),
    )
    .limit(1);
  const existedBefore = !!oldRows;
  const importFloorDate = prior.length > 0 && !firstBank && !existedBefore ? monthStart : null;
  const inserted = await db.transaction(async (tx) => {
  const rows = await tx
    .insert(plaidAccountsTable)
    .values({
      userId,
      householdId,
      itemId: itemRowId,
      accountId: a.account_id,
      name: a.name ?? null,
      officialName: a.official_name ?? null,
      mask: a.mask ?? null,
      type: a.type ?? null,
      subtype: a.subtype ?? null,
      listedAt: new Date(),
      // Every account first seen after this feature is new, whichever path stores it first.
      beforeOwnTransfers: existedBefore,
      monthlyByDefault: !existedBefore && !!opts.addingAccounts && (a.type ?? "") === "credit",
      importFloorDate,
    })
    .onConflictDoUpdate({
      target: plaidAccountsTable.accountId,
      set: {
        itemId: itemRowId,
        name: a.name ?? null,
        officialName: a.official_name ?? null,
        mask: a.mask ?? null,
        type: a.type ?? null,
        subtype: a.subtype ?? null,
        listedAt: new Date(),
      },
    })
    .returning({ id: plaidAccountsTable.id, floor: plaidAccountsTable.importFloorDate });
  // The floor is enforced when the row is CREATED: rows already stored for this Plaid account (a first sync whose
  // account list failed stored them with no floor) dated before the floor go, the way a Plaid `removed` row goes
  // (a row a person worked stays). Rows on or after the floor stay.
  if (importFloorDate && rows[0]?.floor === importFloorDate) {
    await tx.delete(transactionsTable).where(
      and(
        eq(transactionsTable.householdId, householdId),
        eq(transactionsTable.plaidAccountId, a.account_id),
        sql`${transactionsTable.occurredOn} < ${importFloorDate}`,
        sql`${transactionsTable.categoryId} is null`,
        eq(transactionsTable.reviewed, false),
        eq(transactionsTable.worked, false),
        eq(transactionsTable.isTransferUserOverridden, false),
        eq(transactionsTable.occurredOnUserOverridden, false),
        eq(transactionsTable.categoryLockedByUser, false),
        sql`NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = ${transactionsTable.id})`,
      ),
    );
  }
  return rows;
  });
  const rowId = inserted[0]?.id ?? "";
  if (rowId) claimed.add(rowId);
  await adoptParkedCardPrefs(householdId, a.account_id, a.mask, a.name ?? a.official_name);
  return {
    outcome: "inserted",
    rowId,
    accountId: a.account_id,
  };
}

/**
 * ⭐ One Plaid response, upserted as a whole. Accounts that Plaid names by an
 * account_id already on file are settled FIRST, so a lookalike (same mask, same
 * name) arriving earlier in the response can never take their row; then the
 * rest, each row taken at most once. Two accounts in one response are two
 * accounts. Existing accounts keep their rows, ids and history; new ones are added.
 */
export async function upsertPlaidAccountsFromApi(opts: {
  householdId: string;
  userId: string;
  itemRowId: string;
  institutionName: string | null;
  accounts: readonly PlaidApiAccount[];
  onError?: (a: PlaidApiAccount, e: unknown) => void;
  ownerLinking?: boolean;
  addingAccounts?: boolean;
  insertOnly?: boolean;
}): Promise<PlaidAccountUpsertResult[]> {
  const claimed = new Set<string>();
  const out: PlaidAccountUpsertResult[] = [];
  const known = new Set(
    (
      await db
        .select({ accountId: plaidAccountsTable.accountId })
        .from(plaidAccountsTable)
        .where(eq(plaidAccountsTable.householdId, opts.householdId))
    ).map((r) => r.accountId),
  );
  const ordered = [
    ...opts.accounts.filter((a) => known.has(a.account_id)),
    ...opts.accounts.filter((a) => !known.has(a.account_id)),
  ];
  const lookKey = (a: PlaidApiAccount): string =>
    `${a.mask ?? ""}|${normalizeName(a.name ?? a.official_name)}|${a.type ?? ""}`;
  const unknownCount = new Map<string, number>();
  for (const a of opts.accounts) {
    if (known.has(a.account_id) || !a.mask) continue;
    unknownCount.set(lookKey(a), (unknownCount.get(lookKey(a)) ?? 0) + 1);
  }
  for (const a of ordered) {
    try {
      out.push(
        await upsertPlaidAccountFromApi({
          hasLookalikeInResponse: !known.has(a.account_id) && (unknownCount.get(lookKey(a)) ?? 0) >= 2,
          householdId: opts.householdId,
          userId: opts.userId,
          itemRowId: opts.itemRowId,
          institutionName: opts.institutionName,
          account: a,
          claimedRowIds: claimed,
          ownerLinking: opts.ownerLinking,
          addingAccounts: opts.addingAccounts,
          insertOnly: opts.insertOnly,
        }),
      );
    } catch (e) {
      if (opts.onError) opts.onError(a, e);
      else throw e;
    }
  }
  return out;
}

export interface RefreshAccountsResult {
  itemRowId: string;
  upserted: number;
  inserted: number;
  updated: number;
  /** Accounts the refresh deliberately did not store (the second bank is off). */
  skippedAccountIds: string[];
  error: string | null;
}

interface RefreshLogger {
  warn: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
}

/**
 * Refresh the plaid_accounts directory for a single item from Plaid's
 * truth. Idempotent — safe to call on every /plaid/sync click.
 *
 * IMPORTANT: callers must invoke this BEFORE
 * `pruneOrphanPlaidTransactionsForHousehold` so a previously-deleted
 * account row gets recreated and its transactions stop looking like
 * orphans (which the prune would otherwise delete on the next sync).
 *
 * Best-effort: any failure (Plaid error, invalid token, etc.) is logged
 * and swallowed by returning `error`. Callers should NOT fail the whole
 * sync on a refresh failure — transactionsSync can still run for items
 * whose directory is already accurate.
 */
export async function refreshPlaidAccountsForItem(opts: {
  userId: string;
  itemRowId: string;
  logger?: RefreshLogger;
  /** The in-sync (webhook path) refresh: add what this item is missing, move nothing. */
  insertOnly?: boolean;
}): Promise<RefreshAccountsResult> {
  const { userId, itemRowId, logger } = opts;
  const result: RefreshAccountsResult = {
    itemRowId,
    upserted: 0,
    inserted: 0,
    updated: 0,
    skippedAccountIds: [],
    error: null,
  };
  const [item] = await db
    .select({
      id: plaidItemsTable.id,
      accessToken: plaidItemsTable.accessToken,
      householdId: plaidItemsTable.householdId,
      institutionName: plaidItemsTable.institutionName,
      lastSyncErrorCode: plaidItemsTable.lastSyncErrorCode,
    })
    .from(plaidItemsTable)
    .where(eq(plaidItemsTable.id, itemRowId));
  if (!item) {
    result.error = "item not found";
    return result;
  }
  if (!item.householdId) {
    result.error = "item has no householdId";
    return result;
  }
  if (!item.accessToken) {
    result.error = "item has no accessToken";
    return result;
  }
  // Skip items that are already known to be unreachable. They'll
  // re-enter the upsert path on re-link via /plaid/exchange.
  if (item.lastSyncErrorCode === "INVALID_ACCESS_TOKEN") {
    result.error = "INVALID_ACCESS_TOKEN — skipping account refresh";
    return result;
  }

  let acctResp;
  try {
    acctResp = await plaid().accountsGet({ access_token: item.accessToken });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    result.error = `accountsGet failed: ${msg}`;
    logger?.warn?.(
      { err: e, plaidItemRowId: itemRowId },
      "[upsertPlaidAccount] accountsGet failed during refresh — directory may stay stale this cycle",
    );
    return result;
  }

  const results = await upsertPlaidAccountsFromApi({
    householdId: item.householdId,
    userId,
    itemRowId: item.id,
    institutionName: item.institutionName ?? null,
    accounts: acctResp.data.accounts,
    insertOnly: opts.insertOnly,
    onError: (a, e) =>
      logger?.warn?.(
        {
          err: e,
          plaidItemRowId: itemRowId,
          accountId: a.account_id,
          accountName: a.name,
          mask: a.mask,
        },
        "[upsertPlaidAccount] upsert failed for one account — skipping",
      ),
  });
  for (const r of results) {
    if (r.outcome === "skipped" && !r.rowId) { result.skippedAccountIds.push(r.accountId); continue; }
    result.upserted += 1;
    if (r.outcome === "inserted") result.inserted += 1;
    else result.updated += 1;
  }
  return result;
}
