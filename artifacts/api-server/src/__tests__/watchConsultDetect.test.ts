import { describe, it, expect } from "vitest";
import { classify, isConsultQuestion, isRefusal, parseCents, parseDay, REFUSAL_LINE } from "../watch/consult/detect";
import { resolveDay } from "../watch/consult/answer";

// (Watch W7) Which questions the consultant takes, which it refuses, and which it leaves to the other intents.

const REFUSE = [
  "should I open a 0% card",
  "is a balance transfer worth it",
  "what stock should we buy",
  "should we invest our tax refund",
  "is bitcoin a good buy right now",
  "which credit card should we get for travel points",
  "should I refinance the car loan",
  "what is the best mortgage rate",
  "which card should we spend on for the most cash back",
  "should we put money in an index fund",
  "is a 401k better than paying off debt",
  "should we take out a personal loan to consolidate",
  "what ETF is good for us",
  "which card should we use for groceries",
  "should I apply for a new credit card",
  "is crypto worth it",
  "do you recommend a brokerage account",
];

describe("the refusal line", () => {
  it.each(REFUSE)("refuses: %s", (q) => {
    expect(classify(q)).toEqual({ kind: "refuse" });
    expect(isRefusal(q)).toBe(true);
    expect(isConsultQuestion(q)).toBe(true);
  });
  it("is the one fixed line", () => {
    expect(REFUSAL_LINE).toBe("H2 does the budget, the bills and the debt plan. Not investments or products.");
  });
  it("does not refuse the questions H2 does answer", () => {
    for (const q of ["which card do we pay first", "which debt should we pay next", "how much debt do we have", "can we afford $200", "what if we pay $100 more a month", "how did the week go"]) {
      expect(classify(q)?.kind).not.toBe("refuse");
    }
  });
});

describe("classify", () => {
  it("afford: amount, optional day", () => {
    expect(classify("can we afford $200?")).toMatchObject({ kind: "afford", cents: 20000, day: null });
    expect(classify("can I spend $45.50 on dining")).toMatchObject({ kind: "afford", cents: 4550 });
    expect(classify("Can we afford $1,250 on Friday")).toMatchObject({ kind: "afford", cents: 125000, day: { type: "weekday", dow: 5 } });
    expect(classify("can we afford 300 dollars on Dec 28")).toMatchObject({ kind: "afford", cents: 30000, day: { type: "md", month: 12, day: 28 } });
    expect(classify("can we afford it")).toMatchObject({ kind: "afford", cents: null });
  });
  it("what if: more or cut, per month or per week", () => {
    expect(classify("what if we pay $100 more a month")).toMatchObject({ kind: "what_if", mode: "extra", cents: 10000, perWeek: false });
    expect(classify("what if we put an extra $50 a week toward debt")).toMatchObject({ kind: "what_if", mode: "extra", cents: 5000, perWeek: true });
    expect(classify("what if we cut $40 from dining")).toMatchObject({ kind: "what_if", mode: "cut", cents: 4000 });
    expect(classify("what if we cut $20 a week from gas")).toMatchObject({ kind: "what_if", mode: "cut", cents: 2000, perWeek: true });
  });
  it("pay first", () => {
    for (const q of ["which card do we pay first", "which debt next", "which debt should we pay next?", "what should we pay off first", "where should the extra go"]) {
      expect(classify(q)).toEqual({ kind: "pay_first" });
    }
  });
  it("week review", () => {
    for (const q of ["how did the week go", "How did last week go?", "where are we", "week review"]) expect(classify(q)).toEqual({ kind: "week_review" });
  });
  it("leaves the other questions alone", () => {
    for (const q of ["how much is left this week", "what did we spend at Harbor Market this month", "when are we debt free", "what is our next bill", "how much do we pay next month", ""]) {
      expect(classify(q)).toBeNull();
    }
  });
});

describe("parsers", () => {
  it("parseCents", () => {
    expect(parseCents("$1,234.56")).toBe(123456);
    expect(parseCents("spend 80 bucks")).toBe(8000);
    expect(parseCents("spend 12 dollars")).toBe(1200);
    expect(parseCents("no amount here")).toBeNull();
    expect(parseCents("$0")).toBeNull();
  });
  it("parseDay and resolveDay (2026-12-18 is a Friday)", () => {
    const today = "2026-12-18";
    expect(resolveDay(parseDay("on friday"), today)).toBe("2026-12-18");
    expect(resolveDay(parseDay("on monday"), today)).toBe("2026-12-21");
    expect(resolveDay(parseDay("tomorrow"), today)).toBe("2026-12-19");
    expect(resolveDay(parseDay("on Dec 28"), today)).toBe("2026-12-28");
    expect(resolveDay(parseDay("on 12/28"), today)).toBe("2026-12-28");
    expect(resolveDay(parseDay("on January 5th"), today)).toBe("2027-01-05");
    expect(resolveDay(parseDay("on 2026-12-30"), today)).toBe("2026-12-30");
    expect(resolveDay(parseDay("on Feb 30"), today)).toBeNull();
    expect(parseDay("no day")).toBeNull();
  });
});
