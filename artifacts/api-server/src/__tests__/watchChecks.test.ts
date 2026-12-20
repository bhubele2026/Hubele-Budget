// (Watch W1) The ten new checks as pure functions: each pinned just under / at / over its threshold, its stable
// dedupe key (a second run of the same facts gives the same keys), and the reason it skips. Invented household
// "Cedar Hollow"; every figure and merchant is made up.

import { describe, it, expect } from "vitest";
import { envelopeRow, envelopesFromLines, plainDay, plainMonth, plainMonths, summarizeEnvelopes, type MonthLineLike } from "@workspace/avalanche-core";
import { runWatchChecks, WATCH_CHECKS } from "../monitor/detectors";
import { detectWeeklyLine, overStep } from "../monitor/detectors/weeklyLine";
import { detectWeeklyTotal } from "../monitor/detectors/weeklyTotal";
import { detectMonthlyLine } from "../monitor/detectors/monthlyLine";
import { detectRepeatUnplanned, similarAmount, steadySpacing } from "../monitor/detectors/repeatUnplanned";
import { detectNewSubscription } from "../monitor/detectors/newSubscription";
import { detectBigCharge } from "../monitor/detectors/bigCharge";
import { detectBillLate } from "../monitor/detectors/billLate";
import { detectCashUnderCushion } from "../monitor/detectors/cashUnderCushion";
import { detectDebtPace } from "../monitor/detectors/debtPace";
import { detectCardCreep } from "../monitor/detectors/cardCreep";
import { shortHash } from "../monitor/hash";
import { decideFinding, REFIRE_AFTER_MS } from "../monitor/store";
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
    avalanche: null,
    debtTotal: null,
    budgetedCategoryIds: [],
    plannedItems: [],
    plannedTxnIds: [],
    plannedSignatures: [],
    subscriptionCategoryIds: [],
    answeredRepeatHashes: [],
    subscriptionFirstSeen: [],
    debt: { weekly: false, nextWeek: null, missedWeek: null },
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
    // (card plan) reads its own rules, not the watch facts: it skips for lack of rules.
    for (const c of WATCH_CHECKS.filter((x) => x.kind !== "card_plan" && x.kind !== "on_its_way")) expect(c.run(f), c.kind).toEqual({ skipped: "the watch facts were not loaded" });
    // (on its way) reads what is held against checking, not the watch facts.
    expect(WATCH_CHECKS.find((x) => x.kind === "on_its_way")!.run(f)).toEqual({ skipped: "the payments on their way were not read" });
    expect(WATCH_CHECKS.find((x) => x.kind === "card_plan")!.run(f)).toEqual({ skipped: "the household has no card-plan rules" });
  });
});

describe("weekly_line", () => {
  const run = (spent: number) => asFindings(detectWeeklyLine(facts({ week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 70, lines: [line("c-a", "Line A", 40, spent)] } })));

  it("pins 80%: $31.99 is quiet, $32.00 is a heads-up (watch)", () => {
    expect(run(31.99)).toEqual([]);
    const f = run(32);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "weekly_line", severity: "watch", dedupeKey: "weekly_line:c-a:2026-12-13" });
    expect(f[0]!.payload.facts).toMatchObject({ step: 0 });
    expect(f[0]!.payload.summary).toBe("Line A: $32 spent of $40 this week.");
  });

  it("pins over: exactly the amount is a heads-up, one cent over is high", () => {
    expect(run(40)[0]).toMatchObject({ severity: "watch", dedupeKey: "weekly_line:c-a:2026-12-13" });
    // Not "over" until $1 over: no "$0 over".
    expect(run(40.99)[0]).toMatchObject({ severity: "watch" });
    const f = run(41);
    expect(f[0]).toMatchObject({ severity: "high", dedupeKey: "weekly_line:c-a:2026-12-13" });
    expect(f[0]!.payload.facts).toMatchObject({ step: 1, over: 1 });
  });

  it("steps each further $20: $19.99 over is step 1, $20.01 over is step 2, $40.01 over is step 3", () => {
    expect(overStep(2000)).toBe(1);
    expect(overStep(2001)).toBe(2);
    expect(overStep(4000)).toBe(2);
    expect(overStep(4001)).toBe(3);
    const step = (spent: number) => (run(spent)[0]!.payload.facts as Record<string, number>).step;
    expect(step(59.99)).toBe(1);
    expect(step(60.01)).toBe(2);
    expect(step(80.01)).toBe(3);
    // ONE finding per line per week: every step has the same key (it is updated in place).
    expect(new Set([run(45)[0]!.dedupeKey, run(60.01)[0]!.dedupeKey, run(80.01)[0]!.dedupeKey]).size).toBe(1);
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
    expect(run(30, 26)[0]).toMatchObject({ severity: "watch", dedupeKey: "weekly_total:household:2026-12-13" });
    expect(run(40, 30)[0]).toMatchObject({ severity: "watch" });
    expect(run(40, 30.99)[0]).toMatchObject({ severity: "watch" });
    expect(run(40, 31)[0]).toMatchObject({ severity: "high", dedupeKey: "weekly_total:household:2026-12-13" });
  });

  it("has only two steps: 0 = heads-up, 1 = over, however far over", () => {
    const step = (a: number, b: number) => (run(a, b)[0]!.payload.facts as Record<string, number>).step;
    expect(step(30, 26)).toBe(0);
    expect(step(40, 31)).toBe(1);
    expect(step(90, 80)).toBe(1);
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

  it("pins over: at the plan is quiet, over the plan is ONE finding that carries the count and the dollars", () => {
    expect(run([ml("m1", "Fun", "100.00", "100.00")])).toEqual([]);
    const f = run([ml("m1", "Fun", "100.00", "101.00")]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "monthly_line", severity: "watch", dedupeKey: "monthly_line:over:2026-12" });
    expect(f[0]!.payload.summary).toBe("1 line over, $1");
    expect(f[0]!.payload.facts).toMatchObject({ kind: "over_lines", month: "2026-12", count: 1, total: 1 });
  });

  it("⭐ many over lines are ONE finding, never one per line (BEFORE: 3 findings; AFTER: 1)", () => {
    const lines = [ml("m1", "Fun", "100.00", "187.45"), ml("m2", "Gifts", "90.00", "130.10"), ml("m3", "Gas", "50.00", "52.00"), ml("m4", "Rent", "900.00", "900.00")];
    const f = run(lines);
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.summary).toBe("3 lines over, $130");
    expect(f[0]!.payload.facts).toMatchObject({ count: 3, total: 129.55 });
  });

  it("counts what Budget counts: a line with no budget and a weekly-fed line are over lines; a debt line (a minimum payment), income and the extra-to-debt line are not", () => {
    const lines = [
      ml("w1", "Line A", "10.00", "99.00"),
      ml("d1", "Card minimum", "10.00", "99.00", { planSource: "debts" }),
      ml("x1", "Avalanche payment", "10.00", "99.00"),
      ml("i1", "Paycheck", "10.00", "99.00", { kind: "income", planSource: "income" }),
      ml("g1", "Gifts", "0.00", "30.10"),
      ml("m2", "Fun", "10.00", "99.00"),
    ];
    const card = summarizeEnvelopes(envelopesFromLines(lines, new Set(["w1"])));
    const f = run(lines, ["w1"]);
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.facts).toMatchObject({ count: card.overCount, total: card.overTotal });
    expect(card.overCount).toBe(3);
    expect(card.rows.find((r) => r.id === "d1")).toMatchObject({ over: 0, noBudget: false });
  });

  it("⭐ a debt line over its plan, or with no plan, is never named: no finding when it is the only one", () => {
    const lines = [ml("d1", "Card minimum", "10.00", "99.00", { planSource: "debts" }), ml("d2", "Loan minimum", "0.00", "50.00", { planSource: "debts" })];
    expect(run(lines)).toEqual([]);
    expect(run([...lines, ml("m1", "Fun", "10.00", "15.00")])[0]!.payload.facts).toMatchObject({ count: 1, total: 5 });
  });

  it("⭐ parity: the count and the dollars equal `summarizeEnvelopes` on the same lines, to the cent", () => {
    const lines = [ml("m1", "Fun", "120.00", "187.45"), ml("m2", "Gifts", "90.00", "130.10")];
    const card = summarizeEnvelopes(envelopesFromLines(lines));
    const f = run(lines);
    expect(f).toHaveLength(1);
    expect(f[0]!.payload.facts).toMatchObject({ count: card.overCount, total: card.overTotal });
    expect(card.overTotal).toBe(107.55);
  });

  it("skips when the budget month has no lines", () => {
    expect(detectMonthlyLine(facts({}))).toEqual({ skipped: "the budget month has no lines" });
  });
});

describe("repeat_unplanned", () => {
  const ch = (id: string, date: string, spend: number, signature = "cedar bakery club", over: object = {}) => ({ id, date, spend, signature, categoryId: null, ...over });
  const run = (w: Partial<WatchFacts>) => asFindings(detectRepeatUnplanned(facts(w)));

  it("pins the amount rule: the same amount, within $1", () => {
    expect(similarAmount(100, 101)).toBe(true);
    expect(similarAmount(100, 101.01)).toBe(false);
    expect(similarAmount(47, 46)).toBe(true);
    expect(similarAmount(47, 45.99)).toBe(false);
    // the old 10% / $2 reach is gone: a $30 and a $31.50 charge are two different charges
    expect(similarAmount(30, 31.5)).toBe(false);
    expect(similarAmount(100, 110)).toBe(false);
  });

  it("pins the spacing rule: the gap is the earlier month's length, give or take 3 days", () => {
    expect(steadySpacing("2026-10-09", "2026-11-09")).toBe(true);
    expect(steadySpacing("2026-10-09", "2026-11-12")).toBe(true);
    expect(steadySpacing("2026-10-09", "2026-11-13")).toBe(false);
    expect(steadySpacing("2026-10-09", "2026-11-06")).toBe(true);
    expect(steadySpacing("2026-10-09", "2026-11-05")).toBe(false);
    // gap in days against the earlier month's length: neighbours across a month end are not a month apart
    expect(steadySpacing("2026-10-31", "2026-11-01")).toBe(false); // one day apart: neighbours, not a month
    expect(steadySpacing("2026-10-30", "2026-11-02")).toBe(false);
    expect(steadySpacing("2026-10-15", "2026-11-14")).toBe(true);
    expect(steadySpacing("2027-01-31", "2027-02-28")).toBe(true);
    expect(steadySpacing("2026-10-04", "2026-11-20")).toBe(false);
  });

  it("fires on one charge in each of the last two months at the same amount on a steady spacing", () => {
    const f = run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-10", 30.75)] });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "repeat_unplanned", severity: "info", dedupeKey: `repeat_unplanned:${shortHash("cedar bakery club")}` });
    expect(f[0]!.payload.summary).toBe("A charge of about $31 came in October and November and is on no plan.");
    expect(f[0]!.payload.facts).toMatchObject({ amounts: [30, 30.75], months: ["2026-10", "2026-11"] });
  });

  it("two restaurant visits are not a repeat charge: near misses on the amount and on the spacing", () => {
    // $47.00 and $47.40: the same amount; Oct 4 then Nov 20: not steady -> quiet
    expect(run({ charges: [ch("t1", "2026-10-04", 47), ch("t2", "2026-11-20", 47.4)] })).toEqual([]);
    // steady spacing but $2.50 apart: a different amount
    expect(run({ charges: [ch("t1", "2026-10-09", 47), ch("t2", "2026-11-09", 49.5)] })).toEqual([]);
    // $1.01 apart and 4 days off: both just outside
    expect(run({ charges: [ch("t1", "2026-10-09", 47), ch("t2", "2026-11-09", 48.01)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 47), ch("t2", "2026-11-13", 47)] })).toEqual([]);
    // right on both edges: $1.00 apart, 3 days off
    expect(run({ charges: [ch("t1", "2026-10-09", 47), ch("t2", "2026-11-12", 48)] })).toHaveLength(1);
  });

  it("is quiet for one month only, a different amount, a plan that covers it, or an answered one", () => {
    expect(run({ charges: [ch("t2", "2026-11-09", 31.5)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 60)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31)], plannedTxnIds: ["t2"] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31)], plannedSignatures: ["cedar bakery club"] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-10-09", 30), ch("t2", "2026-11-09", 31)], answeredRepeatHashes: [shortHash("cedar bakery club")] })).toEqual([]);
  });

  it("is quiet when an active recurring item sits in the charge's category at about its size (15%)", () => {
    const base = { charges: [ch("t1", "2026-10-09", 140, "elec co 8841", { categoryId: "c-util" }), ch("t2", "2026-11-09", 140.5, "elec co 8841", { categoryId: "c-util" })] };
    expect(run({ ...base, plannedItems: [{ categoryId: "c-util", amount: 142 }] })).toEqual([]);
    // 15% of $100 is $15: $115 is in, $115.01 is out.
    const edge = (spend: number) => run({ charges: [ch("t1", "2026-10-09", spend, "elec co 8841", { categoryId: "c-util" }), ch("t2", "2026-11-09", spend, "elec co 8841", { categoryId: "c-util" })], plannedItems: [{ categoryId: "c-util", amount: 100 }] });
    expect(edge(115)).toEqual([]);
    expect(edge(115.01)).toHaveLength(1);
    // another category's item does not cover it
    expect(run({ ...base, plannedItems: [{ categoryId: "c-other", amount: 142 }] })).toHaveLength(1);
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
    expect(f).toHaveLength(1);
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
    expect(f[0]!.payload.summary).toBe("First charge H2 has seen from this store: $16 on Dec 15.");
  });

  it("is quiet when a plan already names it", () => {
    expect(run({ subscriptionFirstSeen: [first("2026-12-15")], plannedSignatures: ["harbor stream plus"] })).toEqual([]);
  });

  it("skips when no recurring item is kept as a subscription", () => {
    expect(detectNewSubscription(facts({ subscriptionCategoryIds: [] }))).toEqual({ skipped: "no recurring item is kept as a subscription" });
  });
});

describe("big_charge", () => {
  const ch = (id: string, date: string, spend: number, over: object = {}) => ({ id, date, spend, signature: "x", categoryId: null, ...over });
  const run = (w: Partial<WatchFacts>) => asFindings(detectBigCharge(facts(w)));

  it("pins $100.00 (fires) against $99.99 (quiet)", () => {
    expect(run({ charges: [ch("t1", "2026-12-15", 99.99)] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-12-15", 100)] })).toHaveLength(1);
  });

  it("pins the 3 days: 12-13 counts, 12-12 does not", () => {
    expect(run({ charges: [ch("t1", "2026-12-13", 150)] })).toHaveLength(1);
    expect(run({ charges: [ch("t1", "2026-12-12", 150)] })).toEqual([]);
  });

  it("is quiet for a planned charge or one whose category is a weekly line or a budgeted monthly line, and one finding per charge", () => {
    expect(run({ charges: [ch("t1", "2026-12-15", 150)], plannedTxnIds: ["t1"] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-12-15", 150, { categoryId: "c-a" })], budgetedCategoryIds: ["c-a"] })).toEqual([]);
    expect(run({ charges: [ch("t1", "2026-12-15", 150, { categoryId: "c-b" })], budgetedCategoryIds: ["c-a"] })).toHaveLength(1);
    expect(run({ charges: [ch("t1", "2026-12-15", 150)] })[0]!.payload.summary).toBe("A charge of $150 on Dec 15 is not in any budget line.");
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
            { key: "item-1|2026-12-09", itemId: "item-1", label: "Cedar Water", dueDate: "2026-12-09", planned: "-84.50", fate: "on_curve", eventKind: "expense" as const },
            { key: "item-2|2026-12-12", itemId: "item-2", label: "Harbor Gas", dueDate: "2026-12-12", planned: null, fate: "overdue_outside", eventKind: "expense" as const },
          ],
        }),
      ),
    );
    expect(ids(f)).toEqual(["bill_late:item-1|2026-12-09", "bill_late:item-2|2026-12-12"]);
    expect(f[0]!.payload.facts).toMatchObject({ dueDate: "2026-12-09", planned: 84.5, label: "Cedar Water" });
    expect(f[0]!.payload.summary).toBe("Cedar Water: $85 was due Dec 9 and has not shown up.");
    expect(f[1]!.payload.summary).toBe("Harbor Gas was due Dec 12 and has not shown up.");
    expect(asFindings(detectBillLate(facts({})))).toEqual([]);
  });

  it("words each fate: suggested = no finding, partial = came in short, income = has not arrived", () => {
    const item = (key: string, over: object) => ({ key, itemId: key, label: "Thing", dueDate: "2026-12-09", planned: "-50.00", fate: "on_curve", eventKind: "expense" as const, ...over });
    const run = (over: object) => asFindings(detectBillLate(facts({ lateItems: [item("k|2026-12-09", over)] })));
    expect(run({ fate: "suggested" })).toEqual([]);
    expect(run({ fate: "partial" })[0]!.payload.summary).toBe("Thing: $50 due Dec 9 came in short.");
    expect(run({ fate: "income_not_arrived", eventKind: "income", planned: "1880.00" })[0]!.payload.summary).toBe("Thing: $1,880 due Dec 9 has not arrived.");
    expect(run({})[0]!.payload.summary).toBe("Thing: $50 was due Dec 9 and has not shown up.");
  });

  it("a missed avalanche extra payment is debt_pace's to report, never bill_late's", () => {
    const f = asFindings(detectBillLate(facts({ lateItems: [{ key: "avalanche:extra|2026-12-10", itemId: "avalanche:extra", label: "Avalanche payment", dueDate: "2026-12-10", planned: "-120.00", fate: "on_curve", eventKind: "expense" as const }] })));
    expect(f).toEqual([]);
  });
});

describe("cash_under_cushion", () => {
  const bank = (lowestProjected: number, lowestDate: string | null) => ({ bankToday: 900, dataAsOf: null, lowestProjected, lowestDate, cashBuffer: 500 });
  const run = (lowest: number, date: string | null, over: Partial<MonitorFacts> = {}) => detectCashUnderCushion(facts({ bank: bank(lowest, date) }, over));

  it("pins the cushion: $500.00 is quiet, $499.99 fires", () => {
    expect(run(500, "2026-12-20")).toEqual([]);
    const f = run(499.99, "2026-12-20") as Finding[];
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "cash_under_cushion", severity: "watch", dedupeKey: "cash_under_cushion:household" });
    expect(f[0]!.payload.summary).toBe("Checking is projected to dip to $500 on Dec 20, under the $500 cushion.");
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
  const run = (debt: Partial<WatchFacts["debt"]>) => detectDebtPace(facts({ debt: { weekly: true, nextWeek: null, missedWeek: null, ...debt } }));

  it("weekly: a past pay day with a plan amount above $0 that is not paid or answered is ONE finding", () => {
    const f = asFindings(run({ missedWeek: { date: "2026-12-11", due: 120 } }));
    expect(ids(f)).toEqual(["debt_pace:week:2026-12-11"]);
    expect(f[0]!.payload.summary).toBe("The avalanche payment of $120 for Dec 11 is not marked paid.");
  });

  it("weekly: nothing missed (a $0 week, a paid or answered week, or a day no earlier look saw) is nothing", () => {
    expect(asFindings(run({ missedWeek: null, nextWeek: { date: "2026-12-18", due: 0, answered: false } }))).toEqual([]);
  });

  it("monthly cadence: not judged (no finding before the month's payment day has passed)", () => {
    expect(run({ weekly: false })).toEqual({ skipped: "monthly cadence: judged only after the month's payment day has passed" });
  });

  it("the straight-line month check is gone: a low month-to-date alone raises nothing", () => {
    expect(asFindings(detectDebtPace(facts({ avalanche: { mtd: 0, planMonthly: 520 }, debt: { weekly: true, nextWeek: { date: "2026-12-18", due: 120, answered: false }, missedWeek: null } })))).toEqual([]);
  });
});

describe("card_creep", () => {
  const run = (today: number, weekAgo: number) =>
    detectCardCreep(facts({ snapshots: { days: 8, cards: [{ debtId: "d1", name: "Harbor Card", today, weekAgo }] } }));

  it("pins $25.00: $24.99 up is quiet, $25.00 up fires; a fall never does", () => {
    expect(run(1024.99, 1000)).toEqual([]);
    const f = run(1025, 1000) as Finding[];
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "card_creep", severity: "watch", dedupeKey: "card_creep:d1" });
    expect(f[0]!.payload.summary).toBe("Harbor Card is $25 higher than a week ago.");
    expect(f[0]!.payload.facts).toMatchObject({ today: 1025, weekAgo: 1000, rose: 25 });
    expect(run(900, 1000)).toEqual([]);
  });

  it("with no bank-fed card the check still RAN (an old finding closes on the next look)", () => {
    expect(detectCardCreep(facts({}))).toEqual([]);
  });
});

describe("runWatchChecks", () => {
  it("a check that throws fails alone and its kind is not cleared", () => {
    const bad = facts({ monthLines: [null as never] });
    const r = runWatchChecks(bad);
    expect(r.detail.monthly_line).toMatchObject({ status: "failed" });
    expect(r.ranKinds).not.toContain("monthly_line");
    expect(r.detail.cash_under_cushion).toMatchObject({ status: "ran" });
  });

  it("⭐ the Watch judges ONLY its eighteen kinds (ten, the six learned ones of W3, the card plan and on its way): the monitor's six stay with monitor/run.ts (and its Activity rows)", () => {
    const r = runWatchChecks(facts({}));
    expect(Object.keys(r.detail).sort()).toEqual(
      ["big_charge", "bill_late", "card_creep", "cash_under_cushion", "debt_pace", "monthly_line", "new_subscription", "repeat_unplanned", "weekly_line", "weekly_total", "pace_ahead", "price_creep", "renewal_ahead", "line_habit", "category_trend", "fees_interest", "card_plan", "on_its_way"].sort(),
    );
    expect(r.ranKinds).not.toContain("bank_stale");
    expect(r.detail.weekly_line).toEqual({ status: "skipped", reason: "no weekly split is set" });
  });

  it("every finding carries a summary line and a facts object of numbers and ids", () => {
    const r = runWatchChecks(
      facts({
        week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 40, lines: [line("c-a", "Line A", 40, 50)] },
        charges: [{ id: "t1", date: "2026-12-15", spend: 150, signature: "x", categoryId: null }],
      }),
    );
    for (const f of r.findings.filter((x) => ["weekly_line", "big_charge"].includes(x.kind))) {
      expect(typeof f.payload.summary).toBe("string");
      expect(f.payload.facts).toBeTypeOf("object");
    }
  });
});

describe("plain dates", () => {
  it("one shared formatter: 'Dec 17', 'October and November'; ISO dates stay in facts", () => {
    expect(plainDay("2026-12-17")).toBe("Dec 17");
    expect(plainDay("2026-01-03")).toBe("Jan 3");
    expect(plainMonth("2026-10")).toBe("October");
    expect(plainMonths(["2026-10", "2026-11"])).toBe("October and November");
    expect(plainMonths(["2026-10", "2026-11", "2026-12"])).toBe("October, November and December");
    expect(plainDay("soon")).toBe("soon");
  });

  it("no summary of any check carries an ISO date", () => {
    const r = runWatchChecks(
      facts({
        week: { start: "2026-12-13", end: "2026-12-19", weeklyAmount: 40, lines: [line("c-a", "Line A", 40, 50)] },
        charges: [
          { id: "t1", date: "2026-12-15", spend: 150, signature: "x", categoryId: null },
          { id: "t2", date: "2026-10-09", spend: 30, signature: "y", categoryId: null },
          { id: "t3", date: "2026-11-09", spend: 31, signature: "y", categoryId: null },
        ],
        lateItems: [{ key: "k|2026-12-09", itemId: "k", label: "Cedar Water", dueDate: "2026-12-09", planned: "-50.00", fate: "on_curve", eventKind: "expense" }],
        subscriptionCategoryIds: ["c-s"],
        subscriptionFirstSeen: [{ signature: "z", firstDate: "2026-12-15", txnId: "t9", spend: 9, categoryId: "c-s" }],
        debt: { weekly: true, nextWeek: null, missedWeek: { date: "2026-12-11", due: 120 } },
        bank: { bankToday: 900, dataAsOf: null, lowestProjected: 100, lowestDate: "2026-12-22", cashBuffer: 500 },
      }),
    );
    expect(r.findings.length).toBeGreaterThan(6);
    for (const f of r.findings) expect(String(f.payload.summary), f.kind).not.toMatch(/\d{4}-\d{2}/);
  });
});

describe("the findings ledger's rules for the Watch (decideFinding)", () => {
  const NOW_MS = Date.parse("2026-12-19T18:00:00Z");
  const closed = (daysAgo: number, over: object = {}) => ({ severity: "watch", resolvedAt: new Date(NOW_MS - daysAgo * 86_400_000), ...over });

  it("an answered key is skipped for its whole life: after 7 days, and on a higher severity", () => {
    expect(decideFinding(closed(30, { answer: "expected" }), { severity: "high" }, NOW_MS)).toBe("skip");
    expect(decideFinding(closed(1, { answer: "dismiss" }), { severity: "high" }, NOW_MS)).toBe("skip");
    expect(decideFinding({ severity: "watch", resolvedAt: null, answer: "dismiss" }, { severity: "watch" }, NOW_MS)).toBe("skip");
  });

  it("a finding the look closed re-opens inside 7 days (the Watch only), is new after 7 days, and a person's close stays closed", () => {
    expect(decideFinding(closed(2, { autoClosed: true }), { severity: "high" }, NOW_MS, { reopenSelfClosed: true })).toBe("reopen");
    expect(decideFinding(closed(7, { autoClosed: true }), { severity: "watch" }, NOW_MS, { reopenSelfClosed: true })).toBe("reopen");
    expect(decideFinding(closed(8, { autoClosed: true }), { severity: "watch" }, NOW_MS, { reopenSelfClosed: true })).toBe("refire");
    expect(decideFinding(closed(2), { severity: "watch" }, NOW_MS, { reopenSelfClosed: true })).toBe("skip");
    // The monitor's own pass is unchanged: it never re-opens.
    expect(decideFinding(closed(2, { autoClosed: true }), { severity: "watch" }, NOW_MS)).toBe("skip");
    expect(REFIRE_AFTER_MS).toBe(7 * 86_400_000);
  });

  it("a severity that rose may re-fire a person-closed one, as before", () => {
    expect(decideFinding(closed(2), { severity: "high" }, NOW_MS)).toBe("refire");
  });
});
