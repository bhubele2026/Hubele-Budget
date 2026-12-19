import type { Detector, Finding, FindingKind, MonitorFacts } from "../types";
import { detectBigCharge } from "./bigCharge";
import { detectBillLate } from "./billLate";
import { detectCardCreep } from "./cardCreep";
import { detectCashUnderCushion } from "./cashUnderCushion";
import { detectDebtPace } from "./debtPace";
import { detectMonthlyLine } from "./monthlyLine";
import { detectNewSubscription } from "./newSubscription";
import { detectRepeatUnplanned } from "./repeatUnplanned";
import { detectWeeklyLine } from "./weeklyLine";
import { detectWeeklyTotal } from "./weeklyTotal";
import { isSkip, type CheckResult } from "./watchHelpers";
import { detectBankStale } from "./bankStale";
import { detectBillIncrease } from "./billIncrease";
import { detectCategoryAcceleration } from "./categoryAcceleration";
import { detectDuplicateCharge } from "./duplicateCharge";
import { detectGoalBehind } from "./goalBehind";
import { detectShortfall } from "./shortfall";

// Every detector the monitor runs. (PR-C) `goal_behind` joined with the goals
// table; its kind was already in the enum and the CHECK.

export const DETECTORS: ReadonlyArray<{ kind: FindingKind; run: Detector }> = [
  { kind: "bill_increase", run: detectBillIncrease },
  { kind: "category_acceleration", run: detectCategoryAcceleration },
  { kind: "shortfall_before_income", run: detectShortfall },
  { kind: "duplicate_charge", run: detectDuplicateCharge },
  { kind: "goal_behind", run: detectGoalBehind },
  { kind: "bank_stale", run: detectBankStale },
];

export const DETECTED_KINDS: ReadonlyArray<FindingKind> = DETECTORS.map((d) => d.kind);

// (Watch W1) The new checks. Each returns findings, or `{ skipped }` with the reason its inputs were missing.
export const WATCH_CHECKS: ReadonlyArray<{ kind: FindingKind; run: (facts: MonitorFacts) => CheckResult }> = [
  { kind: "weekly_line", run: detectWeeklyLine },
  { kind: "weekly_total", run: detectWeeklyTotal },
  { kind: "monthly_line", run: detectMonthlyLine },
  { kind: "repeat_unplanned", run: detectRepeatUnplanned },
  { kind: "new_subscription", run: detectNewSubscription },
  { kind: "big_charge", run: detectBigCharge },
  { kind: "bill_late", run: detectBillLate },
  { kind: "cash_under_cushion", run: detectCashUnderCushion },
  { kind: "debt_pace", run: detectDebtPace },
  { kind: "card_creep", run: detectCardCreep },
];

export type CheckDetail = { status: "ran"; found: number } | { status: "skipped"; reason: string } | { status: "failed"; reason: string };

/**
 * Every check the Watch makes: the ten new ones, and ONLY those. The six monitor detectors stay with `monitor/run.ts`,
 * which writes the Activity rows (`agent_actions`) for what they find. A check that throws fails alone.
 */
export function runWatchChecks(facts: MonitorFacts): { findings: Finding[]; ranKinds: FindingKind[]; detail: Record<string, CheckDetail> } {
  const findings: Finding[] = [];
  const ranKinds: FindingKind[] = [];
  const detail: Record<string, CheckDetail> = {};
  const all = WATCH_CHECKS;
  for (const c of all) {
    try {
      const r = c.run(facts);
      if (isSkip(r)) {
        detail[c.kind] = { status: "skipped", reason: r.skipped };
        continue;
      }
      findings.push(...r);
      ranKinds.push(c.kind);
      detail[c.kind] = { status: "ran", found: r.length };
    } catch (err) {
      // A check that breaks must not stop the others, nor clear what it noticed before: its kind stays out of ranKinds.
      detail[c.kind] = { status: "failed", reason: (err instanceof Error ? err.message : String(err)).slice(0, 160) };
    }
  }
  return { findings, ranKinds, detail };
}

export function runDetectors(facts: MonitorFacts): Finding[] {
  return DETECTORS.flatMap((d) => d.run(facts));
}

export {
  detectBankStale,
  detectBillIncrease,
  detectCategoryAcceleration,
  detectDuplicateCharge,
  detectGoalBehind,
  detectShortfall,
};
