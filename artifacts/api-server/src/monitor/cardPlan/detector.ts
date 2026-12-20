import type { Finding, MonitorFacts } from "../types";
import { withSummary, type CheckResult } from "../detectors/watchHelpers";
import { buildCardPlanReport } from "./checks";
import type { CardPlanReport, PlanLine } from "./types";

// (Watch: card plan) The Watch check: the day's report's flagged lines become findings through the Watch's own store.
// One finding per flagged line, keyed `card_plan:<line key>` (stable, so two looks in a day touch the same rows and a
// cleared line closes by itself). A line names its rows in `facts.txnIds`, which the Watch page already opens.

export function findingsOf(report: CardPlanReport): Finding[] {
  const lines: PlanLine[] = [...report.broken, ...report.comingUp].filter((l) => l.flag);
  return lines.map((l) => ({
    kind: "card_plan" as const,
    dedupeKey: `card_plan:${l.key}`,
    severity: l.severity,
    confidence: "confirmed" as const,
    payload: withSummary(l.text, { check: l.check, ruleRef: l.ruleRef, txnIds: l.txnIds, ...(l.figures ?? {}) }),
  }));
}

export function detectCardPlan(facts: MonitorFacts): CheckResult {
  const cp = facts.cardPlan;
  if (!cp) return { skipped: "the household has no card-plan rules" };
  if (cp.rules.length === 0) {
    // Rules removed or switched off while card-plan findings are still open: the check runs and finds nothing, so the store closes them.
    if (facts.learned?.openKeys.some((k) => k.startsWith("card_plan:"))) return [];
    return { skipped: "the household has no card-plan rules" };
  }
  // The Watch runs this once per household day (a manual look runs it again).
  if (cp.doneToday) return { skipped: "today's card-plan look is already made" };
  return findingsOf(buildCardPlanReport(cp));
}
