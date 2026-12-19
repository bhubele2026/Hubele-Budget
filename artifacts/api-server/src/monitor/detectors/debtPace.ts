import type { Finding, MonitorFacts } from "../types";
import { weeklyShare } from "../../lib/avalancheWeekly";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// debt_pace, two ways the avalanche can slip:
//  (a) this week's payment day has passed and the week is still unpaid. "Paid" is the Debt page's: a live "We paid it"
//      for that day, or a settling answer on it (`avalanche_week_payments`, the forecast's answers).
//  (b) the month's avalanche payments so far (the Budget page's "Avalanche payment $X of $Y" line) are behind the
//      straight-line pace of the plan amount by more than one weekly payment (`weeklyShare`, the planner's own).

export function detectDebtPace(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const d = w.debt;
  if (d.planMonthly === null || d.avalancheMtd === null) return { skipped: "the budget has no avalanche payment line" };
  if (d.planMonthly <= 0) return { skipped: "the avalanche plan amount is zero" };
  const out: Finding[] = [];
  if (d.weekly && d.payDate && facts.todayISO > d.payDate && !d.payDateAnswered) {
    out.push({
      kind: "debt_pace",
      dedupeKey: `debt_pace:week:${d.payDate}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`The avalanche payment for ${d.payDate} is not marked paid.`, { kind: "week_unpaid", payDate: d.payDate, planMonthly: d.planMonthly }),
    });
  }
  const weekly = weeklyShare(d.planMonthly);
  const expected = (cents(d.planMonthly) * facts.month.dayOfMonth) / facts.month.daysInMonth / 100;
  const behind = Math.round((expected - d.avalancheMtd) * 100) / 100;
  if (cents(behind) > cents(weekly)) {
    out.push({
      kind: "debt_pace",
      dedupeKey: `debt_pace:month:${facts.month.start.slice(0, 7)}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`Avalanche payments are ${say(d.avalancheMtd)} of ${say(d.planMonthly)} this month, ${say(behind)} behind pace.`, {
        kind: "month_behind",
        paid: d.avalancheMtd,
        planMonthly: d.planMonthly,
        expected: Math.round(expected * 100) / 100,
        behind,
        weeklyPayment: weekly,
      }),
    });
  }
  return out;
}
