import { describe, it, expect } from "vitest";
import { debtOf, lastFullWeek, underRun, winsOf, type ReviewLine } from "../lib/watch/weekReview";

// (Watch W7) WINS ARE REAL OR ABSENT. A win is stated only when the data shows it; a line $1 over is not a win.

const line = (name: string, amountCents: number, spentCents: number): ReviewLine => ({ categoryId: name, name, amountCents, spentCents });
const base = { transactionCount: 12, debt: { changeCents: null as number | null }, weeksUnder: 0 };

describe("winsOf", () => {
  it("a line at its amount is a win; a line $1 over is not", () => {
    const lines = [line("Dining", 6000, 6000), line("Gas", 4000, 4100), line("Fun", 2000, 1999)];
    const w = winsOf({ ...base, lines, total: { spentCents: 12099, amountCents: 12000 } });
    expect(w).toEqual([{ kind: "line_under", names: ["Dining", "Fun"] }]);
    // The week total is $0.99 over: no week_under win either.
    expect(w.some((x) => x.kind === "week_under")).toBe(false);
  });

  it("the week total at or under the weekly amount is a win, to the cent", () => {
    const lines = [line("A", 5000, 5100), line("B", 5000, 4900)];
    expect(winsOf({ ...base, lines, total: { spentCents: 10000, amountCents: 10000 } }).map((x) => x.kind)).toContain("week_under");
    expect(winsOf({ ...base, lines, total: { spentCents: 10001, amountCents: 10000 } }).map((x) => x.kind)).not.toContain("week_under");
  });

  it("no win when everything is over and the debt did not fall", () => {
    const lines = [line("A", 5000, 5001), line("B", 5000, 6000)];
    expect(winsOf({ ...base, lines, total: { spentCents: 11001, amountCents: 10000 }, debt: { changeCents: -500 } })).toEqual([]);
    expect(winsOf({ ...base, lines, total: { spentCents: 11001, amountCents: 10000 }, debt: { changeCents: 0 } })).toEqual([]);
    expect(winsOf({ ...base, lines, total: { spentCents: 11001, amountCents: 10000 }, debt: { changeCents: null } })).toEqual([]);
  });

  it("the debt total lower than 7 days before is a win; unknown, equal or higher is not", () => {
    const none = { lines: [] as ReviewLine[], total: null, transactionCount: 0, weeksUnder: 0 };
    expect(winsOf({ ...none, debt: { changeCents: 12345 } })).toEqual([{ kind: "debt_down", cents: 12345 }]);
    for (const c of [0, -1, null]) expect(winsOf({ ...none, debt: { changeCents: c } })).toEqual([]);
  });

  it("a streak needs 2 or more weeks; one week under is not a streak", () => {
    const lines = [line("A", 5000, 4000)];
    const total = { spentCents: 4000, amountCents: 5000 };
    expect(winsOf({ ...base, lines, total, weeksUnder: 1 }).some((x) => x.kind === "streak")).toBe(false);
    expect(winsOf({ ...base, lines, total, weeksUnder: 2 })).toContainEqual({ kind: "streak", weeks: 2 });
    expect(winsOf({ ...base, lines, total, weeksUnder: 5 })).toContainEqual({ kind: "streak", weeks: 5 });
  });

  it("a week with no purchases is missing data, not a good week: no spending win", () => {
    const lines = [line("A", 5000, 0)];
    const w = winsOf({ ...base, transactionCount: 0, lines, total: { spentCents: 0, amountCents: 5000 }, weeksUnder: 3, debt: { changeCents: 100 } });
    expect(w).toEqual([{ kind: "debt_down", cents: 100 }]);
  });
});

describe("underRun", () => {
  it("counts consecutive weeks under from the newest, stops at the first over or empty week", () => {
    const w = (spentCents: number, transactionCount = 5) => ({ spentCents, transactionCount });
    expect(underRun([w(100), w(200), w(300)], 300)).toBe(3);
    expect(underRun([w(100), w(301), w(100)], 300)).toBe(1);
    expect(underRun([w(301), w(100)], 300)).toBe(0);
    expect(underRun([w(100), w(0, 0), w(100)], 300)).toBe(1);
    expect(underRun([], 300)).toBe(0);
  });
});

describe("debtOf", () => {
  const day = (date: string, totalCents: number | null, paidMtdCents: number | null) => ({ date, totalCents, paidMtdCents });
  // Week 2026-12-06 (Sunday) to 2026-12-12 (Saturday); the day before is 2026-12-05.
  const full = Array.from({ length: 8 }, (_, i) => day(`2026-12-${String(5 + i).padStart(2, "0")}`, 100000 - i * 1000, 20000 + i * 500));

  it("the week's last day against the same day a week earlier; paid is the sum of the day-by-day rises", () => {
    expect(debtOf(full, "2026-12-06", "2026-12-12")).toEqual({ endCents: 93000, startCents: 100000, changeCents: 7000, paidCents: 3500 });
  });
  it("a missing record means unknown, never zero", () => {
    expect(debtOf(full.filter((d) => d.date !== "2026-12-05"), "2026-12-06", "2026-12-12")).toMatchObject({ startCents: null, changeCents: null, paidCents: null });
    expect(debtOf(full.filter((d) => d.date !== "2026-12-09"), "2026-12-06", "2026-12-12")).toMatchObject({ changeCents: 7000, paidCents: null });
    expect(debtOf([], "2026-12-06", "2026-12-12")).toEqual({ endCents: null, startCents: null, changeCents: null, paidCents: null });
  });
  it("a month rollover takes the new month's figure, never a negative day", () => {
    const days = [day("2026-11-29", 5000, 90000), day("2026-11-30", 4900, 95000), day("2026-12-01", 4800, 3000), day("2026-12-02", 4700, 4000)];
    const r = debtOf(days, "2026-11-30", "2026-12-02");
    expect(r.paidCents).toBe(5000 + 3000 + 1000);
  });
});

describe("lastFullWeek", () => {
  it("is the Sunday-to-Saturday week before the week containing today (Sunday evening included)", () => {
    // 2026-12-20 is a Sunday: the week that just ended is Dec 13 to Dec 19.
    expect(lastFullWeek("2026-12-20")).toEqual({ weekStart: "2026-12-13", weekEnd: "2026-12-19" });
    expect(lastFullWeek("2026-12-18")).toEqual({ weekStart: "2026-12-06", weekEnd: "2026-12-12" });
    expect(lastFullWeek("2026-12-19")).toEqual({ weekStart: "2026-12-06", weekEnd: "2026-12-12" });
  });
});
