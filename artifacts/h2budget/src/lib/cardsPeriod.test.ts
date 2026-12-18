import { describe, expect, it } from "vitest";
import { cardsPeriodOf, cardsPeriodLabel, chargeBars, dayWords, shiftCardsAnchor } from "./cardsPeriod";

describe("Cards period", () => {
  it("a week is Sunday to Saturday, a month and a year are the calendar's", () => {
    expect(cardsPeriodOf("wk", "2026-12-17")).toEqual({ from: "2026-12-13", to: "2026-12-19" });
    expect(cardsPeriodOf("mo", "2026-02-10")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(cardsPeriodOf("yr", "2026-12-17")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("the arrows move one period and cross month and year edges", () => {
    expect(shiftCardsAnchor("wk", "2026-12-30", 1)).toBe("2027-01-06");
    expect(shiftCardsAnchor("mo", "2026-01-15", -1)).toBe("2025-12-01");
    expect(shiftCardsAnchor("mo", "2026-12-15", 1)).toBe("2027-01-01");
    expect(shiftCardsAnchor("yr", "2026-06-01", -1)).toBe("2025-01-01");
  });
  it("labels", () => {
    expect(cardsPeriodLabel("wk", { from: "2026-12-13", to: "2026-12-19" })).toBe("Dec 13 – 19");
    expect(cardsPeriodLabel("wk", { from: "2026-12-27", to: "2027-01-02" })).toBe("Dec 27 – Jan 2");
    expect(cardsPeriodLabel("mo", { from: "2026-12-01", to: "2026-12-31" })).toBe("December 2026");
    expect(cardsPeriodLabel("yr", { from: "2026-01-01", to: "2026-12-31" })).toBe("2026");
    expect(dayWords("2026-12-17")).toEqual({ long: "Thu Dec 17", short: "Dec 17" });
  });
  it("bars: a week is a bar a day, a year sums the server's days by month", () => {
    const days = [
      { date: "2026-12-13", amount: "10.00" },
      { date: "2026-12-14", amount: "0.00" },
      { date: "2026-12-15", amount: "2.50" },
    ];
    expect(chargeBars("wk", days).map((b) => [b.label, b.value])).toEqual([["Sun", 10], ["Mon", 0], ["Tue", 2.5]]);
    const year = chargeBars("yr", [...days, { date: "2026-01-02", amount: "5.25" }]);
    expect(year).toHaveLength(12);
    expect(year[11]!.value).toBe(12.5);
    expect(year[0]!.value).toBe(5.25);
  });
});
