import { describe, expect, it } from "vitest";
import { billStatus, everyLabel, monthDayBars, ordinal } from "./billsView";

describe("everyLabel", () => {
  it("says how often in a word", () => {
    expect(everyLabel({ frequency: "weekly", dayOfMonth: null, anchorDate: "2026-12-02" })).toBe("Week");
    expect(everyLabel({ frequency: "monthly", dayOfMonth: 22, anchorDate: null })).toBe("22nd");
    expect(everyLabel({ frequency: "monthly", dayOfMonth: 1, anchorDate: null })).toBe("1st");
    expect(everyLabel({ frequency: "monthly", dayOfMonth: 13, anchorDate: null })).toBe("13th");
    expect(everyLabel({ frequency: "onetime", dayOfMonth: null, anchorDate: "2026-12-30" })).toBe("Once");
    expect(everyLabel({ frequency: "biweekly", dayOfMonth: null, anchorDate: "2026-12-02" })).toBe("2 weeks");
  });
  it("ordinals", () => {
    expect([2, 3, 4, 11, 12, 21, 22, 23, 31].map(ordinal)).toEqual(["2nd", "3rd", "4th", "11th", "12th", "21st", "22nd", "23rd", "31st"]);
  });
});

describe("billStatus", () => {
  const base = { active: true, planned: 100, actual: 0, nextOccurrence: "2026-12-20", today: "2026-12-17" };
  it("paused beats everything", () => expect(billStatus({ ...base, active: false, actual: 100 }).kind).toBe("paused"));
  it("due, then late once its day has passed with nothing matched", () => {
    expect(billStatus(base).kind).toBe("due");
    expect(billStatus({ ...base, nextOccurrence: "2026-12-15" }).kind).toBe("late");
    expect(billStatus({ ...base, nextOccurrence: null }).kind).toBe("due");
  });
  it("paid when the matched amount is the plan", () => {
    expect(billStatus({ ...base, actual: 100 })).toEqual({ kind: "paid", withAmount: false });
    expect(billStatus({ ...base, actual: 99.5 }).kind).toBe("paid");
  });
  it("shows the amount when part or more was paid", () => {
    expect(billStatus({ ...base, actual: 60 })).toEqual({ kind: "off", withAmount: true });
    expect(billStatus({ ...base, actual: 140 })).toEqual({ kind: "off", withAmount: true });
  });
});

describe("monthDayBars", () => {
  const item = (o: Partial<Parameters<typeof monthDayBars>[1][number]>) => ({
    id: "x",
    kind: "bill",
    name: "Thing",
    amount: "50",
    frequency: "monthly",
    dayOfMonth: 10,
    anchorDate: null,
    active: "true",
    ...o,
  });
  it("puts each item on its own day, money in apart from money out, and fades what is ahead", () => {
    const bars = monthDayBars(
      "2026-12-01",
      [item({}), item({ id: "p", kind: "income", amount: "900", frequency: "monthly", dayOfMonth: 25 }), item({ id: "w", amount: "10", frequency: "weekly", anchorDate: "2026-12-04", dayOfMonth: null })],
      [{ day: 3, amount: 70 }],
      "2026-12-17",
    );
    expect(bars).toHaveLength(31);
    expect(bars[9]).toMatchObject({ date: "2026-12-10", moneyOut: 50, moneyIn: 0, future: false });
    expect(bars[24]).toMatchObject({ moneyIn: 900, future: true });
    expect(bars[2].moneyOut).toBe(70);
    // weekly on the 4th, 11th, 18th, 25th
    expect([3, 10, 17, 24].map((i) => bars[i].moneyOut)).toEqual([10, 10, 10, 10]);
    expect(bars[16].isToday).toBe(true);
    expect(bars.filter((b) => b.isToday)).toHaveLength(1);
  });
  it("leaves a paused item out and keeps a 31st debt day inside a short month", () => {
    const bars = monthDayBars("2026-02-01", [item({ active: "false" })], [{ day: 31, amount: 20 }], "2026-02-10");
    expect(bars).toHaveLength(28);
    expect(bars[9].moneyOut).toBe(0);
    expect(bars[27].moneyOut).toBe(20);
  });
});
