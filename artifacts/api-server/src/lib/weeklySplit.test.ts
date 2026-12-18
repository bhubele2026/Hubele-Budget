// (WSPLIT) The weekly split's pure rule: whole cents, valid only when it sums
// exactly to the weekly amount, and an overridden occurrence is left alone.

import { describe, expect, it } from "vitest";
import {
  dollarsToCents,
  isValidWeeklySplit,
  splitOccurrenceCents,
  apportionCents,
  weeklyMonthPlan,
  weeklyMonthTotalCents,
  weeklySplitProblem,
  weeklySplitTotalCents,
} from "@workspace/avalanche-core";

const lines = [
  { categoryId: "a", cents: 4000 },
  { categoryId: "b", cents: 2000 },
  { categoryId: "c", cents: 1000 },
];

describe("weekly split — validity", () => {
  it("is valid when the lines sum exactly to the weekly amount", () => {
    expect(weeklySplitTotalCents(lines)).toBe(7000);
    expect(weeklySplitProblem(lines, 7000)).toBeNull();
    expect(isValidWeeklySplit(lines, 7000)).toBe(true);
  });
  it("needs at least one line", () => {
    expect(weeklySplitProblem([], 7000)).toBe("no_lines");
  });
  it("needs every amount above zero", () => {
    expect(weeklySplitProblem([{ categoryId: "a", cents: 7000 }, { categoryId: "b", cents: 0 }], 7000)).toBe("amount_not_positive");
    expect(weeklySplitProblem([{ categoryId: "a", cents: 7100 }, { categoryId: "b", cents: -100 }], 7000)).toBe("amount_not_positive");
    expect(weeklySplitProblem([{ categoryId: "a", cents: 70.5 }], 70.5)).toBe("amount_not_positive");
    expect(weeklySplitProblem([{ categoryId: "a", cents: Number.NaN }], 7000)).toBe("amount_not_positive");
  });
  it("needs each category once", () => {
    expect(weeklySplitProblem([{ categoryId: "a", cents: 3500 }, { categoryId: "a", cents: 3500 }], 7000)).toBe("duplicate_category");
  });
  it("is off by even one cent when the sum differs", () => {
    expect(weeklySplitProblem(lines, 7001)).toBe("sum_mismatch");
    expect(weeklySplitProblem(lines, 6999)).toBe("sum_mismatch");
    expect(weeklySplitProblem(lines, Number.NaN)).toBe("sum_mismatch");
  });
});

describe("weekly split — one occurrence", () => {
  it("gives each category its line when the occurrence equals the total", () => {
    expect(splitOccurrenceCents(lines, 7000)).toEqual(lines);
  });
  it("returns null for an overridden occurrence", () => {
    expect(splitOccurrenceCents(lines, 6500)).toBeNull();
    expect(splitOccurrenceCents(lines, 7001)).toBeNull();
    expect(splitOccurrenceCents([], 0)).toBeNull();
  });
  it("hands back copies, never the caller's lines", () => {
    const out = splitOccurrenceCents(lines, 7000)!;
    out[0]!.cents = 1;
    expect(lines[0]!.cents).toBe(4000);
  });
});

describe("weekly split — dollars to cents", () => {
  it("reads numeric strings and numbers exactly", () => {
    expect(dollarsToCents("70.00")).toBe(7000);
    expect(dollarsToCents("0.07")).toBe(7);
    expect(dollarsToCents(19.99)).toBe(1999);
    expect(Number.isNaN(dollarsToCents("abc"))).toBe(true);
  });
});

// ⭐ (STAGE 10) Weekly x days / 7, whole cents, half away from zero.
describe("weekly month plan — by days", () => {
  it("counts 7.00 a day-week by the month's length", () => {
    expect(weeklyMonthTotalCents(7000, 31) / 100).toBe(310);
    expect(weeklyMonthTotalCents(7000, 30) / 100).toBe(300);
    expect(weeklyMonthTotalCents(7000, 28) / 100).toBe(280);
    expect(weeklyMonthTotalCents(7000, 29) / 100).toBe(290);
  });

  it("rounds to the nearest cent, half away from zero", () => {
    // Over 7 a true half never arises with whole cents and whole days; the nearest cent is taken.
    expect(weeklyMonthTotalCents(1, 3)).toBe(0); // 0.43
    expect(weeklyMonthTotalCents(1, 4)).toBe(1); // 0.57
    expect(weeklyMonthTotalCents(1, 31)).toBe(4); // 4.43
    expect(weeklyMonthTotalCents(2, 31)).toBe(9); // 8.86
    expect(weeklyMonthTotalCents(9100, 31)).toBe(40300);
    expect(weeklyMonthTotalCents(-7000, 31)).toBe(-31000);
  });

  it("gives leftover cents by largest remainder, ties by key", () => {
    const m = apportionCents(31000, [
      { key: "a", weight: 4000 },
      { key: "b", weight: 2000 },
      { key: "c", weight: 1000 },
    ]);
    expect([...m]).toEqual([["a", 17714], ["b", 8857], ["c", 4429]]);
    // Three equal weights, one cent over: the first key takes it.
    const tie = apportionCents(100, [{ key: "z", weight: 1 }, { key: "a", weight: 1 }, { key: "m", weight: 1 }]);
    expect(tie.get("a")).toBe(34);
    expect(tie.get("m")).toBe(33);
    expect(tie.get("z")).toBe(33);
  });

  it("split lines foot to the total in every month length, own category 0 when in force all month", () => {
    for (const days of [28, 29, 30, 31]) {
      const p = weeklyMonthPlan({ weeklyCents: 7000, daysInMonth: days, daysBeforeSplit: 0, lines });
      const sum = p.ownCents + p.lines.reduce((t, l) => t + l.cents, 0);
      expect(sum).toBe(p.totalCents);
      expect(p.ownCents).toBe(0);
      expect(p.totalCents).toBe(days * 1000);
    }
  });

  it("a mid-month date keeps the days before it on the own category", () => {
    // 31 days, split from day 11 (10 days before): own = 70.00 x 10 / 7 = 100.00; rest 210.00 -> 120 / 60 / 30
    const p = weeklyMonthPlan({ weeklyCents: 7000, daysInMonth: 31, daysBeforeSplit: 10, lines });
    expect(p.ownCents).toBe(10000);
    expect(p.lines.map((l) => l.cents)).toEqual([12000, 6000, 3000]);
    expect(p.ownCents + p.lines.reduce((t, l) => t + l.cents, 0)).toBe(p.totalCents);
  });

  it("apportionCents refuses what cannot foot: no weights, zero weights, a repeated key", () => {
    expect(() => apportionCents(100, [])).toThrow(/no weights/);
    expect(() => apportionCents(100, [{ key: "a", weight: 0 }])).toThrow(/no weights/);
    expect(() => apportionCents(100, [{ key: "a", weight: 1 }, { key: "a", weight: 2 }])).toThrow(/repeats/);
  });

  it("a split dated after the month emits no line rows at all", () => {
    expect(weeklyMonthPlan({ weeklyCents: 7000, daysInMonth: 30, daysBeforeSplit: 30, lines }).lines).toEqual([]);
  });

  it("a month entirely before the date, or no lines, is all own category", () => {
    expect(weeklyMonthPlan({ weeklyCents: 7000, daysInMonth: 30, daysBeforeSplit: 30, lines })).toMatchObject({ totalCents: 30000, ownCents: 30000 });
    expect(weeklyMonthPlan({ weeklyCents: 7000, daysInMonth: 30, daysBeforeSplit: 0, lines: [] })).toEqual({ totalCents: 30000, ownCents: 30000, lines: [] });
  });
});
