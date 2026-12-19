import { and, asc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { expandSplits, loadSplitsByTxn } from "../../lib/categorizer/splits";
import { budgetCategoriesTable, db, transactionsTable, watchBaselinesTable } from "@workspace/db";
import { addDaysISO, addMonthsISO, median, monthBounds, percentile, usualGapDays, usualShares, weekBounds } from "@workspace/avalanche-core";
import { buildSpendingFacts, TRACKING_START, type SpendingFacts } from "../../lib/spendingFacts";
import { findSupersededPendingForRange } from "../../lib/supersededPending";
import { loadPaymentTwins } from "../../lib/paymentTwins";
import { effectiveFiling, uncategorizedCategoryIds, type FilingContext } from "../../lib/pendingFiling";
import { classifyOutflow, spendAmount, type SpendContext, type SpendTxn } from "../../lib/spendingFilter";
import { merchantSignature } from "../../lib/merchantNameExtract";
import { loadWeeklySplit } from "../../lib/weeklySplitStore";
import { shortHash } from "../hash";
import type { CategoryBaseline, LineBaseline, MerchantBaseline, YearlyBaseline } from "../types";

// (Watch W3) WHAT IS NORMAL. One nightly pass per household turns its stored transactions into `watch_baselines`.
//
// Spend is the app's own definition, not a second one:
//   * a category's weekly and monthly spend, and a weekly line's spend on each day, are `buildSpendingFacts` of that
//     range (the function the spine's week and the Reports read), so transfers, card payments, payment twins, expired
//     holds, refunds and splits are counted exactly as the pages count them;
//   * a merchant's charges are `buildSpendingFacts`' own `spendRows` from the tracking start (2026-05-01) on, and its
//     merchant is `merchantSignature` (how `duplicate_charge` compares), stored only as a short hash;
//   * only the history BEFORE the tracking start (which the pages do not count, and a yearly renewal needs) is read from
//     stored rows, once, capped (`ROW_CAP`, newest kept, the cap is reported), through the same spend steps.
// Nothing here calls Plaid, a model or writes money data: it writes `watch_baselines` only.

export const WINDOW_DAYS = 180;
export const WEEKS_BACK = 26;
export const FULL_MONTHS_BACK = 6;
export const SHAPE_WEEKS = 8;
/** The weeks a line's habit and usual week are read over: the same last 8 full weeks the Brain's weekly-line facts use. */
export const HABIT_WEEKS = 8;
/** Fewer usable weeks than this and a weekly line has no shape (the pace check skips). */
export const MIN_SHAPE_WEEKS = 4;
export const REPEAT_MONTHS = 3;
export const ROW_CAP = 30000;
export const MERCHANT_CHARGES_KEPT = 60;
export const MERCHANTS_KEPT = 800;
const CHUNK = 6;
const UPSERT_CHUNK = 150;

export const BASELINE_KIND = {
  category: "category",
  merchant: "merchant",
  repeatMerchant: "repeat_merchant",
  yearly: "yearly",
  line: "line",
} as const;

type Charge = { id: string; date: string; amount: number; categoryId: string | null };
const r2 = (n: number): number => Math.round(n * 100) / 100;

async function inChunks<T, R>(items: readonly T[], fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(...(await Promise.all(items.slice(i, i + CHUNK).map(fn))));
  return out;
}

export interface BaselineRow {
  kind: string;
  key: string;
  stats: Record<string, unknown>;
  sampleN: number;
  windowFrom: string;
  windowTo: string;
}

export interface BaselineRun {
  rows: number;
  byKind: Record<string, number>;
  /** True when the merchant read hit `ROW_CAP`: the oldest rows were left out. */
  truncated: boolean;
  firstDate: string | null;
}

/** The household's first stored transaction date; null with none. */
async function firstTxnDate(householdId: string): Promise<string | null> {
  const [r] = await db
    .select({ d: sql<string | null>`min(${transactionsTable.occurredOn})` })
    .from(transactionsTable)
    .where(eq(transactionsTable.householdId, householdId));
  return r?.d ?? null;
}

/**
 * The household's purchases between two days read from stored rows (capped, newest kept) through the same spend steps
 * the pages use: `effectiveFiling`, the payment twins, superseded and expired holds, `classifyOutflow`, `spendAmount`.
 * Only the history BEFORE the tracking start comes this way (the pages count nothing there); a test holds it equal to
 * `buildSpendingFacts().spendRows` for a window inside tracking, so the two paths cannot drift apart.
 */
export async function readStoredSpend(
  householdId: string,
  from: string,
  to: string,
  supersede: Awaited<ReturnType<typeof findSupersededPendingForRange>>,
): Promise<{ rows: Array<{ id: string; date: string; amount: number; description: string; categoryId: string | null }>; truncated: boolean }> {
  const cats = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, debtId: budgetCategoriesTable.debtId, kind: budgetCategoriesTable.kind, excludeFromBudget: budgetCategoriesTable.excludeFromBudget })
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId));
  const ctx: SpendContext = {
    categoriesById: new Map(cats.map((c) => [c.id, { name: c.name, debtId: c.debtId, kind: c.kind, excludeFromBudget: c.excludeFromBudget }])),
    debtCategoryIds: new Set(cats.filter((c) => c.debtId).map((c) => c.id)),
  };
  const raw = await db
    .select({
      id: transactionsTable.id,
      occurredOn: transactionsTable.occurredOn,
      description: transactionsTable.description,
      amount: transactionsTable.amount,
      categoryId: transactionsTable.categoryId,
      isTransfer: transactionsTable.isTransfer,
      source: transactionsTable.source,
      debtId: transactionsTable.debtId,
      isExternalCardPayment: transactionsTable.isExternalCardPayment,
      pfcDetailed: transactionsTable.pfcDetailed,
      pfcPrimary: transactionsTable.pfcPrimary,
      isTransferUserOverridden: transactionsTable.isTransferUserOverridden,
    })
    .from(transactionsTable)
    .where(and(eq(transactionsTable.householdId, householdId), gte(transactionsTable.occurredOn, from), lte(transactionsTable.occurredOn, to)))
    .orderBy(sql`${transactionsTable.occurredOn} desc`, asc(transactionsTable.id))
    .limit(ROW_CAP + 1);
  const filingCtx: FilingContext = { uncategorizedIds: uncategorizedCategoryIds(cats) };
  const twins = (await loadPaymentTwins(householdId, from, to)).skipIds;
  const splitParts = expandSplits(raw, await loadSplitsByTxn(householdId, { from, to }));
  const rows: Array<{ id: string; date: string; amount: number; description: string; categoryId: string | null }> = [];
  for (const row of raw.slice(0, ROW_CAP)) {
    if (supersede.replacedIds.has(row.id) || supersede.expiredIds.has(row.id) || twins.has(row.id)) continue;
    const t = effectiveFiling(row, supersede.replacedBy.get(row.id), filingCtx);
    const tx: SpendTxn = { ...t, splitCategoryIds: splitParts.get(row.id)?.map((p) => p.categoryId) ?? null };
    if (classifyOutflow(tx, ctx).kind !== "spend") continue;
    const spend = spendAmount(tx);
    if (spend > 0) rows.push({ id: row.id, date: t.occurredOn, amount: r2(spend), description: row.description ?? "", categoryId: t.categoryId });
  }
  return { rows, truncated: raw.length > ROW_CAP };
}

/** Compute every baseline for a household as rows, without writing. Pure of writes; reads only stored rows. */
export async function computeBaselineRows(
  householdId: string,
  ownerUserId: string,
  todayISO: string,
): Promise<{ rows: BaselineRow[]; truncated: boolean; firstDate: string | null }> {
  const firstDate = await firstTxnDate(householdId);
  const rows: BaselineRow[] = [];
  if (!firstDate) return { rows, truncated: false, firstDate };
  const yesterday = addDaysISO(todayISO, -1);
  const spendFloor = firstDate < TRACKING_START ? TRACKING_START : firstDate;

  // ── ranges: full weeks (Sun..Sat) before this one, full months before this one ──
  const thisWeek = weekBounds(todayISO);
  const weeks: Array<{ start: string; end: string }> = [];
  for (let i = 1; i <= WEEKS_BACK; i++) {
    const start = addDaysISO(thisWeek.start, -7 * i);
    if (start < spendFloor) break; // a week that began before the first stored day is partial
    weeks.push({ start, end: addDaysISO(start, 6) });
  }
  weeks.reverse(); // oldest first
  const thisMonth = monthBounds(todayISO);
  const months: Array<{ month: string; start: string; end: string }> = [];
  for (let i = FULL_MONTHS_BACK; i >= 1; i--) {
    const start = addMonthsISO(thisMonth.start, -i);
    if (start < spendFloor) continue; // the household's first, partial month
    months.push({ month: start.slice(0, 7), start, end: monthBounds(start).end });
  }

  // One whole-window answer for the pending rows (exact for every range inside it), handed to every spend read.
  const readFrom = addMonthsISO(todayISO, -13);
  const supersede = await findSupersededPendingForRange(householdId, spendFloor < readFrom ? spendFloor : readFrom, yesterday);
  const spendOpts = { supersede };

  // ── categories: weekly and monthly spend ──
  const weekFacts = await inChunks(weeks, (w) => buildSpendingFacts(householdId, w.start, w.end, spendOpts));
  const monthFacts = await inChunks(months, (m) => buildSpendingFacts(householdId, m.start, m.end, spendOpts));
  const catIds = new Set<string>();
  for (const f of [...weekFacts, ...monthFacts]) for (const c of f.byCategory) catIds.add(c.categoryId);
  const totalOf = (f: SpendingFacts, id: string): number => f.byCategory.find((c) => c.categoryId === id)?.total ?? 0;
  const winFrom = weeks[0]?.start ?? months[0]?.start ?? spendFloor;
  for (const id of catIds) {
    const weekly = weekFacts.map((f) => r2(totalOf(f, id)));
    const monthly = monthFacts.map((f, i) => ({ month: months[i]!.month, total: r2(totalOf(f, id)) }));
    const stats: CategoryBaseline = {
      categoryId: id,
      weekly: weekly.length
        ? { median: median(weekly)!, p75: percentile(weekly, 75)!, p90: percentile(weekly, 90)!, weeks: weekly.length }
        : null,
      monthly: monthly.length ? { median: median(monthly.map((m) => m.total))!, months: monthly } : null,
    };
    rows.push({ kind: BASELINE_KIND.category, key: id, stats: stats as unknown as Record<string, unknown>, sampleN: Math.max(weekly.length, monthly.length), windowFrom: winFrom, windowTo: yesterday });
  }

  // ── weekly lines: the shape of the week and how often the line ended over ──
  const split = await loadWeeklySplit(householdId, ownerUserId);
  if (split.valid && split.lines.length > 0) {
    const shapeWeeks = weeks.slice(-SHAPE_WEEKS);
    const habitIdx = weeks.length - HABIT_WEEKS;
    const dayFacts: SpendingFacts[][] = [];
    for (const w of shapeWeeks) {
      const days = Array.from({ length: 7 }, (_, d) => addDaysISO(w.start, d));
      dayFacts.push(await inChunks(days, (day) => buildSpendingFacts(householdId, day, day, spendOpts)));
    }
    for (const l of split.lines) {
      const plan = r2(l.cents / 100);
      const perWeek = dayFacts.map((days) => days.map((f) => totalOf(f, l.categoryId)));
      const u = usualShares(perWeek);
      const last = weeks.slice(-HABIT_WEEKS);
      const lastTotals = last.map((_, i) => r2(totalOf(weekFacts[Math.max(0, habitIdx) + i]!, l.categoryId)));
      const overs = lastTotals.filter((t) => Math.round(t * 100) > Math.round(plan * 100));
      const stats: LineBaseline = {
        categoryId: l.categoryId,
        shares: u && u.weeks >= MIN_SHAPE_WEEKS ? u.shares : null,
        shapeWeeks: u?.weeks ?? 0,
        overWeeks: overs.length,
        habitWeeks: last.length,
        usualWeekly: lastTotals.length ? median(lastTotals)! : 0,
        avgOvershoot: overs.length ? r2(overs.reduce((a, t) => a + (t - plan), 0) / overs.length) : 0,
        plan,
      };
      rows.push({ kind: BASELINE_KIND.line, key: l.categoryId, stats: stats as unknown as Record<string, unknown>, sampleN: u?.weeks ?? 0, windowFrom: shapeWeeks[0]?.start ?? winFrom, windowTo: yesterday });
    }
  }

  // ── merchants: 13 months of purchases ──
  // From the tracking start on, the pages' own purchases (`buildSpendingFacts`' spendRows: the one purchase rule). Before
  // it the pages count nothing, so the older history (the yearly renewals' source) is the one capped read of stored rows,
  // run through the same spend steps.
  const rawFrom = addMonthsISO(todayISO, -13);
  const bySig = new Map<string, Charge[]>();
  const add = (desc: string, c: Charge): void => {
    const sig = merchantSignature(desc);
    if (sig === "") return;
    const list = bySig.get(sig) ?? [];
    list.push(c);
    bySig.set(sig, list);
  };
  let truncated = false;
  if (spendFloor <= yesterday) {
    const history = await buildSpendingFacts(householdId, rawFrom < spendFloor ? spendFloor : rawFrom, yesterday, spendOpts);
    const posted = history.spendRows.filter((r) => !r.pending && r.spend > 0); // oldest first; a held charge changes id when it posts
    truncated = posted.length > ROW_CAP;
    for (const r of truncated ? posted.slice(posted.length - ROW_CAP) : posted) add(r.description, { id: r.id, date: r.date, amount: r2(r.spend), categoryId: r.categoryId });
  }
  const preEnd = addDaysISO(TRACKING_START, -1) < yesterday ? addDaysISO(TRACKING_START, -1) : yesterday;
  if (rawFrom <= preEnd) {
    const old = await readStoredSpend(householdId, rawFrom, preEnd, supersede);
    if (old.truncated) truncated = true;
    for (const r of old.rows) add(r.description, { id: r.id, date: r.date, amount: r.amount, categoryId: r.categoryId });
  }

  const windowStart = addDaysISO(todayISO, -WINDOW_DAYS);
  const yearlyFrom = addMonthsISO(todayISO, -13);
  const yearlyTo = addMonthsISO(todayISO, -11);
  const merchants: Array<{ hash: string; stats: MerchantBaseline; months: Array<{ month: string; total: number }> }> = [];
  const yearly: YearlyBaseline[] = [];
  for (const [sig, all] of bySig) {
    const hash = shortHash(sig);
    const recent = all.filter((c) => c.date >= windowStart).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    if (recent.length > 0) {
      const amounts = recent.map((c) => c.amount);
      const monthTotals = new Map<string, number>();
      for (const c of recent) monthTotals.set(c.date.slice(0, 7), (monthTotals.get(c.date.slice(0, 7)) ?? 0) + c.amount);
      merchants.push({
        hash,
        stats: {
          hash,
          count: recent.length,
          median: median(amounts)!,
          p90: percentile(amounts, 90)!,
          gapDays: usualGapDays(recent.map((c) => c.date)),
          lastAmount: recent[0]!.amount,
          lastDate: recent[0]!.date,
          monthsCharged: monthTotals.size,
          categoryId: recent[0]!.categoryId,
          charges: recent.slice(0, MERCHANT_CHARGES_KEPT),
        },
        months: [...monthTotals].sort((a, b) => a[0].localeCompare(b[0])).map(([month, total]) => ({ month, total: r2(total) })),
      });
    }
    // Charged once in the 13 months, about a year ago.
    if (all.length === 1) {
      const c = all[0]!;
      if (c.date >= yearlyFrom && c.date <= yearlyTo) yearly.push({ hash, date: c.date, amount: c.amount, txnId: c.id, categoryId: c.categoryId });
    }
  }
  merchants.sort((a, b) => b.stats.count - a.stats.count || a.hash.localeCompare(b.hash));
  for (const m of merchants.slice(0, MERCHANTS_KEPT)) {
    rows.push({ kind: BASELINE_KIND.merchant, key: m.hash, stats: m.stats as unknown as Record<string, unknown>, sampleN: m.stats.count, windowFrom: windowStart, windowTo: yesterday });
    if (m.stats.monthsCharged >= REPEAT_MONTHS) {
      rows.push({ kind: BASELINE_KIND.repeatMerchant, key: m.hash, stats: { hash: m.hash, months: m.months }, sampleN: m.months.length, windowFrom: windowStart, windowTo: yesterday });
    }
  }
  for (const y of yearly.sort((a, b) => a.hash.localeCompare(b.hash))) {
    rows.push({ kind: BASELINE_KIND.yearly, key: y.hash, stats: y as unknown as Record<string, unknown>, sampleN: 1, windowFrom: yearlyFrom, windowTo: yesterday });
  }
  return { rows, truncated, firstDate };
}

/** The nightly pass for one household: compute, upsert, and remove baselines the pass no longer produces. */
export async function recomputeBaselines(householdId: string, ownerUserId: string, todayISO: string, now: Date = new Date()): Promise<BaselineRun> {
  const { rows, truncated, firstDate } = await computeBaselineRows(householdId, ownerUserId, todayISO);
  const byKind: Record<string, number> = {};
  for (const r of rows) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const chunk = rows.slice(i, i + UPSERT_CHUNK);
      await tx
        .insert(watchBaselinesTable)
        .values(chunk.map((r) => ({ householdId, kind: r.kind, key: r.key, stats: r.stats, sampleN: r.sampleN, windowFrom: r.windowFrom, windowTo: r.windowTo, computedAt: now })))
        .onConflictDoUpdate({
          target: [watchBaselinesTable.householdId, watchBaselinesTable.kind, watchBaselinesTable.key],
          set: {
            stats: sql`excluded.stats`,
            sampleN: sql`excluded.sample_n`,
            windowFrom: sql`excluded.window_from`,
            windowTo: sql`excluded.window_to`,
            computedAt: sql`excluded.computed_at`,
          },
        });
    }
    // What this pass did not produce is no longer normal (a merchant that stopped, a line that was removed).
    await tx
      .delete(watchBaselinesTable)
      .where(and(eq(watchBaselinesTable.householdId, householdId), lt(watchBaselinesTable.computedAt, now)));
  });
  return { rows: rows.length, byKind, truncated, firstDate };
}

