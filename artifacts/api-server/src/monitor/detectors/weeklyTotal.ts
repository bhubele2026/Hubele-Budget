import { envelopeRow } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { OVER_FLOOR_DOLLARS, WEEKLY_WARN_FRACTION } from "./weeklyLine";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// weekly_total: the sum of this week's weekly split lines against the weekly total (the lines add up to the weekly
// amount: that is what makes a split valid). Same thresholds and stepping as weekly_line.

export function detectWeeklyTotal(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (!w.week.lines) return { skipped: "no weekly split is set" };
  const spentC = w.week.lines.reduce((t, l) => t + cents(l.spent), 0);
  const capC = w.week.lines.reduce((t, l) => t + cents(l.amount), 0);
  const row = envelopeRow({ id: "week", name: "Week", group: "everyday", plan: capC / 100, spent: spentC / 100, weekly: true });
  const over = cents(row.over);
  const base = { weekStart: w.week.start, weekEnd: w.week.end, spent: row.spent, cap: row.plan };
  const out: Finding[] = [];
  if (over >= OVER_FLOOR_DOLLARS * 100) {
    out.push({
      kind: "weekly_total",
      dedupeKey: `weekly_total:household:${w.week.start}`,
      severity: "high",
      confidence: "confirmed",
      payload: withSummary(`Everyday spending: ${say(row.spent)} of ${say(row.plan)} this week, ${say(row.over)} over.`, { ...base, over: row.over, step: 1 }),
    });
  } else if (capC > 0 && spentC >= capC * WEEKLY_WARN_FRACTION) {
    out.push({
      kind: "weekly_total",
      dedupeKey: `weekly_total:household:${w.week.start}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`Everyday spending: ${say(row.spent)} of ${say(row.plan)} this week.`, { ...base, step: 0 }),
    });
  }
  return out;
}
