import { envelopesFromLines, summarizeEnvelopes } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// monthly_line (fix pass 3, item 4): ONE line for everything Budget already shows as over. Budget lists every over
// line; the Watch used to repeat each of them as its own finding (11 of 22 open). It keeps ONE: "9 lines over, $3,410",
// which opens Budget. The count and the dollars are `summarizeEnvelopes(envelopesFromLines(...))`'s `overCount` and
// `overTotal`: the very call the Budget page makes over the same month lines, so they equal the page to the cent.
// The pace detector (category_acceleration) says "on course to"; this one says "is".

/** "9 lines over, $3,410" (singular: "1 line over, $40"). */
export function overLinesSummary(count: number, total: number): string {
  return `${count} ${count === 1 ? "line" : "lines"} over, ${say(total)}`;
}

export function detectMonthlyLine(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (w.monthLines.length === 0) return { skipped: "the budget month has no lines" };
  const month = facts.month.start.slice(0, 7);
  const summary = summarizeEnvelopes(envelopesFromLines(w.monthLines, new Set(w.weeklyCategoryIds)));
  if (summary.overCount === 0) return [];
  const out: Finding[] = [
    {
      kind: "monthly_line",
      dedupeKey: `monthly_line:over:${month}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(overLinesSummary(summary.overCount, summary.overTotal), {
        kind: "over_lines",
        month,
        count: summary.overCount,
        total: summary.overTotal,
        // The finding's step is how many lines are over: one more line is a new step (the morning text can say so), and
        // it shows again after a person answered it (`store.ts`).
        step: summary.overCount,
      }),
    },
  ];
  return out;
}
