import { plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import { addDays, needLearned } from "./learnedHelpers";

// fees_interest: interest or a fee newly posted on a debt since yesterday. The figures are the Debt page's own
// nightly decomposition (`debt_progress_snapshots.interest` / `.fees`, written by `decomposeDelta` from the debt's
// ledger events of kind interest / fee). They are filled ONLY for a debt whose bank feed records those events; for any
// other debt they read 0, which means "not recorded", not "none". So the check runs only when some debt of the
// household has such a feed, and it only ever reports a posted amount, never an absence. A fee is `watch`, interest `info`.

export function detectFeesInterest(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const L = needLearned(facts);
  if ("skipped" in L) return L;
  if (!L.debtFeedExists) return { skipped: "no debt has a feed that records interest or fees" };
  const since = addDays(facts.todayISO, -1);
  const out: Finding[] = [];
  for (const p of L.debtPostings) {
    if (p.asOf < since) continue;
    if (cents(p.fees) > 0) {
      out.push({
        kind: "fees_interest",
        dedupeKey: `fees_interest:${p.debtId}:${p.asOf}:fee`,
        severity: "watch",
        confidence: "confirmed",
        payload: withSummary(`${p.name}: a fee of ${say(p.fees)} posted on ${plainDay(p.asOf)}.`, { debtId: p.debtId, debt: p.name, date: p.asOf, fees: p.fees, amount: p.fees }),
      });
    }
    if (cents(p.interest) > 0) {
      out.push({
        kind: "fees_interest",
        dedupeKey: `fees_interest:${p.debtId}:${p.asOf}:interest`,
        severity: "info",
        confidence: "confirmed",
        payload: withSummary(`${p.name}: interest of ${say(p.interest)} posted on ${plainDay(p.asOf)}.`, { debtId: p.debtId, debt: p.name, date: p.asOf, interest: p.interest, amount: p.interest }),
      });
    }
  }
  return out;
}
