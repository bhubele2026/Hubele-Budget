// (Fix pass 3, item 3) The Debt sparkline never draws a change of basis as a change in debt.
import { describe, it, expect } from "vitest";
import { debtSeriesOf } from "./watchView";

const d = (date: string, debtTotal: number | null, debtSet: string | null) => ({ date, debtTotal, debtSet }) as never;

describe("debtSeriesOf", () => {
  it("BEFORE: 41,200 then 58,750 drew a step of 17,550 as new debt. AFTER: the line is the newest run of days that sum the same debts", () => {
    const days = [d("2026-12-16", 41200, "set-a"), d("2026-12-17", 41200, "set-a"), d("2026-12-18", 58750, "set-b"), d("2026-12-19", 58600, "set-b")];
    expect(debtSeriesOf(days, (x) => x.debtTotal)).toEqual([58750, 58600]);
  });

  it("one basis throughout keeps every day, whatever order the days arrive in", () => {
    const days = [d("2026-12-19", 3, "s"), d("2026-12-17", 1, "s"), d("2026-12-18", 2, "s")];
    expect(debtSeriesOf(days, (x) => x.debtTotal)).toEqual([1, 2, 3]);
  });

  it("days with no recorded debt set are one basis together, and a different one from a day that has a set", () => {
    expect(debtSeriesOf([d("2026-12-17", 1, null), d("2026-12-18", 2, "s"), d("2026-12-19", 3, "s")], (x) => x.debtTotal)).toEqual([2, 3]);
    expect(debtSeriesOf([d("2026-12-18", 2, "s"), d("2026-12-19", 3, null)], (x) => x.debtTotal)).toEqual([3]);
    expect(debtSeriesOf([d("2026-12-18", 2, null), d("2026-12-19", 3, null)], (x) => x.debtTotal)).toEqual([2, 3]);
  });

  it("nothing in, nothing out", () => {
    expect(debtSeriesOf([], (x) => x.debtTotal)).toEqual([]);
  });
});
