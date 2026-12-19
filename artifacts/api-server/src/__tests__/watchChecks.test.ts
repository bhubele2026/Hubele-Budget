// (Watch W1) The ten new checks as pure functions: each pinned just under / at / over its threshold, its stable
// dedupe key (a second run of the same facts gives the same keys), and the reason it skips. Invented household
// "Cedar Hollow"; every figure and merchant is made up.

import { describe, it, expect } from "vitest";
import { envelopeRow, envelopesFromLines, summarizeEnvelopes, type MonthLineLike } from "@workspace/avalanche-core";
import { runWatchChecks, WATCH_CHECKS } from "../monitor/detectors";
import { detectWeeklyLine, overStep } from "../monitor/detectors/weeklyLine";
import { detectWeeklyTotal } from "../monitor/detectors/weeklyTotal";
import { detectMonthlyLine } from "../monitor/detectors/monthlyLine";
import { detectRepeatUnplanned, similarAmount } from "../monitor/detectors/repeatUnplanned";
import { detectNewSubscription } from "../monitor/detectors/newSubscription";
import { detectBigCharge } from "../monitor/detectors/bigCharge";
import { detectBillLate } from "../monitor/detectors/billLate";
import { detectCashUnderCushion } from "../monitor/detectors/cashUnderCushion";
import { detectDebtPace } from "../monitor/detectors/debtPace";
import { detectCardCreep } from "../monitor/detectors/cardCreep";
import { shortHash } from "../monitor/hash";
import type { Finding, MonitorFacts, WatchFacts } from "../monitor/types";
import { calmFacts, calmPosition } from "./_helpers/monitorFacts";

const TODAY = "2026-12-16"; // a Wednesday; its week runs 12-13 to 12-19

function watch(over: Partial<WatchFacts> = {}): WatchFacts {
  return {
    bank: { bankToday: 2400, dataAsOf: "2026-12-16T15:00:00.000Z", lowestProjected: 1800, lowestDate: "2026-12-20", cashBuffer: 500 },
    week: { start: "2026-12-13", end: "2026-12-19", lines: null, weeklyAmount: null },
    monthLines: [],
    weeklyCategoryIds: [],
    lateItems: [],
    charges: [],
    plannedTxnIds: [],
    plannedSignatures: [],
    subscriptionCategoryIds: [],
    answeredRepeatHashes: [],
    subscriptionFirstSeen: [],
    debt: { weekly: false, payDate: null, payDateAnswered: false, planMonthly: null, avalancheMtd: null },
    snapshots: { days: 0, cards: [] },
    ...over,
  };
}

function facts(w: Partial<WatchFacts> | null, over: Partial<MonitorFacts> = {}): MonitorFacts {
  return calmFacts({
    todayISO: TODAY,
    month: { start: "2026-12-01", end: "2026-12-31", daysInMonth: 31, dayOfMonth: 16, daysLeft: 15 },
    weekStart: "2026-12-13",
    ...(w ? { watch: watch(w) } : {}),
    ...over,
  });
}

const line = (id: string, name: string, amount: number, spent: number) => ({ categoryId: id, name, amount, spent });
const ids = (fs: Finding[]) => fs.map((f) => f.dedupeKey).sort();
const asFindings = (r: ReturnType<typeof detectWeeklyLine>): Finding[] => {
  if (!Array.isArray(r)) throw new Error(`skipped: ${r.skipped}`);
  return r;
};

describe("a check without the watch facts", () => {
  it("every new check skips with a reason", () => {
    const f = facts(null);
    for (const c of WATCH_CHECKS) expect(c.run(f), c.kind).toEqual({ skipped: "the watch facts were not loaded" });
  });
});

describe("weekly_line", () => {
  const run = (spent: number) => asFindings(detectWeeklyLine(facts({ week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 70, lines: [line("c-a", "Line A", 40, spent)] } })));

  it("pins 80%: $31.99 is quiet, $32.00 is a heads-up (watch)", () => {
    expect(run(31.99)).toEqual([]);
    const f = run(32);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "weekly_line", severity: "watch", dedupeKey: "weekly_line:c-a:2026-12-13:warn" });
    expect(f[0]!.payload.summary).toBe("Line A: $32 spent of $40 this week.");
  });

  it("pins over: exactly the amount is a heads-up, one cent over is high", () => {
    expect(run(40)[0]).toMatchObject({ severity: "watch", dedupeKey: "weekly_line:c-a:2026-12-13:warn" });
    const f = run(40.01);
    expect(f[0]).toMatchObject({ severity: "high", dedupeKey: "weekly_line:c-a:2026-12-13:over1" });
  });

  it("steps each further $20: $19.99 over is step 1, $20.01 over is step 2, $40.01 over is step 3", () => {
    expect(overStep(2000)).toBe(1);
    expect(overStep(2001)).toBe(2);
    expect(overStep(4000)).toBe(2);
    expect(overStep(4001)).toBe(3);
    expect(run(59.99)[0]!.dedupeKey).toBe("weekly_line:c-a:2026-12-13:over1");
    expect(run(60.01)[0]!.dedupeKey).toBe("weekly_line:c-a:2026-12-13:over2");
    expect(run(80.01)[0]!.dedupeKey).toBe("weekly_line:c-a:2026-12-13:over3");
  });

  it("⭐ parity: the over figure is the Overview card's rule (`summarizeEnvelopes`) on the same data", () => {
    const f = run(52.35);
    const month: MonthLineLike[] = [
      { categoryId: "c-a", categoryName: "Line A", plannedAmount: "40.00", actualAmount: "52.35", kind: "expense", planSource: "bills", plannedSource: { bills: [{ id: "wk" }] } },
    ];
    const card = summarizeEnvelopes(envelopesFromLines(month, new Set(["c-a"]))).overRows[0]!;
    const facts0 = (f[0]!.payload.facts as Record<string, number>);
    expect(facts0.over).toBe(card.over);
    expect(facts0.spent).toBe(card.spent);
    expect(facts0.amount).toBe(card.plan);
    expect(facts0.over).toBe(envelopeRow({ id: "c-a", name: "Line A", group: "everyday", plan: 40, spent: 52.35 }).over);
  });

  it("is stable: the same facts give the same keys", () => {
    expect(ids(run(45))).toEqual(ids(run(45)));
  });

  it("skips with no weekly split, and a zero-spend line is quiet", () => {
    expect(detectWeeklyLine(facts({}))).toEqual({ skipped: "no weekly split is set" });
    expect(run(0)).toEqual([]);
  });
});

describe("weekly_total", () => {
  const lines = (a: number, b: number) => [line("c-a", "Line A", 40, a), line("c-b", "Line B", 30, b)];
  const run = (a: number, b: number) =>
    asFindings(detectWeeklyTotal(facts({ week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 70, lines: lines(a, b) } })));

  it("pins 80% of the total ($56.00) and over ($70.01)", () => {
    expect(run(30, 25.99)).toEqual([]);
    expect(run(30, 26)[0]).toMatchObject({ severity: "watch", dedupeKey: "weekly_total:household:2026-12-13:warn" });
    expect(run(40, 30)[0]).toMatchObject({ severity: "watch" });
    expect(run(40, 30.01)[0]).toMatchObject({ severity: "high", dedupeKey: "weekly_total:household:2026-12-13:over1" });
  });

  it("steps by $20 over the total", () => {
    expect(run(60, 30)[0]!.dedupeKey).toMatch(/over1$/);
    expect(run(60, 30.01)[0]!.dedupeKey).toMatch(/over2$/);
  });

  it("figures: spent and cap are the sum of the lines to the cent", () => {
    const f = run(33.33, 33.34);
    expect((f[0]!.payload.facts as Record<string, number>).spent).toBe(66.67);
    expect((f[0]!.payload.facts as Record<string, number>).cap).toBe(70);
  });

  it("skips with no weekly split", () => {
    expect(detectWeeklyTotal(facts({}))).toEqual({ skipped: "no weekly split is set" });
  });
});

describe("monthly_line", () => {
  const ml = (id: string, name: string, plan: string, actual: string, over: Partial<MonthLineLike> = {}): MonthLineLike => ({
    categoryId: id,
    categoryName: name,
    plannedAmount: plan,
    actualAmount: actual,
    kind: "expense",
    planSource: "manual",
    plannedSource: null,
    ...over,
  });
  const run = (lines: MonthLineLike[], weekly: string[] = []) => asFindings(detectMonthlyLine(facts({ monthLines: lines, weeklyCategoryIds: weekly })));

  it("pins over: at the plan is quiet, one cent over fires", () => {
    expect(run([ml("m1", "Fun", "100.00", "100.00")])).toEqual([]);
    const f = run([ml("m1", "Fun", "100.00", "100.01")]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "monthly_line", severity: "watch", dedupeKey: "monthly_line:m1:2026-12" });
  });

  it("leaves out weekly-split lines, debt payments, the extra-to-debt line and income", () => {
    const f = run(
      [
        ml("w1", "Line A", "10.00", "99.00"),
        ml("d1", "Card minimum", "10.00", "99.00", { planSource: "debts" }),
        ml("x1", "Avalanche payment", "10.00", "99.00"),
        ml("i1", "Paycheck", "10.00", "99.00", { kind: "income", planSource: "income" }),
        ml("m2", "Fun", "10.00", "99.00"),
      ],
      ["w1"],
    );
    expect(ids(f)).toEqual(["monthly_line:m2:2026-12"]);
  });

  it("⭐ parity: the finding's figures equal `summarizeEnvelopes` on the same lines", () => {
    const lines = [ml("m1", "Fun", "120.00", "187.45"), ml("m2", "Gifts", "0.00", "30.10")];
    const card = summarizeEnvelopes(envelopesFromLines(lines)).overRows;
    const f = run(lines);
    expect(f).toHaveLength(card.length);
    for (const c of card) {
      const mine = f.find((x) => (x.payload.facts as Record<string, unknown>).categoryId === c.id)!;
      expect(mine.payload.facts).toMatchObject({ spent: c.spent, plan: c.plan, over: c.over, noBudget: c.noBudget });
    }
  });

  it("skips when the budget month has no lines", () => {
    expect(detectMonthlyLine(facts({}))).toEqual({ skipped: "the budget month has no lines" });
  });
});

describe("repeat_unplanned", () => {
  const ch = (id: string, date: string, spend: number, signature = "cedar bakery club", over: object = {}) => ({ id, date, spend, signature, categoryId: null, paysDebt: false, ...over });
  const run = (w: Partial<WatchFacts>) => asFindings(detectRepeatUnplanned(facts(w)));

  it("pins the amount rule: within 10% or $2", () => {
    expect(similarAmount(100, 110)).toBe(true);
    expect(similarAmount(100, 110.01)).toBe(false);
    expect(similarAmount(10, 12)).toBe(true);
    expect(similarAmount(10, 12.01)).toBe(false);
    expect(similarAmount(300, 330.01)).toBe(false);
  });

  it("fires on one charge in each of the last two months at a similar amount", () => {
    const f = run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31.5)] });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "repeat_unplanned", severity: "info", dedupeKey: `repeat_unplanned:${shortHash("cedar bakery club")}:2026-12` });
    expect(f[0]!.payload.facts).toMatchObject({ amounts: [30, 31.5], months: ["2026-10", "2026-11"] });
  });

  it("is quiet for one month only, a different amount, a plan that covers it, or an answered one", () => {
    expect(run({ charges: [ch("t2", "2026-11-09", 31.5)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 60)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31)], plannedTxnIds: ["t2"] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31)], plannedSignatures: ["cedar bakery club"] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31)], answeredRepeatHashes: [shortHash("cedar bakery club")] })).toEqual([]);
  });

  it("a merchant charged more than once in a month (a grocer) is not a repeat", () => {
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t0", "2026-10-20", 31), ch("t2", "2026-11-09", 31)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31), ch("t3", "2026-11-23", 30)] })).toEqual([]);
  });

  it("this month's own charge does not count, and a coffee under $5 never does", () => {
    expect(run({ charges: [ch("t1", "2026-10-09", 4.99), ch("t2", "2026-11-09", 4.99)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-11-09", 30), ch("t2", "2026-12-09", 30)] })).toEqual([]);
  });

  it("never carries the merchant string", () => {
    const f = run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31)] });
    expect(JSON.stringify(f)).not.toContain("cedar bakery");
  });
});

describe("new_subscription", () => {
  const first = (date: string, over: object = {}) => ({ signature: "harbor stream plus", firstDate: date, txnId: "t9", spend: 15.99, categoryId: "c-sub", ...over });
  const run = (w: Partial<WatchFacts>) => asFindings(detectNewSubscription(facts({ subscriptionCategoryIds: ["c-sub"], ...w })));

  it("fires on a first charge from the last 7 days and not on an older first charge", () => {
    expect(run({ subscriptionFirstSeen: [first("2026-12-09")] })).toHaveLength(1);
    expect(run({ subscriptionFirstSeen: [first("2026-12-08")] })).toEqual([]);
    const f = run({ subscriptionFirstSeen: [first("2026-12-15")] });
    expect(f[0]).toMatchObject({ kind: "new_subscription", severity: "watch", dedupeKey: `new_subscription:${shortHash("harbor stream plus")}` });
  });

  it("is quiet when a plan already names it", () => {
    expect(run({ subscriptionFirstSeen: [first("2026-12-15")], plannedSignatures: ["harbor stream plus"] })).toEqual([]);
  });

  it("skips when no recurring item is kept as a subscription", () => {
    expect(detectNewSubscription(facts({ subscriptionCategoryIds: [] }))).toEqual({ skipped: "no recurring item is kept as a subscription" });
  });
});

describe("big_charge", () => {
  const ch = (id: string, date: string, spend: number, over: object = {}) => ({ id, date, spend, signature: "x", categoryId: null, paysDebt: false, ...over });
  const run = (w: Partial<WatchFacts>) => asFindings(detectBigCharge(facts(w)));

  it("pins $100.00 (fires) against $99.99 (quiet)", () => {
    expect(run({ charges: [ch("t1", "2026-12-15", 99.99)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-12-15", 100)] })).toHaveLength(1);
  });

  it("pins the 3 days: 12-13 counts, 12-12 does not", () => {
    expect(run({ charges: [ch("t1", "2026-12-13", 150)] })).toHaveLength(1);
    expect(run({ charges: [ch("t1", "2026-12-12", 150)] })).toEqual([]);
  });

  it("is quiet for a planned charge or a debt payment, and one finding per charge", () => {
    expect(run({ charges: [ch("t1", "2026-12-15", 150)], plannedTxnIds: ["t1"] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-12-15", 150, { paysDebt: true })] })).toEqual([]);
    const f = run({ charges: [ch("t1", "2026-12-15", 150), ch("t2", "2026-12-15", 150)] });
    expect(ids(f)).toEqual(["big_charge:t1", "big_charge:t2"]);
    expect(f[0]).toMatchObject({ severity: "watch" });
  });
});

describe("bill_late", () => {
  it("one finding per late occurrence, keyed on its plan key", () => {
    const f = asFindings(
      detectBillLate(
        facts({
          lateItems: [
            { key: "item-1|2026-12-09", itemId: "item-1", label: "Cedar Water", dueDate: "2026-12-09", planned: "-84.50" },
            { key: "item-2|2026-12-12", itemId: "item-2", label: "Harbor Gas", dueDate: "2026-12-12", planned: null },
          ],
        }),
      ),
    );
    expect(ids(f)).toEqual(["bill_late:item-1|2026-12-09", "bill_late:item-2|2026-12-12"]);
    expect(f[0]!.payload.facts).toMatchObject({ dueDate: "2026-12-09", planned: 84.5, label: "Cedar Water" });
    expect(f[0]!.payload.summary).toBe("Cedar Water: $85 was due 2026-12-09 and has not shown up.");
    expect(asFindings(detectBillLate(facts({})))).toEqual([]);
  });
});

describe("cash_under_cushion", () => {
  const bank = (lowestProjected: number, lowestDate: string | null) => ({ bankToday: 900, dataAsOf: null, lowestProjected, lowestDate, cashBuffer: 500 });
  const run = (lowest: number, date: string | null, over: Partial<MonitorFacts> = {}) => detectCashUnderCushion(facts({ bank: bank(lowest, date) }, over));

  it("pins the cushion: $500.00 is quiet, $499.99 fires", () => {
    expect(run(500, "2026-12-20")).toEqual([]);
    const f = run(499.99, "2026-12-20") as Finding[];
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "cash_under_cushion", severity: "watch", dedupeKey: "cash_under_cushion:household:2026-12-20" });
    expect(f[0]!.payload.facts).toMatchObject({ lowestProjected: 499.99, cashBuffer: 500, shortBy: 0.01 });
  });

  it("pins the 14 days: 12-30 counts, 12-31 does not; a dip under $0 is high", () => {
    expect(run(100, "2026-12-30")).toHaveLength(1);
    expect(run(100, "2026-12-31")).toEqual([]);
    expect((run(-5, "2026-12-20") as Finding[])[0]!.severity).toBe("high");
  });

  it("⭐ keeps one when shortfall_before_income covers the same dip", () => {
    const shortfall = calmPosition({ availableUntilPayday: "0.00", lowestUntilPayday: "100.00", lowestUntilPaydayDate: "2026-12-20", cashBuffer: "500.00" });
    expect(run(100, "2026-12-20", { position: shortfall })).toEqual([]);
    // A different low day is a different dip: both stand.
    expect(run(100, "2026-12-22", { position: shortfall })).toHaveLength(1);
  });

  it("skips when the forecast has no low day", () => {
    expect(run(100, null)).toEqual({ skipped: "the forecast has no low day yet" });
  });
});

describe("debt_pace", () => {
  const debt = (over: Partial<WatchFacts["debt"]>): Partial<WatchFacts> => ({
    debt: { weekly: true, payDate: "2026-12-11", payDateAnswered: false, planMonthly: 520, avalancheMtd: 260, ...over },
  });
  const run = (over: Partial<WatchFacts["debt"]>) => asFindings(detectDebtPace(facts(debt(over))));

  it("(a) fires the day after the pay day when the week is not paid, never before or when answered", () => {
    expect(ids(run({ payDate: "2026-12-16", avalancheMtd: 280 }))).toEqual([]); // the pay day itself
    expect(ids(run({ payDate: "2026-12-15", avalancheMtd: 280 }))).toEqual(["debt_pace:week:2026-12-15"]);
    expect(run({ payDate: "2026-12-15", payDateAnswered: true, avalancheMtd: 280 })).toEqual([]);
    expect(run({ weekly: false, payDate: null, avalancheMtd: 280 })).toEqual([]);
  });

  it("(b) pins 'behind by more than one weekly payment'", () => {
    // plan 520/month: weekly payment 120 (520 x 12 / 52). Expected on day 16 of 31: 268.39.
    expect(run({ payDateAnswered: true, avalancheMtd: 268.39 - 120 })).toEqual([]); // exactly one weekly behind
    const f = run({ payDateAnswered: true, avalancheMtd: 268.39 - 120.02 });
    expect(ids(f)).toEqual(["debt_pace:month:2026-12"]);
    expect(f[0]!.payload.facts).toMatchObject({ planMonthly: 520, weeklyPayment: 120, expected: 268.39 });
  });

  it("skips with no avalanche line or a zero plan", () => {
    expect(detectDebtPace(facts(debt({ planMonthly: null, avalancheMtd: null })))).toEqual({ skipped: "the budget has no avalanche payment line" });
    expect(detectDebtPace(facts(debt({ planMonthly: 0, avalancheMtd: 0 })))).toEqual({ skipped: "the avalanche plan amount is zero" });
  });
});

describe("card_creep", () => {
  const run = (today: number, weekAgo: number) =>
    detectCardCreep(facts({ snapshots: { days: 8, cards: [{ debtId: "d1", name: "Harbor Card", today, weekAgo }] } }));

  it("pins $25.00: $24.99 up is quiet, $25.00 up fires; a fall never does", () => {
    expect(run(1024.99, 1000)).toEqual([]);
    const f = run(1025, 1000) as Finding[];
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "card_creep", severity: "watch", dedupeKey: "card_creep:d1:2026-12-13" });
    expect(f[0]!.payload.facts).toMatchObject({ today: 1025, weekAgo: 1000, rose: 25 });
    expect(run(900, 1000)).toEqual([]);
  });

  it("skips under 7 days of snapshots", () => {
    expect(detectCardCreep(facts({}))).toEqual({ skipped: "fewer than 7 days of debt snapshots" });
  });
});

describe("runWatchChecks", () => {
  it("a check that throws fails alone and its kind is not cleared", () => {
    const bad = facts({ monthLines: [null as never] });
    const r = runWatchChecks(bad);
    expect(r.detail.monthly_line).toMatchObject({ status: "failed" });
    expect(r.ranKinds).not.toContain("monthly_line");
    expect(r.detail.bank_stale).toMatchObject({ status: "ran" });
  });

  it("records ran / skipped for all sixteen checks", () => {
    const r = runWatchChecks(facts({}));
    expect(Object.keys(r.detail).sort()).toEqual(
      [
        "bank_stale", "big_charge", "bill_increase", "bill_late", "card_creep", "cash_under_cushion", "category_acceleration",
        "debt_pace", "duplicate_charge", "goal_behind", "monthly_line", "new_subscription", "repeat_unplanned",
        "shortfall_before_income", "weekly_line", "weekly_total",
      ].sort(),
    );
    expect(r.detail.weekly_line).toEqual({ status: "skipped", reason: "no weekly split is set" });
  });

  it("every finding carries a summary line and a facts object of numbers and ids", () => {
    const r = runWatchChecks(
      facts({
        week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 40, lines: [line("c-a", "Line A", 40, 50)] },
        charges: [{ id: "t1", date: "2026-12-15", spend: 150, signature: "x", categoryId: null, paysDebt: false }],
      }),
    );
    for (const f of r.findings.filter((x) => ["weekly_line", "big_charge"].includes(x.kind))) {
      expect(typeof f.payload.summary).toBe("string");
      expect(f.payload.facts).toBeTypeOf("object");
    }
  });
});
