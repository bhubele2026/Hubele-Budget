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
import { detectCategoryTrend } from "./categoryTrend";
import { detectFeesInterest } from "./feesInterest";
import { detectLineHabit } from "./lineHabit";
import { detectPaceAhead, paceKey, warnKey } from "./paceAhead";
import { detectPriceCreep } from "./priceCreep";
import { detectRenewalAhead } from "./renewalAhead";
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
  // (Watch W3) The learned checks: what is normal for this household, from `watch_baselines`.
  { kind: "pace_ahead", run: detectPaceAhead },
  { kind: "price_creep", run: detectPriceCreep },
  { kind: "renewal_ahead", run: detectRenewalAhead },
  { kind: "line_habit", run: detectLineHabit },
  { kind: "category_trend", run: detectCategoryTrend },
  { kind: "fees_interest", run: detectFeesInterest },
];

/**
 * (Watch W3) One finding per line per week from the heads-up pair: when `pace_ahead` speaks for a line this week,
 * the 80% heads-up for the same line and week is dropped (its twin is already telling the household). The "over"
 * finding is never dropped.
 */
export function dropSharedHeadsUp(findings: Finding[]): Finding[] {
  const pace = new Set(findings.filter((f) => f.kind === "pace_ahead").map((f) => f.dedupeKey));
  if (pace.size === 0) return findings;
  return findings.filter((f) => {
    if (f.kind !== "weekly_line" || f.severity === "high") return true;
    const facts = ((f.payload.facts ?? {}) as { categoryId?: string; weekStart?: string });
    if (!facts.categoryId || !facts.weekStart) return true;
    return !(f.dedupeKey === warnKey(facts.categoryId, facts.weekStart) && pace.has(paceKey(facts.categoryId, facts.weekStart)));
  });
}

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
  return { findings: dropSharedHeadsUp(findings), ranKinds, detail };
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
