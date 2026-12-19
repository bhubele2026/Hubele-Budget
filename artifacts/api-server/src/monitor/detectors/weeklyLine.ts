import { envelopeRow } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts, WatchWeekLine } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// weekly_line: this week's (Sunday to Saturday) spend in each weekly split line against that line's weekly amount.
// "Over" is the Overview card's own rule (`envelopeRow`, avalanche-core: over = spent - plan), so the same data gives
// the same answer. ONE finding per line per week, updated in place; `facts.step` says how far along it is:
// 0 = heads-up at 80% (watch), 1 = over (high), 2 and up = each further $20 over. A line is not "over" until it is $1
// over (no "$0 over"): under that it stays a heads-up.

export const WEEKLY_WARN_FRACTION = 0.8;
export const WEEKLY_OVER_STEP_DOLLARS = 20;
/** Nothing is "over" by less than a dollar. */
export const OVER_FLOOR_DOLLARS = 1;

/** Which step of being over: 1 from $1 to $20 over, 2 for the next $20, and so on. */
export function overStep(overCents: number): number {
  return Math.floor((overCents - 1) / (WEEKLY_OVER_STEP_DOLLARS * 100)) + 1;
}

/** One weekly line's row: the Overview card's own rule. The morning text reads the same row, never its own maths. */
export function weekLineRow(l: WatchWeekLine) {
  return envelopeRow({ id: l.categoryId, name: l.name, group: "everyday", plan: l.amount, spent: l.spent, weekly: true });
}

export function detectWeeklyLine(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (!w.week.lines) return { skipped: "no weekly split is set" };
  const out: Finding[] = [];
  for (const l of w.week.lines) {
    const row = weekLineRow(l);
    const plan = cents(row.plan);
    const spent = cents(row.spent);
    const over = cents(row.over);
    const base = { categoryId: l.categoryId, weekStart: w.week.start, weekEnd: w.week.end, spent: row.spent, amount: row.plan };
    if (over >= OVER_FLOOR_DOLLARS * 100) {
      const step = overStep(over);
      out.push({
        kind: "weekly_line",
        dedupeKey: `weekly_line:${l.categoryId}:${w.week.start}`,
        severity: "high",
        confidence: "confirmed",
        payload: withSummary(`${l.name}: ${say(row.spent)} spent of ${say(row.plan)} this week, ${say(row.over)} over.`, {
          ...base,
          over: row.over,
          step,
          line: l.name,
        }),
      });
    } else if (plan > 0 && spent >= plan * WEEKLY_WARN_FRACTION) {
      out.push({
        kind: "weekly_line",
        dedupeKey: `weekly_line:${l.categoryId}:${w.week.start}`,
        severity: "watch",
        confidence: "confirmed",
        payload: withSummary(`${l.name}: ${say(row.spent)} spent of ${say(row.plan)} this week.`, {
          ...base,
          fraction: Math.round((spent / plan) * 10000) / 10000,
          step: 0,
          line: l.name,
        }),
      });
    }
  }
  return out;
}
