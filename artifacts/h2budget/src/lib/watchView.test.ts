// (Polish Q2, item 6) The Debt sparkline is drawn from every day with a debt total, exactly as Checking is.
import { describe, it, expect } from "vitest";
import { seriesOf } from "./watchView";

const d = (date: string, debtTotal: number | null, debtSet: string | null) => ({ date, debtTotal, debtSet }) as never;

describe("seriesOf, as the Debt line reads it", () => {
  it("days on different debt sets still give one point per day, oldest first", () => {
    const days = [d("2026-12-19", 58600, "set-b"), d("2026-12-16", 41200, "set-a"), d("2026-12-18", 58750, "set-b"), d("2026-12-17", 41200, null)];
    expect(seriesOf(days, (x) => x.debtTotal)).toEqual([41200, 41200, 58750, 58600]);
  });

  it("a day with no debt total is left out, the rest are kept", () => {
    expect(seriesOf([d("2026-12-17", 1, "s"), d("2026-12-18", null, "s"), d("2026-12-19", 3, "t")], (x) => x.debtTotal)).toEqual([1, 3]);
  });

  it("nothing in, nothing out", () => {
    expect(seriesOf([], (x) => x.debtTotal)).toEqual([]);
  });
});
