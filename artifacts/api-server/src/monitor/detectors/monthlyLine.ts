import { envelopesFromLines, summarizeEnvelopes } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { OVER_FLOOR_DOLLARS } from "./weeklyLine";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// monthly_line: a monthly budget line (not one the weekly amount feeds, not a debt payment, never the extra-to-debt
// line) whose month-to-date spend is over its plan. The rows are the Overview card's: `summarizeEnvelopes` over
// `envelopesFromLines` of the Budget month's lines, the same call, the same answer. The pace detector
// (category_acceleration) says "on course to"; this one says "is".

export function detectMonthlyLine(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (w.monthLines.length === 0) return { skipped: "the budget month has no lines" };
  const month = facts.month.start.slice(0, 7);
  const summary = summarizeEnvelopes(envelopesFromLines(w.monthLines, new Set(w.weeklyCategoryIds)));
  const out: Finding[] = [];
  for (const r of summary.overRows) {
    // A line with no budget is never judged, and nothing is "over" by less than a dollar.
    if (r.weekly || r.extraToDebt || r.group === "debt" || r.noBudget || Math.round(r.over * 100) < OVER_FLOOR_DOLLARS * 100) continue;
    out.push({
      kind: "monthly_line",
      dedupeKey: `monthly_line:${r.id}:${month}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`${r.name}: ${say(r.spent)} spent of ${say(r.plan)} this month, ${say(r.over)} over.`, {
        categoryId: r.id,
        line: r.name,
        month,
        spent: r.spent,
        plan: r.plan,
        over: r.over,
      }),
    });
  }
  return out;
}
