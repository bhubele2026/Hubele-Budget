import { addMonthsISO, plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { shortHash } from "../hash";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import { addDays, needLearned } from "./learnedHelpers";

// renewal_ahead: a merchant charged ONCE in the last 13 months, 11 to 13 months ago (the nightly baseline's
// `yearly` kind), not monthly, not covered by a plan: it likely renews 12 months after that charge. Raised when that
// date falls in the next 14 days. Skips when the stored history is shorter than 11 months (a year-old charge cannot
// be seen yet).

export const RENEWAL_MIN_HISTORY_MONTHS = 11;
export const RENEWAL_AHEAD_DAYS = 14;

export function detectRenewalAhead(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const L = needLearned(facts);
  if ("skipped" in L) return L;
  if (L.historyMonths < RENEWAL_MIN_HISTORY_MONTHS) return { skipped: `stored history is shorter than ${RENEWAL_MIN_HISTORY_MONTHS} months` };
  const covered = new Set(w.plannedSignatures.map(shortHash));
  const planned = new Set(w.plannedTxnIds);
  const end = addDays(facts.todayISO, RENEWAL_AHEAD_DAYS);
  const out: Finding[] = [];
  for (const y of L.yearly) {
    if (covered.has(y.hash) || planned.has(y.txnId)) continue;
    if (L.merchants[y.hash]) continue; // charged since: not a yearly one
    const renews = addMonthsISO(y.date, 12);
    if (renews < facts.todayISO || renews > end) continue;
    out.push({
      kind: "renewal_ahead",
      dedupeKey: `renewal_ahead:${y.hash}:${renews}`,
      severity: "info",
      confidence: "estimate",
      payload: withSummary(`A charge from ${plainDay(y.date)} likely renews around ${plainDay(renews)}, about ${say(y.amount)}.`, {
        merchantHash: y.hash,
        txnIds: [y.txnId],
        amount: y.amount,
        lastDate: y.date,
        renewsOn: renews,
        categoryId: y.categoryId,
      }),
    });
  }
  return out;
}
