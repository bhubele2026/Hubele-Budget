import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { budgetCategoriesTable, db, debtProgressSnapshotsTable, householdMetricsDailyTable, householdsTable, watchWeekReviewsTable } from "@workspace/db";
import { addDaysISO } from "../householdClock";
import { weekEndFor, weekStartFor } from "../cashSignal";
import { buildSpendingFacts } from "../spendingFacts";
import { loadWeeklySplit, usableWeeklySplit } from "../weeklySplitStore";
import { loadRankedFixes } from "../../monitor/learn/fixes";
import { logger, scrubbedErr } from "../logger";

// (Watch W7) THE WEEK REVIEW. The figures of the last FULL week (Sunday to Saturday, the week the weekly lines use),
// computed by code from stored data: what each weekly line spent against its amount, the week total against the
// weekly amount, the debt total against the same day a week earlier, the wins, and the one plan line for next week
// (the top row of the ranked fixes). The same facts feed the Sunday text, the "Last week" card and the Ask answer
// "how did the week go", so the three can never disagree. Nothing here calls a bank or a model, and nothing is
// written except the one review row (`persistWeekReview`).
//
// WINS ARE REAL OR ABSENT. A win is exactly one of:
//   line_under   a weekly line ended at or under its amount (to the cent: $1 over is not a win);
//   week_under   the week total ended at or under the weekly amount;
//   debt_down    the debt total on the week's last day is lower than it was 7 days before;
//   streak       N weeks in a row (N >= 2) with the week total at or under the weekly amount.
// A week with no purchases at all (no data, or a bank that did not report) has no spending win: an empty week is
// missing data, not a good week. Without a stored debt total on BOTH days there is no debt win.

export const STREAK_LOOKBACK_WEEKS = 12;
export const REVIEW_FACTS_VERSION = 1;

export interface ReviewLine {
  categoryId: string;
  name: string;
  amountCents: number;
  spentCents: number;
}

export type Win =
  | { kind: "line_under"; names: string[] }
  | { kind: "week_under" }
  | { kind: "debt_down"; cents: number }
  | { kind: "streak"; weeks: number };

export interface ReviewPlan {
  id: string;
  kind: string;
  name: string;
  monthlyCents: number;
  daysSooner: number | null;
  /** Whole months sooner; absent in a review stored before it was added. */
  monthsSooner?: number | null;
  getsOutOfDebt: boolean;
  interestSavedCents: number | null;
}

export interface ReviewDebt {
  /** Debt total on the week's last day, and 7 days before it; null when no nightly record holds that day. */
  endCents: number | null;
  startCents: number | null;
  /** start minus end: positive = the debt total is lower. Null unless both days are on record. */
  changeCents: number | null;
  /** Debt paid down during the week, from the nightly record's month-to-date figure; null unless every day is on record. */
  paidCents: number | null;
  /** True when a debt was added or removed during the week: a change of the total would be a lie, so none is said. */
  setChanged?: boolean;
}

export interface WeekReviewFacts {
  version: number;
  weekStart: string;
  weekEnd: string;
  lines: ReviewLine[];
  /** Null when the household has no weekly amount (or no usable lines). */
  total: { spentCents: number; amountCents: number } | null;
  /** Purchases in the week (0 = no data: no spending win is possible). */
  transactionCount: number;
  debt: ReviewDebt;
  wins: Win[];
  plan: ReviewPlan | null;
}

const cents = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v : Number.parseFloat(v ?? "0");
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/** The Sunday a full week ago relative to the week containing `today`: the last full week starts here. */
export function lastFullWeek(today: string): { weekStart: string; weekEnd: string } {
  const thisStart = weekStartFor(today);
  const weekStart = addDaysISO(thisStart, -7);
  return { weekStart, weekEnd: weekEndFor(weekStart) };
}

// ── the pure rules ──────────────────────────────────────────────────────────────────────────────────────────

/** Consecutive weeks (newest first) with purchases whose total is at or under the amount, counted from the first. */
export function underRun(weeks: ReadonlyArray<{ spentCents: number; transactionCount: number }>, amountCents: number): number {
  let n = 0;
  for (const w of weeks) {
    if (w.transactionCount > 0 && w.spentCents <= amountCents) n += 1;
    else break;
  }
  return n;
}

export interface WinInput {
  lines: readonly ReviewLine[];
  total: { spentCents: number; amountCents: number } | null;
  transactionCount: number;
  debt: Pick<ReviewDebt, "changeCents">;
  /** From `underRun` over the reviewed week and the weeks before it. */
  weeksUnder: number;
}

/** Every win the data shows, and nothing it does not. */
export function winsOf(i: WinInput): Win[] {
  const wins: Win[] = [];
  const hasData = i.transactionCount > 0;
  if (hasData && i.total && i.weeksUnder >= 2) wins.push({ kind: "streak", weeks: i.weeksUnder });
  if (hasData && i.total && i.total.spentCents <= i.total.amountCents) wins.push({ kind: "week_under" });
  if (i.debt.changeCents !== null && i.debt.changeCents > 0) wins.push({ kind: "debt_down", cents: i.debt.changeCents });
  if (hasData) {
    // A line with no amount is not "at or under" anything.
    const under = i.lines.filter((l) => l.amountCents > 0 && l.spentCents <= l.amountCents).map((l) => l.name);
    if (under.length > 0) wins.push({ kind: "line_under", names: under });
  }
  return wins;
}

/** One debt's balance on one day (the per-debt snapshots), so two days are compared debt by debt. */
export interface DebtBalanceDay {
  debtId: string;
  date: string;
  balanceCents: number;
}

export interface DebtDay {
  date: string;
  totalCents: number | null;
  paidMtdCents: number | null;
}

/** The debt block from the nightly record's days: the week's last day against the same day a week earlier. */
export function debtOf(days: readonly DebtDay[], weekStart: string, weekEnd: string, balances?: readonly DebtBalanceDay[]): ReviewDebt {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const startDay = addDaysISO(weekStart, -1); // the Saturday before: 7 days before the week's last day
  const end = byDate.get(weekEnd)?.totalCents ?? null;
  const start = byDate.get(startDay)?.totalCents ?? null;
  let paid: number | null = 0;
  for (let d = weekStart; d <= weekEnd && paid !== null; d = addDaysISO(d, 1)) {
    const cur = byDate.get(d)?.paidMtdCents;
    const prevDay = addDaysISO(d, -1);
    const prev = byDate.get(prevDay)?.paidMtdCents;
    if (cur == null || prev == null) paid = null;
    else paid += prevDay.slice(0, 7) === d.slice(0, 7) ? Math.max(0, cur - prev) : cur;
  }
  let changeCents = end !== null && start !== null ? start - end : null;
  let setChanged = false;
  if (balances && balances.length > 0) {
    // The change is a difference of two totals, so a debt added or removed in between would read as a win or a loss.
    // Compare only the debts present (same id) on BOTH days; if the set changed, say nothing about the total.
    const at = (date: string) => new Map(balances.filter((b) => b.date === date).map((b) => [b.debtId, b.balanceCents]));
    const a = at(startDay);
    const b = at(weekEnd);
    const same = a.size === b.size && [...a.keys()].every((id) => b.has(id));
    if (!same) {
      setChanged = true;
      changeCents = null;
    } else if (a.size > 0) {
      changeCents = [...a.keys()].reduce((t, id) => t + (a.get(id)! - b.get(id)!), 0);
    }
  }
  return { endCents: end, startCents: start, changeCents, paidCents: paid, ...(setChanged ? { setChanged: true } : {}) };
}

// ── the reads ───────────────────────────────────────────────────────────────────────────────────────────────

async function weeklyParts(householdId: string, ownerUserId: string): Promise<{ amountCents: number; parts: Array<{ id: string; name: string; amount: number }> } | null> {
  const [split, cats] = await Promise.all([
    loadWeeklySplit(householdId, ownerUserId),
    db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId)),
  ]);
  if (split.weeklyAmountCents === null) return null;
  const shown = cats.filter((c) => !c.excludeFromBudget);
  const usable = usableWeeklySplit(split, shown, "9999-12-31");
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const parts = usable
    ? usable.lines.map((l) => ({ id: l.categoryId, name: l.categoryName, amount: l.cents }))
    : split.itemCategoryId
      ? [{ id: split.itemCategoryId, name: catName.get(split.itemCategoryId) ?? "Weekly", amount: split.weeklyAmountCents }]
      : [];
  return parts.length > 0 ? { amountCents: split.weeklyAmountCents, parts } : null;
}

async function weekSpend(householdId: string, start: string, parts: ReadonlyArray<{ id: string }>) {
  const facts = await buildSpendingFacts(householdId, start, weekEndFor(start));
  const by = new Map(facts.byCategory.map((c) => [c.categoryId, cents(c.total)]));
  // "Has data" counts purchases in the weekly-line categories only: rent and bills are no sign the weekly lines were read.
  const counted = new Set(parts.map((p) => p.id));
  const transactionCount = facts.byCategory.filter((c) => counted.has(c.categoryId)).reduce((t, c) => t + c.txnCount, 0);
  return { by, spentCents: parts.reduce((t, p) => t + (by.get(p.id) ?? 0), 0), transactionCount };
}

async function debtDays(householdId: string, weekStart: string, weekEnd: string): Promise<DebtDay[]> {
  const rows = await db
    .select()
    .from(householdMetricsDailyTable)
    .where(
      and(
        eq(householdMetricsDailyTable.householdId, householdId),
        gte(householdMetricsDailyTable.asOf, addDaysISO(weekStart, -1)),
        lte(householdMetricsDailyTable.asOf, weekEnd),
      ),
    )
    .orderBy(asc(householdMetricsDailyTable.asOf));
  return rows.map((r) => {
    const m = r.metrics as { totalDebtEffective?: number | null; debtPaidDownGenuineMtd?: number | null };
    return {
      date: r.asOf,
      totalCents: m.totalDebtEffective == null ? null : Math.round(m.totalDebtEffective * 100),
      paidMtdCents: m.debtPaidDownGenuineMtd == null ? null : Math.round(m.debtPaidDownGenuineMtd * 100),
    };
  });
}

async function debtBalances(householdId: string, weekStart: string, weekEnd: string): Promise<DebtBalanceDay[]> {
  const rows = await db
    .select({ debtId: debtProgressSnapshotsTable.debtId, asOf: debtProgressSnapshotsTable.asOf, balance: debtProgressSnapshotsTable.balanceEffective })
    .from(debtProgressSnapshotsTable)
    .where(
      and(
        eq(debtProgressSnapshotsTable.householdId, householdId),
        inArray(debtProgressSnapshotsTable.asOf, [addDaysISO(weekStart, -1), weekEnd]),
      ),
    );
  return rows.map((r) => ({ debtId: r.debtId, date: r.asOf, balanceCents: cents(r.balance) }));
}

async function topPlan(householdId: string, ownerUserId: string, today: string): Promise<ReviewPlan | null> {
  try {
    const r = await loadRankedFixes(householdId, ownerUserId, today);
    const f = r.fixes[0];
    if (!f) return null;
    return {
      id: f.id,
      kind: f.kind,
      name: f.name,
      monthlyCents: Math.round(f.monthly * 100),
      daysSooner: f.daysSooner,
      monthsSooner: f.monthsSooner,
      getsOutOfDebt: f.getsOutOfDebt,
      interestSavedCents: f.interestSaved === null ? null : Math.round(f.interestSaved * 100),
    };
  } catch (err) {
    logger.warn({ err: scrubbedErr(err) }, "week review: the ranked fixes could not be read; the review has no plan line");
    return null;
  }
}

/** The review for the week starting `weekStart` (a Sunday). Read-only. */
export async function loadWeekReviewFacts(householdId: string, ownerUserId: string, weekStart: string, today: string): Promise<WeekReviewFacts> {
  const weekEnd = weekEndFor(weekStart);
  const weekly = await weeklyParts(householdId, ownerUserId);
  const [days, plan] = await Promise.all([debtDays(householdId, weekStart, weekEnd), topPlan(householdId, ownerUserId, today)]);
  const debt = debtOf(days, weekStart, weekEnd, await debtBalances(householdId, weekStart, weekEnd));
  if (!weekly) {
    return { version: REVIEW_FACTS_VERSION, weekStart, weekEnd, lines: [], total: null, transactionCount: 0, debt, wins: winsOf({ lines: [], total: null, transactionCount: 0, debt, weeksUnder: 0 }), plan };
  }
  const reviewed = await weekSpend(householdId, weekStart, weekly.parts);
  const lines: ReviewLine[] = weekly.parts.map((p) => ({ categoryId: p.id, name: p.name, amountCents: p.amount, spentCents: reviewed.by.get(p.id) ?? 0 }));
  const total = { spentCents: reviewed.spentCents, amountCents: weekly.amountCents };
  // The streak: walk back week by week while each week is under, at most STREAK_LOOKBACK_WEEKS.
  const run: Array<{ spentCents: number; transactionCount: number }> = [{ spentCents: reviewed.spentCents, transactionCount: reviewed.transactionCount }];
  for (let i = 1; i < STREAK_LOOKBACK_WEEKS && underRun(run, weekly.amountCents) === run.length; i++) {
    const w = await weekSpend(householdId, addDaysISO(weekStart, -7 * i), weekly.parts);
    run.push({ spentCents: w.spentCents, transactionCount: w.transactionCount });
  }
  const weeksUnder = underRun(run, weekly.amountCents);
  return {
    version: REVIEW_FACTS_VERSION,
    weekStart,
    weekEnd,
    lines,
    total,
    transactionCount: reviewed.transactionCount,
    debt,
    wins: winsOf({ lines, total, transactionCount: reviewed.transactionCount, debt, weeksUnder }),
    plan,
  };
}

// ── the stored review ───────────────────────────────────────────────────────────────────────────────────────

/** Writes the review for the week once; a second call returns the row already there. */
export async function persistWeekReview(householdId: string, facts: WeekReviewFacts): Promise<{ facts: WeekReviewFacts; created: boolean }> {
  const inserted = await db
    .insert(watchWeekReviewsTable)
    .values({ householdId, weekStart: facts.weekStart, weekEnd: facts.weekEnd, facts })
    .onConflictDoNothing({ target: [watchWeekReviewsTable.householdId, watchWeekReviewsTable.weekStart] })
    .returning({ id: watchWeekReviewsTable.id });
  if (inserted.length > 0) return { facts, created: true };
  const [row] = await db
    .select({ facts: watchWeekReviewsTable.facts })
    .from(watchWeekReviewsTable)
    .where(and(eq(watchWeekReviewsTable.householdId, householdId), eq(watchWeekReviewsTable.weekStart, facts.weekStart)));
  return { facts: (row?.facts as WeekReviewFacts | undefined) ?? facts, created: false };
}

/** The stored review of one week, or null when none was written. */
export async function storedWeekReview(householdId: string, weekStart: string): Promise<WeekReviewFacts | null> {
  const [row] = await db
    .select({ facts: watchWeekReviewsTable.facts })
    .from(watchWeekReviewsTable)
    .where(and(eq(watchWeekReviewsTable.householdId, householdId), eq(watchWeekReviewsTable.weekStart, weekStart)));
  return (row?.facts as WeekReviewFacts | undefined) ?? null;
}

/** The most recent stored review, or null when none has been written yet. */
export async function latestWeekReview(householdId: string): Promise<WeekReviewFacts | null> {
  const [row] = await db
    .select({ facts: watchWeekReviewsTable.facts })
    .from(watchWeekReviewsTable)
    .where(eq(watchWeekReviewsTable.householdId, householdId))
    .orderBy(desc(watchWeekReviewsTable.weekStart))
    .limit(1);
  return (row?.facts as WeekReviewFacts | undefined) ?? null;
}

export async function ownerOf(householdId: string): Promise<string | null> {
  const [h] = await db.select({ owner: householdsTable.ownerUserId }).from(householdsTable).where(eq(householdsTable.id, householdId));
  return h?.owner ?? null;
}
