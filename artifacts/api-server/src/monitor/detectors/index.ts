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
import { detectPaceAhead, paceKey } from "./paceAhead";
import { detectPriceCreep } from "./priceCreep";
import { detectRenewalAhead } from "./renewalAhead";
import { detectCardPlan } from "../cardPlan/detector";
import { detectOnItsWay } from "./onItsWay";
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
  // (Watch: card plan) Once per household day: the household's own card-plan rules against its stored rows.
  { kind: "card_plan", run: detectCardPlan },
  // (Watch: on its way) A card payment held against checking for more than 7 days with no bank debit.
  { kind: "on_its_way", run: detectOnItsWay },
];

/**
 * (Watch W3) One open finding per line per week across the pair. While `pace_ahead` speaks for a line this week, the
 * step-0 heads-up (80%) of the same line and week is not created. Step 1 and up (over) is never dropped: it is created,
 * and `pace_ahead`, which no longer fires once the line is over, closes.
 */
export function dropSharedHeadsUp(findings: Finding[]): Finding[] {
  const pace = new Set(findings.filter((f) => f.kind === "pace_ahead").map((f) => f.dedupeKey));
  if (pace.size === 0) return findings;
  return findings.filter((f) => {
    if (f.kind !== "weekly_line") return true;
    const facts = (f.payload.facts ?? {}) as { categoryId?: string; weekStart?: string; step?: number };
    if (!facts.categoryId || !facts.weekStart || (facts.step ?? 0) >= 1) return true;
    return !pace.has(paceKey(facts.categoryId, facts.weekStart));
  });
}

/**
 * (Watch: card plan) One open finding per recurring charge across the pair. `repeat_unplanned` already speaks for a charge
 * (two months, the same amount, a steady day, no plan); while it does, the card-plan finding of the same merchant is not
 * filed (the Card plan list on the Watch page still names it).
 */
export function dropSharedRecurring(findings: Finding[], openKeys: ReadonlyArray<string> = []): Finding[] {
  const spoken = new Set([...findings.filter((f) => f.kind === "repeat_unplanned").map((f) => f.dedupeKey), ...openKeys.filter((k) => k.startsWith("repeat_unplanned:"))]);
  if (spoken.size === 0) return findings;
  return findings.filter((f) => !(f.kind === "card_plan" && f.dedupeKey.startsWith("card_plan:recurring:") && spoken.has(`repeat_unplanned:${f.dedupeKey.slice("card_plan:recurring:".length)}`)));
}

/**
 * (Watch: card plan) One finding per interest charge. A card-plan interest finding (a card's own interest row) is not
 * filed while a `fees_interest` finding of the same look speaks for the same amount on the same day (the debt feed's
 * nightly posting of it); the card-plan report line itself stays.
 */
export function dropSharedInterest(findings: Finding[]): Finding[] {
  const spoken = new Set(
    findings
      .filter((f) => f.kind === "fees_interest")
      .map((f) => (f.payload.facts ?? {}) as { date?: string; interest?: number })
      .filter((x) => typeof x.date === "string" && typeof x.interest === "number")
      .map((x) => `${x.date}:${Math.round(x.interest! * 100)}`),
  );
  if (spoken.size === 0) return findings;
  return findings.filter((f) => {
    if (f.kind !== "card_plan" || !f.dedupeKey.startsWith("card_plan:interest:")) return true;
    const x = (f.payload.facts ?? {}) as { date?: string; amount?: number };
    return !(typeof x.date === "string" && typeof x.amount === "number" && spoken.has(`${x.date}:${Math.round(x.amount * 100)}`));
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
  return { findings: dropSharedInterest(dropSharedRecurring(dropSharedHeadsUp(findings), facts.learned?.openKeys)), ranKinds, detail };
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
