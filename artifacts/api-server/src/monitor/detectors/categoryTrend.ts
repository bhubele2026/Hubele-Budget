import { trendOf } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import { monthKeyOf, needLearned } from "./learnedHelpers";

// category_trend: a category whose monthly spend rose 20% and at least $25, comparing the median of the last 3 full
// months to the median of the 3 months before. The months' totals are `buildSpendingFacts` of each calendar month
// (what Reports shows). Skips under 6 full months of history. A bill's category is left to `bill_increase`.

export const TREND_PERCENT = 20;
export const TREND_MIN_DOLLARS = 25;

export function detectCategoryTrend(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const L = needLearned(facts);
  if ("skipped" in L) return L;
  const billCats = new Set(facts.categories.filter((c) => c.isBillCategory).map((c) => c.categoryId));
  const withMonths = Object.values(L.categories).filter((c) => c.monthly);
  if (!withMonths.some((c) => c.monthly!.months.length >= 6)) return { skipped: "fewer than 6 full months of history" };
  const names = new Map(w.monthLines.map((l) => [l.categoryId, l.categoryName]));
  const out: Finding[] = [];
  for (const c of withMonths) {
    if (billCats.has(c.categoryId)) continue;
    const t = trendOf(c.monthly!.months.map((m) => m.total));
    if (!t || t.before <= 0) continue;
    if (cents(t.recent) * 100 < cents(t.before) * (100 + TREND_PERCENT) || cents(t.rise) < TREND_MIN_DOLLARS * 100) continue;
    const name = names.get(c.categoryId) ?? "A category";
    out.push({
      kind: "category_trend",
      dedupeKey: `category_trend:${c.categoryId}:${monthKeyOf(facts.todayISO)}`,
      severity: "info",
      confidence: "estimate",
      payload: withSummary(`${name} has crept up: about ${say(t.recent)} a month lately, from ${say(t.before)} before.`, {
        categoryId: c.categoryId,
        line: name,
        month: monthKeyOf(facts.todayISO),
        recentMedian: t.recent,
        beforeMedian: t.before,
        rise: t.rise,
        months: c.monthly!.months.slice(-6).map((m) => m.total),
      }),
    });
  }
  return out;
}
