// (Watch W3) "Which one cut gets us out of debt soonest." Pure: no I/O.
//
// A candidate is an amount a month the household could stop spending. For each one the question is: if that amount
// went to the debt plan every month, how many days sooner is the household debt-free? The answer is a reading of the
// app's OWN payoff simulation: `debtFreeRange` (debtPlan.ts, the function behind the Debt page's debt-free range),
// run with `extraMonthly + amount` and read at its "base" run, against the same call with the plan as set. Nothing
// here is a second simulator; with an amount of 0 it reproduces the page's own base run exactly (tested).
//
// Granularity: `debtFreeRange` reports the debt-free MONTH, so "days sooner" is the number of days between the first
// day of the plan's month and the first day of the faster month, a multiple of the months gained. Interest saved is
// to the cent and breaks ties.

import { debtFreeRange, type PlanDebt } from "./debtPlan";

export type FixKind = "repeat_charge" | "line_overshoot" | "category_trend";

export interface FixCandidate {
  id: string;
  kind: FixKind;
  /** Dollars a month. */
  monthly: number;
}

export interface RankedFix extends FixCandidate {
  /** Whole days sooner the household is debt-free (first-of-month to first-of-month); null when the plan as set never gets there. */
  daysSooner: number | null;
  /** Whole months sooner (the difference of the two debt-free months); null when the plan as set never gets there. This is what is PRINTED. */
  monthsSooner: number | null;
  /** True when this extra amount lets a plan that never finishes finish. */
  getsOutOfDebt: boolean;
  /** Dollars of interest not paid; null when either run never finishes. */
  interestSaved: number | null;
  /** `YYYY-MM` with the extra amount; null when it still never finishes. */
  debtFreeMonth: string | null;
}

export interface RankedFixes {
  /** The plan as set: its debt-free month and interest (the page's base run). */
  base: { debtFreeMonth: string | null; totalInterest: number | null };
  fixes: RankedFix[];
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const monthIndex = (m: string): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
const monthStartNum = (m: string): number => Math.round(Date.parse(`${m}-01T00:00:00Z`) / 86_400_000);

/** One run of a plan: its debt-free month (`YYYY-MM`) and the interest it pays, null when it never finishes. */
export interface PlanRunResult {
  debtFreeMonth: string | null;
  totalInterest: number | null;
}

/**
 * The ranking over ANY plan: `run(extra)` is that plan re-run with `extra` more dollars a month (0 = the plan as set).
 * `rankedFixes` below feeds it the monthly run; Watch feeds it the household's real plan (the weekly one when the extra
 * is weekly). The ordering and the figures are the same either way.
 */
export function rankFixesWith(run: (addMonthly: number) => PlanRunResult, candidates: readonly FixCandidate[]): RankedFixes {
  const baseRun = run(0);
  const base = { debtFreeMonth: baseRun.debtFreeMonth, totalInterest: baseRun.totalInterest };
  const memo = new Map<number, PlanRunResult>();
  const runOnce = (add: number): PlanRunResult => {
    const hit = memo.get(add);
    if (hit) return hit;
    const r = run(add);
    memo.set(add, r);
    return r;
  };
  const fixes: RankedFix[] = candidates
    .filter((c) => c.monthly > 0)
    .map((c) => {
      const r = runOnce(c.monthly);
      const days =
        base.debtFreeMonth && r.debtFreeMonth ? monthStartNum(base.debtFreeMonth) - monthStartNum(r.debtFreeMonth) : null;
      return {
        ...c,
        daysSooner: days,
        monthsSooner: base.debtFreeMonth && r.debtFreeMonth ? monthIndex(base.debtFreeMonth) - monthIndex(r.debtFreeMonth) : null,
        getsOutOfDebt: !base.debtFreeMonth && !!r.debtFreeMonth,
        interestSaved: base.totalInterest !== null && r.totalInterest !== null ? round2(base.totalInterest - r.totalInterest) : null,
        debtFreeMonth: r.debtFreeMonth,
      };
    });
  fixes.sort(
    (a, b) =>
      Number(b.getsOutOfDebt) - Number(a.getsOutOfDebt) ||
      (b.daysSooner ?? -1) - (a.daysSooner ?? -1) ||
      (b.interestSaved ?? -1) - (a.interestSaved ?? -1) ||
      b.monthly - a.monthly ||
      a.id.localeCompare(b.id),
  );
  return { base, fixes };
}

export function rankedFixes(debts: PlanDebt[], extraMonthly: number, candidates: readonly FixCandidate[], opts: { startISO: string }): RankedFixes {
  return rankFixesWith((add) => debtFreeRange(debts, extraMonthly + add, 0, opts).runs[0]!, candidates);
}
