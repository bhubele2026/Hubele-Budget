// (Get it back) The pure sums, on an invented household: made-up cards, merchants and round figures.
import { describe, it, expect } from "vitest";
import {
  computeGetItBack,
  creditPeriod,
  earnForYear,
  feeDateOf,
  feeWindow,
  leftOnTable,
  periodBounds,
  periodsOfYear,
  renewalOf,
  type GibAccount,
  type GibInput,
  type GibRow,
  type GibRule,
} from "@workspace/avalanche-core";
import { buildCardPlanReport } from "../monitor/cardPlan/checks";
import { toGibInput } from "../monitor/cardPlan/gib";
import type { CardPlanFacts, PlanRuleFacts } from "../monitor/cardPlan/types";

const account = (over: Partial<GibAccount> & Pick<GibAccount, "key">): GibAccount => ({ label: over.key, linked: true, isCard: true, annualFee: null, feeMonth: null, feeDay: null, rewardKind: "cash", pointValue: null, ...over });
const rule = (over: Partial<GibRule> & Pick<GibRule, "ref" | "kind">): GibRule => ({ label: over.ref, accountKey: "blue", terms: [], categoryName: null, creditTerms: [], amount: null, period: null, fromDate: null, dueDate: null, needsEnroll: false, how: null, rate: null, count: null, ...over });
let n = 0;
const row = (date: string, dollars: number, text: string, over: Partial<GibRow> = {}): GibRow => ({
  id: `r${String(++n).padStart(4, "0")}`,
  date,
  accountKey: "blue",
  onAccount: true,
  cents: Math.round(dollars * 100),
  money: dollars > 0 ? "purchase" : "refund",
  text,
  category: null,
  noReward: false,
  keys: [text],
  account: over.accountKey === undefined ? "blue" : over.accountKey,
  refundLinked: false,
  ...over,
});
const input = (over: Partial<GibInput> = {}): GibInput => ({ today: "2026-08-15", accounts: [account({ key: "blue" })], rules: [], rows: [], marks: [], ...over });
const total = (items: { cents: number }[]) => items.reduce((t, i) => t + i.cents, 0);

describe("periods", () => {
  it("bounds the calendar month, quarter, half and year", () => {
    expect(periodBounds("monthly", "2028-02-10")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(periodBounds("quarterly", "2026-08-15")).toEqual({ start: "2026-07-01", end: "2026-09-30" });
    expect(periodBounds("halfyear", "2026-06-30")).toEqual({ start: "2026-01-01", end: "2026-06-30" });
    expect(periodBounds("halfyear", "2026-07-01")).toEqual({ start: "2026-07-01", end: "2026-12-31" });
    expect(periodBounds("yearly", "2026-07-01")).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(periodsOfYear("quarterly", 2026).map((p) => p.start)).toEqual(["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"]);
    expect(periodsOfYear("monthly", 2026)).toHaveLength(12);
  });
});

describe("credits", () => {
  const dining = rule({ ref: "dining", kind: "credit", amount: 20, period: "monthly", creditTerms: ["dining credit"] });
  it("sums the money-back rows up to the amount, and states partial, missed, open and coming", () => {
    const data = input({
      rules: [dining],
      rows: [row("2026-05-04", -15, "dining credit"), row("2026-05-09", -15, "dining credit"), row("2026-06-02", -5, "dining credit"), row("2026-08-03", -8, "dining credit"), row("2026-04-02", -20, "online payment", { money: "payment" })],
    });
    const at = (m: string) => creditPeriod(data, dining, `2026-${m}-01`, periodBounds("monthly", `2026-${m}-01`).end);
    expect([at("05").gotCents, at("05").state, at("05").source]).toEqual([2000, "used", "rows"]);
    expect(total(at("05").items)).toBe(2000);
    expect([at("06").gotCents, at("06").state]).toEqual([500, "partial"]);
    expect([at("04").gotCents, at("04").state]).toEqual([0, "missed"]);
    expect([at("08").gotCents, at("08").state]).toEqual([800, "partial"]);
    expect([at("09").gotCents, at("09").state]).toEqual([0, "coming"]);
    expect(creditPeriod(input({ rules: [dining] }), dining, "2026-08-01", "2026-08-31").state).toBe("open");
  });
  it("reads a matching charge as the whole amount, a mark as the whole amount, and an unmarked unlinked card as unseen", () => {
    const charge = rule({ ref: "ride", kind: "credit", amount: 10, period: "monthly", terms: ["ride co"] });
    const data = input({ rules: [charge], rows: [row("2026-08-02", 4, "ride co")] });
    expect(creditPeriod(data, charge, "2026-08-01", "2026-08-31")).toMatchObject({ gotCents: 1000, state: "used", source: "charge" });
    const marked = input({ rules: [dining], rows: [row("2026-08-03", -8, "dining credit")], marks: [{ id: "m1", ruleRef: "dining", usedOn: "2026-08-04" }] });
    const at = creditPeriod(marked, dining, "2026-08-01", "2026-08-31");
    expect(at).toMatchObject({ gotCents: 2000, state: "used", source: "mark", uses: 1 });
    expect(at.items.map((i) => [i.kind, i.cents])).toEqual([["credit", 800], ["mark", 1200]]);
    const unlinked = input({ accounts: [account({ key: "blue", linked: false })], rules: [dining] });
    expect(creditPeriod(unlinked, dining, "2026-08-01", "2026-08-31")).toMatchObject({ gotCents: 0, state: "not_linked", source: "not_linked" });
  });
});

describe("marks", () => {
  const credit = rule({ ref: "c", kind: "credit", amount: 20, period: "monthly", creditTerms: ["dining credit"] });
  const pass = rule({ ref: "pass", kind: "perk", period: "quarterly" });
  const data = input({
    accounts: [account({ key: "blue", linked: false })],
    rules: [credit, pass],
    marks: [{ id: "a", ruleRef: "c", usedOn: "2026-08-02" }, { id: "b", ruleRef: "c", usedOn: "2026-03-02" }, { id: "d", ruleRef: "pass", usedOn: "2026-02-02" }],
  });
  const { view, itemsFor } = computeGetItBack(data, 2026);
  it("counts on a card that is not linked; an unmarked period stays unseen", () => {
    expect(creditPeriod(data, credit, "2026-08-01", "2026-08-31")).toMatchObject({ gotCents: 2000, state: "used", source: "mark" });
    expect(creditPeriod(data, credit, "2026-07-01", "2026-07-31")).toMatchObject({ gotCents: 0, state: "not_linked" });
    expect(view.doNow).toEqual([]);
    expect(view.summary.credits).toBe(40);
    expect(total(itemsFor("summary:credits")!)).toBe(4000);
  });
  it("gives each period its own marks, and a perk mark counts too", () => {
    const cells = (ref: string) => view.schedule.find((s) => s.ref === ref)!.cells;
    expect(cells("c")[2]).toMatchObject({ state: "used", marks: [{ id: "b", usedOn: "2026-03-02" }] });
    expect(cells("c")[3]).toMatchObject({ state: "not_linked", marks: [] });
    expect(cells("pass").map((x) => [x.state, x.marks.map((m) => m.id)])).toEqual([["used", ["d"]], ["missed", []], ["open", []], ["coming", []]]);
  });
});

describe("rewards", () => {
  const base = rule({ ref: "base", kind: "earn", rate: 0.01 });
  const food = rule({ ref: "food", kind: "earn", rate: 0.03, terms: ["grocer"] });
  const better = rule({ ref: "better", kind: "earn", rate: 0.05, terms: ["corner grocer"] });
  it("picks the highest matching rule over the base, and a refund reduces spend", () => {
    const data = input({ rules: [base, food, better], rows: [row("2026-02-01", 100, "corner grocer"), row("2026-02-02", 100, "big grocer"), row("2026-02-03", 100, "hardware"), row("2026-02-04", -40, "hardware"), row("2026-02-05", 50, "fee", { noReward: true })] });
    const e = earnForYear(data, data.accounts[0]!, 2026);
    expect(Object.fromEntries(e.rules.map((r) => [r.ref, [r.spendCents, r.earnedCents]]))).toEqual({ better: [10000, 500], food: [10000, 300], base: [6000, 60] });
    expect([e.spendCents, e.earnedCents]).toEqual([26000, 860]);
    expect(total(e.items)).toBe(860);
  });
  it("applies a capped rate in date order and spills the rest to the base rate", () => {
    const capped = rule({ ref: "capped", kind: "earn", rate: 0.05, terms: ["grocer"], amount: 100 });
    const data = input({ rules: [base, capped], rows: [row("2026-03-02", 80, "grocer"), row("2026-03-01", 70, "grocer"), row("2026-03-03", -20, "grocer")] });
    const e = earnForYear(data, data.accounts[0]!, 2026);
    const by = Object.fromEntries(e.rules.map((r) => [r.ref, r]));
    // 70 then 30 of the 80 at the capped rate, 50 spilled; the 20 refund comes back out of the spill.
    expect([by.capped!.spendCents, by.capped!.capUsedCents, by.capped!.earnedCents]).toEqual([10000, 10000, 500]);
    expect([by.base!.spendCents, by.base!.earnedCents]).toEqual([3000, 30]);
    expect(e.spendCents).toBe(13000);
  });
  it("counts a refund against the cap in the year of its purchase, though it posts the next year", () => {
    const base = rule({ ref: "base", kind: "earn", rate: 0.01 });
    const capped = rule({ ref: "cap", kind: "earn", rate: 0.05, terms: ["grocer"], amount: 100 });
    const data = input({ rules: [base, capped], rows: [row("2025-12-20", 100, "grocer"), row("2026-01-02", -100, "grocer"), row("2026-02-02", 200, "grocer")] });
    expect(earnForYear(data, data.accounts[0]!, 2025).spendCents).toBe(0);
    const e = earnForYear(data, data.accounts[0]!, 2026);
    expect([e.spendCents, e.rules.find((r) => r.ref === "cap")!.capUsedCents]).toEqual([20000, 10000]);
  });
  it("values points at the point value, rounding once per rule with rows that add up", () => {
    const points = account({ key: "blue", rewardKind: "points", pointValue: 0.006 });
    const data = input({ accounts: [points], rules: [rule({ ref: "p", kind: "earn", rate: 3 })], rows: [1, 2, 3, 4, 5, 6, 7].map((d) => row(`2026-01-0${d}`, 10.33, "x")) });
    const e = earnForYear(data, points, 2026);
    expect(e.points).toBe(216.93);
    expect(e.earnedCents).toBe(Math.round(7231 * 3 * 0.006));
    expect(total(e.items)).toBe(e.earnedCents);
  });
});

describe("left on the table", () => {
  it("is what the planned card would have earned, less what the row earned where it landed", () => {
    const accounts = [account({ key: "blue" }), account({ key: "plain" })];
    const rules = [
      rule({ ref: "m", kind: "merchant_account", terms: ["grocer"], accountKey: "blue", fromDate: "2026-02-01" }),
      rule({ ref: "b", kind: "earn", rate: 0.04, accountKey: "blue" }),
      rule({ ref: "p", kind: "earn", rate: 0.01, accountKey: "plain" }),
    ];
    const data = input({
      accounts,
      rules,
      rows: [
        row("2026-01-15", 100, "grocer", { accountKey: "plain" }), // before the rule starts
        row("2026-02-02", 100, "grocer", { accountKey: "plain" }),
        row("2026-02-03", 100, "grocer", { accountKey: null }), // off the plan
        row("2026-02-04", 100, "grocer"), // where it belongs
        row("2026-02-05", 100, "grocer", { accountKey: null, onAccount: false }),
      ],
    });
    expect(leftOnTable(data, 2026).map((i) => i.cents)).toEqual([300, 400]);
    const better = input({ accounts, rules: [rules[0]!, rule({ ref: "p", kind: "earn", rate: 0.09, accountKey: "plain" }), rules[1]!], rows: [row("2026-02-02", 100, "grocer", { accountKey: "plain" })] });
    expect(leftOnTable(better, 2026)).toEqual([]);
  });
});

describe("the fee year", () => {
  const card = account({ key: "blue", annualFee: 100, feeMonth: 9, feeDay: 1 });
  it("finds the fee day and the window around today", () => {
    expect(feeDateOf({ annualFee: 1, feeMonth: 2, feeDay: 31 }, 2026)).toBe("2026-02-28");
    expect(feeWindow(card, "2026-08-15")).toEqual({ start: "2025-09-01", end: "2026-08-31", next: "2026-09-01", daysToFee: 17 });
    expect(feeWindow(card, "2026-09-01")!.daysToFee).toBe(0);
    expect(feeWindow(card, "2026-09-02")!.start).toBe("2026-09-01");
    expect(feeWindow(account({ key: "x" }), "2026-08-15")).toBeNull();
  });
  const earn = rule({ ref: "base", kind: "earn", rate: 0.01 });
  const credit = (amount: number) => rule({ ref: "c", kind: "credit", amount, period: "yearly", terms: ["airline"] });
  const verdictFor = (spend: number, rules: GibRule[]) => renewalOf(input({ accounts: [card], rules, rows: [row("2025-10-01", spend, "x")] }), card)!;
  it("keeps, says use the credits, or says ask for an offer", () => {
    expect(verdictFor(10_000, [earn])).toMatchObject({ verdict: "keep", backCents: 10_000, unusedCents: 0, show: true });
    expect(verdictFor(5_000, [earn, credit(50)])).toMatchObject({ verdict: "use_credits", backCents: 5_000, unusedCents: 5_000 });
    expect(verdictFor(5_000, [earn, credit(20)])).toMatchObject({ verdict: "ask_offer" });
    // On the fee day nothing more can be claimed against it.
    expect(renewalOf(input({ today: "2026-09-01", accounts: [card], rules: [rule({ ref: "m", kind: "credit", amount: 500, period: "monthly", terms: ["airline"] })] }), card)).toMatchObject({ unusedCents: 0, verdict: "ask_offer" });
    expect(renewalOf(input({ today: "2026-05-01", accounts: [card] }), card)!.show).toBe(false);
  });
});

describe("the page", () => {
  const data = input({
    accounts: [account({ key: "blue", annualFee: 95, feeMonth: 10, feeDay: 5 }), account({ key: "gold", annualFee: 250, feeMonth: 3, rewardKind: "points", pointValue: 0.006 }), account({ key: "bank", isCard: false, rewardKind: null })],
    rules: [
      rule({ ref: "blue-base", kind: "earn", rate: 0.013 }),
      rule({ ref: "gold-base", kind: "earn", rate: 1, accountKey: "gold" }),
      rule({ ref: "dining", kind: "credit", accountKey: "gold", amount: 10, period: "monthly", creditTerms: ["dining credit"], needsEnroll: true }),
      rule({ ref: "stream", kind: "credit", amount: 7, period: "monthly", terms: ["stream"] }),
      rule({ ref: "lounge", kind: "perk", accountKey: "gold", period: "halfyear", count: 2 }),
      rule({ ref: "shop", kind: "merchant_account", terms: ["grocer"], accountKey: "blue" }),
    ],
    rows: [
      row("2026-01-09", 333.33, "grocer"),
      row("2026-02-09", 111.11, "grocer", { accountKey: "gold" }),
      row("2026-02-10", -10, "dining credit", { accountKey: "gold" }),
      row("2026-08-02", 7.77, "stream"),
    ],
    marks: [{ id: "m1", ruleRef: "lounge", usedOn: "2026-08-01" }],
  });
  const { view, itemsFor } = computeGetItBack(data, 2026);
  const c = (n: number) => Math.round(n * 100);
  it("has cards that add up to the summary to the cent", () => {
    const s = view.summary;
    expect(view.cards.map((x) => x.key)).toEqual(["blue", "gold"]);
    for (const k of ["credits", "cashBack", "back"] as const) expect(view.cards.reduce((t, x) => t + c(x[k]), 0)).toBe(c(s[k]));
    expect(c(s.fees)).toBe(34_500);
    expect(c(s.back)).toBe(c(s.credits) + c(s.cashBack));
    expect(c(s.net)).toBe(c(s.back) - c(s.fees));
    expect(view.cards.reduce((t, x) => t + c(x.net), 0)).toBe(c(s.net));
    // The statement credit counts as a credit, not as money off the spend.
    expect(view.cards[1]).toMatchObject({ spend: 111.11, credits: 10, points: 111.11 });
  });
  it("has rows that add up to each figure", () => {
    const sum = (key: string) => total(itemsFor(key)!);
    expect(sum("summary:credits")).toBe(c(view.summary.credits));
    expect(sum("summary:cashBack")).toBe(c(view.summary.cashBack));
    expect(sum("summary:leftOnTable")).toBe(c(view.summary.leftOnTable));
    for (const card of view.cards) {
      expect(sum(`card:${card.key}:credits`)).toBe(c(card.credits));
      expect(sum(`card:${card.key}:cashBack`)).toBe(c(card.cashBack));
      expect(sum(`card:${card.key}:spend`)).toBe(c(card.spend));
      for (const e of card.earn) expect(sum(`earn:${e.ref}`)).toBe(c(e.earned));
      expect(sum(`renewal:${card.key}`)).toBe(c(card.renewal!.back));
    }
    expect(sum("credit:stream:2026-08-01")).toBe(700);
    expect(itemsFor("credit:stream:2026-08-02")).toBeNull();
    expect(itemsFor("card:nobody:spend")).toBeNull();
  });
  it("lists what to do now, the schedule, which card and the perks", () => {
    expect(view.doNow.map((d) => [d.ref, d.left, d.needsEnroll, d.daysLeft])).toEqual([["dining", 10, true, 16]]);
    expect(view.summary.creditsAvailable).toBe(10);
    const lounge = view.schedule.find((s) => s.ref === "lounge")!;
    expect(lounge.cells.map((x) => [x.monthStart, x.monthSpan, x.state, x.uses])).toEqual([[1, 6, "missed", 0], [7, 6, "partial", 1]]);
    expect(view.whichCard).toEqual([{ ref: "shop", label: "shop", cardKey: "blue", earnRef: "blue-base", rate: 0.013, rewardKind: "cash" }]);
    expect(view.perks).toMatchObject([{ ref: "lounge", uses: 1, count: 2, periodEnd: "2026-12-31", marks: [{ id: "m1", usedOn: "2026-08-01" }] }]);
  });
});

describe("the Watch's new lines", () => {
  const facts = (rules: PlanRuleFacts[], over: Partial<CardPlanFacts> = {}): CardPlanFacts => ({
    today: "2026-12-28",
    accounts: [{ key: "blue", label: "Blue Card", retiringAfter: null, linked: true, plaidAccountIds: ["p"], isCard: true, annualFee: 100, feeMonth: 1, feeDay: 7, rewardKind: "cash" }],
    rules,
    rows: [{ id: "a", date: "2026-12-02", amount: 4, plaidAccountId: "p", accountKey: "blue", accountLabel: "Blue Card", text: "dining credit", signature: "", category: null, categoryId: null, isTransfer: false, interestHint: false }],
    cardAccountIds: ["p"],
    ...over,
  });
  const planRule = (over: Partial<PlanRuleFacts> & Pick<PlanRuleFacts, "ref" | "kind">): PlanRuleFacts => ({ label: over.ref, accountKey: "blue", terms: [], categoryName: null, amount: null, period: null, dueDate: null, fromDate: null, ...over });
  const r = buildCardPlanReport(facts([planRule({ ref: "dine", kind: "credit", amount: 10, period: "quarterly", creditTerms: ["dining credit"] }), planRule({ ref: "pass", kind: "perk", period: "yearly", count: 2 })]));
  it("says how much of a credit is left", () => {
    expect(r.comingUp.find((l) => l.check === "credit")!.text).toBe("dine: $4 of $10 credit used this quarter: $6 left. Ends Dec 31, 3 days left.");
  });
  it("warns of a fee with its verdict, and of a perk ending unused", () => {
    expect(r.comingUp.find((l) => l.check === "fee")).toMatchObject({ key: "fee:blue:2027-01-07", flag: true });
    expect(r.comingUp.find((l) => l.check === "fee")!.text).toContain("Ask for a retention offer.");
    expect(r.comingUp.find((l) => l.check === "perk")).toMatchObject({ key: "perk:pass:2026-01-01", text: "pass: 0 of 2 used. Ends Dec 31, 3 days left.", flag: true });
    const early = buildCardPlanReport(facts([planRule({ ref: "pass", kind: "perk", period: "yearly" })], { today: "2026-11-01" }));
    expect(early.comingUp).toEqual([]);
  });
});

describe("a money-back row is handed out once", () => {
  const broad = rule({ ref: "a-broad", kind: "credit", amount: 10, period: "monthly", creditTerms: ["credit"] });
  const narrow = rule({ ref: "z-narrow", kind: "credit", amount: 10, period: "quarterly", creditTerms: ["dining credit"] });
  const data = input({ rules: [broad, narrow], rows: [row("2026-08-02", -15, "dining credit")] });
  const { view, itemsFor } = computeGetItBack(data, 2026);
  it("to the most specific rule first, never for more than the row", () => {
    expect([view.summary.credits, view.cards[0]!.credits]).toEqual([15, 15]);
    expect(itemsFor("summary:credits")!.map((i) => i.cents)).toEqual([1500]);
    expect(itemsFor("credit:z-narrow:2026-07-01")!.map((i) => i.cents)).toEqual([1000]);
    expect(itemsFor("credit:a-broad:2026-08-01")!.map((i) => i.cents)).toEqual([500]);
  });
});

describe("no verdict from what the app cannot see", () => {
  const card = account({ key: "blue", linked: false, annualFee: 100, feeMonth: 9 });
  const credit = rule({ ref: "c", kind: "credit", amount: 100, period: "yearly", terms: ["airline"] });
  it("is null on an unlinked card unless marks alone cover the fee, and on a cut read", () => {
    expect(renewalOf(input({ accounts: [card], rules: [credit] }), card)!.verdict).toBeNull();
    expect(renewalOf(input({ accounts: [card], rules: [credit], marks: [{ id: "m", ruleRef: "c", usedOn: "2026-08-01" }] }), card)!.verdict).toBe("keep");
    const linked = account({ key: "blue", annualFee: 100, feeMonth: 9 });
    expect(renewalOf(input({ accounts: [linked], rowsCut: true }), linked)!.verdict).toBeNull();
    expect(computeGetItBack(input({ rowsCut: true }), 2026).view.rowsCut).toBe(true);
  });
});

describe("credits that are not refunds", () => {
  const base = rule({ ref: "base", kind: "earn", rate: 0.02 });
  it("leave spend and cash back alone without a stored link or a matching purchase within 120 days", () => {
    const data = input({
      rules: [base],
      rows: [
        row("2026-01-02", 100, "shop"),
        row("2026-02-01", -10, "points redemption"),
        row("2026-02-02", -10, "cash reward"),
        row("2026-07-01", -10, "shop"), // too long after the purchase
        row("2026-03-01", -10, "shop", { accountKey: null, account: "other" }),
        row("2026-03-02", -30, "shop"),
        row("2026-03-03", -5, "old shop", { refundLinked: true }),
      ],
    });
    const e = earnForYear(data, data.accounts[0]!, 2026);
    expect([e.spendCents, e.earnedCents]).toEqual([6500, 130]);
  });
});

describe("refunds against money left on the table", () => {
  const accounts = [account({ key: "blue" }), account({ key: "plain" })];
  const rules = [rule({ ref: "m", kind: "merchant_account", terms: ["grocer"] }), rule({ ref: "b", kind: "earn", rate: 0.04 })];
  const lost = (rows: GibRow[]) => leftOnTable(input({ accounts, rules, rows }), 2026).map((i) => [i.spendCents, i.cents]);
  it("stops counting what was refunded on the card it landed on", () => {
    const buy = () => row("2026-02-02", 100, "grocer", { accountKey: "plain" });
    expect(lost([buy(), row("2026-02-05", -100, "grocer", { accountKey: "plain" })])).toEqual([]);
    expect(lost([buy(), row("2026-02-05", -25, "grocer", { accountKey: "plain" })])).toEqual([[7500, 300]]);
    expect(lost([buy(), row("2026-02-05", -25, "grocer")])).toEqual([[10000, 400]]);
  });
});

describe("nested caps", () => {
  it("restores the cap the spill went to when a refund comes out of spilled spend", () => {
    const top = rule({ ref: "top", kind: "earn", rate: 0.05, terms: ["grocer"], amount: 100 });
    const mid = rule({ ref: "mid", kind: "earn", rate: 0.03, amount: 100 });
    const low = rule({ ref: "low", kind: "earn", rate: 0.01 });
    const data = input({ rules: [top, mid, low], rows: [row("2026-02-01", 200, "grocer"), row("2026-02-02", -50, "grocer"), row("2026-02-03", 50, "hardware")] });
    const e = earnForYear(data, data.accounts[0]!, 2026);
    const by = Object.fromEntries(e.rules.map((r) => [r.ref, [r.spendCents, r.capUsedCents]]));
    expect(by).toEqual({ top: [10000, 10000], mid: [10000, 10000], low: [0, null] });
  });
  it("pays nothing when the account has no reward kind", () => {
    const data = input({ accounts: [account({ key: "blue", rewardKind: null })], rules: [rule({ ref: "p", kind: "earn", rate: 3 })], rows: [row("2026-02-01", 100, "x")] });
    expect(earnForYear(data, data.accounts[0]!, 2026).earnedCents).toBe(0);
  });
});

describe("the Watch and existing rules", () => {
  it("dates a used credit by its latest matching row, and says cents when back is near the fee", () => {
    const base = { plaidAccountId: "p", accountKey: "blue", accountLabel: "Blue", signature: "", category: null, categoryId: null, isTransfer: false, interestHint: false };
    const facts: CardPlanFacts = {
      today: "2026-12-28",
      accounts: [{ key: "blue", label: "Blue Card", retiringAfter: null, linked: true, plaidAccountIds: ["p"], isCard: true, annualFee: 10, feeMonth: 1, feeDay: 7, rewardKind: "cash" }],
      rules: [{ ref: "c", kind: "credit", label: "C", accountKey: "blue", terms: ["bistro"], categoryName: null, amount: 9.6, period: "monthly", dueDate: null, fromDate: null }],
      rows: [
        { ...base, id: "1", date: "2026-12-02", amount: -20, text: "bistro" },
        { ...base, id: "2", date: "2026-12-09", amount: -20, text: "bistro" },
      ],
      cardAccountIds: ["p"],
    };
    const r = buildCardPlanReport(facts);
    expect(r.followed.find((l) => l.check === "credit")).toMatchObject({ key: "credit:c:2026-12-01", text: "C: $10 credit used this month, Dec 9.", txnIds: ["2", "1"] });
    expect(r.comingUp.find((l) => l.check === "fee")!.text).toContain("$9.60 back this card year");
    const unlinked = buildCardPlanReport({ ...facts, accounts: [{ ...facts.accounts[0]!, linked: false, plaidAccountIds: [] }], rows: [] });
    expect(unlinked.comingUp.find((l) => l.check === "fee")!.text).toContain("not linked");
    expect(unlinked.comingUp.find((l) => l.check === "fee")!.text).not.toContain("retention");
  });
});

describe("what a credit can be a refund of", () => {
  const base = rule({ ref: "base", kind: "earn", rate: 0.02 });
  const spend = (rows: GibRow[], year = 2026) => {
    const data = input({ rules: [base], rows });
    return earnForYear(data, data.accounts[0]!, year).spendCents;
  };
  it("is at least as large as the credit, whatever the proof, and never the word credit", () => {
    expect(spend([row("2026-02-01", 5, "shop"), row("2026-02-02", -90, "shop")])).toBe(500);
    expect(spend([row("2026-02-01", 5, "shop"), row("2026-02-02", -90, "shop", { refundLinked: true })])).toBe(500);
    expect(spend([row("2026-02-01", 90, "shop"), row("2026-02-02", -9, "card credit")])).toBe(9000);
    expect(spend([row("2026-02-01", 90, "shop"), row("2026-02-02", -9, "store refund")])).toBe(8100);
  });
  it("reduces the purchase's year when it posts after year end", () => {
    const rows = [row("2025-12-20", 80, "shop"), row("2026-01-05", -30, "shop")];
    expect([spend(rows, 2025), spend(rows, 2026)]).toEqual([5000, 0]);
    const accounts = [account({ key: "blue" }), account({ key: "plain" })];
    const rules = [rule({ ref: "m", kind: "merchant_account", terms: ["grocer"] }), rule({ ref: "b", kind: "earn", rate: 0.04 })];
    const late = input({ accounts, rules, rows: [row("2025-12-20", 100, "grocer", { accountKey: "plain" }), row("2026-01-05", -100, "grocer", { accountKey: "plain" })] });
    expect(leftOnTable(late, 2025)).toEqual([]);
  });
});

describe("credit rows with a choice of rules", () => {
  it("never strand one that only one rule can take", () => {
    const wide = rule({ ref: "wide", kind: "credit", amount: 10, period: "monthly", creditTerms: ["airline credit", "bag"] });
    const narrow = rule({ ref: "other", kind: "credit", amount: 10, period: "monthly", creditTerms: ["credit"] });
    const data = input({ rules: [wide, narrow], rows: [row("2026-08-01", -10, "airline credit"), row("2026-08-02", -10, "bag fee")] });
    const { view, itemsFor } = computeGetItBack(data, 2026);
    expect(view.summary.credits).toBe(20);
    expect(itemsFor("credit:wide:2026-08-01")!.map((i) => i.cents)).toEqual([1000]);
    expect(itemsFor("credit:other:2026-08-01")!.map((i) => i.cents)).toEqual([1000]);
  });
});

describe("a named refund beats one that only says so", () => {
  it("whichever is read first", () => {
    const data = input({
      rules: [rule({ ref: "base", kind: "earn", rate: 0.02 })],
      rows: [row("2026-02-01", 70, "other shop", { id: "p1" }), row("2026-02-01", 70, "acme", { id: "p2" }), row("2026-02-03", -70, "store refund", { id: "a-first" }), row("2026-02-03", -70, "acme", { id: "b-second" })],
    });
    expect(earnForYear(data, data.accounts[0]!, 2026).spendCents).toBe(0);
  });
});

describe("fees as charged", () => {
  const terms = ["membership fee"];
  const card = (over: Partial<GibAccount> = {}) => account({ key: "blue", annualFee: 100, feeMonth: 1, feeDay: 15, feeTerms: terms, ...over });
  const fee = (date: string, dollars: number) => row(date, dollars, "annual membership fee", { money: "other_charge", noReward: true });
  const page = (a: GibAccount, rows: GibRow[] = [], year = 2026, over: Partial<GibInput> = {}) => {
    const out = computeGetItBack(input({ accounts: [a], rows, ...over }), year);
    const c = out.view.cards[0]!;
    // Footing: the card's rows, the summary's rows and both figures are one number, to the cent.
    const cents = Math.round(c.fee * 100);
    expect([total(out.itemsFor("card:blue:fees")!), total(out.itemsFor("summary:fees")!), Math.round(out.view.summary.fees * 100)]).toEqual([cents, cents, cents]);
    expect(Math.round(c.net * 100)).toBe(Math.round(c.back * 100) - cents);
    return { c, rows: out.itemsFor("card:blue:fees")! };
  };

  it("shows no fee for a date before feeFrom: a card opened this year", () => {
    const a = card({ feeFrom: "2027-01-01" });
    expect(page(a).c).toMatchObject({ fee: 0, feeDate: null, feePostedOn: null, annualFee: 100 });
    expect(page(a, [], 2027).c).toMatchObject({ fee: 100, feeDate: "2027-01-15" });
    expect(feeWindow(a, "2026-08-15")).toEqual({ start: "2026-01-15", end: "2027-01-14", next: "2027-01-15", daysToFee: 153 });
  });
  it("lets a charged fee take the scheduled one's place, never both", () => {
    const got = page(card(), [fee("2026-02-20", 95)]);
    expect(got.c).toMatchObject({ fee: 95, feeDate: null, feePostedOn: "2026-02-20" });
    expect(got.rows.map((i) => i.kind)).toEqual(["purchase"]);
    // 45 days either side counts as that date's fee; 46 does not.
    expect(page(card(), [fee("2026-03-01", 95)]).c.fee).toBe(95);
    const late = page(card(), [row("2025-11-01", 20, "groceries"), fee("2026-03-02", 95)]).c;
    // Posted late: just the posted fee, never "not seen" as well.
    expect([late.fee, late.feeNotSeen]).toEqual([95, false]);
  });
  it("counts every fee row, two on one day included", () => {
    const got = page(card(), [fee("2026-01-16", 95), fee("2026-01-16", 20.5)]);
    expect(got.c.fee).toBe(115.5);
    expect(got.rows).toHaveLength(2);
  });
  it("shows what was charged when the fee changed mid-year", () => {
    const a = card({ annualFee: 200 });
    expect(page(a, [row("2025-11-01", 20, "groceries"), fee("2026-01-15", 95)]).c).toMatchObject({ fee: 95, annualFee: 200 });
    expect(feeWindow(a, "2026-08-15", [{ date: "2026-01-15", cents: 9_500 }])).toMatchObject({ start: "2026-01-15", next: "2027-01-15" });
  });
  it("does not warn of a fee already charged early, and starts the fee year there", () => {
    expect(feeWindow(card(), "2026-01-05", [{ date: "2026-01-03", cents: 10_000 }])).toMatchObject({ start: "2026-01-03", next: "2027-01-15" });
    // A later date that passed with no charge seen starts the year instead of an old charge.
    expect(feeWindow(card(), "2026-08-15", [{ date: "2024-01-15", cents: 10_000 }])).toMatchObject({ start: "2026-01-15" });
  });
  it("gives an unlinked card only the scheduled fee", () => {
    const got = page(card({ linked: false }), [fee("2026-03-20", 95)]);
    expect(got.c).toMatchObject({ fee: 100, feeDate: "2026-01-15", feePostedOn: null });
    expect(got.rows).toMatchObject([{ kind: "scheduled", id: "fee:blue:2026", date: "2026-01-15", cents: 10_000 }]);
  });
  it("nets a reversed fee to nothing, showing both rows, and does not bring the yearly fee back", () => {
    const june = card({ feeMonth: 6, feeDay: 1 });
    const rows = [fee("2026-06-01", 100), row("2026-06-10", -100, "membership fee reversal")];
    for (const today of ["2026-06-20", "2026-08-15"]) {
      const got = page(june, rows, 2026, { today });
      expect(got.c).toMatchObject({ fee: 0, feeDate: null, feeNotSeen: false });
      expect(got.rows.map((i) => [i.kind, i.cents])).toEqual([["purchase", 10_000], ["refund", -10_000]]);
    }
    // A row a credit rule claims is that credit, not a reversal.
    const claimed = rule({ ref: "back", kind: "credit", amount: 100, period: "yearly", creditTerms: ["membership fee reversal"] });
    expect(page(june, rows, 2026, { rules: [claimed] }).c).toMatchObject({ fee: 100, credits: 100 });
  });
  it("counts what of the yearly fee is still to come beside a small extra-card row, until 45 days after", () => {
    const june = card({ feeMonth: 6, feeDay: 1 });
    const rows = [fee("2026-04-25", 35)];
    const soon = page(june, rows, 2026, { today: "2026-05-20" });
    expect(soon.c).toMatchObject({ fee: 100, feeDate: "2026-06-01", feePostedOn: "2026-04-25", feeNotSeen: false });
    expect(soon.rows.map((i) => [i.kind, i.cents])).toEqual([["purchase", 3_500], ["scheduled", 6_500]]);
    // It neither suppresses the warning nor starts a new fee year.
    expect(renewalOf(input({ today: "2026-05-20", accounts: [june], rows }), june)).toMatchObject({ feeDate: "2026-06-01", show: true, windowStart: "2025-06-01" });
    expect(page(june, rows, 2026, { today: "2026-07-16" }).c.fee).toBe(100);
    const old = row("2026-03-01", 20, "groceries");
    expect(page(june, [...rows, old], 2026, { today: "2026-07-17" }).c).toMatchObject({ fee: 35, feeDate: null, feeNotSeen: false });
    expect(page(june, [old], 2026, { today: "2026-07-17" }).c).toMatchObject({ fee: 0, feeDate: null, feeNotSeen: true });
    expect(page(card({ feeMonth: 6, feeDay: 1, feeTerms: [] }), [], 2026, { today: "2026-07-17" }).c).toMatchObject({ fee: 100, feeNotSeen: false });
  });
  it("keeps the fee year on the charge for the fee date, whatever a later extra-card row says", () => {
    const june = card({ feeMonth: 6, feeDay: 1 });
    const quarterly = rule({ ref: "q", kind: "credit", amount: 30, period: "quarterly", creditTerms: ["airline credit"] });
    const data = input({
      today: "2027-05-01",
      accounts: [june],
      rules: [quarterly],
      rows: [fee("2026-06-01", 100), fee("2027-02-10", 35), ...["2026-08-01", "2026-11-01", "2027-02-01", "2027-04-15"].map((d) => row(d, -30, "airline credit"))],
    });
    expect(renewalOf(data, june)).toMatchObject({ windowStart: "2026-06-01", windowEnd: "2027-05-31", backCents: 12_000, verdict: "keep" });
    // Two charges near the date: the larger one dates the year.
    expect(feeWindow(june, "2026-08-15", [{ date: "2026-04-25", cents: 3_500 }, { date: "2026-06-03", cents: 6_500 }])!.start).toBe("2026-06-03");
  });
  it("takes a fee refund out of no reward spend", () => {
    const facts: CardPlanFacts = {
      today: "2026-08-15",
      accounts: [{ key: "blue", label: "Blue Card", retiringAfter: null, linked: true, plaidAccountIds: ["p"], isCard: true, rewardKind: "cash", feeTerms: ["card renewal"] }],
      rules: [{ ref: "base", kind: "earn", label: "Everything", accountKey: "blue", terms: [], categoryName: null, amount: null, period: null, dueDate: null, fromDate: null, rate: 0.02 }],
      rows: ([["2026-03-01", -100, "card renewal"], ["2026-03-02", -500, "groceries"], ["2026-03-05", 100, "card renewal refund"]] as const).map(([date, amount, text], i) => ({
        id: `f${i}`, date, amount, plaidAccountId: "p", accountKey: "blue", accountLabel: "Blue Card", text, signature: text, category: null, categoryId: null, isTransfer: false, interestHint: false,
      })),
      cardAccountIds: ["p"],
    };
    const card = computeGetItBack(toGibInput(facts), 2026).view.cards[0]!;
    expect(card).toMatchObject({ cashBack: 10, spend: 500, fee: 0 });
  });
  it("still counts a fee with no month on record, with no day made up", () => {
    const got = page(card({ feeMonth: null, feeDay: null }));
    expect(got.c).toMatchObject({ fee: 100, feeDate: null });
    expect(got.rows).toMatchObject([{ kind: "scheduled", date: "" }]);
  });
});

describe("a credit filed as a payment", () => {
  const credit = rule({ ref: "c", kind: "credit", amount: 30, period: "monthly", creditTerms: ["dining credit"] });
  it("counts whatever the row was classed as, and leaves other payments alone", () => {
    const data = input({ rules: [credit], rows: [row("2026-08-02", -10, "dining credit", { money: "payment" }), row("2026-08-03", -25, "dining credit", { money: "other_credit" }), row("2026-08-04", -50, "online payment", { money: "payment" })] });
    const at = creditPeriod(data, credit, "2026-08-01", "2026-08-31");
    expect([at.gotCents, total(at.items), at.items.length, at.matchedIds.length]).toEqual([3000, 3000, 2, 2]);
  });
});

describe("fees out of sight, nearly whole, or named", () => {
  const june = account({ key: "blue", annualFee: 100, feeMonth: 6, feeDay: 1, feeTerms: ["membership fee"] });
  const fee = (date: string, dollars: number) => row(date, dollars, "annual membership fee", { money: "other_charge", noReward: true });
  const card = (a: GibAccount, rows: GibRow[], today: string, year = 2026, over: Partial<GibInput> = {}) => computeGetItBack(input({ today, accounts: [a], rows, ...over }), year).view.cards[0]!;

  it("keeps the fee when the card's history does not reach back 45 days before it, or the read was cut", () => {
    const late = [row("2026-09-10", 20, "groceries")];
    expect(card(june, late, "2026-12-24")).toMatchObject({ fee: 100, feeDate: "2026-06-01", feeNotSeen: false });
    expect(card(june, late, "2026-12-24", 2025)).toMatchObject({ fee: 100, feeDate: "2025-06-01", feeNotSeen: false });
    // 45 days before Jun 1 is Apr 17.
    expect(card(june, [row("2026-04-17", 20, "groceries")], "2026-12-24")).toMatchObject({ fee: 0, feeNotSeen: true });
    expect(card(june, [row("2026-04-18", 20, "groceries")], "2026-12-24")).toMatchObject({ fee: 100, feeNotSeen: false });
    expect(card(june, [row("2026-01-01", 20, "groceries")], "2026-12-24", 2026, { rowsCut: true })).toMatchObject({ fee: 100, feeNotSeen: false });
  });
  it("takes 80% of the yearly fee as the whole of it", () => {
    expect(card(june, [fee("2026-06-01", 95)], "2026-06-10")).toMatchObject({ fee: 95, feeDate: null });
    expect(card(june, [fee("2026-06-01", 80)], "2026-06-10").fee).toBe(80);
    expect(card(june, [fee("2026-06-01", 79)], "2026-06-10").fee).toBe(100);
    expect(feeWindow(june, "2026-05-28", [{ date: "2026-05-25", cents: 9_500 }])).toMatchObject({ start: "2026-05-25", next: "2027-06-01", daysToFee: 369 });
    expect(renewalOf(input({ today: "2026-05-28", accounts: [june], rows: [fee("2026-05-25", 95)] }), june)!.show).toBe(false);
    // 35 of 135 is under the share: the rest is still to come.
    expect(card({ ...june, annualFee: 135 }, [fee("2026-05-25", 35)], "2026-05-28")).toMatchObject({ fee: 135, feeDate: "2026-06-01" });
  });
  it("gives a fee row to a credit rule only when the rule's word is the longer one", () => {
    const rows = [fee("2026-06-01", 100), row("2026-06-10", -100, "membership fee credit")];
    const any = rule({ ref: "any", kind: "credit", amount: 15, period: "monthly", creditTerms: ["credit"] });
    expect(card(june, rows, "2026-06-20", 2026, { rules: [any] })).toMatchObject({ fee: 0, credits: 0, net: 0 });
    const named = rule({ ref: "named", kind: "credit", amount: 100, period: "yearly", creditTerms: ["membership fee credit"] });
    expect(card(june, rows, "2026-06-20", 2026, { rules: [named] })).toMatchObject({ fee: 100, credits: 100 });
  });
  it("counts a payment-worded row only when a rule names it exactly", () => {
    const credit = (term: string) => rule({ ref: "c", kind: "credit", amount: 50, period: "monthly", creditTerms: [term] });
    const got = (term: string) => creditPeriod(input({ rules: [credit(term)], rows: [row("2026-08-02", -20, "autopay credit", { money: "payment" })] }), credit(term), "2026-08-01", "2026-08-31").gotCents;
    expect([got("=autopay credit"), got("credit")]).toEqual([2000, 0]);
  });
});

describe("payments are never credits", () => {
  it("drops a row whose own words are a payment, and keeps a reimbursement filed against a debt", () => {
    const any = rule({ ref: "any", kind: "credit", amount: 1000, period: "monthly", creditTerms: ["credit"] });
    const paid = input({ rules: [any], rows: [row("2026-08-02", -900, "credit card payment - thank you", { money: "payment" })] });
    expect(creditPeriod(paid, any, "2026-08-01", "2026-08-31")).toMatchObject({ gotCents: 0, matchedIds: [] });
    const air = rule({ ref: "air", kind: "credit", amount: 50, period: "monthly", creditTerms: ["airline fee reimbursement"] });
    const filed = input({ rules: [air], rows: [row("2026-08-02", -12, "issuer airline fee reimbursement", { money: "payment" })] });
    expect(creditPeriod(filed, air, "2026-08-01", "2026-08-31").gotCents).toBe(1200);
  });
});

describe("the issuer's figure against a fee year it cannot be split over", () => {
  const spring = account({ key: "blue", annualFee: 500, feeMonth: 3, feeDay: 1 });
  const said = rule({ ref: "said", kind: "stated_reward", amount: 900, fromDate: "2026-01-01", savedOn: "2026-08-01" });
  const earn = rule({ ref: "base", kind: "earn", rate: 0.01 });
  it("never says ask for an offer, on the tile or in the Watch", () => {
    const data = input({ accounts: [spring], rules: [earn, said] });
    expect(renewalOf(data, spring)).toMatchObject({ verdict: null, issuerUnsplit: true });
    expect(computeGetItBack(data, 2026).view.cards[0]).toMatchObject({ statedAsOf: "2026-08-01", renewal: { verdict: null } });
    expect(renewalOf(input({ accounts: [spring], rules: [earn] }), spring)!.verdict).toBe("ask_offer");
    expect(renewalOf(input({ accounts: [spring], rules: [earn, said], rows: [row("2026-04-01", 60_000, "x")] }), spring)!.verdict).toBe("keep");
  });
  it("drops use_credits too: only keep is said over an unsplit figure", () => {
    const card = account({ key: "blue", annualFee: 50, feeMonth: 2, feeDay: 1 });
    const credit = rule({ ref: "c", kind: "credit", amount: 50, period: "yearly", creditTerms: ["airline credit"] });
    const figure = rule({ ref: "said", kind: "stated_reward", amount: 74.07, fromDate: "2026-01-01" });
    const rows = [row("2026-02-10", 600, "x")];
    expect(renewalOf(input({ accounts: [card], rules: [earn, credit], rows }), card)).toMatchObject({ backCents: 600, verdict: "use_credits" });
    expect(renewalOf(input({ accounts: [card], rules: [earn, credit, figure], rows }), card)).toMatchObject({ verdict: null, issuerUnsplit: true });
  });
  it("leaves the verdict off the Watch line", () => {
    const facts: CardPlanFacts = {
      today: "2026-02-20",
      accounts: [{ key: "blue", label: "Blue Card", retiringAfter: null, linked: true, plaidAccountIds: ["p"], isCard: true, annualFee: 500, feeMonth: 3, feeDay: 1, rewardKind: "cash" }],
      rules: [{ ref: "said", kind: "stated_reward", label: "Issuer's figure", accountKey: "blue", terms: [], categoryName: null, amount: 900, period: null, dueDate: null, fromDate: "2026-01-01" }],
      rows: [],
      cardAccountIds: ["p"],
    };
    expect(buildCardPlanReport(facts).comingUp.find((l) => l.check === "fee")!.text).toBe("Blue Card: the $500 yearly fee posts Mar 1.");
  });
});

describe("the issuer's own figure", () => {
  const points = account({ key: "blue", rewardKind: "points", pointValue: 0.006 });
  const earn = rule({ ref: "base", kind: "earn", rate: 1 });
  const stated = rule({ ref: "said", kind: "stated_reward", label: "Issuer's figure", amount: 12_345, fromDate: "2026-01-01" });
  const rows = [row("2026-02-01", 1000, "x")];
  const run = (rules: GibRule[], year = 2026, a = points) => computeGetItBack(input({ accounts: [a], rules, rows }), year);

  it("replaces the estimate for its year, footing to the cent, and leaves the earn table alone", () => {
    const { view, itemsFor } = run([earn, stated]);
    const c = view.cards[0]!;
    expect(c).toMatchObject({ cashBack: 74.07, stated: 74.07, estimated: 6, cashBackSource: "stated", points: 12_345, back: 74.07, net: 74.07 });
    expect(c.earn[0]).toMatchObject({ spend: 1000, earned: 6 });
    expect(view.summary).toMatchObject({ cashBack: 74.07, back: 74.07, net: 74.07 });
    for (const key of ["card:blue:cashBack", "summary:cashBack"]) expect(itemsFor(key)).toMatchObject([{ kind: "stated", id: "stated:said", ruleRef: "said", cents: 7407 }]);
    expect(total(itemsFor("card:blue:estimated")!)).toBe(600);
    expect(itemsFor("earn:base")!.map((i) => i.kind)).toEqual(["purchase"]);
  });
  it("is the estimate for a year with no figure", () => {
    const { view, itemsFor } = run([earn, stated], 2025);
    expect(view.cards[0]).toMatchObject({ cashBack: 0, stated: null, cashBackSource: "estimated" });
    expect(itemsFor("card:blue:cashBack")).toEqual([]);
  });
  it("is dollars on a cash card", () => {
    const cash = account({ key: "blue" });
    expect(run([earn, rule({ ref: "said", kind: "stated_reward", amount: 41.5, fromDate: "2026-01-01" })], 2026, cash).view.cards[0]).toMatchObject({ cashBack: 41.5, points: 0 });
  });
  it("reaches the renewal only when the fee year is the calendar year", () => {
    const calendar = { ...points, annualFee: 50, feeMonth: 1, feeDay: 1 };
    expect(renewalOf(input({ accounts: [calendar], rules: [earn, stated], rows }), calendar)).toMatchObject({ backCents: 7407, verdict: "keep" });
    const spring = { ...points, annualFee: 50, feeMonth: 2, feeDay: 1 };
    expect(renewalOf(input({ accounts: [spring], rules: [earn, stated], rows }), spring)).toMatchObject({ backCents: 600 });
  });
});
