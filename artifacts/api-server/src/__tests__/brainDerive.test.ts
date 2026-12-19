// (Watch W6) The Brain's derivations as pure functions: each fact, its sentence, and the least history it speaks from.
// Invented household "Cedar Hollow": every name and figure is made up.

import { describe, it, expect } from "vitest";
import { storeRows } from "../watch/brain/load";
import { merchantSignature } from "../lib/merchantNameExtract";
import {
  billsFact,
  billsHeaviestFact,
  cardFact,
  cushionFact,
  debtFacts,
  deriveAll,
  habitFacts,
  incomeFacts,
  lowPointFact,
  MIN_CARD_DAYS,
  MIN_DEPOSITS,
  MIN_STORE_DAYS,
  MIN_WEEKS,
  monthlyIncomeFact,
  peopleFact,
  savingsFacts,
  storesFact,
  subscriptionFacts,
  trendFact,
  weeklyLineFacts,
  weeklyTotalFact,
} from "../watch/brain/derive";
import { figuresOf } from "../watch/brain";
import { fit, median, say } from "../watch/brain/format";
import { isMaterialChange } from "../watch/brain/store";
import type { BrainData, Fact, WeekSpend } from "../watch/brain/types";

const week = (i: number, over: Partial<WeekSpend> = {}): WeekSpend => ({
  start: `2026-10-${String(11 + i * 7).padStart(2, "0")}`,
  end: "2026-10-17",
  present: true,
  totalCents: 30000,
  charges: 20 + i,
  byCategory: { grocer: 18000 + i * 1000, fun: 5000 },
  dow: [2000, 3000, 3000, 3000, 4000, 5000, 10000],
  ...over,
});
const weeks = (n: number): WeekSpend[] => Array.from({ length: n }, (_, i) => week(i));

function data(over: Partial<BrainData> = {}): BrainData {
  return {
    householdId: "h",
    todayISO: "2026-12-19",
    failed: [],
    members: { count: 2, firstNames: ["Avery", "Blake"] },
    income: null,
    bills: null,
    weekly: null,
    weeks: [],
    stores: null,
    repeats: null,
    debts: null,
    cash: null,
    savings: null,
    cards: null,
    months: [],
    ...over,
  };
}
const one = (f: Fact | Fact[] | null): Fact => {
  expect(f).not.toBeNull();
  return (Array.isArray(f) ? f[0] : f) as Fact;
};
const many = (f: Fact | Fact[] | null): Fact[] => (f === null ? [] : Array.isArray(f) ? f : [f]);

describe("people", () => {
  it("says the first names, or only the count when names cannot be read", () => {
    expect(one(peopleFact(data())).statement).toBe("Avery and Blake use this budget.");
    expect(one(peopleFact(data({ members: { count: 2, firstNames: null } }))).statement).toBe("2 people use this budget.");
    expect(one(peopleFact(data({ members: { count: 1, firstNames: null } }))).statement).toBe("1 person uses this budget.");
    expect(peopleFact(data({ members: { count: 0, firstNames: null } }))).toBeNull();
  });
});

describe("income", () => {
  const dep = (d: string, cents: number) => ({ date: d, cents });
  const item = (deposits: Array<{ date: string; cents: number }>) => ({ id: "p1", name: "Cedar Mill pay", frequency: "biweekly", plannedCents: 210000, deposits });
  it("speaks from three matched deposits: who, how often, the usual amount and weekday", () => {
    const f = one(incomeFacts(data({ income: { monthlyCents: 455000, items: [item([dep("2026-12-11", 210000), dep("2026-11-27", 212000), dep("2026-11-13", 210000)])] } })));
    expect(f.statement).toBe("Cedar Mill pay lands every two weeks, usually on Fridays, about $2,100.");
    expect(f).toMatchObject({ key: "income.item:p1", keyFigure: 210000 });
  });
  it(`says nothing under ${MIN_DEPOSITS} deposits`, () => {
    expect(many(incomeFacts(data({ income: { monthlyCents: 0, items: [item([dep("2026-12-11", 210000), dep("2026-11-27", 210000)])] } })))).toEqual([]);
  });
  it("the monthly income fact needs a planned paycheck", () => {
    expect(one(monthlyIncomeFact(data({ income: { monthlyCents: 455000, items: [] } }))).statement).toBe("Planned paychecks add up to about $4,550 a month.");
    expect(monthlyIncomeFact(data({ income: { monthlyCents: 0, items: [] } }))).toBeNull();
  });
});

describe("bills", () => {
  const row = (id: string, name: string, monthlyCents: number, dayOfMonth: number | null, kind = "bill") => ({ id, name, kind, monthlyCents, dayOfMonth });
  const rows = [row("r", "Rent", 150000, 1), row("w", "Water", 8450, 12), row("e", "Power", 9000, 25), row("s", "Cedar Streaming", 999, 20, "subscription")];
  it("counts them, totals them, names the three largest, and finds the heaviest part of the month", () => {
    const d = data({ bills: { monthlyCents: 168449, rows } });
    expect(one(billsFact(d)).statement).toBe("4 planned bills add up to $1,684 a month. Largest: Rent $1,500, Power $90, Water $85.");
    expect(one(billsHeaviestFact(d)).statement).toBe("The month's dated bills weigh most on days 1 to 10: $1,500.");
  });
  it("needs a bill, and three dated bills for the heaviest part", () => {
    expect(billsFact(data({ bills: { monthlyCents: 0, rows: [] } }))).toBeNull();
    expect(billsHeaviestFact(data({ bills: { monthlyCents: 1, rows: rows.slice(0, 2) } }))).toBeNull();
  });
  it("subscriptions: the planned ones and the repeats on no plan", () => {
    const fs = many(subscriptionFacts(data({ bills: { monthlyCents: 1, rows }, repeats: { merchants: [{ hash: "a", cents: 3150 }] } })));
    expect(fs.map((f) => f.statement)).toEqual(["1 subscription cost $10 a month; the largest is Cedar Streaming at $10.", "1 repeat charge on no plan, about $32 a month."]);
    expect(many(subscriptionFacts(data()))).toEqual([]);
  });
});

describe("the weekly budget", () => {
  const weekly = { amountCents: 35000, valid: true, lines: [{ categoryId: "grocer", name: "Groceries", cents: 18600 }, { categoryId: "fun", name: "Fun money", cents: 6000 }] };
  it("the total needs a valid split", () => {
    expect(one(weeklyTotalFact(data({ weekly }))).statement).toBe("The weekly budget is $350, split over 2 lines.");
    expect(weeklyTotalFact(data({ weekly: { ...weekly, valid: false } }))).toBeNull();
  });
  it(`a line speaks from ${MIN_WEEKS} full weeks: its usual week and the weeks it ended over`, () => {
    const f = many(weeklyLineFacts(data({ weekly, weeks: weeks(8) })));
    const g = f.find((x) => x.key === "weekly.line:grocer")!;
    // 8 weeks of 180 + 10i dollars against 186: median 215, over in the 7 weeks above 186.
    expect(g.statement).toBe("Groceries usually runs $215 a week; over in 7 of the last 8 weeks.");
    expect(g.data).toMatchObject({ typicalCents: 21500, weeksOver: 7, weeks: 8, lineCents: 18600 });
    expect(f.find((x) => x.key === "weekly.line:fun")!.statement).toBe("Fun money usually runs $50 a week; not over in any of the last 8 weeks.");
  });
  it("a line that usually spends nothing says so; the verb agrees with the line's name", () => {
    const w2 = { ...weekly, lines: [{ categoryId: "gift", name: "Gifts", cents: 2000 }, { categoryId: "gas", name: "Gas and tolls", cents: 4000 }] };
    const none = weeks(8).map((w) => ({ ...w, byCategory: { gift: 0, gas: 4500 } }));
    const f = many(weeklyLineFacts(data({ weekly: w2, weeks: none })));
    expect(f.find((x) => x.key === "weekly.line:gift")!.statement).toBe("Gifts: nothing most weeks; not over in any of the last 8.");
    expect(f.find((x) => x.key === "weekly.line:gas")!.statement).toBe("Gas and tolls usually run $45 a week; over in 8 of the last 8 weeks.");
    const some = weeks(8).map((w, i) => ({ ...w, byCategory: { gift: i < 3 ? 2500 : 0, gas: 0 } }));
    expect(many(weeklyLineFacts(data({ weekly: w2, weeks: some }))).find((x) => x.key === "weekly.line:gift")!.statement).toBe("Gifts: nothing most weeks; over in 3 of the last 8.");
  });
  it("says nothing with fewer full weeks, or weeks without spending", () => {
    expect(many(weeklyLineFacts(data({ weekly, weeks: weeks(MIN_WEEKS - 1) })))).toEqual([]);
    const thin = [...weeks(MIN_WEEKS), ...weeks(2).map((w) => ({ ...w, present: false }))];
    expect(many(weeklyLineFacts(data({ weekly, weeks: thin }))).length).toBe(2);
    expect(many(weeklyLineFacts(data({ weekly, weeks: weeks(8).map((w, i) => ({ ...w, present: i < MIN_WEEKS - 1 })) })))).toEqual([]);
  });
});

describe("habits", () => {
  it("the heaviest weekday, the weekend share and the usual number of charges", () => {
    const f = many(habitFacts(data({ weeks: weeks(8) })));
    expect(f.map((x) => x.statement)).toEqual(["Most spending lands on Saturdays (last 8 weeks).", "About 40% of weekly spending lands on the weekend.", "A usual week has about 24 charges."]);
    expect(habitFacts(data({ weeks: weeks(MIN_WEEKS - 1) }))).toBeNull();
  });
});

describe("stores", () => {
  const rows = [
    { name: "Hollow Grocer", signature: "hollow grocer", cents: 41200, visits: 14 },
    { name: "Cedar Hardware", signature: "cedar hardware", cents: 22000, visits: 3 },
    { name: "Harbor Cafe", signature: "harbor cafe", cents: 9800, visits: 11 },
  ];
  it("the top stores in the window, amount and visits", () => {
    expect(one(storesFact(data({ stores: { daysCovered: 90, rows } }))).statement).toBe("Top stores, last 90 days: Hollow Grocer $412 (14 visits), Cedar Hardware $220 (3 visits), Harbor Cafe $98 (11 visits).");
  });
  it(`needs ${MIN_STORE_DAYS} days and three stores`, () => {
    expect(storesFact(data({ stores: { daysCovered: MIN_STORE_DAYS - 1, rows } }))).toBeNull();
    expect(storesFact(data({ stores: { daysCovered: 90, rows: rows.slice(0, 2) } }))).toBeNull();
  });
});

describe("debts", () => {
  const debts = {
    rows: [
      { id: "d1", name: "Harbor Card", balanceCents: 104000, apr: 0.2499, active: true },
      { id: "d2", name: "Maple Loan", balanceCents: 820000, apr: 0.069, active: true },
      { id: "d3", name: "Old Card", balanceCents: 0, apr: 0.2, active: true },
    ],
    totalCents: 924000,
    payoffPct: 18.4,
    target: { id: "d1", name: "Harbor Card" },
    plan: { monthlyExtraCents: 40000, debtFreeMonth: "2029-03", interestLeftCents: 230000, planMonthlyCents: 40000, paidMtdCents: 15000 },
  };
  it("the total, each balance, the target, the horizon and this month's plan", () => {
    const f = many(debtFacts(data({ debts })));
    expect(f.map((x) => x.statement)).toEqual([
      "2 debts, $9,240 owed; 18% paid off.",
      "Harbor Card: $1,040 at 24.99%.",
      "Maple Loan: $8,200 at 6.90%.",
      "The plan is paying Harbor Card first.",
      "At this pace the debts are gone by Mar 2029, with about $2,300 of interest left.",
      "This month's plan payment is $400; $150 is paid so far.",
    ]);
  });
  it("is absent with no debt that owes anything", () => {
    expect(debtFacts(data({ debts: { ...debts, rows: [debts.rows[2]!] } }))).toBeNull();
    expect(debtFacts(data())).toBeNull();
  });
});

describe("cash, savings, cards, trend", () => {
  it("the cushion needs a cushion", () => {
    expect(one(cushionFact(data({ cash: { cushionCents: 50000, lows: [] } }))).statement).toBe("The cash cushion is $500.");
    expect(cushionFact(data({ cash: { cushionCents: 0, lows: [] } }))).toBeNull();
  });
  it("the usual low point needs two months of 20 recorded days", () => {
    const lows = [{ month: "2026-10", lowCents: 61000, dayOfMonth: 24, days: 28 }, { month: "2026-11", lowCents: 59000, dayOfMonth: 26, days: 30 }];
    expect(one(lowPointFact(data({ cash: { cushionCents: 0, lows } }))).statement).toBe("Checking usually dips to about $600, around the 25th of the month.");
    expect(lowPointFact(data({ cash: { cushionCents: 0, lows: [lows[0]!] } }))).toBeNull();
    expect(lowPointFact(data({ cash: { cushionCents: 0, lows: lows.map((l) => ({ ...l, days: 19 })) } }))).toBeNull();
  });
  it("savings: what is held and what each paycheck adds", () => {
    const f = many(savingsFacts(data({ savings: { name: "Roof fund", heldCents: 120000, perPaycheckCents: 15000 } })));
    expect(f.map((x) => x.statement)).toEqual(["$1,200 is held for Roof fund.", "Each paycheck adds $150 to Roof fund."]);
    expect(many(savingsFacts(data()))).toEqual([]);
  });
  it(`the card with the most new spending needs ${MIN_CARD_DAYS} days of snapshots`, () => {
    const rows = [{ debtId: "d1", name: "Harbor Card", cents: 41000 }, { debtId: "d2", name: "Maple Card", cents: 9000 }];
    expect(one(cardFact(data({ cards: { days: 30, rows } }))).statement).toBe("Harbor Card carried the most new spending in the last 30 days: $410.");
    expect(cardFact(data({ cards: { days: MIN_CARD_DAYS - 1, rows } }))).toBeNull();
    expect(cardFact(data({ cards: { days: 30, rows: [{ debtId: "d1", name: "x", cents: 0 }] } }))).toBeNull();
  });
  it("the trend needs three full months", () => {
    const months = [{ month: "2026-09", totalCents: 410000 }, { month: "2026-10", totalCents: 430000 }, { month: "2026-11", totalCents: 425000 }];
    expect(one(trendFact(data({ months }))).statement).toBe("Spending by month: Sep $4,100, Oct $4,300, Nov $4,250.");
    expect(trendFact(data({ months: months.slice(1) }))).toBeNull();
  });
});

describe("whole-set rules", () => {
  const full = data({
    income: { monthlyCents: 455000, items: [] },
    bills: { monthlyCents: 168449, rows: [{ id: "r", name: "Rent", kind: "bill", monthlyCents: 150000, dayOfMonth: 1 }] },
    weekly: { amountCents: 35000, valid: true, lines: [{ categoryId: "grocer", name: "Groceries", cents: 18600 }] },
    weeks: weeks(8),
    stores: { daysCovered: 90, rows: [1, 2, 3].map((i) => ({ name: `Store ${i}`, signature: `store ${i}`, cents: 10000 * i, visits: i })) },
    cash: { cushionCents: 50000, lows: [] },
    months: [{ month: "2026-09", totalCents: 410000 }, { month: "2026-10", totalCents: 430000 }, { month: "2026-11", totalCents: 425000 }],
  });
  it("nothing loaded gives only the people fact", () => {
    expect(deriveAll(data()).map((f) => f.key)).toEqual(["people.members"]);
  });
  it("every sentence is short, every key is unique, and every dollar amount in a sentence is one of the fact's own cents", () => {
    const facts = deriveAll(full);
    expect(facts.length).toBeGreaterThan(8);
    expect(new Set(facts.map((f) => f.key)).size).toBe(facts.length);
    for (const f of facts) {
      expect(f.statement.length).toBeLessThanOrEqual(240);
      const figures = figuresOf("x", f.data).map((x) => x.cents);
      for (const m of f.statement.matchAll(/\$([\d,]+)/g)) {
        const dollars = Number(m[1]!.replace(/,/g, ""));
        expect(figures.map((c) => Math.round(c / 100)), `${f.key}: ${f.statement}`).toContain(dollars);
      }
    }
  });
  it("derivation is deterministic: the same data gives the same facts", () => {
    expect(JSON.stringify(deriveAll(full))).toBe(JSON.stringify(deriveAll(full)));
  });
});

describe("the supersede rule", () => {
  const old = (keyFigure: number | null, shape = "s") => ({ data: { keyFigure, shape } });
  it("closes a row on a move of 10% or more, or a change in kind; a smaller drift is in place", () => {
    expect(isMaterialChange(old(100000), { keyFigure: 109900, shape: "s" })).toBe(false);
    expect(isMaterialChange(old(100000), { keyFigure: 110000, shape: "s" })).toBe(true);
    expect(isMaterialChange(old(100000), { keyFigure: 90000, shape: "s" })).toBe(true);
    expect(isMaterialChange(old(100000), { keyFigure: 91000, shape: "s" })).toBe(false);
    expect(isMaterialChange(old(100000), { keyFigure: 100000, shape: "other" })).toBe(true);
    expect(isMaterialChange(old(null), { keyFigure: null, shape: "s" })).toBe(false);
    expect(isMaterialChange(old(0), { keyFigure: 1, shape: "s" })).toBe(true);
  });
});

describe("helpers", () => {
  it("say, median and fit", () => {
    expect(say(123456)).toBe("$1,235");
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 10])).toBe(3);
    expect(fit("a ".repeat(200)).length).toBeLessThanOrEqual(240);
  });
});

describe("the store list leaves out what a plan covers", () => {
  const facts = {
    byMerchant: [
      { name: "Hollow Rent Payment", total: 4950, count: 3, sampleCategoryName: "Bills", sampleCategoryId: "bills" },
      { name: "Hollow Grocer", total: 770, count: 7, sampleCategoryName: "Groceries", sampleCategoryId: "grocer" },
      { name: "Cedar Gym", total: 15, count: 1, sampleCategoryName: "Fitness", sampleCategoryId: "fit" },
    ],
    spendRows: [
      { id: "r1", date: "2026-10-01", spend: 1650, description: "HOLLOW RENT PAYMENT", categoryId: "bills", pending: false },
      { id: "r2", date: "2026-11-01", spend: 1650, description: "HOLLOW RENT PAYMENT", categoryId: "bills", pending: false },
      { id: "r3", date: "2026-12-01", spend: 1650, description: "HOLLOW RENT PAYMENT", categoryId: "bills", pending: false },
      { id: "g1", date: "2026-12-02", spend: 110, description: "HOLLOW GROCER", categoryId: "grocer", pending: false },
      { id: "m1", date: "2026-12-03", spend: 15, description: "CEDAR GYM", categoryId: "fit", pending: false },
    ],
  } as never;
  it("a bill matched to its plan, or named like a plan item, or at a plan item's size in its category, is not a store", () => {
    const byLedger = storeRows(facts, { txnIds: new Set(["r1", "r2", "r3"]), signatures: new Set(), items: [] });
    expect(byLedger.map((r) => r.name)).toEqual(["Hollow Grocer", "Cedar Gym"]);
    const byName = storeRows(facts, { txnIds: new Set(), signatures: new Set([merchantSignature("Hollow Rent Payment")]), items: [] });
    expect(byName.map((r) => r.name)).toEqual(["Hollow Grocer", "Cedar Gym"]);
    const bySize = storeRows(facts, { txnIds: new Set(), signatures: new Set(), items: [{ categoryId: "bills", amount: 1650 }, { categoryId: "fit", amount: 15 }] });
    expect(bySize.map((r) => [r.name, r.cents, r.visits])).toEqual([["Hollow Grocer", 77000, 7]]);
  });
});
