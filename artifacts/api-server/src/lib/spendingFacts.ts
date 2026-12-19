// (#850 — Spending overhaul, Phase 1; PR7 — one spending rule) Structured
// Spending-tab facts.
//
// Every outflow in the range goes through `classifyOutflow()` exactly once.
// What it calls spend is household spending (`householdSpend`), split into
// categorized (`realSpend`, which feeds every breakdown) and uncategorized.
// Everything else is surfaced under `excluded` for transparency.
//
// (B6) A refund (`classifyRefund`: money back on an account the household buys
// on — S6: on any issuer's credit card, `loadCardAccountIds`) nets the range's
// spending on ITS OWN account, never below zero there,
// and — when it is filed to a category — that category's spending on that
// account too (`realSpend`, `byCategory`). The breakdowns by merchant, day,
// weekday and month stay purchases. `refunds` reports what was netted:
//   householdSpend = realSpend + uncategorized − (refunds.total − refunds.fromCategories)

import { loadPaymentTwins } from "./paymentTwins";
import { and, eq, gte, lte } from "drizzle-orm";
import { db, transactionsTable, budgetCategoriesTable } from "@workspace/db";
import { cleanMerchant } from "./merchantNameExtract";
import {
  classifyMovement,
  classifyOutflow,
  classifyRefund,
  creditAmount,
  isRealIncome,
  incomeAmount,
  netAccountOf,
  onCardAccount,
  spendAmount,
  type MovementContext,
  type MovementRow,
  type SpendContext,
  type SpendTxn,
} from "./spendingFilter";
import {
  expiredHoldsRuleOn,
  findSupersededPendingForRange,
  type SupersededPending,
} from "./supersededPending";
import { cachedLedgerRead } from "./ledgerCache";
import {
  effectiveFiling,
  uncategorizedCategoryIds,
  type FilingContext,
} from "./pendingFiling";
import { addDaysISO, householdTodayISO } from "./householdClock";
import { expandSplits, loadSplitsByTxn } from "./categorizer/splits";
import { loadCardAccountIds } from "./cardAccounts";

// The household only started tracking transactions on this date; ranges that
// reach further back are clamped so day/total math is not diluted by empty
// pre-tracking days. (Later this can be derived from the earliest txn.)
export const TRACKING_START = "2026-05-01";

const DOW_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export interface SpendingFacts {
  range: {
    start: string;
    end: string;
    daysCovered: number;
    trackingStart: string;
    floorApplied: boolean;
  };
  /**
   * Every purchase on any account, categorized or not, (B6) less the refunds
   * on the same account, never below zero per account:
   * `realSpend` + `uncategorized` − (`refunds.total` − `refunds.fromCategories`).
   * The spine's spent week/month. `transactionCount` counts purchases.
   */
  householdSpend: { total: number; transactionCount: number };
  /**
   * Categorized purchases only, (B6) less the refunds filed to the same
   * category on the same account (never below zero there); the basis of
   * `byCategory`. `transactionCount` counts purchases.
   */
  realSpend: { total: number; transactionCount: number };
  /**
   * (B6) Refunds in the range (`classifyRefund`). `total`: what they took off
   * `householdSpend`; `fromCategories`: the part of it also taken off
   * `realSpend` / `byCategory`; `transactionCount`: refund rows.
   */
  refunds: { total: number; transactionCount: number; fromCategories: number };
  realIncome: { total: number; transactionCount: number };
  uncategorized: {
    total: number;
    transactionCount: number;
    sampleMerchants: { name: string; total: number; count: number }[];
  };
  excluded: {
    transfersTotal: number;
    debtPaymentsTotal: number;
    reimbursementTotal: number;
    ignoreTotal: number;
    /** Payments to a credit card from another account (rules 3, 8, 9). */
    cardPayments: number;
    /**
     * (PR7b) Pending outflows a posted row replaced (`loadSupersededPendingIds`).
     * The charge counts once, on its posted row; this is the half left out.
     */
    replacedPending: number;
    /**
     * ⭐ (F6 round 3) Outflows on expired holds — pending more than 7 days after
     * their date, never replaced — and their reversals (`expiredIds`). They
     * count nowhere; listed here so spend + every bucket still equals the
     * range's raw outflow.
     */
    expiredHolds: number;
  };
  byCategory: {
    categoryId: string;
    name: string;
    total: number;
    txnCount: number;
    pctOfRealSpend: number;
  }[];
  /**
   * ⭐ (Watch W1) The purchases this build COUNTED as household spending: each row that `classifyOutflow` called
   * "spend" (after payment twins, replaced pending and expired holds were set aside), with the filing the pages use
   * (`effectiveFiling`). The Watch reads its charges from here, so "what is a purchase" is the pages' rule and never
   * a second one. Oldest first. A figure of the build, not of any one row's refunds.
   */
  spendRows: { id: string; date: string; spend: number; description: string; categoryId: string | null; pending: boolean }[];
  /**
   * ⭐ (click-in 2b) Only when asked (`opts.withShares`; absent otherwise, so no existing answer changes): every part of
   * every row that went into `byCategory`, to the cent. A purchase adds its share (a split row, each part), a refund filed
   * to a category takes its share off, and a refund bigger than the spend it nets against (the floor at zero, per account
   * and category) is one `adjust` share for the rest. So for each category, the shares add up to `byCategory[].total`
   * (`watchWeekRows`, tested): the rows behind a Watch week line are THIS list, never a second pass.
   */
  categoryShares?: {
    id: string;
    date: string;
    description: string;
    categoryId: string;
    /** Whole cents: a purchase is positive, a refund negative, an adjust the refund the floor left over. */
    cents: number;
    pending: boolean;
    kind: "purchase" | "refund" | "adjust";
  }[];
  byMerchant: {
    name: string;
    total: number;
    count: number;
    sampleCategoryName: string | null;
    sampleCategoryId: string | null;
  }[];
  dailyBuckets: { date: string; total: number; count: number }[];
  dailyNet: { date: string; net: number }[];
  dayOfWeek: {
    dow: number;
    label: string;
    avgPerDay: number;
    total: number;
    topMerchants: { name: string; total: number }[];
  }[];
  monthlyTrends: {
    month: string;
    total: number;
    byTopCategory: { name: string; total: number }[];
  }[];
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Dollars to whole cents. */
function toCents(n: number): number {
  return Math.round(n * 100);
}

/** ⭐ (click-in 2) One share of one category's spending, or one refund netted off it (`collect`). Whole cents, positive. */
export interface SpendingShare {
  kind: "spend" | "refund";
  txId: string;
  date: string;
  categoryId: string;
  cents: number;
  description: string;
  plaidAccountId: string | null;
  pending: boolean;
  /** The account the refund nets against (`netAccountOf`). */
  netAccount: string;
}

/**
 * ⭐ (click-in 2) The shares `buildSpendingFacts` adds up for a range, listed: the same pass (it is the facts' own
 * function, not a copy), so a figure read from `byCategory` and these shares cannot disagree. Not kept in the ledger cache.
 */
export async function buildSpendingShares(
  householdId: string,
  rangeStart: string,
  rangeEnd: string,
): Promise<{ facts: SpendingFacts; shares: SpendingShare[] }> {
  const shares: SpendingShare[] = [];
  const facts = await buildSpendingFactsUncached(householdId, rangeStart, rangeEnd, { collect: (e) => shares.push(e) });
  return { facts, shares };
}

function topByTotal<T extends { total: number }>(arr: T[], n: number): T[] {
  return [...arr].sort((a, b) => b.total - a.total).slice(0, n);
}

/**
 * ⭐ (PERF) `buildSpendingFacts`, kept while the household's data revision holds (lib/ledgerCache.ts). The answer for
 * a range on a day is the same whichever caller supplies the pending pairs (they must be the whole-ledger answer for
 * the range, as documented below), so the key is the household, the range and the day.
 */
export async function buildSpendingFacts(
  householdId: string,
  rangeStart?: string,
  rangeEnd?: string,
  opts: { supersede?: Pick<SupersededPending, "replacedIds" | "replacedBy" | "expiredIds">; withShares?: boolean } = {},
): Promise<SpendingFacts> {
  const key = JSON.stringify([householdId, rangeStart ?? null, rangeEnd ?? null, householdTodayISO(), expiredHoldsRuleOn(), ...(opts.withShares ? ["shares"] : [])]);
  return cachedLedgerRead("spendingFacts", householdId, key, () => buildSpendingFactsUncached(householdId, rangeStart, rangeEnd, opts));
}

async function buildSpendingFactsUncached(
  householdId: string,
  rangeStart?: string,
  rangeEnd?: string,
  opts: {
    /**
     * (PR7b review M1; PR-D review M3) The pending pairs, when the caller
     * already has them — the spine reads them once for both of its windows.
     * They must be the whole-ledger answer for every row in this range: a
     * `findSupersededPendingForRange` result whose range covers it, or
     * `findSupersededPending`. Omitted, they are read here for this range.
     */
    supersede?: Pick<SupersededPending, "replacedIds" | "replacedBy" | "expiredIds">;
    /**
     * ⭐ (click-in 2) Told of every share this pass puts into `byCategory` (a purchase) or takes off it (a refund netted
     * on its category), as it does it. Reads nothing more and changes nothing; `buildSpendingShares` is its only caller.
     */
    collect?: (e: SpendingShare) => void;
    withShares?: boolean;
  } = {},
): Promise<SpendingFacts> {
  // (PR2) The default window is the household's last 30 days, ending on the
  // household's today (America/Chicago). It used to end on the UTC date, which
  // between 7pm and midnight Central is already tomorrow: tomorrow's
  // future-dated rows came in and the oldest day of the window fell out.
  const todayISO = householdTodayISO();
  const defaultEnd = todayISO;
  const defaultStart = addDaysISO(todayISO, -30);

  let start = rangeStart || defaultStart;
  const end = rangeEnd || defaultEnd;
  let floorApplied = false;
  if (start < TRACKING_START) {
    start = TRACKING_START;
    floorApplied = true;
  }

  const spanDays =
    Math.floor(
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
        86_400_000,
    ) + 1;
  const daysCovered = Number.isFinite(spanDays) ? Math.max(1, spanDays) : 1;

  // --- Context: categories + debt linkage; (S6) the household's cards ------
  const [cats, cardAccountIds] = await Promise.all([
    db
      .select({
        id: budgetCategoriesTable.id,
        name: budgetCategoriesTable.name,
        debtId: budgetCategoriesTable.debtId,
        kind: budgetCategoriesTable.kind,
        excludeFromBudget: budgetCategoriesTable.excludeFromBudget,
      })
      .from(budgetCategoriesTable)
      .where(eq(budgetCategoriesTable.householdId, householdId)),
    loadCardAccountIds(householdId),
  ]);

  const categoriesById = new Map<
    string,
    { name: string; debtId: string | null; kind: string; excludeFromBudget?: boolean }
  >();
  const debtCategoryIds = new Set<string>();
  for (const c of cats) {
    categoriesById.set(c.id, { name: c.name, debtId: c.debtId, kind: c.kind, excludeFromBudget: c.excludeFromBudget });
    if (c.debtId) debtCategoryIds.add(c.id);
  }
  const ctx: SpendContext = { categoriesById, debtCategoryIds };

  // --- Transactions in range ---------------------------------------------
  const txns = await db
    .select({
      id: transactionsTable.id,
      occurredOn: transactionsTable.occurredOn,
      description: transactionsTable.description,
      amount: transactionsTable.amount,
      categoryId: transactionsTable.categoryId,
      isTransfer: transactionsTable.isTransfer,
      source: transactionsTable.source,
      // (PR7) The columns the one spending rule reads.
      debtId: transactionsTable.debtId,
      isExternalCardPayment: transactionsTable.isExternalCardPayment,
      pfcDetailed: transactionsTable.pfcDetailed,
      pfcPrimary: transactionsTable.pfcPrimary,
      pending: transactionsTable.pending,
      // (round 4, review H1/H2) THE signal `effectiveFiling` decides hand-vs-
      // automatic and transfer inheritance from.
      isTransferUserOverridden: transactionsTable.isTransferUserOverridden,
      // (PR-H) Read alongside everything above so a row here can also be run
      // through `classifyMovement` (`classifierHouseholdSpend`, below) —
      // never added to any total in this function.
      plaidAccountId: transactionsTable.plaidAccountId,
    })
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.householdId, householdId),
        gte(transactionsTable.occurredOn, start),
        lte(transactionsTable.occurredOn, end),
      ),
    );

  // (PR7b) Pending rows a posted row replaced — the whole-ledger answer, so it
  // does not depend on where this window starts or ends. (PR-D review M3) Read
  // for this range (`findSupersededPendingForRange`), exact for every row in it.
  const supersede =
    opts.supersede ?? (await findSupersededPendingForRange(householdId, start, end));
  // (PR-D review H1; round 4) What a posted row inherits from the pending row
  // it replaced (`effectiveFiling`) — decided from the stored
  // `isTransferUserOverridden` flag, never by re-reading mapping rules.
  const uncategorizedIds = uncategorizedCategoryIds(cats);
  const filingCtx: FilingContext = { uncategorizedIds };
  // ⭐ (F1 item 3) A hand-recorded payment and the bank's row for it are one payment. The
  // hand-recorded claim is a debt payment (rule 2); its bank twin is the same payment, so it
  // is a debt payment here too, whatever its description or category says.
  const paymentTwinIds = (await loadPaymentTwins(householdId, start, end)).skipIds;
  // (PR-A) Splits, for the category totals only (`expandSplits`).
  const splitParts = expandSplits(txns, await loadSplitsByTxn(householdId, { from: start, to: end }));

  // --- Accumulators -------------------------------------------------------
  let householdCount = 0;
  const spendRows: SpendingFacts["spendRows"] = [];
  // (B6) Whole cents per account (and per account and category): purchases and
  // refunds, netted after the loop.
  const spendByAcct = new Map<string, number>();
  const refundByAcct = new Map<string, number>();
  const catSpendByAcct = new Map<string, Map<string, number>>();
  const catRefundByAcct = new Map<string, Map<string, number>>();
  const add = (m: Map<string, number>, k: string, c: number) => m.set(k, (m.get(k) ?? 0) + c);
  const addIn = (m: Map<string, Map<string, number>>, a: string, k: string, c: number) => {
    let inner = m.get(a);
    if (!inner) m.set(a, (inner = new Map()));
    add(inner, k, c);
  };
  let refundCount = 0;
  const shareRows: NonNullable<SpendingFacts["categoryShares"]> = [];

  let realTotal = 0;
  let realCount = 0;

  let incomeTotal = 0;
  let incomeCount = 0;
  const dailyIncome = new Map<string, number>();

  let uncatTotal = 0;
  let uncatCount = 0;
  const uncatMerchants = new Map<string, { total: number; count: number }>();

  let transfersTotal = 0;
  let debtPaymentsTotal = 0;
  let reimbursementTotal = 0;
  let ignoreTotal = 0;
  let cardPaymentsTotal = 0;
  let replacedPendingTotal = 0;
  let expiredHoldsTotal = 0;

  const byCat = new Map<string, { total: number; txnCount: number }>();
  const byMerch = new Map<
    string,
    { total: number; count: number; catCounts: Map<string, number> }
  >();
  const daily = new Map<string, { total: number; count: number }>();
  const dowTotals = new Array(7).fill(0) as number[];
  // (#dow-drill) Per-weekday merchant totals so the "Spend by day of week"
  // chart can show WHAT was spent when a bar is clicked.
  const dowMerchants = Array.from(
    { length: 7 },
    () => new Map<string, number>(),
  );
  const monthly = new Map<string, { total: number; byCat: Map<string, number> }>();

  for (const row of txns) {
    // (PR7b) The pending half of a pair its posted row replaced is not a second
    // charge: it counts nowhere (not spend, not income, not another bucket).
    // The posted row carries the charge, with its own date and amount.
    if (supersede.replacedIds.has(row.id)) {
      replacedPendingTotal += spendAmount(row);
      continue;
    }
    // ⭐ (F6 round 3) An expired hold (or its reversal) counts nowhere either.
    if (supersede.expiredIds.has(row.id)) {
      expiredHoldsTotal += spendAmount(row);
      continue;
    }

    // (PR-D review H1) …and the filing the household put on the pending row,
    // wherever the posted row (inserted bare by sync) lacks its own. The same
    // helper the Budget month uses, so both pages file the row alike.
    const t = effectiveFiling(row, supersede.replacedBy.get(row.id), filingCtx);
    // (2026-12-19) The split parts' categories, for rule 9b's "filed on a spending line" exception.
    const tx: SpendTxn = { ...t, splitCategoryIds: splitParts.get(row.id)?.map((p) => p.categoryId) ?? null };
    const spend = spendAmount(tx);

    if (paymentTwinIds.has(row.id)) {
      if (spend > 0) debtPaymentsTotal += spend;
      continue;
    }

    const c = classifyOutflow(tx, ctx);

    if (c.kind === "not_outflow") {
      // Inflow side. Only earned money counts (see `isRealIncome`); a transfer
      // in, a refund or a debt draw lands here and is deliberately ignored, so
      // "of income spent" is measured against what actually came IN.
      if (isRealIncome(tx, ctx)) {
        const inc = incomeAmount(tx);
        incomeTotal += inc;
        incomeCount += 1;
        dailyIncome.set(t.occurredOn, (dailyIncome.get(t.occurredOn) ?? 0) + inc);
      } else {
        // (B6) A refund nets its account's spending (and its category's), below.
        // (S6) Money back on any issuer's credit card, not only an Amex source.
        const rf = classifyRefund(tx, ctx, { isCardAccount: onCardAccount(t, cardAccountIds) });
        if (rf) {
          const acct = netAccountOf(t);
          refundCount += 1;
          add(refundByAcct, acct, toCents(creditAmount(tx)));
          if (rf.categorized) {
            const parts = splitParts.get(row.id);
            const shares = parts
              ? parts.map((p) => ({ cid: p.categoryId, cents: toCents(creditAmount({ amount: p.amount, source: t.source })) }))
              : [{ cid: t.categoryId as string, cents: toCents(creditAmount(tx)) }];
            for (const sh of shares) {
              addIn(catRefundByAcct, acct, sh.cid, sh.cents);
              opts.collect?.({ kind: "refund", txId: row.id, date: t.occurredOn, categoryId: sh.cid, cents: sh.cents, description: t.description ?? "", plaidAccountId: t.plaidAccountId ?? null, pending: row.pending, netAccount: acct });
            }
            if (opts.withShares)
              for (const sh of shares)
                shareRows.push({ id: row.id, date: t.occurredOn, description: t.description ?? "", categoryId: sh.cid, cents: -sh.cents, pending: row.pending, kind: "refund" });
          }
        }
      }
      continue; // nothing below this line applies to a non-outflow
    }

    if (c.kind !== "spend") {
      // Excluded outflow — bucketed for the transparency panel by the rule
      // that excluded it.
      switch (c.kind) {
        case "transfer":
        case "bank_noise":
          transfersTotal += spend;
          break;
        case "debt_payment":
          debtPaymentsTotal += spend;
          break;
        case "card_payment":
          cardPaymentsTotal += spend;
          break;
        case "excluded_category": {
          const name = (categoriesById.get(t.categoryId ?? "")?.name ?? "")
            .trim()
            .toLowerCase();
          if (name === "reimbursement") reimbursementTotal += spend;
          else if (name === "ignore") ignoreTotal += spend;
          else transfersTotal += spend; // Transfer, Transfers in/out
          break;
        }
        case "income":
          // An outflow in an income category (a clawback, a reversed
          // deposit) is neither spending nor one of the panel's buckets.
          break;
      }
      continue;
    }

    // ── Household spending ────────────────────────────────────────────────
    const acct = netAccountOf(t);
    add(spendByAcct, acct, toCents(spend));
    householdCount += 1;
    spendRows.push({ id: row.id, date: t.occurredOn, spend, description: t.description ?? "", categoryId: t.categoryId ?? null, pending: row.pending });

    if (c.categorized) {
      realTotal += spend;
      realCount += 1;

      const cid = t.categoryId as string;
      // (PR-A) A row with splits that add up files its category totals from
      // its splits; every other figure still counts the row whole.
      const parts = splitParts.get(row.id);
      const shares = parts
        ? parts.map((p) => ({ cid: p.categoryId, spend: spendAmount({ amount: p.amount, source: t.source }) }))
        : [{ cid, spend }];
      if (opts.withShares)
        for (const sh of shares)
          shareRows.push({ id: row.id, date: t.occurredOn, description: t.description ?? "", categoryId: sh.cid, cents: toCents(sh.spend), pending: row.pending, kind: "purchase" });
      for (const sh of shares) {
        const cat = byCat.get(sh.cid) ?? { total: 0, txnCount: 0 };
        cat.total += sh.spend;
        cat.txnCount += 1;
        byCat.set(sh.cid, cat);
        addIn(catSpendByAcct, acct, sh.cid, toCents(sh.spend));
        opts.collect?.({ kind: "spend", txId: row.id, date: t.occurredOn, categoryId: sh.cid, cents: toCents(sh.spend), description: t.description ?? "", plaidAccountId: t.plaidAccountId ?? null, pending: row.pending, netAccount: acct });
      }

      const name = cleanMerchant(t.description) || "Unknown";
      const m = byMerch.get(name) ?? { total: 0, count: 0, catCounts: new Map() };
      m.total += spend;
      m.count += 1;
      m.catCounts.set(cid, (m.catCounts.get(cid) ?? 0) + 1);
      byMerch.set(name, m);

      const day = daily.get(t.occurredOn) ?? { total: 0, count: 0 };
      day.total += spend;
      day.count += 1;
      daily.set(t.occurredOn, day);

      const dow = new Date(`${t.occurredOn}T00:00:00Z`).getUTCDay();
      dowTotals[dow] += spend;
      dowMerchants[dow].set(name, (dowMerchants[dow].get(name) ?? 0) + spend);

      const month = t.occurredOn.slice(0, 7);
      const mo = monthly.get(month) ?? { total: 0, byCat: new Map() };
      mo.total += spend;
      for (const sh of shares) mo.byCat.set(sh.cid, (mo.byCat.get(sh.cid) ?? 0) + sh.spend);
      monthly.set(month, mo);
    } else {
      uncatTotal += spend;
      uncatCount += 1;
      const name = cleanMerchant(t.description) || "Unknown";
      const um = uncatMerchants.get(name) ?? { total: 0, count: 0 };
      um.total += spend;
      um.count += 1;
      uncatMerchants.set(name, um);
    }
  }

  // --- (B6) Refunds net: per account, never below zero ---------------------
  // household_a = max(0, spend_a − refunds_a); a category on an account the
  // same way. A purchase-only ledger takes nothing off anything.
  let householdCents = 0;
  for (const [a, c] of spendByAcct) householdCents += Math.max(0, c - (refundByAcct.get(a) ?? 0));
  let refundTakenCents = 0;
  for (const [a, r] of refundByAcct) refundTakenCents += Math.min(spendByAcct.get(a) ?? 0, r);
  let fromCategoriesCents = 0;
  for (const [a, refunds] of catRefundByAcct) {
    for (const [cid, r] of refunds) {
      const off = Math.min(catSpendByAcct.get(a)?.get(cid) ?? 0, r);
      // (click-in 2b) A refund the floor could not net is its own share, so the category's shares still add up to its total.
      if (opts.withShares && r > Math.max(off, 0)) shareRows.push({ id: `adj:${a}:${cid}`, date: end, description: "Refunds beyond the spend", categoryId: cid, cents: r - Math.max(off, 0), pending: false, kind: "adjust" });
      if (off <= 0) continue;
      fromCategoriesCents += off;
      realTotal -= off / 100;
      byCat.get(cid)!.total -= off / 100;
    }
  }

  // --- Shape outputs ------------------------------------------------------
  const byCategory = topByTotal(
    [...byCat.entries()].map(([categoryId, v]) => ({
      categoryId,
      name: categoriesById.get(categoryId)?.name ?? "Unknown",
      total: round2(v.total),
      txnCount: v.txnCount,
      pctOfRealSpend: realTotal > 0 ? round2((v.total / realTotal) * 100) : 0,
    })),
    50,
  );

  const byMerchant = topByTotal(
    [...byMerch.entries()].map(([name, v]) => {
      let sampleCategoryId: string | null = null;
      let best = -1;
      for (const [cid, count] of v.catCounts) {
        if (count > best) {
          best = count;
          sampleCategoryId = cid;
        }
      }
      return {
        name,
        total: round2(v.total),
        count: v.count,
        sampleCategoryId,
        sampleCategoryName: sampleCategoryId
          ? categoriesById.get(sampleCategoryId)?.name ?? null
          : null,
      };
    }),
    10,
  );

  const sampleMerchants = topByTotal(
    [...uncatMerchants.entries()].map(([name, v]) => ({
      name,
      total: round2(v.total),
      count: v.count,
    })),
    5,
  );

  const dailyBuckets = [...daily.entries()]
    .map(([date, v]) => ({ date, total: round2(v.total), count: v.count }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  // Count how many of each weekday fall inside [start, end] for avgPerDay.
  const dowOccurrences = new Array(7).fill(0) as number[];
  for (let i = 0; i < daysCovered; i += 1) {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    dowOccurrences[d.getUTCDay()] += 1;
  }
  const dayOfWeek = DOW_LABELS.map((label, dow) => ({
    dow,
    label,
    total: round2(dowTotals[dow]),
    avgPerDay:
      dowOccurrences[dow] > 0 ? round2(dowTotals[dow] / dowOccurrences[dow]) : 0,
    topMerchants: [...dowMerchants[dow].entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, total]) => ({ name, total: round2(total) })),
  }));

  const monthlyTrends = [...monthly.entries()]
    .map(([month, v]) => ({
      month,
      total: round2(v.total),
      byTopCategory: topByTotal(
        [...v.byCat.entries()].map(([cid, total]) => ({
          name: categoriesById.get(cid)?.name ?? "Unknown",
          total: round2(total),
        })),
        5,
      ),
    }))
    .sort((a, b) => (a.month < b.month ? -1 : 1));

  // Daily net across EVERY day the range covers, income minus real spend, in
  // date order. Empty days are emitted as 0 on purpose: a sparkline drawn only
  // over days that happened to have activity compresses quiet stretches and
  // reads as a busier month than it was.
  const dailyNet: { date: string; net: number }[] = [];
  {
    const cursor = new Date(`${start}T00:00:00Z`);
    const last = Date.parse(`${end}T00:00:00Z`);
    while (Number.isFinite(last) && cursor.getTime() <= last) {
      const date = isoDate(cursor);
      const inc = dailyIncome.get(date) ?? 0;
      const out = daily.get(date)?.total ?? 0;
      dailyNet.push({ date, net: round2(inc - out) });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  return {
    range: {
      start,
      end,
      daysCovered,
      trackingStart: TRACKING_START,
      floorApplied,
    },
    householdSpend: { total: householdCents / 100, transactionCount: householdCount },
    realSpend: { total: round2(realTotal), transactionCount: realCount },
    realIncome: { total: round2(incomeTotal), transactionCount: incomeCount },
    refunds: {
      total: refundTakenCents / 100,
      transactionCount: refundCount,
      fromCategories: fromCategoriesCents / 100,
    },
    uncategorized: {
      total: round2(uncatTotal),
      transactionCount: uncatCount,
      sampleMerchants,
    },
    excluded: {
      transfersTotal: round2(transfersTotal),
      debtPaymentsTotal: round2(debtPaymentsTotal),
      reimbursementTotal: round2(reimbursementTotal),
      ignoreTotal: round2(ignoreTotal),
      cardPayments: round2(cardPaymentsTotal),
      replacedPending: round2(replacedPendingTotal),
      expiredHolds: round2(expiredHoldsTotal),
    },
    byCategory,
    ...(opts.withShares ? { categoryShares: shareRows } : {}),
    // Oldest first, ties by id: the database returns rows in no fixed order, and the same data must read the same.
    spendRows: spendRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    byMerchant,
    dailyBuckets,
    dailyNet,
    dayOfWeek,
    monthlyTrends,
  };
}

// ── PR-H: the classifier's view of the same figure (parity only) ───────────

/**
 * ⭐ (PR-H, owner decisions 7 and 12) `householdSpend` above, computed from
 * `classifyMovement` coverage instead of `classifyOutflow` directly — the two
 * cannot silently diverge on what counts as household spend once a caller
 * switches to this.
 *
 * ⚠️ NOT CALLED BY `buildSpendingFacts` YET, ON PURPOSE. Wiring it into the
 * live request path would add a query (`loadMoneyContext`'s confirmed-match
 * read) and a second full pass over the range's rows for a number nothing
 * displays — exactly what this performance-conscious codebase's entry-graph
 * and query-shape rules exist to keep out. This is the switch PR8r/PR10 will
 * flip. See docs/reviews/2026-09-14-household-money-core.md.
 *
 * mode "today" (the default) IS `buildSpendingFacts().householdSpend`, total
 * and count, on any ledger — checked on a seeded randomized ledger
 * (`spendingFactsClassifierParity.integration.test.ts`) and over the spine's
 * own month and week windows (`spineParity.integration.test.ts`). Two
 * coverage needs today's rule spelled out, because `classifyMovement` places
 * it differently from `classifyOutflow`:
 *   - a confirmed bill match counts like any other purchase (today's rule has
 *     no idea of a match);
 * (B6) Both modes net refunds as `householdSpend` does: a refund takes its
 * credit off its own account when the coverage it nets counts, and each
 * account floors at zero.
 * mode "forward" is coverage alone — what switching the figure onto
 * `classifyMovement`, as section A specifies it, would do:
 *   1. a confirmed match (carried to its posted row) stops counting —
 *      decision 12: the bill is already in the plan;
 *
 * `rows` must already be in EFFECTIVE-FILING form (`effectiveFiling`) with
 * replaced-pending rows and (F6 round 3) expired holds left out — the same preparation `buildSpendingFacts`
 * does before it calls `classifyOutflow`. This function does not re-pair or
 * re-file; it only classifies and sums.
 */
export function classifierHouseholdSpend(
  rows: readonly MovementRow[],
  ctx: MovementContext,
  opts: { mode?: "today" | "forward" } = {},
): { total: number; transactionCount: number } {
  const mode = opts.mode ?? "today";
  const counted = (coverage: string) => coverage === "spending" || (coverage === "bill_matched" && mode === "today");
  // (B6) Signed whole cents per account: a purchase adds, a refund (in the
  // coverage it nets) takes off; each account floors at zero, as
  // `buildSpendingFacts` nets `householdSpend`.
  const byAcct = new Map<string, number>();
  let count = 0;
  for (const row of rows) {
    const m = classifyMovement(row, ctx);
    const refund = m.coverage === "refund";
    if (!counted(refund ? (m.nets ?? "") : m.coverage)) continue;
    const acct = netAccountOf(row);
    const cents = refund ? -toCents(creditAmount(row)) : toCents(spendAmount(row));
    byAcct.set(acct, (byAcct.get(acct) ?? 0) + cents);
    if (!refund) count += 1;
  }
  let total = 0;
  for (const c of byAcct.values()) total += Math.max(0, c);
  return { total: total / 100, transactionCount: count };
}
