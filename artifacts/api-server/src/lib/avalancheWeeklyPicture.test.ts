import { describe, it, expect } from "vitest";
import { planWeeklyAvalanche, payoffDayByDebt, type WeeklyPlanDebt, type WeeklyPlanInput } from "./avalancheWeekly";

// Invented household only. `debtSeries` is a READING of the planner's own per-debt balance at each payment day.
const DEBTS: WeeklyPlanDebt[] = [
  { id: "a", name: "Card A", balance: 2000, apr: 0.25, minPayment: 100, dueDay: 10, minimumOnCurve: true },
  { id: "b", name: "Card B", balance: 3000, apr: 0.25, minPayment: 200, dueDay: 5, minimumOnCurve: true },
  { id: "store", name: "Store loan", balance: 2400, apr: 0.15, minPayment: 120, dueDay: 8, minimumOnCurve: true },
  { id: "personal", name: "Personal loan", balance: 20000, apr: 0.1, minPayment: 800, dueDay: 3, minimumOnCurve: true },
];
const TODAY = "2026-11-10";
const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};
const input: WeeklyPlanInput = {
  debts: DEBTS,
  monthlyTarget: 2600,
  weekday: 5,
  cashBuffer: 500,
  todayISO: TODAY,
  curve: Array.from({ length: 1500 }, (_, i) => ({ date: addDays(TODAY, i), balance: 10_000_000 })),
  capAtTarget: true,
};

describe("planWeeklyAvalanche debtSeries", () => {
  const plan = planWeeklyAvalanche(input);

  it("starts from the debts' own balances and has one reading per week", () => {
    expect(plan.debtSeries.map((d) => d.debtId).sort()).toEqual(DEBTS.map((d) => d.id).sort());
    for (const s of plan.debtSeries) {
      expect(s.owed).toHaveLength(plan.weeks.length);
      expect(s.balance).toBe(DEBTS.find((d) => d.id === s.debtId)!.balance);
    }
  });

  it("the debts of one week add up to that week's owedAfter", () => {
    plan.weeks.forEach((w, i) => {
      const sum = plan.debtSeries.reduce((t, s) => t + s.owed[i]!, 0);
      expect(sum).toBeCloseTo(w.owedAfter, 1);
    });
  });

  it("each debt reads $0 from its payoff day on and never rises again", () => {
    const off = payoffDayByDebt(plan);
    for (const s of plan.debtSeries) {
      const day = off.get(s.debtId)!;
      plan.weeks.forEach((w, i) => {
        if (w.date >= day) expect(s.owed[i]).toBe(0);
      });
    }
    expect(plan.debtFreeDate).toBe(plan.payoffs[plan.payoffs.length - 1]!.date);
  });

  it("does not change the plan's own figures", () => {
    const again = planWeeklyAvalanche(input);
    expect(again.weeks).toEqual(plan.weeks);
    expect(again.payoffs).toEqual(plan.payoffs);
  });
});
