// ⭐ THE PLAN'S DEBT-FREE MONTH — one function the Watch reads.
//
// The Debt page (and the Overview's card) name the month the household's REAL plan finishes: the weekly, cash-limited
// plan when the extra goes out weekly (`GET /avalanche/weekly`'s `debtFreeDate`, when it finishes inside the planner's
// horizon), the monthly simulation otherwise (the same engine, the resolved extra, every debt the page lists, the
// solvable-subset fallback). Watch used to name the month of a simpler monthly run (`debtFreeRange`'s base) that
// ignores the weekly plan, so its Best cut and its Record said an earlier month than the Debt page. This calls the
// SAME plan functions the page's endpoints call (`loadWeeklyAvalanchePlan`, `planWeeklyAvalanche` on the plan's own
// stored input, `simulateWithSolvableFallback`); it adds no simulation of its own.
//
// `runWith(add)` is that plan re-run with `add` more dollars a month: for a weekly household through the weekly
// planner's own `monthlyTarget` input, for a monthly household through the monthly plan's extra. `runs` counts the
// plan runs a read has made (each distinct amount once).

import { eq } from "drizzle-orm";
import { avalancheSettingsTable, db } from "@workspace/db";
import { monthKeyOf, round2, simulateWithSolvableFallback, type PlanRunResult, type SimDebt } from "@workspace/avalanche-core";
import { planWeeklyAvalanche, type WeeklyPlan } from "./avalancheWeekly";
import { cadenceOf, loadWeeklyAvalanchePlan, loadWeeklyPlanInput } from "./avalancheWeeklyPlan";
import { loadPlanDebts } from "./debtPlan";
import { householdMonthStartDate } from "./householdClock";

/** The Debt page's slider cap for a typed (manual) extra (`usePayoffPlan`'s MANUAL_EXTRA_CAP). */
const MANUAL_EXTRA_CAP = 5000;

export interface DebtFreePlan {
  cadence: "weekly" | "monthly";
  /** False when re-runs were asked for but the weekly plan's input could not be read (the cadence changed between reads): no answer. */
  available: boolean;
  /** The plan's debt-free month, `YYYY-MM`; null when no debt is in it or it does not finish. */
  base: PlanRunResult;
  /** The same plan re-run with `addMonthly` more dollars a month. 0 is the plan as set. */
  runWith: (addMonthly: number) => PlanRunResult;
  /** Plan runs made so far by this object: every re-run, plus a monthly household's base. A weekly base read for re-runs is one planner run on the stored input; a plain read of the month is the kept plan (0). */
  runCount: () => number;
}

/** The weekly plan's finish as the Debt page reads it: the month of `debtFreeDate`, never when it ran out of time. */
function weeklyRun(plan: Pick<WeeklyPlan, "ranOutOfTime" | "debtFreeDate" | "totalInterest">): PlanRunResult {
  const done = !plan.ranOutOfTime && !!plan.debtFreeDate;
  return { debtFreeMonth: done ? plan.debtFreeDate!.slice(0, 7) : null, totalInterest: done ? round2(plan.totalInterest) : null };
}

/** The extra the Debt page simulates a monthly household with (`usePayoffPlan`): typed = clamped, other sources = floored at 0. */
async function monthlyExtraOf(householdId: string, ownerUserId: string, row: { extraSource: string | null; manualExtra: string | null } | undefined): Promise<number> {
  const source = row?.extraSource ?? "manual";
  const manual = Number(row?.manualExtra ?? 0);
  const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(MANUAL_EXTRA_CAP, n)) : 0);
  if (source === "manual") return clamp(Number.isFinite(manual) ? manual : 0);
  const { resolveExtraForUser } = await import("../routes/avalanche");
  const resolved = await resolveExtraForUser(householdId, ownerUserId);
  const raw = Number((resolved as { amount?: string | number }).amount ?? manual);
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
}

/**
 * `withRuns`: the caller will ask for re-runs (`runWith(add > 0)`); a weekly household's stored planner input is read
 * once, here, so the runs themselves are synchronous. Reading only the month needs none.
 */
export async function loadDebtFreePlan(householdId: string, ownerUserId: string, opts: { withRuns?: boolean } = {}): Promise<DebtFreePlan> {
  const [row] = await db.select().from(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, ownerUserId));
  const { cadence } = cadenceOf(row);
  let runs = 0;

  if (cadence === "weekly") {
    if (opts.withRuns) {
      // The base and every re-run come from the SAME stored input, so a cut's "sooner" is never measured across two data revisions.
      const stored = await loadWeeklyPlanInput(householdId, ownerUserId);
      if (!stored) return { cadence, available: false, base: { debtFreeMonth: null, totalInterest: null }, runWith: () => ({ debtFreeMonth: null, totalInterest: null }), runCount: () => 0 };
      runs += 1;
      const base = weeklyRun(planWeeklyAvalanche(stored.input));
      return {
        cadence: "weekly",
        available: true,
        base,
        runWith: (add) => {
          if (!(add > 0)) return base;
          runs += 1;
          // A cut is money NOT SPENT: it reaches the planner twice, through its two existing inputs. (a) the monthly target
          // rises by `add`; (b) the cash curve (the forecast's daily balance without any avalanche payment, from which the
          // planner takes "the most that is safe") carries `add` a month more left over, accruing a day at a time from the
          // plan's first day, never a lump sum. The planner itself is untouched.
          const perDay = (add * 12) / 365;
          const first = stored.input.curve.length > 0 ? Date.parse(`${stored.input.curve[0]!.date}T00:00:00Z`) : 0;
          const curve = stored.input.curve.map((p) => ({
            date: p.date,
            balance: round2(p.balance + perDay * Math.round((Date.parse(`${p.date}T00:00:00Z`) - first) / 86_400_000)),
          }));
          return weeklyRun(planWeeklyAvalanche({ ...stored.input, curve, monthlyTarget: round2(stored.monthlyTarget + add) }));
        },
        runCount: () => runs,
      };
    }
    const plan = await loadWeeklyAvalanchePlan(householdId, ownerUserId);
    if (plan) {
      const base = weeklyRun(plan);
      return { cadence: "weekly", available: true, base, runWith: (add) => { if (add > 0) throw new Error("loadDebtFreePlan: ask for { withRuns: true } before runWith()"); return base; }, runCount: () => 0 };
    }
  }

  const debts = (await loadPlanDebts(householdId)).all as SimDebt[];
  const extra = await monthlyExtraOf(householdId, ownerUserId, row);
  const startDate = householdMonthStartDate();
  const runMonthly = (add: number): PlanRunResult => {
    runs += 1;
    const { sim } = simulateWithSolvableFallback({ debts, extraPerMonth: extra + add, startDate });
    const done = !sim.ranOutOfTime && !!sim.debtFreeDate;
    return { debtFreeMonth: done ? monthKeyOf(sim.debtFreeDate!) : null, totalInterest: done ? round2(sim.totalInterestPaid) : null };
  };
  const base = runMonthly(0);
  return { cadence: "monthly", available: true, base, runWith: (add) => (add > 0 ? runMonthly(add) : base), runCount: () => runs };
}

/** The plan's debt-free month: the one answer every Watch surface names. */
export async function planDebtFreeMonth(householdId: string, ownerUserId: string): Promise<string | null> {
  return (await loadDebtFreePlan(householdId, ownerUserId)).base.debtFreeMonth;
}
