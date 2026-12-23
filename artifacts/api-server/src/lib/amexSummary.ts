// ⭐ (S5) "SAME WITH AMEX" — THE SERVER SIDE of `GET /amex/summary`.
//
// The owner: "I want to review banking and immediately see what wasn't in the
// plan. Same with Amex." One card (or every Amex card), one period. Nothing is
// computed here that another function already computes; this module reads and
// hands over:
//
//   owed           `resolveAmexAnchor` — GET /amex/anchor's own answer (per
//                  card with `?accountId=`, the combined anchor for "all"), and
//                  a debt-linked card's latest statement (`loadLatestStatements`).
//                  Unknown is null, never 0. ⭐ (Task 6, matrix) Beside it,
//                  `tracked`: the linked debt's balance as the DEBT PLAN counts
//                  it (`debts.balance` net of pending tagged payments —
//                  `withPendingPayments` + `effectiveDebtBalance`, GET /debts's
//                  own figure) and where it came from. Two measures: the card's
//                  own figure, and the debt row a typed (`manual`) balance
//                  keeps, which no Sync overwrites.
//   purchases …    every row on the card(s) dated in the period, once
//                  (a pending row its posted row replaced is out —
//                  `findSupersededPendingForRange` over the period, the
//                  payoff's own read, P2), each put
//                  in ONE bucket by `classifyCardCredit` with `CARD_OWED` — the
//                  very rule `computeWeeklyPayoff` bills with. So for a card's
//                  billing window, purchases − refunds IS its `weekCharges`
//                  (before the payoff's zero floor). "Not mine" rows
//                  (`preferences.amexExcludedTxnIds`) are their own bucket, as
//                  the payoff leaves them out.
//   planLink       a debt-linked card: its debt (minimum, place in the avalanche
//                  order). A card the everyday hook pays: the hook's payoff for
//                  the period that holds `to`, straight from the ledger's
//                  `hookPayoffs` (what `hookReserves` serves). Else none. A
//                  household allowance is never one card's plan.
//
// ⚠️ READ-ONLY. No write, no Plaid call, no AI.

import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { db, debtsTable, plaidAccountsTable, plaidItemsTable, settingsTable, transactionsTable } from "@workspace/db";
import { withPendingPayments } from "./debtPending";
import { loadLinkedCards } from "./linkedCardBalance";
import {
  HOUSEHOLD_TZ,
  addDaysISO,
  amexCardLabel,
  classifyCardCredit,
  creditAmount,
  effectiveDebtBalance,
  readEverydayHooks,
  spendAmount,
  type HookCadence,
} from "@workspace/avalanche-core";
import { resolveAmexAnchor, type AmexAnchorAnswer } from "./amexAnchorRead";
import { discoverAmexCards, type AmexBrand, type AmexCardRow } from "./amexCardCadence";
import { avalancheRankOf } from "./avalancheSim";
import { loadCardPayoffModes, type CardPayoffMode, type PaidAs, type DefaultMode, type PayDown, type PayoffModeReason, type PayoffModeSource } from "./cardPayoffMode";
import { isCalendarDay } from "./bankLedger";
import { computeCashSignalDetailed } from "./cashSignal";
import { loadLatestStatements } from "./debtLedger";
import { householdTodayISO } from "./householdClock";
import { loadMoneyContext } from "./moneyContext";
import { withSplitCategoryIds } from "./categorizer/splits";
import { POSITION_HORIZON_DAYS, tier2PairedTxnIdsOf } from "./moneyPosition";
import { TRACKING_START } from "./spendingFacts";
import { findSupersededPendingForRange, notCountedIdsOf } from "./supersededPending";

/** A row on a card, as this summary reads it: the spending rule's fields, identity and `pending`. */
export interface CardTxn {
  id: string;
  plaidAccountId: string | null;
  occurredOn: string;
  amount: string;
  source: string;
  isTransfer: boolean;
  categoryId: string | null;
  description: string;
  debtId: string | null;
  isExternalCardPayment: boolean;
  pfcDetailed: string | null;
  pfcPrimary?: string | null;
  /** The split parts' categories (when the splits add up), for rule 9b; set by the read. */
  splitCategoryIds?: string[] | null;
  pending: boolean;
}

/** A refused request: the route answers `status` with `{ error: code }`. */
export class AmexSummaryError extends Error {
  constructor(
    readonly status: 400 | 404,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface AmexSummaryQuery {
  /** External Plaid `account_id` of one Amex card, or "all". */
  accountId: string;
  from: string;
  to: string;
}

/** The longest period one request may read (as GET /banking/review). */
export const AMEX_SUMMARY_MAX_DAYS = 366;

const money = (cents: number): string => (cents / 100).toFixed(2);
const toCents = (dollars: number): number => Math.round(dollars * 100);
const centsOf = (v: string | number | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

interface Tally {
  cents: number;
  count: number;
}
const tally = (): Tally => ({ cents: 0, count: 0 });
const add = (t: Tally, cents: number): void => {
  t.cents += cents;
  t.count += 1;
};
const amountCount = (t: Tally) => ({ amount: money(t.cents), count: t.count });

/** One card in scope, as the response names it. */
interface CardView {
  accountId: string;
  name: string;
  mask: string | null;
  institution: string | null;
  brand: AmexBrand;
  cadence: "weekly" | "monthly";
  debtLinked: boolean;
  debtId: string | null;
  /** That card's own current balance (`resolveAmexAnchor` per card); null = unknown. */
  owed: string | null;
  /**
   * (F1) How the card is paid (`cardPayoffMode.ts`): `mode` null = not chosen
   * yet (billed by the hook like in_full meanwhile); `source` says whether the
   * owner chose it or it is the default from the card's debt row.
   */
  payoffMode: { mode: CardPayoffMode | null; source: PayoffModeSource; reason: PayoffModeReason };
  /** (Q1) The one definition every screen words (`paidAsOf`); null only for a card the payoff roster does not know. */
  paidAs: PaidAs | null;
  /** (Q6b) Whether "Paying down" can take effect (the server's own rule) and why not. */
  payDown: PayDown;
  /** (Q6b r3) What "Use the default" would resolve to (mode null = it cannot tell either). */
  defaultMode: DefaultMode;
}

/**
 * The plan a card answers to, flat (one shape, `kind` says which fields mean
 * something): the everyday hook that pays it (`payoff`, `payoffDate`,
 * `basis`), its debt on the payoff plan (`debtId`, `name`, `minimum`,
 * `avalancheRank`, `status`), or none.
 */
interface PlanLinkView {
  kind: "weekly_hook" | "monthly_hook" | "debt" | "none";
  payoff: string | null;
  payoffDate: string | null;
  basis: "plan" | "stored_amount" | null;
  debtId: string | null;
  name: string | null;
  minimum: string | null;
  avalancheRank: number | null;
  status: string | null;
}

const NO_PLAN_LINK: PlanLinkView = {
  kind: "none",
  payoff: null,
  payoffDate: null,
  basis: null,
  debtId: null,
  name: null,
  minimum: null,
  avalancheRank: null,
  status: null,
};

function checkPeriod(from: string, to: string, todayISO: string): { from: string; limitations: string[] } {
  if (!isCalendarDay(from) || !isCalendarDay(to)) throw new AmexSummaryError(400, "invalid_date");
  if (from > to) throw new AmexSummaryError(400, "from_after_to");
  if (from > todayISO) throw new AmexSummaryError(400, "from_in_future");
  if (to < TRACKING_START) throw new AmexSummaryError(400, "before_tracking_start");
  if (to > addDaysISO(from, AMEX_SUMMARY_MAX_DAYS - 1)) throw new AmexSummaryError(400, "range_too_long");
  // Tracking began on TRACKING_START: the period is clamped there, and says so.
  if (from < TRACKING_START) return { from: TRACKING_START, limitations: [`tracking_start:${TRACKING_START}`] };
  return { from, limitations: [] };
}

/** Which card(s), which period: the cards in scope for a request, as both endpoints read them. */
export interface CardScope {
  from: string;
  to: string;
  period: { from: string; limitations: string[] };
  prefs: Record<string, unknown>;
  roster: Awaited<ReturnType<typeof discoverAmexCards>>;
  scopeRows: AmexCardRow[];
  scopeIds: string[];
  inScope: Set<string>;
}

/**
 * The period's check and the cards in scope — ONE place, read by
 * `GET /amex/summary` and `GET /amex/summary/rows` alike.
 */
export async function resolveCardScope(householdId: string, ownerUserId: string, q: AmexSummaryQuery): Promise<CardScope> {
  const todayISO = householdTodayISO();
  const period = checkPeriod(q.from, q.to, todayISO);
  const from = period.from;
  const to = q.to;

  // ── The cards. The owner's settings row once: names, tiers, cadence, "not mine", the hooks.
  const [settingsRow] = await db
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, ownerUserId));
  const prefs = (settingsRow?.preferences as Record<string, unknown> | null | undefined) ?? {};
  const roster = await discoverAmexCards(householdId, ownerUserId, { preferences: prefs });
  let scopeRows: AmexCardRow[];
  if (q.accountId === "all") {
    // The payoff's order (Blue, then Platinum), then the account id: stable whatever the read.
    const rank = (c: AmexCardRow) => (roster.brandByAccountId.get(c.accountId) === "blue" ? 0 : 1);
    scopeRows = [...roster.cardRows].sort((a, b) => rank(a) - rank(b) || a.accountId.localeCompare(b.accountId));
  } else {
    const one = roster.cardRows.find((c) => c.accountId === q.accountId);
    if (!one) throw new AmexSummaryError(404, "card_not_found");
    scopeRows = [one];
  }
  const scopeIds = scopeRows.map((c) => c.accountId);
  return { from, to, period, prefs, roster, scopeRows, scopeIds, inScope: new Set(scopeIds) };
}

/** The one bucket a card row falls in. `not_mine` is the owner's "not mine" mark (the payoff leaves it out). */
export type CardBucket = "purchase" | "other_charge" | "refund" | "payment" | "other_credit" | "not_mine";

/** A counted row, its bucket, and its amount in cents as that bucket counts it (a "not mine" row: charges less credits). */
export interface ClassifiedCardRow {
  txn: CardTxn;
  bucket: CardBucket;
  cents: number;
}

/**
 * ⭐ THE ONE CLASSIFICATION PASS. Every row on the card(s) in the period, once,
 * in ONE bucket — `GET /amex/summary` tallies this list and `GET
 * /amex/summary/rows` lists it, so a figure and the rows behind it cannot
 * disagree. Nothing else decides what a purchase, refund or payment is.
 *
 * Out of the list: a row not on a card in scope; (PR7b) a pending charge its
 * posted row replaced (the same charge, counted once on the posted row);
 * ⭐ (F6 round 3) an expired hold or its reversal (`notCountedIdsOf`). Marked
 * "not mine" is its own bucket, as the payoff leaves it out.
 */
export function classifyCardRows(
  txns: readonly CardTxn[],
  inScope: ReadonlySet<string>,
  replacedPendingIds: ReadonlySet<string>,
  excludedTxnIds: ReadonlySet<string>,
  ctx: Parameters<typeof classifyCardCredit>[1],
): ClassifiedCardRow[] {
  const out: ClassifiedCardRow[] = [];
  for (const t of txns) {
    if (!t.plaidAccountId || !inScope.has(t.plaidAccountId)) continue;
    if (replacedPendingIds.has(t.id)) continue;
    if (excludedTxnIds.has(t.id)) {
      out.push({ txn: t, bucket: "not_mine", cents: toCents(spendAmount(t)) - toCents(creditAmount(t)) });
      continue;
    }
    const kind = classifyCardCredit(t, ctx);
    if (kind === "purchase" || kind === "other_charge") out.push({ txn: t, bucket: kind, cents: toCents(spendAmount(t)) });
    else if (kind === "refund" || kind === "payment" || kind === "other_credit") out.push({ txn: t, bucket: kind, cents: toCents(creditAmount(t)) });
  }
  return out;
}

/** The period's rows on the card(s), read (bounded to the scope and the period) and put through `classifyCardRows`. */
export async function readClassifiedCardRows(
  householdId: string,
  ownerUserId: string,
  scope: CardScope,
): Promise<{ classified: ClassifiedCardRow[]; cash: Awaited<ReturnType<typeof computeCashSignalDetailed>> }> {
  const { scopeIds, from, to } = scope;
  const cashRead = computeCashSignalDetailed(householdId, ownerUserId, { horizonDays: POSITION_HORIZON_DAYS });
  const [txnsRead, replacedPendingIds, cash] = await Promise.all([
    // The period's rows on the card(s) — keyed on the external account id, as the payoff reads them.
    scopeIds.length > 0
      ? db
          .select({
            id: transactionsTable.id,
            plaidAccountId: transactionsTable.plaidAccountId,
            occurredOn: transactionsTable.occurredOn,
            amount: transactionsTable.amount,
            source: transactionsTable.source,
            isTransfer: transactionsTable.isTransfer,
            categoryId: transactionsTable.categoryId,
            description: transactionsTable.description,
            debtId: transactionsTable.debtId,
            isExternalCardPayment: transactionsTable.isExternalCardPayment,
            pfcDetailed: transactionsTable.pfcDetailed,
            pfcPrimary: transactionsTable.pfcPrimary,
            pending: transactionsTable.pending,
          })
          .from(transactionsTable)
          .where(
            and(
              eq(transactionsTable.householdId, householdId),
              inArray(transactionsTable.plaidAccountId, scopeIds),
              gte(transactionsTable.occurredOn, from),
              lte(transactionsTable.occurredOn, to),
            ),
          )
      : Promise.resolve([] as CardTxn[]),
    // ⭐ (P2) The whole-ledger answer for the period's rows — every row read
    // above is dated in [from, to] — without reading the whole ledger
    // (`findSupersededPendingForRange`, exact for every row in its range).
    scopeIds.length > 0
      ? findSupersededPendingForRange(householdId, from, to).then(notCountedIdsOf)
      : Promise.resolve(new Set<string>()),
    cashRead,
  ]);
  // (2026-12-19) Each row with its split parts' categories, for rule 9b's "filed on a spending line".
  const txns = await withSplitCategoryIds(householdId, txnsRead as CardTxn[], { from, to });
  // The spending rule's context for the period, with the same ledger's tier-2 pairs (this request's one cash signal).
  const ctx = await loadMoneyContext(householdId, { start: from, end: to }, { tier2PairedTxnIds: tier2PairedTxnIdsOf(cash.ledger) });
  return { classified: classifyCardRows(txns, scope.inScope, replacedPendingIds, scope.roster.excludedTxnIds, ctx), cash };
}

/**
 * ⭐ `GET /amex/summary`. See the file header and the AmexSummary schema.
 */
/**
 * (Small truths T4-2) The date beside the Owed figure is the figure's own. A debt-linked card's figure is the bank's
 * reading less the payments netted after it, so it moved on the day of the newest payment netted: the later of the
 * reading's instant and that day (as noon in the household's day, which reads as the same calendar day).
 */
export function owedFigureAsOf(readingAsOf: string, nettedDays: ReadonlyArray<string | null | undefined>): string {
  let best = readingAsOf;
  for (const d of nettedDays) {
    if (!d) continue;
    const at = `${d}T18:00:00.000Z`;
    if (at > best) best = at;
  }
  return best;
}

export async function buildAmexSummary(householdId: string, ownerUserId: string, q: AmexSummaryQuery) {
  const scope = await resolveCardScope(householdId, ownerUserId, q);
  const { from, to, period, prefs, roster, scopeRows, scopeIds } = scope;
  // (F1) How each card is paid — the hooks' own answer.
  const modeById = new Map((await loadCardPayoffModes(householdId, ownerUserId, { preferences: prefs, roster })).map((m) => [m.accountId, m] as const));

  // ── Reads that do not depend on each other.
  const [institutions, debts, { classified, cash }] = await Promise.all([
    scopeRows.length > 0
      ? db
          .select({ id: plaidAccountsTable.id, institution: plaidItemsTable.institutionName })
          .from(plaidAccountsTable)
          .leftJoin(plaidItemsTable, eq(plaidItemsTable.id, plaidAccountsTable.itemId))
          .where(
            and(
              eq(plaidAccountsTable.householdId, householdId),
              inArray(
                plaidAccountsTable.id,
                scopeRows.map((c) => c.internalId),
              ),
            ),
          )
      : Promise.resolve([] as Array<{ id: string; institution: string | null }>),
    db
      .select({
        id: debtsTable.id,
        name: debtsTable.name,
        status: debtsTable.status,
        balance: debtsTable.balance,
        apr: debtsTable.apr,
        minPayment: debtsTable.minPayment,
        payFirst: debtsTable.payFirst,
        plaidAccountId: debtsTable.plaidAccountId,
      })
      .from(debtsTable)
      .where(eq(debtsTable.householdId, householdId)),
    // ⭐ The ONE classification pass (`classifyCardRows`), shared with GET /amex/summary/rows.
    readClassifiedCardRows(householdId, ownerUserId, scope),
  ]);

  // ── Card identity (and each card's own balance).
  const institutionOf = new Map(institutions.map((r) => [r.id, r.institution ?? null]));
  // A card is debt-linked when a debt row points at its account — `computeWeeklyPayoff`'s own test.
  const debtByInternal = new Map(debts.filter((d) => d.plaidAccountId).map((d) => [d.plaidAccountId!, d]));
  // ⭐ (F1 item 4) One balance for a bank-linked card: the bank's figure less the payments recorded
  // in H2 that the card has not posted yet (`lib/linkedCardBalance.ts`) — the figure GET /debts serves.
  const linkedCards = await loadLinkedCards(householdId, debts);
  const unpostedOf = (internalId: string): number => {
    const d = debtByInternal.get(internalId);
    return d ? (linkedCards.get(d.id)?.unposted.total ?? 0) : 0;
  };
  // ⭐ (F1 review fix 3) ONE CODE PATH: a debt-linked card's figure is the one GET /debts serves (`withPendingPayments`
  // + `effectiveDebtBalance`: bank figure, less card payment rows after the liability's day, less unposted claims).
  const nettedDebts = new Map(
    (
      await withPendingPayments(
        householdId,
        await db.select().from(debtsTable).where(and(eq(debtsTable.householdId, householdId), isNotNull(debtsTable.plaidAccountId))),
      )
    ).map((d) => [d.id, d] as const),
  );
  const debtOwedOf = (internalId: string): number | null => {
    const d = debtByInternal.get(internalId);
    if (!d || !linkedCards.has(d.id)) return null;
    const n = nettedDebts.get(d.id);
    return n ? Math.round(effectiveDebtBalance(n) * 100) / 100 : null;
  };
  /** The newest day of the payments the card's netted figure holds beyond the bank's reading (null: it is the reading itself). */
  const figureMovedOn = (internalId: string): string | null => {
    const d = debtByInternal.get(internalId);
    return d && linkedCards.has(d.id) ? (nettedDebts.get(d.id)?.pendingLatestOn ?? null) : null;
  };
  const netOfUnposted = (a: AmexAnchorAnswer, internalIds: readonly string[]): number | null => {
    if (a.amexEndingBalance == null) return null;
    if (a.source !== "plaid") return a.amexEndingBalance;
    // One debt-linked card: the /debts figure.
    if (internalIds.length === 1 && debtOwedOf(internalIds[0]!) != null) return debtOwedOf(internalIds[0]!);
    return Math.max(0, Math.round((a.amexEndingBalance - internalIds.reduce((s, id) => s + unpostedOf(id), 0)) * 100) / 100);
  };
  const brands = (prefs.amexCardBrands as Record<string, string> | undefined) ?? null;
  const anchors = new Map<string, AmexAnchorAnswer>();
  const cards: CardView[] = await Promise.all(
    scopeRows.map(async (c) => {
      const debt = debtByInternal.get(c.internalId) ?? null;
      const brand = roster.brandByAccountId.get(c.accountId) ?? "silver";
      const own = await resolveAmexAnchor(householdId, ownerUserId, c.accountId);
      anchors.set(c.accountId, own);
      return {
        accountId: c.accountId,
        name: amexCardLabel({ accountId: c.accountId, serverBrand: brand, plaidName: c.name, names: roster.nameMap, brands }),
        mask: c.mask ?? null,
        institution: institutionOf.get(c.internalId) ?? null,
        brand,
        cadence: roster.cadenceFor(c.accountId),
        debtLinked: debt != null,
        debtId: debt?.id ?? null,
        owed: netOfUnposted(own, [c.internalId]) == null ? null : money(toCents(netOfUnposted(own, [c.internalId])!)),
        payoffMode: (() => {
          const m = modeById.get(c.accountId);
          return m ? { mode: m.mode, source: m.source, reason: m.reason } : { mode: null, source: "default" as const, reason: "debt_terms_missing" as const };
        })(),
        paidAs: modeById.get(c.accountId)?.paidAs ?? null,
        payDown: modeById.get(c.accountId)?.payDown ?? { available: false, reason: debt ? ("debt_terms_missing" as const) : ("no_debt" as const) },
        defaultMode: modeById.get(c.accountId)?.defaultMode ?? { mode: null, reason: "debt_terms_missing" as const },
      };
    }),
  );

  // ── Owed: the anchor's own answer. A card's is its own; "all" is the combined anchor.
  const one = q.accountId === "all" ? null : cards[0]!;
  const anchor = one ? anchors.get(one.accountId)! : await resolveAmexAnchor(householdId, ownerUserId, null);
  const statements = one?.debtId ? await loadLatestStatements(householdId, [one.debtId]) : null;
  // ⭐ (Task 6, matrix) The debt plan's own figure for this card, beside the card's (see the header).
  let tracked: { debtId: string; name: string; balance: string; source: "plaid" | "manual"; asOf: string | null } | null = null;
  if (one?.debtId) {
    const [row] = await db.select().from(debtsTable).where(and(eq(debtsTable.id, one.debtId), eq(debtsTable.householdId, householdId)));
    if (row && row.status === "active") {
      const [netted] = await withPendingPayments(householdId, [row]);
      tracked = {
        debtId: row.id,
        name: row.name,
        balance: money(toCents(effectiveDebtBalance(netted!))),
        source: row.balanceSource === "plaid" ? "plaid" : "manual",
        asOf: (row.balanceSource === "plaid" ? row.plaidLastSyncedAt : row.lastBalanceUpdate)?.toISOString() ?? null,
      };
    }
  }
  const scopeIdsOwed = (one ? scopeRows.filter((r) => r.accountId === one.accountId) : scopeRows).map((r) => r.internalId);
  // "All cards": when any card is debt-linked, the sum of each card's own figure (a debt-linked card's is the /debts one).
  const allSum =
    !one && anchor.source === "plaid" && scopeIdsOwed.some((id) => debtOwedOf(id) != null) && cards.every((c) => c.owed != null)
      ? cards.reduce((s, c) => s + toCents(Number(c.owed)), 0) / 100
      : null;
  const owedNow = allSum ?? netOfUnposted(anchor, scopeIdsOwed);
  const owed = {
    current: owedNow == null ? null : money(toCents(owedNow)),
    statement: one?.debtId ? (statements?.get(one.debtId)?.balance ?? null) : null,
    asOf:
      anchor.source === "missing"
        ? null
        : // A bank-linked card's figure is the netted one (`debtOwedOf`): its date is when that figure last moved.
          anchor.source === "plaid" && (allSum != null || (scopeIdsOwed.length === 1 && debtOwedOf(scopeIdsOwed[0]!) != null))
          ? owedFigureAsOf(anchor.asOf, scopeIdsOwed.map(figureMovedOn))
          : anchor.asOf,
    source: anchor.source,
    tracked,
  };

  // ── Every row on the card(s), once, in one bucket.
  const purchases = tally();
  const refunds = tally();
  const payments = tally();
  const otherCredits = tally();
  const otherCharges = tally();
  const notMine = tally();
  // (P3) Each card's own purchases, from the same rows and rule: a card's entry
  // IS the top-level `purchases` of that card's own summary (?accountId=<card>).
  const purchasesByCard = new Map<string, Tally>(scopeIds.map((id) => [id, tally()]));
  // (Stage 4) The same purchases, day by day: a day's entry is the sum of that day's purchase rows.
  const purchasesByDayMap = new Map<string, Tally>();
  for (const { txn: t, bucket, cents } of classified) {
    if (bucket === "not_mine") add(notMine, cents);
    else if (bucket === "purchase") {
      add(purchases, cents);
      add(purchasesByCard.get(t.plaidAccountId!)!, cents);
      const day = purchasesByDayMap.get(t.occurredOn) ?? tally();
      add(day, cents);
      purchasesByDayMap.set(t.occurredOn, day);
    } else if (bucket === "other_charge") add(otherCharges, cents);
    else if (bucket === "refund") add(refunds, cents);
    else if (bucket === "payment") add(payments, cents);
    else add(otherCredits, cents);
  }

  // ── The plan this card answers to.
  const hooks = readEverydayHooks(prefs);
  const hookLink = (cadence: HookCadence): PlanLinkView | null => {
    if (!(cadence === "weekly" ? hooks.weekly : hooks.monthly)) return null;
    // The occurrence whose period holds `to`, as the ledger sized it (`hookReserves`' own source).
    let best: { amountCents: number; occurrenceDate: string; fromStoredAmount: boolean } | null = null;
    for (const p of cash.ledger.hookPayoffs.values()) {
      if (p.cadence !== cadence || p.periodStart > to || p.periodEnd < to) continue;
      if (!best || p.occurrenceDate > best.occurrenceDate) best = p;
    }
    return {
      ...NO_PLAN_LINK,
      kind: cadence === "weekly" ? "weekly_hook" : "monthly_hook",
      payoff: best ? money(best.amountCents) : null,
      payoffDate: best?.occurrenceDate ?? null,
      basis: best ? (best.fromStoredAmount ? "stored_amount" : "plan") : null,
    };
  };
  let planLink: PlanLinkView = NO_PLAN_LINK;
  // ⭐ (F1) The plan a card answers to follows how it is paid: a card on the
  // DEBT PLAN answers to its debt; a card paid IN FULL (or not chosen yet)
  // answers to the hook of its cadence — an archived debt row no longer makes
  // a card "the debt's" (before F1 any linked row did).
  const paysInFull = (c: CardView) => c.payoffMode.mode !== "debt_plan";
  if (one) {
    const hooked = paysInFull(one) ? hookLink(one.cadence) : null;
    const debt = !hooked && one.debtId ? (debts.find((d) => d.id === (modeById.get(one.accountId)?.debtId ?? one.debtId)) ?? null) : null;
    if (hooked) {
      planLink = hooked;
    } else if (debt) {
      const min = centsOf(debt.minPayment);
      planLink = {
        ...NO_PLAN_LINK,
        kind: "debt",
        debtId: debt.id,
        name: debt.name,
        // The API's "0" minimum means "not reported": blank, never $0.
        minimum: min != null && min > 0 ? money(min) : null,
        avalancheRank: avalancheRankOf(debts, debt.id),
        status: debt.status,
      };
    } else {
      planLink = hookLink(one.cadence) ?? NO_PLAN_LINK;
    }
  } else {
    // Every card: the hook that pays the cards paid in full (F1: by mode, not by debt link), weekly first.
    const billed = cards.filter(paysInFull);
    planLink =
      (billed.some((c) => c.cadence === "weekly") ? hookLink("weekly") : null) ??
      (billed.some((c) => c.cadence === "monthly") ? hookLink("monthly") : null) ??
      NO_PLAN_LINK;
  }

  const limitations = [...period.limitations];
  // Every day of the period, in order, zero days included, so the chart needs no gap-filling. The days sum to `purchases`.
  const purchasesByDay: { date: string; amount: string; count: number }[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 86_400_000)) {
    const date = d.toISOString().slice(0, 10);
    purchasesByDay.push({ date, ...amountCount(purchasesByDayMap.get(date) ?? tally()) });
  }
  const scopeCards = cards.map((c) => ({ ...c, purchases: amountCount(purchasesByCard.get(c.accountId)!) }));

  return {
    scope: one
      ? {
          kind: "card" as const,
          accountId: one.accountId,
          name: one.name,
          mask: one.mask,
          institution: one.institution,
          cards: scopeCards,
        }
      : { kind: "all" as const, accountId: null, name: null, mask: null, institution: null, cards: scopeCards },
    period: { from, to, timezone: HOUSEHOLD_TZ },
    owed,
    purchases: amountCount(purchases),
    purchasesByDay,
    refunds: amountCount(refunds),
    payments: amountCount(payments),
    otherCredits: amountCount(otherCredits),
    otherCharges: amountCount(otherCharges),
    notMine: amountCount(notMine),
    planLink,
    limitations,
  };
}

export type AmexSummaryView = Awaited<ReturnType<typeof buildAmexSummary>>;
