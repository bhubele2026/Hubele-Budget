// (Watch W3) The statistics the Watch learns from (avalanche-core `learnStats`) and the ranked fix
// (`rankedFixes`): each definition pinned, and "no extra = the page's own base run". Invented figures only.

import { describe, it, expect } from "vitest";
import {
  addMonthsISO,
  dayItRunsOut,
  debtFreeRange,
  median,
  percentile,
  rankedFixes,
  rankFixesWith,
  trendOf,
  usualGapDays,
  usualShares,
  weekdayShares,
  wholeMonthsBetween,
  type PlanDebt,
} from "@workspace/avalanche-core";

describe("median and percentile", () => {
  it("median: the middle value, the mean of the two middle ones for an even count, null when empty", () => {
    expect(median([])).toBeNull();
    expect(median([9])).toBe(9);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([10.01, 10.02])).toBe(10.02); // 10.015 rounds to the cent
  });

  it("percentile: linear interpolation between closest ranks (type 7)", () => {
    const v = [10, 20, 30, 40, 50];
    expect(percentile(v, 0)).toBe(10);
    expect(percentile(v, 50)).toBe(30);
    expect(percentile(v, 75)).toBe(40);
    expect(percentile(v, 90)).toBe(46); // rank 3.6 -> 40 + 0.6 x 10
    expect(percentile(v, 100)).toBe(50);
    expect(percentile([7], 90)).toBe(7);
    expect(percentile([], 90)).toBeNull();
    expect(percentile([30, 10, 20], 50)).toBe(20); // order does not matter
  });
});

describe("the shape of a week", () => {
  it("weekdayShares: the cumulative share at the end of each day; null for a week that spent nothing", () => {
    expect(weekdayShares([40, 30, 10, 10, 5, 5, 0])).toEqual([0.4, 0.7, 0.8, 0.9, 0.95, 1, 1]);
    expect(weekdayShares([0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(weekdayShares([1, 2])).toBeNull();
  });

  it("usualShares: the median share per weekday over the weeks that spent anything", () => {
    const weeks = [
      [40, 30, 10, 10, 5, 5, 0],
      [50, 20, 10, 10, 5, 5, 0],
      [30, 40, 10, 10, 5, 5, 0],
      [0, 0, 0, 0, 0, 0, 0], // a week with no spend is left out
    ];
    const u = usualShares(weeks)!;
    expect(u.weeks).toBe(3);
    expect(u.shares).toEqual([0.4, 0.7, 0.8, 0.9, 0.95, 1, 1]);
    expect(usualShares([])).toBeNull();
  });

  it("dayItRunsOut: the first weekday the usual shape puts the projection over the line", () => {
    const back = [0, 0.1, 0.2, 0.3, 0.4, 0.7, 1];
    expect(dayItRunsOut(200, 100, back, 4)).toBe(5); // Thursday 80, Friday 140
    expect(dayItRunsOut(90, 100, back, 4)).toBeNull();
  });
});

describe("gaps, trends and dates", () => {
  it("usualGapDays: the median days between charges", () => {
    expect(usualGapDays(["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-29"])).toBe(7);
    expect(usualGapDays(["2026-11-01"])).toBeNull();
    expect(usualGapDays(["2026-11-08", "2026-11-01", "2026-11-01"])).toBe(7);
  });

  it("trendOf: the last 3 values against the 3 before; null under 6", () => {
    expect(trendOf([100, 100, 100, 140, 140, 140])).toEqual({ recent: 140, before: 100, rise: 40 });
    expect(trendOf([1, 2, 3, 4, 5])).toBeNull();
    expect(trendOf([9, 100, 110, 90, 140, 150, 130])).toEqual({ recent: 140, before: 100, rise: 40 }); // only the last 6 count
  });

  it("addMonthsISO clamps the day; wholeMonthsBetween counts completed months", () => {
    expect(addMonthsISO("2026-12-31", -1)).toBe("2026-11-30");
    expect(addMonthsISO("2026-12-16", -13)).toBe("2025-11-16");
    expect(addMonthsISO("2025-12-28", 12)).toBe("2026-12-28");
    expect(wholeMonthsBetween("2025-12-17", "2026-12-16")).toBe(11);
    expect(wholeMonthsBetween("2025-12-16", "2026-12-16")).toBe(12);
  });
});

const debt = (id: string, balance: number, apr: number, minPayment: number): PlanDebt => ({ id, name: id, apr, balance, minPayment, status: "active" });
const DEBTS = [debt("card-a", 4200, 0.2499, 90), debt("card-b", 1800, 0.1799, 45)];

describe("rankedFixes", () => {
  it("⭐ with nothing extra it reproduces the Debt page's own base run exactly", () => {
    const page = debtFreeRange(DEBTS, 150, 0, { startISO: "2026-12" }).runs[0]!;
    const r = rankedFixes(DEBTS, 150, [{ id: "none", kind: "repeat_charge", monthly: 0 }], { startISO: "2026-12" });
    expect(r.base).toEqual({ debtFreeMonth: page.debtFreeMonth, totalInterest: page.totalInterest });
    expect(r.fixes).toEqual([]); // an amount of 0 is not a fix
    // and a candidate scored through it is the page's own function at extra + amount
    const f = rankedFixes(DEBTS, 150, [{ id: "x", kind: "repeat_charge", monthly: 60 }], { startISO: "2026-12" }).fixes[0]!;
    const direct = debtFreeRange(DEBTS, 210, 0, { startISO: "2026-12" }).runs[0]!;
    expect(f.debtFreeMonth).toBe(direct.debtFreeMonth);
    expect(f.interestSaved).toBe(Math.round((page.totalInterest! - direct.totalInterest!) * 100) / 100);
  });

  it("ranks by days sooner, then interest saved, then amount; bigger cuts get out sooner", () => {
    const cands = [
      { id: "small", kind: "repeat_charge" as const, monthly: 12 },
      { id: "big", kind: "line_overshoot" as const, monthly: 300 },
      { id: "mid", kind: "category_trend" as const, monthly: 90 },
    ];
    const r = rankedFixes(DEBTS, 100, cands, { startISO: "2026-12" });
    expect(r.fixes.map((f) => f.id)).toEqual(["big", "mid", "small"]);
    const days = r.fixes.map((f) => f.daysSooner!);
    expect(days[0]).toBeGreaterThan(days[1]!);
    expect(days[1]).toBeGreaterThanOrEqual(days[2]!);
    for (const f of r.fixes) expect(f.interestSaved!).toBeGreaterThan(0);
    expect(r.fixes[0]!.interestSaved!).toBeGreaterThan(r.fixes[1]!.interestSaved!);
  });

  it("days sooner is first-of-month to first-of-month of the page's debt-free months", () => {
    const base = debtFreeRange(DEBTS, 100, 0, { startISO: "2026-12" }).runs[0]!;
    const f = rankedFixes(DEBTS, 100, [{ id: "big", kind: "repeat_charge", monthly: 300 }], { startISO: "2026-12" }).fixes[0]!;
    const days = (Date.parse(`${base.debtFreeMonth}-01T00:00:00Z`) - Date.parse(`${f.debtFreeMonth}-01T00:00:00Z`)) / 86_400_000;
    expect(f.daysSooner).toBe(days);
    expect(f.getsOutOfDebt).toBe(false);
  });

  it("ties on days break by interest, then amount, then id (stable)", () => {
    const cands = [
      { id: "b", kind: "repeat_charge" as const, monthly: 1 },
      { id: "a", kind: "repeat_charge" as const, monthly: 1 },
    ];
    const r = rankedFixes(DEBTS, 100, cands, { startISO: "2026-12" });
    expect(r.fixes.map((f) => f.id)).toEqual(["a", "b"]);
  });
});

// (Polish Q1) The ranking over ANY plan: `rankFixesWith(run, candidates)`. A stand-in plan whose month falls one month
// per $100 a month added, so every figure is a plain difference of two runs of the SAME plan.
describe("rankFixesWith (Best cut on the household's real plan)", () => {
  const calls: number[] = [];
  const run = (add: number) => {
    calls.push(add);
    const months = 40 - Math.floor(add / 100);
    const y = 2027 + Math.floor((months - 1) / 12);
    const m = ((months - 1) % 12) + 1;
    return { debtFreeMonth: `${y}-${String(m).padStart(2, "0")}`, totalInterest: 5000 - add };
  };
  it("the base is the plan as set (add 0); a cut's months sooner and interest are the difference of two runs; the order is by sooner", () => {
    calls.length = 0;
    const r = rankFixesWith(run, [
      { id: "small", kind: "repeat_charge", monthly: 150 },
      { id: "big", kind: "line_overshoot", monthly: 520 },
      { id: "twin", kind: "category_trend", monthly: 520 },
      { id: "none", kind: "repeat_charge", monthly: 0 },
    ]);
    expect(r.base).toEqual({ debtFreeMonth: run(0).debtFreeMonth, totalInterest: 5000 });
    expect(r.fixes.map((f) => f.id)).toEqual(["big", "twin", "small"]); // the zero is dropped; the tie goes to the id
    expect(r.fixes[0]).toMatchObject({ monthsSooner: 5, interestSaved: 520, getsOutOfDebt: false });
    expect(r.fixes[2]).toMatchObject({ monthsSooner: 1, interestSaved: 150 });
  });
  it("runs the plan once for the base and once per distinct amount", () => {
    calls.length = 0;
    rankFixesWith(run, [
      { id: "a", kind: "repeat_charge", monthly: 520 },
      { id: "b", kind: "repeat_charge", monthly: 520 },
      { id: "c", kind: "repeat_charge", monthly: 300 },
    ]);
    expect(calls).toEqual([0, 520, 300]);
  });
  it("rankedFixes is the same function over the monthly range's base run", () => {
    const viaRange = rankedFixes(DEBTS, 150, [{ id: "x", kind: "repeat_charge", monthly: 200 }], { startISO: "2026-12" });
    const direct = rankFixesWith((add) => debtFreeRange(DEBTS, 150 + add, 0, { startISO: "2026-12" }).runs[0]!, [{ id: "x", kind: "repeat_charge", monthly: 200 }]);
    expect(viaRange).toEqual(direct);
  });
});
