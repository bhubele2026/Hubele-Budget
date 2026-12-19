import { describe, expect, it } from "vitest";
import {
  AVALANCHE_GROUP_NAME,
  buildEntries,
  classifyCategory,
  directionOfAmount,
  groupCategories,
  matchesQuery,
  suggestByAmount,
  type PickerCategory,
  type PickerEntry,
} from "./categoryGroups";

// An invented household ("Cedar Hollow"): what the server's categories look like.
const cat = (id: string, name: string, extra: Partial<PickerCategory> = {}): PickerCategory => ({
  id, name, kind: "expense", groupName: "Other", sourceKind: "manual", excludeFromBudget: false, ...extra,
});
const CATS: PickerCategory[] = [
  cat("w1", "Groceries", { groupName: "Food" }),
  cat("w2", "Fuel", { groupName: "Transportation" }),
  cat("e1", "Pets", { groupName: "Kids & Pets" }),
  cat("e2", "Entertainment", { groupName: "Lifestyle & Shopping" }),
  cat("e3", "Gadget", { groupName: "My budget" }),
  cat("b1", "Utilities", { groupName: "Housing & Utilities" }),
  cat("b2", "Insurance", { groupName: "Insurance & Health" }),
  cat("b3", "Streaming plan", { groupName: "Subscriptions", sourceKind: "auto_bills" }),
  cat("d0", "Avalanche payment", { groupName: AVALANCHE_GROUP_NAME }),
  cat("d1", "Harbor Card", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts" }),
  cat("d2", "Cedar Loan (Affirm)", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts" }),
  cat("d3", "Birch Loan (Affirm)", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts" }),
  cat("d4", "Atlas Card", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts" }),
  cat("s1", "Emergency Fund", { groupName: "Savings & Debt Payoff" }),
  cat("s2", "Tax Sinking Fund", { groupName: "Savings & Debt Payoff" }),
  cat("i1", "Pat's paycheck", { kind: "income", groupName: "Income", sourceKind: "auto_bills" }),
  cat("i2", "Other Income", { kind: "income", groupName: "Income" }),
  cat("x1", "Uncategorized", { groupName: "Uncategorized", excludeFromBudget: true }),
  cat("x2", "Transfer", { groupName: "Transfer", excludeFromBudget: true }),
  cat("x3", "Ignore", { groupName: "Ignore", excludeFromBudget: true }),
];
const CTX = {
  weeklyIds: ["w2", "w1"],
  debts: [{ name: "Harbor Card", type: "credit_card" }, { name: "Atlas Card", type: "credit_card" }, { name: "Cedar Loan (Affirm)", type: "loan" }, { name: "Birch Loan (Affirm)", type: "loan" }],
};
const names = (cs: PickerCategory[]) => cs.map((c) => c.name);
const outline = (es: PickerEntry[]): string[] =>
  es.map((e) => (e.type === "group" ? `${e.group.label}: ${names(e.group.items).join(", ")}` : `[${e.label}] ${e.groups.map((g) => g.label).join(" | ")}`));

describe("groupCategories: each kind lands in its group from data", () => {
  const g = groupCategories(CATS, CTX);
  it("weekly lines keep the split's own order", () => expect(names(g.weekly)).toEqual(["Fuel", "Groceries"]));
  it("everyday spending is the rest, A to Z", () => expect(names(g.everyday)).toEqual(["Entertainment", "Gadget", "Pets"]));
  it("bills: the planned-bill source, and the housing / insurance groups", () => expect(names(g.bills)).toEqual(["Insurance", "Streaming plan", "Utilities"]));
  it("cards and loans: Avalanche first, then cards, then loans, each A to Z", () =>
    expect(names(g.cards)).toEqual(["Avalanche payment", "Atlas Card", "Harbor Card", "Birch Loan (Affirm)", "Cedar Loan (Affirm)"]));
  it("savings", () => expect(names(g.savings)).toEqual(["Emergency Fund", "Tax Sinking Fund"]));
  it("income is the kind, even when the source is planned bills", () => expect(names(g.income)).toEqual(["Other Income", "Pat's paycheck"]));
  it("not spending is the exclude-from-budget flag", () => expect(names(g.system)).toEqual(["Ignore", "Transfer", "Uncategorized"]));
  it("never reads a name: a category named 'Savings' with no data is everyday spending", () => {
    expect(classifyCategory(cat("z", "Savings"), new Set())).toBe("everyday");
    expect(classifyCategory({ id: "q", name: "Mortgage" }, new Set())).toBe("everyday");
    expect(classifyCategory(cat("z2", "Transfer"), new Set())).toBe("everyday");
  });
  it("an unknown kind lands in Everyday spending", () => {
    expect(classifyCategory(cat("u", "Mystery", { kind: "weird", groupName: "Elsewhere", sourceKind: "future" }), new Set())).toBe("everyday");
    expect(classifyCategory({ id: "u2", name: "Bare" }, new Set())).toBe("everyday");
  });
  it("with no debts loaded a debt category still sits under Cards and loans (as a loan)", () => {
    expect(names(groupCategories(CATS).cards)).toEqual(["Avalanche payment", "Atlas Card", "Birch Loan (Affirm)", "Cedar Loan (Affirm)", "Harbor Card"]);
  });
});

describe("buildEntries: order, empty groups, folding", () => {
  it("no direction: eight groups in the stated order, nothing folded", () => {
    const o = outline(buildEntries(CATS, { ctx: CTX }));
    expect(o.map((x) => x.split(":")[0])).toEqual(["Weekly spending", "Everyday spending", "Bills", "Cards and loans", "Savings", "Income", "Not spending"]);
  });
  it("a group with nothing in it is not shown", () => {
    const some = CATS.filter((c) => c.id.startsWith("e") || c.id === "x1");
    expect(outline(buildEntries(some, { ctx: CTX }))).toEqual(["Everyday spending: Entertainment, Gadget, Pets", "Not spending: Uncategorized"]);
    expect(buildEntries([], {})).toEqual([]);
  });
  it("money out: Income folds at the bottom", () => {
    const o = outline(buildEntries(CATS, { ctx: CTX, direction: "out" }));
    expect(o.at(-1)).toBe("[Income] Income");
    expect(o.at(-2)?.startsWith("Not spending")).toBe(true);
    expect(o.some((x) => x.startsWith("Income:"))).toBe(false);
  });
  it("money in: Income and Not spending first, the spending groups under one closed row", () => {
    const o = outline(buildEntries(CATS, { ctx: CTX, direction: "in" }));
    expect(o[0]?.startsWith("Income:")).toBe(true);
    expect(o[1]?.startsWith("Not spending:")).toBe(true);
    expect(o[2]).toBe("[Spending and other] Weekly spending | Everyday spending | Bills | Cards and loans | Savings");
    expect(o).toHaveLength(3);
  });
  it("a search unfolds everything and finds a category that was folded away", () => {
    const o = outline(buildEntries(CATS, { ctx: CTX, direction: "in", query: "fuel" }));
    expect(o).toEqual(["Weekly spending: Fuel"]);
    expect(outline(buildEntries(CATS, { ctx: CTX, direction: "out", query: "pay" }))).toEqual(["Cards and loans: Avalanche payment", "Income: Pat's paycheck"]);
  });
  it("search matches any word of the name, case blind; nothing matching leaves nothing", () => {
    expect(matchesQuery("Cedar Loan (Affirm)", "affirm cedar")).toBe(true);
    expect(matchesQuery("Cedar Loan (Affirm)", "LOAN")).toBe(true);
    expect(matchesQuery("Cedar Loan (Affirm)", "klarna")).toBe(false);
    expect(buildEntries(CATS, { ctx: CTX, query: "zzz" })).toEqual([]);
    expect(outline(buildEntries(CATS, { ctx: CTX, query: "affirm" }))).toEqual(["Cards and loans: Birch Loan (Affirm), Cedar Loan (Affirm)"]);
  });
});

describe("Suggested: only with a real reason", () => {
  it("no suggestion ids: no Suggested group", () => {
    expect(buildEntries(CATS, { ctx: CTX }).some((e) => e.type === "group" && e.group.key === "suggested")).toBe(false);
  });
  it("named ids lead (at most 3, only ones that exist, none twice) and stay in their own group too", () => {
    const o = outline(buildEntries(CATS, { ctx: CTX, suggestedIds: ["i1", "nope", "i1", "w1", "d1", "e1"] }));
    expect(o[0]).toBe("Suggested: Pat's paycheck, Groceries, Harbor Card");
    expect(o.some((x) => x.startsWith("Income: Other Income, Pat's paycheck"))).toBe(true);
  });
  it("a search leaves Suggested out so no category shows twice", () => {
    expect(outline(buildEntries(CATS, { ctx: CTX, suggestedIds: ["w1"], query: "gro" }))).toEqual(["Weekly spending: Groceries"]);
  });
  const planned = [
    { amount: "182.00", categoryId: "d2" },
    { amount: 75, categoryId: "b2" },
    { amount: "75.00", categoryId: "b1" },
    { amount: "40.10", categoryId: null },
  ];
  it("a payment equal to exactly one planned amount, to the cent, names that category", () => {
    expect(suggestByAmount("-182.00", planned)).toEqual(["d2"]);
    expect(suggestByAmount(182, planned)).toEqual(["d2"]);
  });
  it("two equal planned amounts, none, a near miss, zero or no amount name nothing", () => {
    expect(suggestByAmount(75, planned)).toEqual([]);
    expect(suggestByAmount(182.01, planned)).toEqual([]);
    expect(suggestByAmount(40.1, planned)).toEqual([]);
    expect(suggestByAmount(0, planned)).toEqual([]);
    expect(suggestByAmount(null, planned)).toEqual([]);
    expect(suggestByAmount("abc", planned)).toEqual([]);
  });
});

describe("directionOfAmount", () => {
  it("positive is in, negative is out, nothing for zero or a non-number", () => {
    expect(directionOfAmount(12)).toBe("in");
    expect(directionOfAmount("-3.50")).toBe("out");
    expect(directionOfAmount(0)).toBeUndefined();
    expect(directionOfAmount(null)).toBeUndefined();
    expect(directionOfAmount("x")).toBeUndefined();
  });
});
