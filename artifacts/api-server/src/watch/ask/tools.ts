import * as z from "zod/v4";
import { expandSplits, loadSplitsByTxn } from "../../lib/categorizer/splits";
import { loadDebtNamer, loadLabelNamer } from "../../lib/debtNames";
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import {
  budgetCategoriesTable,
  db,
  debtsTable,
  householdMetricsDailyTable,
  recurringItemsTable,
  transactionsTable,
} from "@workspace/db";
import { debtBasisLabels, envelopeRow, groupOfLine, effectiveDebtBalance, inPayoffPopulation, payoffPct, wholePercent } from "@workspace/avalanche-core";
import { basisDayOf, isFullRecordDay } from "../../lib/watch/recordDays";
import type { AgentTool } from "../../ai/provider";
import { buildBudgetMonthView } from "../../routes/budget";
import { shapeDebts } from "../../routes/debts";
import { buildSpendingFacts, TRACKING_START } from "../../lib/spendingFacts";
import { buildBillsSummary, occurrenceAmountOn, pickNextBill, todayDate } from "../../lib/billsSummary";
import { computeCashSignalDetailed, fmtISO, weekEndFor, weekStartFor } from "../../lib/cashSignal";
import { computeDebtPlan } from "../../lib/debtPlan";
import { planDebtFreeMonth } from "../../lib/planDebtFree";
import { computePlannedMonth } from "../../lib/plannedMonth";
import { loadWeeklySplit, usableWeeklySplit } from "../../lib/weeklySplitStore";
import { addDaysISO, householdDayOf, householdTodayISO } from "../../lib/householdClock";
import { cleanMerchant } from "../../lib/merchantNameExtract";
import { classifyOutflow, spendAmount } from "../../lib/spendingFilter";
import { spendContextOf } from "../../lib/spendContext";
import { findSupersededPendingForRange } from "../../lib/supersededPending";
import { loadPaymentTwins } from "../../lib/paymentTwins";
import { loadHouseholdLineNames } from "../../lib/budgetLineNames";
import { effectiveFiling, uncategorizedCategoryIds, type FilingContext } from "../../lib/pendingFiling";
import { Builder, maskName, modelJson, toolError, type Money, type ToolOut } from "./figures";

// (W5) THE READ TOOLS. Each one is a thin wrapper over the function the owning
// page's endpoint calls, closed over ONE household: no input carries a household
// or user id (every schema is strict, so a model that passes one is refused),
// every range is bounded, every list is capped, nothing is written and nothing
// calls Plaid. Amounts are integer cents plus a whole-dollar `display`; the
// builder (figures.ts) lists every figure so the guard can check an answer.

export const MAX_RANGE_DAYS = 366;
export const MAX_METRICS_DAYS = 93; // the same cap GET /metrics holds
export const MAX_ROWS = 50;
export const RECENT_CHARGES = 20;
/** How many rows a read takes at most. Tests lower these to prove a cut is disclosed. */
export const READ_CAPS = { store: 2000, repeat: 5000 };
/** Tool calls one question may make; the next one gets a fixed "tool limit reached" result. */
export const MAX_TOOL_CALLS = 12;

export interface AskContext {
  householdId: string;
  ownerUserId: string;
  userId: string;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v : Number.parseFloat(v ?? "0");
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

function dayCount(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
function realDay(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
}
function rangeProblem(from: string, to: string, max: number): string | null {
  if (!realDay(from) || !realDay(to)) return "bad_date";
  if (from > to) return "bad_range";
  return dayCount(from, to) > max ? `range_too_long_max_${max}_days` : null;
}
const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const monthStartOf = (iso: string): string => `${iso.slice(0, 7)}-01`;

/** A tool's typed result: what the model reads (`out`) and the same facts with raw names for the fixed answers. */
export interface ToolResult<T> {
  out: ToolOut;
  raw: T;
}

// ── week_standing ──────────────────────────────────────────────────────────
export interface WeekLine {
  name: string;
  amount: Money;
  spent: Money;
  left: Money;
  over: Money;
}
export interface WeekStanding {
  weekStart: string;
  weekEnd: string;
  weekly: null | { amount: Money; spent: Money; left: Money; over: Money; lines: WeekLine[] };
  allSpendingThisWeek: Money;
  transactionCount: number;
}

export async function weekStanding(ctx: AskContext): Promise<ToolResult<WeekStanding>> {
  const today = householdTodayISO();
  const b = new Builder("week_standing", today);
  const todayD = todayDate();
  const weekStart = weekStartFor(todayD);
  const weekEnd = weekEndFor(todayD);
  const [facts, split, cats] = await Promise.all([
    buildSpendingFacts(ctx.householdId, weekStart, weekEnd),
    loadWeeklySplit(ctx.householdId, ctx.ownerUserId),
    db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, ctx.householdId)),
  ]);
  const shown = cats.filter((c) => !c.excludeFromBudget);
  const usable = usableWeeklySplit(split, shown, "9999-12-31");
  const spentBy = new Map(facts.byCategory.map((c) => [c.categoryId, cents(c.total)]));
  const catName = new Map(cats.map((c) => [c.id, c.name]));

  let weekly: WeekStanding["weekly"] = null;
  if (split.weeklyAmountCents !== null) {
    // With a usable split the weekly amount is planned by its lines; without one it is the item's own category.
    const parts: Array<{ id: string; name: string; amount: number }> = usable
      ? usable.lines.map((l) => ({ id: l.categoryId, name: l.categoryName, amount: l.cents }))
      : split.itemCategoryId
        ? [{ id: split.itemCategoryId, name: catName.get(split.itemCategoryId) ?? "Weekly", amount: split.weeklyAmountCents }]
        : [];
    if (parts.length > 0) {
      const lines = parts.slice(0, MAX_ROWS).map((p): WeekLine => {
        const spent = spentBy.get(p.id) ?? 0;
        return {
          name: b.name(p.name),
          amount: b.m(p.amount),
          spent: b.m(spent),
          left: b.m(Math.max(0, p.amount - spent)),
          over: b.m(Math.max(0, spent - p.amount)),
        };
      });
      const spent = parts.reduce((t, p) => t + (spentBy.get(p.id) ?? 0), 0);
      weekly = {
        amount: b.m(split.weeklyAmountCents),
        spent: b.m(spent),
        left: b.m(Math.max(0, split.weeklyAmountCents - spent)),
        over: b.m(Math.max(0, spent - split.weeklyAmountCents)),
        lines,
      };
    }
  }
  const raw: WeekStanding = {
    weekStart: b.d(weekStart),
    weekEnd: b.d(weekEnd),
    weekly,
    allSpendingThisWeek: b.m(cents(facts.householdSpend.total)),
    transactionCount: b.n(facts.householdSpend.transactionCount),
  };
  const out = b.finish({
    today,
    meaning:
      "weekly = the weekly everyday amount vs what was spent this week in its categories (Sunday to Saturday). allSpendingThisWeek = every purchase this week.",
    ...raw,
    weekly: weekly === null ? { note: "no weekly amount is set" } : weekly,
  });
  return { out, raw };
}

// ── budget_month ───────────────────────────────────────────────────────────
export interface MonthLine {
  name: string;
  plan: Money;
  spent: Money;
  left: Money;
  over: Money;
  noBudget: boolean;
}
export interface BudgetMonth {
  monthStart: string;
  plan: Money;
  spent: Money;
  overTotal: Money;
  overCount: number;
  lines: MonthLine[];
}
const EXTRA_TO_DEBT_NAME = "Avalanche payment";

export async function budgetMonth(ctx: AskContext, input: { month?: string | undefined; category?: string | undefined }): Promise<ToolResult<BudgetMonth>> {
  const today = householdTodayISO();
  const b = new Builder("budget_month", today);
  const monthStart = input.month ? `${input.month}-01` : monthStartOf(today);
  const view = await buildBudgetMonthView(
    { householdId: ctx.householdId, householdOwnerId: ctx.ownerUserId, userId: ctx.userId },
    monthStart,
  );
  // The Budget page's own over rule (web lib/envelopeOver.ts): over = spent - plan when positive; spending with no
  // plan is over by all of it; the extra-to-debt line is never over; income is not an envelope.
  const all = view.lines
    .filter((l) => l.kind !== "income" && l.planSource !== "income")
    .map((l) => {
      // The one rule (avalanche-core `envelopeRow`): never over for the extra-to-debt line or a debt payment.
      const r = envelopeRow({
        id: l.categoryId,
        name: l.categoryName,
        group: groupOfLine(l) ?? "everyday",
        plan: l.plannedAmount,
        spent: l.actualAmount,
        extraToDebt: l.categoryName === EXTRA_TO_DEBT_NAME,
      });
      const plan = cents(r.plan);
      const spent = cents(r.spent);
      const over = cents(r.over);
      const noBudget = r.noBudget;
      return { name: l.categoryName, saved: l.categoryId, plan, spent, over, noBudget };
    });
  const overRows = all.filter((l) => l.over > 0);
  const filter = input.category?.trim().toLowerCase();
  // A question may use the line's SAVED name or the one name the page shows: both find it.
  const savedNameOf = filter ? new Map((await db.select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name }).from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, ctx.householdId))).map((c) => [c.id, c.name.toLowerCase()] as const)) : null;
  const shown = (
    filter
      ? all.filter((l) => l.name.toLowerCase().includes(filter) || (savedNameOf?.get(l.saved) ?? "").includes(filter))
      : all.filter((l) => l.plan > 0 || l.spent > 0)
  )
    .sort((a, c) => c.over - a.over || c.plan - a.plan || c.spent - a.spent || a.name.localeCompare(c.name))
    .slice(0, MAX_ROWS);
  const raw: BudgetMonth = {
    monthStart: b.d(monthStart),
    plan: b.m(cents(view.summary.expenses.budget)),
    spent: b.m(cents(view.summary.expenses.actual)),
    overTotal: b.m(overRows.reduce((t, l) => t + l.over, 0)),
    overCount: b.n(overRows.length),
    lines: shown.map((l) => ({
      name: b.name(l.name),
      plan: b.m(l.plan),
      spent: b.m(l.spent),
      left: b.m(Math.max(0, l.plan - l.spent)),
      over: b.m(l.over),
      noBudget: l.noBudget,
    })),
  };
  b.mo(monthStart);
  return { out: b.finish({ today, ...raw }), raw };
}

// ── spend_by ───────────────────────────────────────────────────────────────
export interface SpendBy {
  from: string;
  to: string;
  total: Money;
  transactionCount: number;
  groupBy: "category" | "merchant";
  rows: Array<{ name: string; total: Money; count: number }>;
}

export async function spendBy(ctx: AskContext, input: { from: string; to: string; groupBy?: "category" | "merchant" | undefined }): Promise<ToolResult<SpendBy> | string> {
  const problem = rangeProblem(input.from, input.to, MAX_RANGE_DAYS);
  if (problem) return toolError("spend_by", problem);
  const today = householdTodayISO();
  const b = new Builder("spend_by", today);
  const facts = await buildSpendingFacts(ctx.householdId, input.from, input.to);
  const groupBy = input.groupBy ?? "category";
  // A debt's line is labelled with the debt's one name (display only; the totals are by category id).
  const lineNames = groupBy === "category" ? await loadHouseholdLineNames(ctx.householdId, ctx.ownerUserId) : new Map<string, string>();
  const rows =
    groupBy === "category"
      ? facts.byCategory.map((c) => ({ name: lineNames.get(c.categoryId) ?? c.name, total: cents(c.total), count: c.txnCount }))
      : facts.byMerchant.map((c) => ({ name: c.name, total: cents(c.total), count: c.count }));
  const raw: SpendBy = {
    from: b.d(facts.range.start),
    to: b.d(facts.range.end),
    total: b.m(cents(facts.householdSpend.total)),
    transactionCount: b.n(facts.householdSpend.transactionCount),
    groupBy,
    rows: rows.slice(0, MAX_ROWS).map((r) => ({ name: b.name(r.name), total: b.m(r.total), count: b.n(r.count) })),
  };
  return {
    out: b.finish({
      today,
      meaning: "total = all household spending in the range (purchases net of refunds). rows = the biggest groups (categorized purchases); merchants show the top 10 only.",
      ...raw,
    }),
    raw,
  };
}

// ── store_spend ────────────────────────────────────────────────────────────
export interface StoreSpend {
  store: string;
  from: string;
  to: string;
  total: Money;
  count: number;
  merchants: Array<{ name: string; total: Money; count: number }>;
  recent: Array<{ date: string; merchant: string; amount: Money }>;
  /** True when the read hit its row cap: the total covers only the most recent `rows` charges. */
  truncated: boolean;
  /** Charges the total covers. */
  rows: number;
}

/** Rows that the one spending rule calls household spending, in a range (optionally those whose text holds every word). */
async function spendRows(householdId: string, from: string, to: string, words: string[], limit: number): Promise<{ spend: Array<{ id: string; date: string; merchant: string; cents: number }>; hitCap: boolean }> {
  const cats = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, debtId: budgetCategoriesTable.debtId, kind: budgetCategoriesTable.kind, excludeFromBudget: budgetCategoriesTable.excludeFromBudget })
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId));
  const sctx = spendContextOf(cats);
  const filingCtx: FilingContext = { uncategorizedIds: uncategorizedCategoryIds(cats) };
  const conds = [
    eq(transactionsTable.householdId, householdId),
    gte(transactionsTable.occurredOn, from),
    lte(transactionsTable.occurredOn, to),
    ...words.map((w) => sql`${transactionsTable.description} ilike ${"%" + likeEscape(w) + "%"}`),
  ];
  const rows = await db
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
      plaidAccountId: transactionsTable.plaidAccountId,
    })
    .from(transactionsTable)
    .where(and(...conds))
    .orderBy(desc(transactionsTable.occurredOn), desc(transactionsTable.id))
    .limit(limit);
  const supersede = await findSupersededPendingForRange(householdId, from, to);
  const twins = (await loadPaymentTwins(householdId, from, to)).skipIds;
  const splitParts = expandSplits(rows, await loadSplitsByTxn(householdId, { from, to }));
  const spend: Array<{ id: string; date: string; merchant: string; cents: number }> = [];
  for (const row of rows) {
    if (supersede.replacedIds.has(row.id) || supersede.expiredIds.has(row.id) || twins.has(row.id)) continue;
    const t = effectiveFiling(row, supersede.replacedBy.get(row.id), filingCtx);
    if (classifyOutflow({ ...t, splitCategoryIds: splitParts.get(row.id)?.map((p) => p.categoryId) ?? null }, sctx).kind !== "spend") continue;
    spend.push({
      id: row.id,
      date: row.occurredOn,
      merchant: cleanMerchant(row.description) || "Unknown",
      cents: Math.round(spendAmount(t) * 100),
    });
  }
  return { spend, hitCap: rows.length >= limit };
}

export async function storeSpend(ctx: AskContext, input: { store: string; from?: string | undefined; to?: string | undefined }): Promise<ToolResult<StoreSpend> | string> {
  const today = householdTodayISO();
  const from = input.from ?? monthStartOf(today);
  const to = input.to ?? today;
  const problem = rangeProblem(from, to, MAX_RANGE_DAYS);
  if (problem) return toolError("store_spend", problem);
  const words = input.store.toLowerCase().split(/\s+/).filter((w) => w.length > 0).slice(0, 4);
  if (words.length === 0) return toolError("store_spend", "no_store");
  const b = new Builder("store_spend", today);
  const { spend, hitCap } = await spendRows(ctx.householdId, from, to, words, READ_CAPS.store);
  // The text filter ran on the raw bank text; keep rows whose cleaned name or raw text still matches every word.
  const byMerchant = new Map<string, { cents: number; count: number }>();
  for (const s of spend) {
    const m = byMerchant.get(s.merchant) ?? { cents: 0, count: 0 };
    m.cents += s.cents;
    m.count += 1;
    byMerchant.set(s.merchant, m);
  }
  const merchants = [...byMerchant.entries()].sort((a, c) => c[1].cents - a[1].cents || a[0].localeCompare(c[0]));
  const raw: StoreSpend = {
    // The model's own words, echoed back with digit runs hidden and NOT registered as a name: nothing it typed is a figure.
    store: maskName(input.store.trim()),
    from: b.d(from),
    to: b.d(to),
    total: b.m(spend.reduce((t, s) => t + s.cents, 0)),
    count: b.n(spend.length),
    merchants: merchants.slice(0, 10).map(([name, v]) => ({ name: b.name(name), total: b.m(v.cents), count: b.n(v.count) })),
    recent: spend.slice(0, RECENT_CHARGES).map((s) => ({ date: b.d(s.date), merchant: b.name(s.merchant), amount: b.m(s.cents) })),
    truncated: hitCap,
    rows: b.n(spend.length),
  };
  return {
    out: b.finish({
      today,
      meaning: `Purchases (the one spending rule) whose bank text holds the store words, in the range. recent = newest ${RECENT_CHARGES}. truncated true = the read hit its row cap, so total covers only the most recent rows charges: say so.`,
      ...raw,
    }),
    raw,
  };
}

// ── repeat_charges ─────────────────────────────────────────────────────────
export interface RepeatCharges {
  plannedMonthly: Money;
  planned: Array<{ name: string; frequency: string; amount: Money; monthly: Money }>;
  repeats: Array<{ merchant: string; amount: Money; charges: number; months: number; lastDate: string }>;
  /** True when a read or a list was cut (row cap, or more than MAX_ROWS entries): what is shown is the most recent / biggest `rows`. */
  truncated: boolean;
  /** Charges read for the repeat search. */
  rows: number;
}
export const REPEAT_WINDOW_DAYS = 150;

export async function repeatCharges(ctx: AskContext): Promise<ToolResult<RepeatCharges>> {
  const today = householdTodayISO();
  const b = new Builder("repeat_charges", today);
  const summary = await buildBillsSummary(ctx.householdId, ctx.ownerUserId);
  const plannedAll = summary.bills
    .filter((r) => r.item.active === "true")
    .map((r) => ({
      name: r.item.name,
      frequency: r.item.frequency,
      amount: Math.abs(cents(r.item.amount)),
      monthly: cents(r.monthlyAmount),
    }))
    .sort((a, c) => c.monthly - a.monthly || a.name.localeCompare(c.name));
  const planned = plannedAll.slice(0, MAX_ROWS);
  const from = addDaysISO(today, -REPEAT_WINDOW_DAYS);
  const { spend, hitCap } = await spendRows(ctx.householdId, from < TRACKING_START ? TRACKING_START : from, today, [], READ_CAPS.repeat);
  const groups = new Map<string, { merchant: string; cents: number; dates: string[] }>();
  for (const s of spend) {
    const key = `${s.merchant}|${s.cents}`;
    const g = groups.get(key) ?? { merchant: s.merchant, cents: s.cents, dates: [] };
    g.dates.push(s.date);
    groups.set(key, g);
  }
  const repeatsAll = [...groups.values()]
    .map((g) => ({ ...g, months: new Set(g.dates.map((d) => d.slice(0, 7))).size, last: [...g.dates].sort().at(-1)! }))
    .filter((g) => g.dates.length >= 3 && g.months >= 3 && g.cents > 0)
    .sort((a, c) => c.cents - a.cents || a.merchant.localeCompare(c.merchant));
  const repeats = repeatsAll.slice(0, MAX_ROWS);
  const raw: RepeatCharges = {
    plannedMonthly: b.m(cents(summary.monthly.bills)),
    planned: planned.map((p) => ({ name: b.name(p.name), frequency: p.frequency, amount: b.m(p.amount), monthly: b.m(p.monthly) })),
    repeats: repeats.map((g) => ({
      merchant: b.name(g.merchant),
      amount: b.m(g.cents),
      charges: b.n(g.dates.length),
      months: b.n(g.months),
      lastDate: b.d(g.last),
    })),
    truncated: hitCap || plannedAll.length > planned.length || repeatsAll.length > repeats.length,
    rows: b.n(spend.length),
  };
  return {
    out: b.finish({
      today,
      meaning: `planned = the active bills the household planned (monthly = per-month size). repeats = the same store at the same amount at least 3 times across 3 or more months in the last ${REPEAT_WINDOW_DAYS} days (found by code, not planned). truncated true = a read or a list was cut: say it covers only the most recent rows charges.`,
      ...raw,
    }),
    raw,
  };
}

// ── bills ──────────────────────────────────────────────────────────────────
export interface Bills {
  nextBill: null | { name: string; amount: Money; dueDate: string };
  upcoming: Array<{ name: string; amount: Money; dueDate: string }>;
  dueThisMonth: number;
  month: { done: number; late: number; upcoming: number; total: number };
  late: Array<{ name: string; dueDate: string; planned: Money | null }>;
}

export async function bills(ctx: AskContext): Promise<ToolResult<Bills>> {
  const today = householdTodayISO();
  const b = new Builder("bills", today);
  const todayD = todayDate();
  const labelName = await loadLabelNamer(ctx.householdId, ctx.ownerUserId);
  const [summary, cash] = await Promise.all([
    buildBillsSummary(ctx.householdId, ctx.ownerUserId),
    computeCashSignalDetailed(ctx.householdId, ctx.ownerUserId, { horizonDays: 90 }),
  ]);
  const { nextBill, billsDueCount } = pickNextBill(summary, todayD);
  const horizon = addDaysISO(today, 31);
  const upcoming: Array<{ name: string; amount: number; dueDate: string }> = [];
  for (const r of summary.bills) {
    if (r.item.active !== "true" || !r.nextOccurrence || r.nextOccurrence < today || r.nextOccurrence > horizon) continue;
    upcoming.push({ name: r.item.name, amount: cents(occurrenceAmountOn(r.item, r.nextOccurrence)), dueDate: r.nextOccurrence });
  }
  for (const r of summary.debtMins) {
    if (!r.nextOccurrence || r.nextOccurrence < today || r.nextOccurrence > horizon) continue;
    upcoming.push({ name: r.debtName, amount: Math.abs(cents(r.amount)), dueDate: r.nextOccurrence });
  }
  upcoming.sort((a, c) => a.dueDate.localeCompare(c.dueDate));
  const planned = computePlannedMonth(cash.ledger.planOccurrences, today, today);
  const expenseKeys = new Set(cash.ledger.planOccurrences.filter((o) => o.eventKind === "expense").map((o) => o.planKey));
  const lateBills = planned.lateItems.filter((l) => expenseKeys.has(l.key));
  const raw: Bills = {
    nextBill: nextBill ? { name: b.name(nextBill.name), amount: b.m(cents(nextBill.amount)), dueDate: b.d(nextBill.dueDate) } : null,
    upcoming: upcoming.slice(0, 10).map((u) => ({ name: b.name(u.name), amount: b.m(u.amount), dueDate: b.d(u.dueDate) })),
    dueThisMonth: b.n(billsDueCount),
    month: { done: b.n(planned.done), late: b.n(planned.late), upcoming: b.n(planned.upcoming), total: b.n(planned.total) },
    late: lateBills.slice(0, MAX_ROWS).map((l) => ({
      name: b.name(labelName(l.label)),
      dueDate: b.d(l.dueDate),
      planned: l.planned === null ? null : b.m(Math.abs(cents(l.planned))),
    })),
  };
  b.mo(planned.month);
  return {
    out: b.finish({
      today,
      meaning: "late = planned expenses due before today with no matching bank row yet. month counts cover every plan (income too).",
      ...raw,
    }),
    raw,
  };
}

// ── cash ───────────────────────────────────────────────────────────────────
export interface Cash {
  bankBalance: Money | null;
  balanceAsOf: string | null;
  lowPoint: Money;
  lowPointDate: string | null;
  buffer: Money;
  cushion: Money;
  status: string;
}

export async function cash(ctx: AskContext): Promise<ToolResult<Cash>> {
  const today = householdTodayISO();
  const b = new Builder("cash", today);
  const { signal } = await computeCashSignalDetailed(ctx.householdId, ctx.ownerUserId, { horizonDays: 90 });
  const raw: Cash = {
    bankBalance: signal.bankToday === null ? null : b.m(cents(signal.bankToday)),
    balanceAsOf: signal.snapshotAt ? b.d(householdDayOf(signal.snapshotAt)) : null,
    lowPoint: b.m(cents(signal.lowestProjected)),
    lowPointDate: b.d(signal.lowestDate),
    buffer: b.m(cents(signal.cashBuffer)),
    cushion: b.m(cents(signal.maxSafeExtra)),
    status: signal.status,
  };
  return {
    out: b.finish({
      today,
      meaning:
        "lowPoint = the lowest projected checking balance in the next 90 days, on lowPointDate. cushion = how much extra could go out before the low point drops under the buffer. status: ready, tight, not_yet, no_data.",
      ...raw,
    }),
    raw,
  };
}

// ── debts ──────────────────────────────────────────────────────────────────
export interface Debts {
  total: Money;
  payoffPct: number | null;
  debts: Array<{ name: string; balance: Money }>;
  debtFree: { earliestMonth: string | null; latestMonth: string | null };
  paidThisMonth: Money;
  paidDownThisMonth: Money;
  extraMonthlyPlan: Money;
  plannedRestOfMonth: Money;
  plannedRestOfMonthCount: number;
  debtCount: number;
  nextMilestone: { label: string; month: string; percent?: number } | null;
}

export async function debts(ctx: AskContext): Promise<ToolResult<Debts>> {
  const today = householdTodayISO();
  const b = new Builder("debts", today);
  const rows = await db
    .select()
    .from(debtsTable)
    .where(eq(debtsTable.householdId, ctx.householdId))
    .orderBy(asc(debtsTable.sortOrder), desc(debtsTable.apr), asc(debtsTable.name));
  const [shaped, cashD] = await Promise.all([
    shapeDebts(ctx.householdId, rows),
    computeCashSignalDetailed(ctx.householdId, ctx.ownerUserId, { horizonDays: 90 }),
  ]);
  const [plan, planMonth] = await Promise.all([computeDebtPlan(ctx.householdId, ctx.ownerUserId, cashD.signal), planDebtFreeMonth(ctx.householdId, ctx.ownerUserId)]);
  const active = shaped.filter((d) => inPayoffPopulation(d));
  const debtName = await loadDebtNamer(ctx.householdId, ctx.ownerUserId);
  const balances = active.map((d) => ({ name: debtName(d), cents: Math.round(effectiveDebtBalance(d) * 100) }));
  const pct = payoffPct(shaped);
  const monthKey = today.slice(0, 7);
  const rest = plan.planned60d.filter((p) => p.date.slice(0, 7) === monthKey);
  const raw: Debts = {
    total: b.m(balances.reduce((t, d) => t + d.cents, 0)),
    payoffPct: pct === null ? null : b.p(wholePercent(pct)),
    debts: balances
      .sort((a, c) => c.cents - a.cents || a.name.localeCompare(c.name))
      .slice(0, MAX_ROWS)
      .map((d) => ({ name: b.name(d.name), balance: b.m(d.cents) })),
    // The plan's own month (the Debt page's): one month, so earliest and latest are the same.
    debtFree: { earliestMonth: b.mo(planMonth), latestMonth: b.mo(planMonth) },
    paidThisMonth: b.m(Math.round(plan.confirmedMtd * 100)),
    paidDownThisMonth: b.m(Math.round(plan.paidDownGenuineMtd * 100)),
    extraMonthlyPlan: b.m(Math.round(plan.extraMonthly * 100)),
    plannedRestOfMonth: b.m(rest.reduce((t, p) => t + Math.round(p.amount * 100), 0)),
    plannedRestOfMonthCount: b.n(rest.length),
    debtCount: b.n(balances.length),
    nextMilestone: plan.milestones.next
      ? {
          // The label is code's own words ("25% paid", or a debt's name when it is paid off); a percent in it is a figure.
          label: plan.milestones.next.key.startsWith("pct_") ? plan.milestones.next.label : b.name(plan.milestones.next.label),
          month: b.mo(plan.milestones.next.estimatedMonth),
          ...(plan.milestones.next.key.startsWith("pct_") ? { percent: b.p(Number(plan.milestones.next.key.slice(4))) } : {}),
        }
      : null,
  };
  return {
    out: b.finish({
      today,
      meaning:
        "total = what is owed on the active debts, net of payments already made (each debt's balance is what is owed on it). payoffPct = share paid off. debtFree = the month the plan finishes in (earliestMonth and latestMonth are the same month; null = the plan does not finish). paidThisMonth = payments the bank confirmed this month; plannedRestOfMonth = payments the plan still has between today and month end.",
      ...raw,
    }),
    raw,
  };
}

// ── daily_record ───────────────────────────────────────────────────────────
export interface DailyRecord {
  from: string;
  to: string;
  days: number;
  first: DailyPoint | null;
  last: DailyPoint | null;
  /** First day's total owed minus last day's: positive = paid down. Null when either day has no total. */
  debtDown: Money | null;
}
interface DailyPoint {
  date: string;
  totalDebt: Money | null;
  paidDownMtd: Money;
  newChargesMtd: Money;
}

export async function dailyRecord(ctx: AskContext, input: { from: string; to: string }): Promise<ToolResult<DailyRecord> | string> {
  const problem = rangeProblem(input.from, input.to, MAX_METRICS_DAYS);
  if (problem) return toolError("daily_record", problem);
  const today = householdTodayISO();
  const b = new Builder("daily_record", today);
  const rows = await db
    .select()
    .from(householdMetricsDailyTable)
    .where(
      and(
        eq(householdMetricsDailyTable.householdId, ctx.householdId),
        gte(householdMetricsDailyTable.asOf, input.from),
        lte(householdMetricsDailyTable.asOf, input.to),
      ),
    )
    .orderBy(asc(householdMetricsDailyTable.asOf))
    .then((all) => all.filter(isFullRecordDay));
  // Only full record days count (the hourly watch's), and the change is stated across ONE basis (`debtBasisLabels`).
  const labels = debtBasisLabels(rows.map(basisDayOf));
  const labelOf = new Map(rows.map((r, i) => [r, labels[i] ?? null] as const));
  const sameDebtSet = (a: (typeof rows)[number], z: (typeof rows)[number]): boolean => {
    if (a === z) return true;
    const x = labelOf.get(a) ?? null;
    return x !== null && x === (labelOf.get(z) ?? null);
  };
  const point = (r: (typeof rows)[number]): DailyPoint => {
    const m = r.metrics as { totalDebtEffective?: number | null; debtPaidDownGenuineMtd?: number; newChargesMtd?: number };
    return {
      date: b.d(r.asOf),
      totalDebt: m.totalDebtEffective == null ? null : b.m(Math.round(m.totalDebtEffective * 100)),
      paidDownMtd: b.m(Math.round((m.debtPaidDownGenuineMtd ?? 0) * 100)),
      newChargesMtd: b.m(Math.round((m.newChargesMtd ?? 0) * 100)),
    };
  };
  const first = rows[0] ? point(rows[0]) : null;
  const last = rows.length > 1 ? point(rows[rows.length - 1]!) : first;
  const raw: DailyRecord = {
    from: b.d(input.from),
    to: b.d(input.to),
    days: b.n(rows.length),
    first,
    last,
    // A change in the debt total is stated only when both days sum the SAME debts (a loan added or paid off in between
    // is a change of basis, not a change in debt). A day with no recorded debt set is unknown, so no change is stated.
    debtDown: first?.totalDebt && last?.totalDebt && sameDebtSet(rows[0]!, rows[rows.length - 1]!) ? b.m(first.totalDebt.cents - last.totalDebt.cents) : null,
  };
  return {
    out: b.finish({
      today,
      meaning: "The nightly record: first and last stored day in the range. paidDownMtd and newChargesMtd are month-to-date as of that day. debtDown = total owed on the first day minus the last (positive = paid down).",
      ...raw,
    }),
    raw,
  };
}

// ── registry ───────────────────────────────────────────────────────────────
export type ToolName = "week_standing" | "budget_month" | "spend_by" | "store_spend" | "repeat_charges" | "bills" | "cash" | "debts" | "daily_record";

export interface AskToolDef {
  name: ToolName;
  description: string;
  inputSchema: z.ZodType;
  exec(input: any): Promise<ToolOut | string>;
}

/** The tools, closed over one household. `exec` returns the structured result (or an error JSON string). */
export function askToolDefs(ctx: AskContext): AskToolDef[] {
  const unwrap = <T>(r: ToolResult<T> | string): ToolOut | string => (typeof r === "string" ? r : r.out);
  return [
    {
      name: "week_standing",
      description:
        "This week (Sunday to Saturday): the weekly everyday amount, what was spent, what is left or over, for the whole amount and each weekly line; plus all spending this week. Use for 'what is left this week' and 'how is dining doing this week'.",
      inputSchema: z.object({}).strict(),
      exec: async () => (await weekStanding(ctx)).out,
    },
    {
      name: "budget_month",
      description:
        "The budget for one month: plan and spent for the month, how many lines are over and by how much in total, and each line's plan, spent, left and over. Optional month (YYYY-MM, default this month) and category (a name to look up). Use for 'what is over' and 'how are we doing on <line>'.",
      inputSchema: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), category: z.string().min(1).max(60).optional() }).strict(),
      exec: async (i) => (await budgetMonth(ctx, i)).out,
    },
    {
      name: "spend_by",
      description:
        `Spending in a date range of at most ${MAX_RANGE_DAYS} days (YYYY-MM-DD, inclusive): the total and the biggest categories (default) or stores. Use for 'how much did we spend on <period>'.`,
      inputSchema: z.object({ from: isoDate, to: isoDate, groupBy: z.enum(["category", "merchant"]).optional() }).strict(),
      exec: async (i) => unwrap(await spendBy(ctx, i)),
    },
    {
      name: "store_spend",
      description:
        `What was spent at one store (words from its name) in a range of at most ${MAX_RANGE_DAYS} days (default: this month so far): the total, the count, and the 20 newest charges.`,
      inputSchema: z.object({ store: z.string().min(2).max(60), from: isoDate.optional(), to: isoDate.optional() }).strict(),
      exec: async (i) => unwrap(await storeSpend(ctx, i)),
    },
    {
      name: "repeat_charges",
      description: "Subscriptions and repeat charges: the planned bills with their monthly size, and stores charged the same amount month after month.",
      inputSchema: z.object({}).strict(),
      exec: async () => (await repeatCharges(ctx)).out,
    },
    {
      name: "bills",
      description: "Bills: the next bill, the bills due in the next 31 days, how many are due this month, and the bills that are late (due before today, no bank row yet).",
      inputSchema: z.object({}).strict(),
      exec: async () => (await bills(ctx)).out,
    },
    {
      name: "cash",
      description: "Checking cash: the balance today and its date, the lowest projected point in the next 90 days and when, the buffer and the cushion above it.",
      inputSchema: z.object({}).strict(),
      exec: async () => (await cash(ctx)).out,
    },
    {
      name: "debts",
      description:
        "Debts: what is left in total and on each debt, the share paid off, the range of months the plan is debt-free, what was paid this month against the plan, and the next milestone.",
      inputSchema: z.object({}).strict(),
      exec: async () => (await debts(ctx)).out,
    },
    {
      name: "daily_record",
      description:
        `The nightly record over a range of at most ${MAX_METRICS_DAYS} days (YYYY-MM-DD): the first and last stored day, with total owed, paid down this month and new charges, and how much the debt moved. Use for 'how were we last week / last month'.`,
      inputSchema: z.object({ from: isoDate, to: isoDate }).strict(),
      exec: async (i) => unwrap(await dailyRecord(ctx, i)),
    },
  ];
}

/**
 * The tools as the provider's loop calls them. Every result is kept in `collected` (in call order) so the guard
 * can check the answer against exactly what the model was shown. A tool that throws answers `{"error":"unavailable"}`.
 */
export interface ToolGate {
  /** Tool calls made so far for this question (shared by the retry). */
  calls: number;
  /** Runs before a tool executes (the next model call follows it): the daily-cap check. Returns false to stop the question. */
  beforeCall?: (callsSoFar: number) => Promise<boolean>;
}

export const TOOL_LIMIT_REACHED = "tool limit reached";

export function makeAskTools(ctx: AskContext, collected: ToolOut[], gate: ToolGate = { calls: 0 }): AgentTool[] {
  return askToolDefs(ctx).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    run: async (input: unknown) => {
      if (gate.calls >= MAX_TOOL_CALLS) return toolError(t.name, TOOL_LIMIT_REACHED);
      gate.calls += 1;
      if (gate.beforeCall && !(await gate.beforeCall(gate.calls))) return toolError(t.name, "daily limit reached");
      try {
        const r = await t.exec(input);
        if (typeof r === "string") return r;
        collected.push(r);
        return modelJson(r);
      } catch {
        return toolError(t.name, "unavailable");
      }
    },
  }));
}
