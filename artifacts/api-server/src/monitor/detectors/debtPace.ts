import { plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// debt_pace: on the weekly cadence, a payment day that has already passed, whose plan amount was above $0.005, and
// that is neither paid ("We paid it") nor answered. The plan is the one GET /avalanche/weekly returns
// (`loadWeeklyAvalanchePlan`); it lists payment days from today on and forgets a day once it passes, so the Watch
// remembers each look's next payment day and amount (`watch_runs.detail.debtWeek`) and judges it the day after. A
// week whose plan amount was $0 (nothing safe to pay) is never a finding. Monthly cadence: not judged before the
// month's payment day has passed, and the month-end read is not built yet, so it is skipped with that reason.

export function detectDebtPace(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const d = w.debt;
  if (!d.weekly) return { skipped: "monthly cadence: judged only after the month's payment day has passed" };
  const m = d.missedWeek;
  if (!m) return [];
  const f: Finding = {
    kind: "debt_pace",
    dedupeKey: `debt_pace:week:${m.date}`,
    severity: "watch",
    confidence: "confirmed",
    payload: withSummary(`The avalanche payment of ${say(m.due)} for ${plainDay(m.date)} is not marked paid.`, { kind: "week_unpaid", payDate: m.date, due: m.due }),
  };
  return [f];
}
