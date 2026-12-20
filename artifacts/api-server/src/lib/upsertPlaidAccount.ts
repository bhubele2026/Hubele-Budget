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
import { and, eq } from "drizzle-orm";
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
  | "noop-no-changes";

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
}

function normalizeName(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().trim();
}

/** A card moved to a new Plaid account_id (a re-link): what is keyed on the old text follows it. */
async function followRotatedAccountId(householdId: string, oldId: string, newId: string): Promise<void> {
  if (!oldId || oldId === newId) return;
  await db
    .update(transactionsTable)
    .set({ plaidAccountId: newId })
    .where(and(eq(transactionsTable.householdId, householdId), eq(transactionsTable.plaidAccountId, oldId)));
  // The owner's per-card names, tiers and billing cadence are keyed by the external id.
  const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
  if (!h) return;
  const [row] = await db.select({ preferences: settingsTable.preferences }).from(settingsTable).where(eq(settingsTable.userId, h.owner));
  const prefs = row?.preferences as Record<string, unknown> | null | undefined;
  if (!prefs) return;
  let dirty = false;
  const next: Record<string, unknown> = { ...prefs };
  for (const key of ["amexCardNames", "amexCardBrands", "amexCardCadence", "amexCardPayoffMode"]) {
    const m = prefs[key];
    if (m && typeof m === "object" && oldId in (m as Record<string, unknown>) && !(newId in (m as Record<string, unknown>))) {
      const { [oldId]: v, ...rest } = m as Record<string, unknown>;
      next[key] = { ...rest, [newId]: v };
      dirty = true;
    }
  }
  if (dirty) {
    await db.update(settingsTable).set({ preferences: next, updatedAt: new Date() }).where(eq(settingsTable.userId, h.owner));
  }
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
  const inserted = await db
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
    .returning({ id: plaidAccountsTable.id });
  const rowId = inserted[0]?.id ?? "";
  if (rowId) claimed.add(rowId);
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
}): Promise<RefreshAccountsResult> {
  const { userId, itemRowId, logger } = opts;
  const result: RefreshAccountsResult = {
    itemRowId,
    upserted: 0,
    inserted: 0,
    updated: 0,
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
    result.upserted += 1;
    if (r.outcome === "inserted") result.inserted += 1;
    else result.updated += 1;
  }
  return result;
}
