import { describe, expect, it } from "vitest";
import { buildPicture, buildWeeklyPicture, aprWords, axisMoney, thinTicks, niceScale, longMonth, type WeeklyPictureInput } from "./pictureData";

import { mountainLayout } from "./Mountain";
import { DEBTS, planFor } from "./household";

const info = new Map(DEBTS.map((d) => [d.id, { name: d.name, apr: Number(d.apr) }]));

describe("the picture reads the plan's own run, nothing else", () => {
  const { sim, total } = planFor();
  const p = buildPicture(sim, info)!;

  it("month 0 is the page's total debt", () => {
    expect(p.total).toBeCloseTo(total, 2);
    expect(p.totals[0]).toBeCloseTo(sim.startingTotalBalance, 2);
    expect(p.debts).toHaveLength(DEBTS.length);
  });

  it("the last month is the page's debt-free month, and the plan's length", () => {
    expect(p.months).toBe(sim.monthsToFreedom);
    expect(p.debtFreeDate).toBe(sim.debtFreeDate);
    expect(p.totals[p.months]).toBeCloseTo(0, 2);
    expect(p.totals[p.months - 1]!).toBeGreaterThan(0);
    expect(longMonth(p.debtFreeDate)).toBe(longMonth(sim.debtFreeDate!));
    expect(p.xMax).toBe(p.months);
  });

  it("each debt's payoff month is the plan's", () => {
    for (const k of sim.killedOrder) {
      const d = p.debts.find((x) => x.id === k.id)!;
      expect(d.payoffX).toBe(k.monthIndex);
      expect(d.payoffIndex).toBe(k.monthIndex);
      expect(d.payoffDate).toEqual(k.date);
      expect(d.series[k.monthIndex]).toBe(0);
    }
    expect(Math.max(...p.debts.map((d) => d.payoffX))).toBe(p.months);
  });

  it("the layers add up to the plan's total in every month", () => {
    for (let m = 1; m <= p.months; m++) expect(p.totals[m]).toBeCloseTo(sim.months[m - 1]!.totalBalanceEnd, 1);
    for (let m = 0; m < p.months; m++) expect(p.totals[m + 1]!).toBeLessThanOrEqual(p.totals[m]! + 0.01);
  });

  it("debts are in the order they finish", () => {
    const months = p.debts.map((d) => d.payoffX);
    expect(months).toEqual([...months].sort((a, b) => a - b));
  });

  it("the race's extra-payment start is the first month the plan puts extra on that debt", () => {
    for (const d of p.debts) {
      const idx = sim.months.findIndex((m) => m.perDebt.find((x) => x.id === d.id)!.extraPaid > 0.005);
      if (idx < 0) expect(d.firstExtraX).toBeNull();
      else expect(d.firstExtraX).toBe(idx);
    }
    // someone gets the extra from month 1
    expect(p.debts.some((d) => d.firstExtraX === 0)).toBe(true);
  });

  it("draws nothing when the plan never finishes or there are no debts", () => {
    expect(buildPicture({ ...sim, ranOutOfTime: true }, info)).toBeNull();
    expect(buildPicture({ ...sim, months: [] }, info)).toBeNull();
    const none = planFor([], 0);
    expect(buildPicture(none.sim, new Map())).toBeNull();
  });
});

describe("helpers", () => {
  it("formats rates and axis money", () => {
    expect(aprWords(0.2499)).toBe("24.99%");
    expect(aprWords(0.07)).toBe("7%");
    expect(aprWords(0)).toBe("No interest");
    expect(axisMoney(0)).toBe("$0");
    expect(axisMoney(500)).toBe("$500");
    expect(axisMoney(12500)).toBe("$12.5k");
    expect(axisMoney(10000)).toBe("$10k");
  });
  it("a round scale covers the data", () => {
    for (const v of [1, 480, 3210, 50123, 50000, 987654]) {
      const s = niceScale(v);
      expect(s.top).toBeGreaterThanOrEqual(v);
      expect(s.top / s.step).toBeLessThanOrEqual(7);
    }
  });
  it("ticks keep a gap and start at today", () => {
    const { sim } = planFor();
    const p = buildPicture(sim, info)!;
    const px = (x: number) => (x * 600) / p.xMax;
    const t = thinTicks(p.ticks, px, 62);
    expect(t[0]).toMatchObject({ x: 0, label: "Today" });
    for (let i = 1; i < t.length; i++) expect(px(t[i]!.x) - px(t[i - 1]!.x)).toBeGreaterThanOrEqual(62);
    expect(t[1]!.label).toMatch(/^[A-Z][a-z]{2} ’\d\d$/);
  });
});

// A made-up weekly household: two debts, payment days every Friday from 2026-11-13.
const WEEKLY: WeeklyPictureInput = {
  today: "2026-11-10",
  weeks: ["2026-11-13", "2026-11-20", "2026-11-27"],
  debts: [
    { debtId: "x", name: "Card X", apr: 0.25, balance: 1000, owed: [600, 200, 0], firstExtraWeek: 0, payoffDate: "2026-11-27" },
    // paid off by its minimum on a due day between two payment days
    { debtId: "y", name: "Card Y", apr: 0.1, balance: 500, owed: [450, 400, 350], firstExtraWeek: null, payoffDate: "2026-12-01" },
  ],
  debtFreeDate: "2026-12-01",
  ranOutOfTime: false,
};
const winfo = new Map([["x", { name: "Card X", apr: 0.25 }], ["y", { name: "Card Y", apr: 0.1 }]]);

describe("the weekly picture reads the weekly plan's own balances", () => {
  const w = buildWeeklyPicture(WEEKLY, winfo)!;
  it("today's total is the plan's, the last point is the debt-free day at $0", () => {
    expect(w.total).toBe(1500);
    expect(w.unit).toBe("day");
    expect(w.xMax).toBe(21);
    expect(w.totals[w.totals.length - 1]).toBe(0);
    expect(longMonth(w.debtFreeDate)).toBe("December 2026");
    expect(w.months).toBe(1);
  });
  it("at every payment day the layers add up to the plan's figure", () => {
    const sums = [1050, 600, 350];
    WEEKLY.weeks.forEach((d, k) => {
      const x = Math.round((Date.parse(d) - Date.parse(WEEKLY.today)) / 86_400_000);
      const i = w.xs.indexOf(x);
      expect(i).toBeGreaterThan(0);
      expect(w.totals[i]).toBeCloseTo(sums[k]!, 5);
    });
  });
  it("a payoff between payment days gets its own point, at $0, and payoff days match the plan", () => {
    const y = w.debts.find((d) => d.id === "y")!;
    expect(y.series[y.payoffIndex]).toBe(0);
    expect(y.payoffX).toBe(21);
    expect(w.debts.map((d) => d.id)).toEqual(["x", "y"]);
    expect(w.debts[0]!.payoffX).toBe(17);
    expect(w.debts[0]!.firstExtraX).toBe(0); // extra from the first payment day = from today
    expect(y.firstExtraX).toBeNull();
  });
  it("never draws a plan that does not finish", () => {
    expect(buildWeeklyPicture({ ...WEEKLY, ranOutOfTime: true }, winfo)).toBeNull();
    expect(buildWeeklyPicture({ ...WEEKLY, debtFreeDate: null }, winfo)).toBeNull();
  });
});

describe("a same-day tie numbers the pay-first debt ahead of the higher rate", () => {
  const tie: WeeklyPictureInput = {
    ...WEEKLY,
    debts: WEEKLY.debts.map((d) => ({ ...d, owed: [300, 100, 0], firstExtraWeek: 0, payoffDate: "2026-11-27" })),
    debtFreeDate: "2026-11-27",
  };
  const flagged = new Map<string, { name: string; apr: number; payFirst?: boolean }>([...winfo, ["y", { name: "Card Y", apr: 0.1, payFirst: true }]]);

  it("weekly picture", () => {
    expect(buildWeeklyPicture(tie, winfo)!.debts.map((d) => d.id)).toEqual(["x", "y"]);
    expect(buildWeeklyPicture(tie, flagged)!.debts.map((d) => d.id)).toEqual(["y", "x"]);
  });

  it("monthly picture", () => {
    const snap = (id: string) => ({ id, name: id, startBalance: 100, endBalance: 0, interest: 0, minPaid: 0, extraPaid: 100, paidOffThisMonth: true });
    const day = new Date(2027, 0, 1);
    const sim = { ranOutOfTime: false, debtFreeDate: day, months: [{ date: day, perDebt: [snap("x"), snap("y")] }] } as never;
    expect(buildPicture(sim, winfo)!.debts.map((d) => d.id)).toEqual(["x", "y"]);
    expect(buildPicture(sim, flagged)!.debts.map((d) => d.id)).toEqual(["y", "x"]);
  });
});

// One large first payment clears three small debts and part of a fourth (made-up figures).
const CLIFF: WeeklyPictureInput = {
  today: "2026-11-10",
  weeks: ["2026-11-13", "2026-11-20", "2026-11-27", "2026-12-04"],
  debts: [
    { debtId: "s1", name: "Small A", apr: 0.31, balance: 700, owed: [0, 0, 0, 0], firstExtraWeek: 0, payoffDate: "2026-11-13" },
    { debtId: "s2", name: "Small B", apr: 0.3, balance: 600, owed: [0, 0, 0, 0], firstExtraWeek: 0, payoffDate: "2026-11-13" },
    { debtId: "s3", name: "Small C", apr: 0.29, balance: 1200, owed: [0, 0, 0, 0], firstExtraWeek: 0, payoffDate: "2026-11-13" },
    { debtId: "big", name: "Large card with a rather long name (Cedar Hollow Bank) ••4410 joint", apr: 0.25, balance: 4800, owed: [800, 500, 200, 0], firstExtraWeek: 0, payoffDate: "2026-12-04" },
    { debtId: "late", name: "Late loan", apr: 0.05, balance: 9000, owed: [8900, 8800, 8700, 8600], firstExtraWeek: 3, payoffDate: "2027-03-05" },
  ],
  debtFreeDate: "2027-03-05",
  ranOutOfTime: false,
};
const cinfo = new Map(CLIFF.debts.map((d) => [d.debtId, { name: d.name, apr: d.apr }]));

describe("a large first payment: debts it pays are getting the extra from Today", () => {
  const c = buildWeeklyPicture(CLIFF, cinfo)!;
  it("every debt the first payment day reaches has its extra start at today, so none draws a minimum-only stretch", () => {
    for (const id of ["s1", "s2", "s3", "big"]) {
      const d = c.debts.find((x) => x.id === id)!;
      expect(d.firstExtraX).toBe(0);
    }
    const late = c.debts.find((x) => x.id === "late")!;
    expect(late.firstExtraX).toBeGreaterThan(0);
  });
  it("the mountain labels only layers with room and a visible run; nothing is cut", () => {
    const g = mountainLayout(c, 1280, 380);
    const ids = g.labelled.map((l) => l.d.id);
    for (const gone of ["s1", "s2", "s3"]) expect(ids).not.toContain(gone); // gone in the first week: no run on the chart
    for (const l of g.labelled) expect(l.lines.join(" ")).toBe(l.d.name);
    expect(g.hidden).toBe(c.debts.length - g.labelled.length);
  });
  it("a long name gets a wider column, wraps past 300 px, and is never shortened", () => {
    for (const w of [1280, 1440, 390]) {
      const g = mountainLayout(c, w, 380);
      for (const l of g.layers) for (const ln of l.lines) expect(ln.includes("…")).toBe(false);
      for (const l of g.labelled) expect(l.lines.join(" ")).toBe(l.d.name);
    }
  });
});
