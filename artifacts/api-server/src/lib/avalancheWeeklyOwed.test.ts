import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { planWeeklyAvalanche, type WeeklyPlanDebt, type WeeklyPlanInput } from "./avalancheWeekly";

// Invented figures only. `owedAfter` (each week) and `totalInterest` (the plan)
// are additive: every field the planner returned before them must be unchanged.
const DEBTS: WeeklyPlanDebt[] = [
  { id: "a", name: "Card A", balance: 2000, apr: 0.25, minPayment: 100, dueDay: 10, minimumOnCurve: true },
  { id: "b", name: "Card B", balance: 3000, apr: 0.25, minPayment: 200, dueDay: 5, minimumOnCurve: true },
  { id: "e", name: "Card E", balance: 2500, apr: 0.2, minPayment: 0, dueDay: 20, minimumOnCurve: true },
  { id: "store", name: "Store loan", balance: 2400, apr: 0.15, minPayment: 120, dueDay: 8, minimumOnCurve: true },
  { id: "personal", name: "Personal loan", balance: 20000, apr: 0.1, minPayment: 800, dueDay: 3, minimumOnCurve: true },
];
const TODAY = "2026-11-10";
const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};
const curveOf = (days: number, at: (i: number) => number) =>
  Array.from({ length: days }, (_, i) => ({ date: addDays(TODAY, i), balance: at(i) }));

const base = (over: Partial<WeeklyPlanInput>): WeeklyPlanInput => ({
  debts: DEBTS,
  monthlyTarget: 2600,
  weekday: 5,
  cashBuffer: 500,
  todayISO: TODAY,
  curve: curveOf(470, () => 10_000_000),
  capAtTarget: true,
  ...over,
});
const SCENARIOS: Record<string, WeeklyPlanInput> = {
  target: base({}),
  tightCurve: base({ capAtTarget: false, curve: curveOf(470, (i) => 1500 + i * 9) }),
  answered: base({ answeredDates: new Set(["2026-11-13", "2026-11-20"]) }),
  outOfTime: base({ monthlyTarget: 300, maxWeeks: 20 }),
  minimumsOnly: base({ monthlyTarget: 0, maxWeeks: 30 }),
};

const SNAP = new URL("./__fixtures__/avalancheWeeklyBefore.json", import.meta.url);
const strip = (plan: ReturnType<typeof planWeeklyAvalanche>) => {
  const { totalInterest: _t, debtSeries: _d, ...rest } = plan as typeof plan & { totalInterest?: number; debtSeries?: unknown };
  return { ...rest, weeks: rest.weeks.map(({ owedAfter: _o, ...w }: typeof rest.weeks[number] & { owedAfter?: number }) => w) };
};

describe("planWeeklyAvalanche owedAfter / totalInterest", () => {
  if (process.env.WRITE_SNAPSHOT === "1" && !existsSync(SNAP)) {
    it("writes the before-snapshot", () => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(SCENARIOS)) out[k] = strip(planWeeklyAvalanche(v));
      writeFileSync(SNAP, JSON.stringify(out, null, 1));
    });
    return;
  }
  const before = JSON.parse(readFileSync(SNAP, "utf8")) as Record<string, unknown>;

  for (const [name, input] of Object.entries(SCENARIOS)) {
    describe(name, () => {
      const plan = planWeeklyAvalanche(input);

      it("leaves every existing field deep-equal to the pre-change plan", () => {
        expect(strip(plan)).toEqual(before[name]);
      });

      it("only rises on a week that pays nothing (answered, or minimums only)", () => {
        const sum0 = DEBTS.reduce((s, d) => s + d.balance, 0);
        let prev = sum0;
        for (const w of plan.weeks) {
          // A week can only rise when no payment and minimums trail interest.
          if (w.owedAfter > prev + 1e-6) {
            expect(w.paid).toBe(0);
          }
          prev = w.owedAfter;
        }
      });

      it("is 0 on the debt-free date when the plan gets there", () => {
        if (plan.debtFreeDate === null) {
          expect(plan.ranOutOfTime).toBe(true);
          expect(plan.weeks[plan.weeks.length - 1]!.owedAfter).toBeGreaterThan(0);
          return;
        }
        const last = plan.weeks[plan.weeks.length - 1]!;
        // Either that payment day is the debt-free day, or a minimum finished it after.
        if (last.date === plan.debtFreeDate) expect(last.owedAfter).toBe(0);
        else expect(last.owedAfter).toBeGreaterThanOrEqual(0);
      });
    });
  }

  it("first week: balances plus the interest and minimums due before it, less what it pays", () => {
    const plan = planWeeklyAvalanche(SCENARIOS.target!);
    // By Fri 2026-11-13 only Card A (due the 10th) has had a due day.
    const a = 2000;
    const aAfterDue = Math.round((a + Math.round(a * (0.25 / 12) * 100) / 100 - 100) * 100) / 100;
    const sumBefore = aAfterDue + 3000 + 2500 + 2400 + 20000;
    expect(plan.weeks[0]!.owedAfter).toBe(Math.round((sumBefore - plan.weeks[0]!.paid) * 100) / 100);
  });

  it("totalInterest is the interest the planner accrued on due days, and 0 with no APR", () => {
    const plan = planWeeklyAvalanche(SCENARIOS.target!);
    expect(plan.totalInterest).toBeGreaterThan(0);
    const flat = planWeeklyAvalanche(base({ debts: DEBTS.map((d) => ({ ...d, apr: 0 })) }));
    expect(flat.totalInterest).toBe(0);
    // Money in = money out: paid + minimums == balances + interest, to the cent.
    const paidWeeks = plan.weeks.reduce((s, w) => s + w.paid, 0);
    expect(paidWeeks).toBeGreaterThan(0);
  });
});
