// ⭐ (PR-H, owner decisions 7 and 12) THE SERVER LOADER for the household
// money model (`@workspace/avalanche-core`'s `classifyMovement`/
// `everydayPlan`). Reads, ONCE per request and bounded to the caller's range,
// everything a `classifyMovement`-based figure needs — and the context it
// returns IS a `MovementContext`, so `classifyMovement(row, ctx)` takes it as is:
//
//   - the owner's settings row, once: the allowance amounts and
//     `weeklyAllowanceOverrides` — read server-side here for the FIRST time
//     (today only the web's `allowances.tsx` and `command-center.tsx` read
//     overrides, straight off `useSettings()`) — and the Amex per-card
//     preferences, handed to `discoverAmexCards` so it does not read the same
//     row a second time;
//   - the household's categories, once: `classifyOutflow`'s `categoriesById`/
//     `debtCategoryIds` and `effectiveFiling`'s uncategorized ids;
//   - confirmed bill matches for the range (a `forecast_resolutions` row with
//     status `matched`/`partial` whose matched transaction — in THIS household
//     — is dated in it), carried from a pending row to the posted row that
//     replaced it;
//   - superseded-pending pairs for the range, filing included
//     (`findSupersededPendingForRange` — never reimplemented here), or the
//     caller's own already-read pairs;
//   - the tracked checking account's external Plaid id
//     (`resolveLedgerAccounts` — never reimplemented here either);
//   - the Amex per-card billing-cadence map (`amexCardCadence.ts`'s
//     `discoverAmexCards`, shared with `computeWeeklyPayoff` so the two can
//     never disagree on a card's cadence);
//   - (S6) the household's credit-card accounts (`loadCardAccountIds`), so a
//     return on any issuer's card nets its purchase (`classifyRefund`).
//
// ⭐ (PR-B1) ITS FIRST PRODUCTION CALLER is the money position
// (`moneyPosition.ts`: `GET /money/position` and the spine's `position`), which
// classifies the current household week with it. Only those NEW figures read
// it: `spentWeek`/`spentMonth`, Spending and the Budget allowance card still
// compute exactly as before (PR-H's "no figure changes" holds for every one of
// them). See docs/reviews/2026-09-14-household-money-core.md and
// docs/reviews/2026-10-07-prb1-money-position.md.
//
// NOT READ HERE YET (plan section A, scope amended 2026-09-15):
//   - `preferences.everydayHooks` (the weekly/monthly payoff hooks) — PR8r,
//     with its OpenAPI schema and server validation;
//   - `preferences.paycheckItemIds` — PR9, likewise;
//   - the tier-2 match pairs are the CALLER's to supply
//     (`opts.tier2PairedTxnIds`; the money position hands in the forecast
//     ledger's tier-2 off-curve pairs). Omitted, the set is empty.

import { and, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import {
  SUPERSEDE_MAX_DAYS,
  classifyMovement,
  type EvidenceRow,
  type MovementClassification,
  type MovementContext,
} from "@workspace/avalanche-core";
import {
  budgetCategoriesTable,
  db,
  forecastResolutionsTable,
  householdsTable,
  settingsTable,
  transactionsTable,
} from "@workspace/db";
import { resolveLedgerAccounts } from "./bankLedger";
import { countsNowhere, findSupersededPendingForRange, type SupersededPending } from "./supersededPending";
import { carriedPfcEvidence, effectiveFiling, uncategorizedCategoryIds, type FilingContext } from "./pendingFiling";
import { discoverAmexCards, type AmexCardCadence } from "./amexCardCadence";
import { loadCardAccountIds } from "./cardAccounts";
import { addDaysISO } from "./householdClock";
import { patchRows, patchSupersede, type CorrectionOverlay } from "./correctionOverlay";

export interface MoneyContextRange {
  /** ISO date, inclusive. */
  start: string;
  /** ISO date, inclusive. */
  end: string;
}

export interface MoneyContextSettings {
  weeklyAllowanceAmount: string;
  monthlyAllowanceAmount: string;
  unplannedAllowanceAmount: string;
  /** `preferences.weeklyAllowanceOverrides`, as stored: Sunday ISO -> dollar amount. `everydayPlan` validates it. */
  weeklyAllowanceOverrides: Record<string, string | number>;
}

/**
 * The superseded-pending answer the context carries: which rows were replaced,
 * and by what; (F6 round 3) and which are expired holds (they count nowhere).
 */
export type MoneyContextSupersede = Pick<SupersededPending, "replacedIds" | "replacedBy" | "expiredIds">;

export interface MoneyContext extends MovementContext {
  range: MoneyContextRange;
  settings: MoneyContextSettings;
  /**
   * Transaction ids with a CONFIRMED bill match: a `forecast_resolutions` row
   * with status `matched` or `partial` whose `matched_txn_id` is a transaction
   * of this household dated in `range` — plus every posted row the supersede
   * answer pairs with a matched pending row (`confirmedMatchIds`).
   */
  matchedTxnIds: ReadonlySet<string>;
  /** Tier-2 pairs: the caller's `opts.tier2PairedTxnIds`, else none. */
  tier2PairedTxnIds: ReadonlySet<string>;
  /** Superseded-pending pairs for `range`, filing included. */
  supersede: MoneyContextSupersede;
  /** `effectiveFiling`'s uncategorized-category lookup. */
  filingCtx: FilingContext;
  /** The household's tracked checking account, or null with none resolved. */
  checkingAccountExternalId: string | null;
  /** External Amex account id -> billing cadence. */
  amexCardCadence: ReadonlyMap<string, "weekly" | "monthly">;
  /** (S6) External ids of the household's Plaid credit accounts (`loadCardAccountIds`). */
  cardAccountIds: ReadonlySet<string>;
}

export interface LoadMoneyContextOptions {
  /**
   * (review L1) The pending pairs, when the caller already has them — the spine
   * reads them once for both of its windows. They must be the whole-ledger
   * answer for every row in `range`: a `findSupersededPendingForRange` result
   * whose range covers it, or `findSupersededPending`. Omitted, they are read
   * here for `range`.
   */
  supersede?: MoneyContextSupersede;
  /**
   * (PR-B1) Rows a tier-2 pair matches to a bill (`classifyMovement` step 2's
   * second half, honoured only on an unflagged row). The caller reads them from
   * the forecast ledger's `matches`. Omitted = empty.
   */
  tier2PairedTxnIds?: ReadonlySet<string>;
  /**
   * ⭐ (Q2) A proposed fix's dry run: the rows, the pending pairs' filing and
   * the confirmed matches as the fix would leave them (`correctionOverlay.ts`).
   * Never set outside a dry run.
   */
  overlay?: CorrectionOverlay | null;
  /**
   * ⭐ (Stage 9, category only) Read nothing the retired tags and plans own: the
   * context's allowance amounts and weekly overrides stay empty (never read from
   * `settings`), the rows' tag columns are never selected (`loadMovementRows`),
   * and the window classifies with `classifyMovement({ tagFree: true })`.
   */
  tagFree?: boolean;
}

/** One confirmed match: the matched transaction and its own date. */
export interface ConfirmedMatchRow {
  txnId: string;
  occurredOn: string;
}

/**
 * Confirmed bill matches whose matched transaction belongs to this household
 * and is dated from `SUPERSEDE_MAX_DAYS` before `range.start` through
 * `range.end`, by the MATCHED TRANSACTION's own date — not the bill's
 * `occurrence_date`, so a resolution survives a reschedule without the row
 * silently falling outside the window `classifyMovement` is asked about it in.
 *
 * The extra days before the range are the pending rows a posted row in the
 * range can have replaced (it is dated 0-7 days after them) — see
 * `confirmedMatchIds`.
 */
export async function loadConfirmedMatchRows(
  householdId: string,
  range: MoneyContextRange,
  overlay?: CorrectionOverlay | null,
): Promise<ConfirmedMatchRow[]> {
  const reachStart = addDaysISO(range.start, -SUPERSEDE_MAX_DAYS);
  const rows = await db
    .select({
      txnId: transactionsTable.id,
      occurredOn: transactionsTable.occurredOn,
      resolutionId: forecastResolutionsTable.id,
    })
    .from(forecastResolutionsTable)
    .innerJoin(
      transactionsTable,
      eq(transactionsTable.id, forecastResolutionsTable.matchedTxnId),
    )
    .where(
      and(
        eq(forecastResolutionsTable.householdId, householdId),
        // (review L2) The matched transaction must be this household's too: a
        // resolution can never make another household's row read as matched.
        eq(transactionsTable.householdId, householdId),
        inArray(forecastResolutionsTable.status, ["matched", "partial"]),
        gte(transactionsTable.occurredOn, reachStart),
        lte(transactionsTable.occurredOn, range.end),
      ),
    );
  // (Q2) A dry run: without the resolutions the fix deletes, with the ones it adds.
  const kept = overlay ? rows.filter((r) => !overlay.removedResolutionIds.has(r.resolutionId)) : rows;
  const out: ConfirmedMatchRow[] = kept.map((r) => ({ txnId: r.txnId, occurredOn: r.occurredOn }));
  for (const m of overlay?.addMatched ?? []) {
    if (m.occurredOn >= reachStart && m.occurredOn <= range.end) out.push({ txnId: m.txnId, occurredOn: m.occurredOn });
  }
  return out;
}

/**
 * ⭐ (review M2) The confirmed-match ids for `range`: every matched
 * transaction dated in it, PLUS each posted row whose replaced pending row
 * carries a confirmed match. A match confirmed while the charge was pending
 * belongs to the charge, and the posted row is what counts once it posts
 * (the pending row counts nowhere) — without the carry, a pending $40 matched
 * to a bill posts at $48 and the posted row reads as unmatched.
 *
 * `rows` must reach `SUPERSEDE_MAX_DAYS` before `range.start`
 * (`loadConfirmedMatchRows`), which covers every pending row a posted row in
 * the range can have replaced. A pre-read supersede answer covering a wider
 * span may also carry a match onto a posted row outside `range`; that row is
 * never classified for this range, so it changes nothing.
 */
export function confirmedMatchIds(
  rows: readonly ConfirmedMatchRow[],
  range: MoneyContextRange,
  supersede: Pick<SupersededPending, "replacedBy">,
): Set<string> {
  const matchedAnywhere = new Set(rows.map((r) => r.txnId));
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.occurredOn >= range.start && r.occurredOn <= range.end) ids.add(r.txnId);
  }
  for (const [postedId, pending] of supersede.replacedBy) {
    if (matchedAnywhere.has(pending.id)) ids.add(postedId);
  }
  return ids;
}

/** `confirmedMatchIds` over a fresh read — for a caller that has the pairs but not the rest of the context. */
export async function loadConfirmedBillMatches(
  householdId: string,
  range: MoneyContextRange,
  supersede: Pick<SupersededPending, "replacedBy">,
): Promise<Set<string>> {
  return confirmedMatchIds(await loadConfirmedMatchRows(householdId, range), range, supersede);
}

function cadenceMapFrom(cards: AmexCardCadence): Map<string, "weekly" | "monthly"> {
  const out = new Map<string, "weekly" | "monthly">();
  for (const c of cards.cardRows) {
    if (c.accountId) out.set(c.accountId, cards.cadenceFor(c.accountId));
  }
  return out;
}

/**
 * ⭐ THE ONE MONEY-CONTEXT READ. Every query here is bounded to `range` except
 * the household's standing settings, categories and Amex card roster, which
 * are not date-scoped data. Each table is read once.
 */
export async function loadMoneyContext(
  householdId: string,
  range: MoneyContextRange,
  opts: LoadMoneyContextOptions = {},
): Promise<MoneyContext> {
  const [household] = await db
    .select({ ownerUserId: householdsTable.ownerUserId })
    .from(householdsTable)
    .where(eq(householdsTable.id, householdId));
  const ownerUserId = household?.ownerUserId ?? null;

  // (review L1) The owner's settings row, read ONCE: its amounts and overrides
  // below, its Amex preferences handed to `discoverAmexCards`. `.then` attaches
  // that consumer inside the Promise.all, so a failed read rejects it instead
  // of surfacing as an unhandled rejection.
  const settingsRead = ownerUserId
    ? db
        .select({
          weekly: opts.tagFree ? sql<string>`'0'` : settingsTable.weeklyAllowanceAmount,
          monthly: opts.tagFree ? sql<string>`'0'` : settingsTable.monthlyAllowanceAmount,
          unplanned: opts.tagFree ? sql<string>`'0'` : settingsTable.unplannedAllowanceAmount,
          preferences: settingsTable.preferences,
        })
        .from(settingsTable)
        .where(eq(settingsTable.userId, ownerUserId))
    : Promise.resolve([]);

  const [settingsRow, matchRows, supersedeRead, ledgerAccounts, cardCadence, cats, cardAccountIds] =
    await Promise.all([
      settingsRead,
      loadConfirmedMatchRows(householdId, range, opts.overlay),
      opts.supersede
        ? Promise.resolve(opts.supersede)
        : findSupersededPendingForRange(householdId, range.start, range.end),
      ownerUserId
        ? resolveLedgerAccounts(householdId, ownerUserId, undefined)
        : Promise.resolve(null),
      settingsRead.then((rows) =>
        discoverAmexCards(householdId, ownerUserId ?? undefined, {
          preferences: rows[0]?.preferences ?? null,
        }),
      ),
      // (review L1) Everything the context needs from categories, in one read.
      db
        .select({
          id: budgetCategoriesTable.id,
          name: budgetCategoriesTable.name,
          debtId: budgetCategoriesTable.debtId,
          kind: budgetCategoriesTable.kind,
        })
        .from(budgetCategoriesTable)
        .where(eq(budgetCategoriesTable.householdId, householdId)),
      loadCardAccountIds(householdId),
    ]);

  // (Q2) A dry run reads the pending rows' filing as the fix would leave it.
  const supersede = patchSupersede(supersedeRead, opts.overlay);
  const s = settingsRow[0];
  const prefs = (s?.preferences as Record<string, unknown> | null | undefined) ?? {};
  const weeklyAllowanceOverrides = opts.tagFree
    ? {}
    : ((prefs.weeklyAllowanceOverrides as Record<string, string | number>) ?? {});

  // The same shape `buildSpendingFacts` builds for `classifyOutflow`.
  const categoriesById = new Map<string, { name: string; debtId: string | null; kind: string }>();
  const debtCategoryIds = new Set<string>();
  for (const c of cats) {
    categoriesById.set(c.id, { name: c.name, debtId: c.debtId, kind: c.kind });
    if (c.debtId) debtCategoryIds.add(c.id);
  }

  return {
    range,
    settings: {
      weeklyAllowanceAmount: s?.weekly ?? "0",
      monthlyAllowanceAmount: s?.monthly ?? "0",
      unplannedAllowanceAmount: s?.unplanned ?? "0",
      weeklyAllowanceOverrides,
    },
    categoriesById,
    debtCategoryIds,
    matchedTxnIds: confirmedMatchIds(matchRows, range, supersede),
    tier2PairedTxnIds: opts.tier2PairedTxnIds ?? new Set<string>(),
    supersede,
    filingCtx: { uncategorizedIds: uncategorizedCategoryIds(cats) },
    checkingAccountExternalId: ledgerAccounts?.accountExternalId ?? null,
    amexCardCadence: cadenceMapFrom(cardCadence),
    cardAccountIds,
  };
}

/**
 * (S3) A row as `loadMovementRows` reads it: what `classifyMovement` needs,
 * plus `pending`, which a screen shows beside the row (it decides nothing here:
 * a replaced pending row is already left out).
 * (F2) It is also an `EvidenceRow`: Plaid's primary category, and — for a
 * posted row with no Plaid category of its own — the replaced pending row's
 * (`carriedPfc`, `carriedPfcEvidence`). `classifyMovement` reads neither.
 */
export interface MovementRowRead extends EvidenceRow {
  pending: boolean;
}

/** (F2) `loadMovementRows`' options. */
export interface LoadMovementRowsOptions {
  /** An extra SQL filter on `transactions` (the proposals read only rows that can carry evidence). */
  where?: SQL;
  /** (Q2) A proposed fix's dry run: each row as the fix would leave it. */
  overlay?: CorrectionOverlay | null;
  /** ⭐ (Stage 9) Never select the tag columns: every row reads as untagged. */
  tagFree?: boolean;
}

/**
 * (PR-B1; moved from the PR-H test helper `__tests__/_helpers/classifierSpend.ts`,
 * unchanged) The range's rows as `classifyMovement` must see them, prepared
 * exactly as `buildSpendingFacts` prepares its own: every row of the household
 * dated in `[start, end]`, replaced pending rows (F6 round 3: and expired
 * holds, with their reversals) left out, each posted row in
 * effective-filing form (the filing its replaced pending row carried, where the
 * posted row has none of its own).
 */
export async function loadMovementRows(
  householdId: string,
  start: string,
  end: string,
  money: Pick<MoneyContext, "supersede" | "filingCtx">,
  opts: LoadMovementRowsOptions = {},
): Promise<MovementRowRead[]> {
  const txns = await db
    .select({
      id: transactionsTable.id,
      occurredOn: transactionsTable.occurredOn,
      description: transactionsTable.description,
      amount: transactionsTable.amount,
      categoryId: transactionsTable.categoryId,
      isTransfer: transactionsTable.isTransfer,
      source: transactionsTable.source,
      reimbursable: opts.tagFree ? sql<boolean>`false` : transactionsTable.reimbursable,
      debtId: transactionsTable.debtId,
      isExternalCardPayment: transactionsTable.isExternalCardPayment,
      pfcPrimary: transactionsTable.pfcPrimary,
      pfcDetailed: transactionsTable.pfcDetailed,
      weeklyAllowance: opts.tagFree ? sql<boolean>`false` : transactionsTable.weeklyAllowance,
      monthlyAllowance: opts.tagFree ? sql<boolean>`false` : transactionsTable.monthlyAllowance,
      unplannedAllowance: opts.tagFree ? sql<boolean>`false` : transactionsTable.unplannedAllowance,
      weeklyBucket: opts.tagFree ? sql<string | null>`null` : transactionsTable.weeklyBucket,
      isTransferUserOverridden: transactionsTable.isTransferUserOverridden,
      plaidAccountId: transactionsTable.plaidAccountId,
      pending: transactionsTable.pending,
    })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.householdId, householdId),
        gte(transactionsTable.occurredOn, start),
        lte(transactionsTable.occurredOn, end),
        opts.where,
      ),
    );
  const rows: MovementRowRead[] = [];
  for (const row of patchRows(txns, opts.overlay)) {
    // A replaced pending row, and (F6 round 3) an expired hold or its reversal, count nowhere.
    if (countsNowhere(money.supersede, row.id)) continue;
    const replaced = money.supersede.replacedBy.get(row.id);
    const filed = effectiveFiling(row, replaced, money.filingCtx);
    rows.push({ ...filed, carriedPfc: carriedPfcEvidence(row, replaced) });
  }
  return rows;
}

/** (S3) One row of a window and how `classifyMovement` placed it (with its rule). */
export interface ClassifiedMovement {
  row: MovementRowRead;
  m: MovementClassification;
}

/**
 * ⭐ (S3) ONE WINDOW OF CLASSIFIED ROWS — the read every allowance figure sits
 * on: `loadMoneyContext` for the range, `loadMovementRows` for its rows, and
 * `classifyMovement` (with `explain`, so each row says which rule placed it —
 * the coverage is the same either way). The money position's week
 * (`loadPositionInputs`), the Monthly Spend hook (`loadHookPayoffs`) and the
 * period breakdown all read through this one function, so a figure and the
 * rows behind it can never come from two different reads.
 */
export async function loadAllowanceWindow(
  householdId: string,
  range: MoneyContextRange,
  opts: LoadMoneyContextOptions = {},
): Promise<{ money: MoneyContext; movement: ClassifiedMovement[] }> {
  const money = await loadMoneyContext(householdId, range, opts);
  const rows = await loadMovementRows(householdId, range.start, range.end, money, { overlay: opts.overlay, tagFree: opts.tagFree });
  return { money, movement: rows.map((row) => ({ row, m: classifyMovement(row, money, { explain: true, tagFree: opts.tagFree }) })) };
}
