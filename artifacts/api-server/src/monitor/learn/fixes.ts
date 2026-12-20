import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { rankFixesWith, trendOf, type FixCandidate, type RankedFix } from "@workspace/avalanche-core";
import { budgetCategoriesTable, db, forecastResolutionsTable, recurringItemsTable, transactionsTable, watchBaselinesTable } from "@workspace/db";
import { loadPlanDebts } from "../../lib/debtPlan";
import { loadDebtFreePlan } from "../../lib/planDebtFree";
import { merchantSignature } from "../../lib/merchantNameExtract";
import { displayNameOf, loadMerchantAliases } from "../../lib/merchantDisplay";
import { shortHash } from "../hash";
import type { CategoryBaseline, LineBaseline, MerchantBaseline } from "../types";
import { BASELINE_KIND } from "./baselines";
import { TREND_MIN_DOLLARS, TREND_PERCENT } from "../detectors/categoryTrend";

// (Watch W3) THE RANKED FIX. Candidates come from the stored baselines; each is scored by `rankedFixes`
// (avalanche-core) on the household's REAL plan (`lib/planDebtFree.ts`): the weekly plan when the extra is weekly,
// the monthly plan otherwise, the same plan the Debt page shows. The header month is the plan's month, and a cut's
// "sooner" is the plan's month minus the same plan re-run with the cut's dollars added to its extra. Computed on read,
// so it follows the plan the next time it is read. Returns the top 5.
//
// Candidates:
//   repeat_charge   a merchant charged in 3 or more months that no plan covers (not named like an active recurring item,
//                   none of its charges matched to a plan, not in a bill's category, not in a weekly line's category):
//                   the median monthly total.
//   line_overshoot  a weekly line's average weekly overshoot over the last 6 full weeks, x 4.33 a month.
//   category_trend  a category's monthly rise (the same 20% and $25 as the `category_trend` check).

export const WEEKS_PER_MONTH = 4.33;
export const FIXES_SHOWN = 5;
export const CANDIDATES_SCORED = 40;
const r2 = (n: number): number => Math.round(n * 100) / 100;

export interface FixView {
  id: string;
  kind: RankedFix["kind"];
  name: string;
  monthly: number;
  daysSooner: number | null;
  monthsSooner: number | null;
  getsOutOfDebt: boolean;
  interestSaved: number | null;
  debtFreeMonth: string | null;
}

export interface FixesResult {
  /** The plan as set. */
  debtFreeMonth: string | null;
  skipped: string | null;
  fixes: FixView[];
}

export async function loadRankedFixes(householdId: string, ownerUserId: string, _todayISO: string): Promise<FixesResult> {
  const [debts, baselines, items, matched, cats] = await Promise.all([
    loadPlanDebts(householdId),
    db.select().from(watchBaselinesTable).where(eq(watchBaselinesTable.householdId, householdId)),
    db
      .select({ name: recurringItemsTable.name, kind: recurringItemsTable.kind, active: recurringItemsTable.active, categoryId: recurringItemsTable.categoryId })
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId)),
    db
      .select({ txnId: forecastResolutionsTable.matchedTxnId })
      .from(forecastResolutionsTable)
      .where(and(eq(forecastResolutionsTable.householdId, householdId), eq(forecastResolutionsTable.status, "matched"), isNotNull(forecastResolutionsTable.matchedTxnId))),
    db.select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name }).from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId)),
  ]);
  if (debts.sim.length === 0) return { debtFreeMonth: null, skipped: "no debt is in the plan", fixes: [] };
  if (baselines.length === 0) return { debtFreeMonth: null, skipped: "H2 has not learned this household yet", fixes: [] };

  const active = items.filter((i) => i.active === "true");
  const covered = new Set(active.map((i) => shortHash(merchantSignature(i.name))));
  const billCategories = new Set(active.filter((i) => i.kind === "bill" && i.categoryId).map((i) => i.categoryId as string));
  const matchedIds = new Set(matched.map((m) => m.txnId as string));
  const catName = new Map(cats.map((c) => [c.id, c.name]));

  // A store inside a weekly split line belongs to that line (its own overshoot candidate below), never to a "repeat charge".
  const lineCategories = new Set(baselines.filter((b) => b.kind === BASELINE_KIND.line).map((b) => b.key));
  const candidates: FixCandidate[] = [];
  const names = new Map<string, string>();
  const sampleTxn = new Map<string, string>();
  const repeatMonths = new Map<string, number[]>();
  for (const b of baselines) if (b.kind === BASELINE_KIND.repeatMerchant) repeatMonths.set(b.key, ((b.stats as { months: Array<{ total: number }> }).months ?? []).map((m) => m.total));

  for (const b of baselines) {
    const s = b.stats as unknown;
    if (b.kind === BASELINE_KIND.merchant) {
      const m = s as MerchantBaseline;
      const months = repeatMonths.get(m.hash);
      if (!months || m.monthsCharged < 3 || covered.has(m.hash)) continue;
      if (m.categoryId && (billCategories.has(m.categoryId) || lineCategories.has(m.categoryId))) continue;
      if (m.charges.some((c) => matchedIds.has(c.id))) continue;
      const sorted = [...months].sort((a, c) => a - c);
      const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
      const id = `repeat_charge:${m.hash}`;
      candidates.push({ id, kind: "repeat_charge", monthly: r2(mid) });
      if (m.charges[0]) sampleTxn.set(id, m.charges[0].id);
    } else if (b.kind === BASELINE_KIND.line) {
      const l = s as LineBaseline;
      if (l.habitWeeks <= 0 || l.overWeeks <= 0) continue;
      const weekly = (l.avgOvershoot * l.overWeeks) / l.habitWeeks;
      const id = `line_overshoot:${l.categoryId}`;
      candidates.push({ id, kind: "line_overshoot", monthly: r2(weekly * WEEKS_PER_MONTH) });
      names.set(id, catName.get(l.categoryId) ?? "A weekly line");
    } else if (b.kind === BASELINE_KIND.category) {
      const c = s as CategoryBaseline;
      const t = c.monthly ? trendOf(c.monthly.months.map((m) => m.total)) : null;
      if (!t || t.before <= 0) continue;
      if (Math.round(t.recent * 100) * 100 < Math.round(t.before * 100) * (100 + TREND_PERCENT) || Math.round(t.rise * 100) < TREND_MIN_DOLLARS * 100) continue;
      const id = `category_trend:${c.categoryId}`;
      candidates.push({ id, kind: "category_trend", monthly: t.rise });
      names.set(id, catName.get(c.categoryId) ?? "A category");
    }
  }
  candidates.sort((a, b) => b.monthly - a.monthly || a.id.localeCompare(b.id));
  const scored = candidates.slice(0, CANDIDATES_SCORED);
  // One plan load; each distinct candidate amount is one re-run of that plan (at most CANDIDATES_SCORED, plus the base).
  const plan = await loadDebtFreePlan(householdId, ownerUserId, { withRuns: true });
  if (!plan.available) return { debtFreeMonth: null, skipped: "no plan to run", fixes: [] };
  const ranked = rankFixesWith(plan.runWith, scored);
  const top = ranked.fixes.slice(0, FIXES_SHOWN);

  // A store's name is read now from its own row; it is never stored on a baseline.
  const ids = top.map((f) => sampleTxn.get(f.id)).filter((x): x is string => !!x);
  if (ids.length) {
    const rows = await db
      .select({ id: transactionsTable.id, description: transactionsTable.description })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, ids)));
    // The same name every other page shows: the household's alias, else the cleaned bank text (never the raw capitals).
    const aliases = await loadMerchantAliases(householdId);
    const byTxn = new Map(rows.map((r) => [r.id, displayNameOf(r.description, aliases).trim().replace(/\s+/g, " ").slice(0, 60)]));
    for (const f of top) {
      const t = sampleTxn.get(f.id);
      if (t && byTxn.has(t)) names.set(f.id, byTxn.get(t)!);
    }
  }
  return {
    debtFreeMonth: ranked.base.debtFreeMonth,
    skipped: null,
    fixes: top.map((f) => ({
      id: f.id,
      kind: f.kind,
      name: names.get(f.id) ?? "A repeat charge",
      monthly: f.monthly,
      daysSooner: f.daysSooner,
      monthsSooner: f.monthsSooner,
      getsOutOfDebt: f.getsOutOfDebt,
      interestSaved: f.interestSaved,
      debtFreeMonth: f.debtFreeMonth,
    })),
  };
}
