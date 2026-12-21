import { describe, expect, it } from "vitest";
import { envelopesFromLines, summarizeEnvelopes, weeklyCategoryIdsOf, type MonthLineLike } from "@/lib/envelopeOver";
import {
  budgetGroupsOf,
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
  cat("e4", "Car Payments", { groupName: "Transportation" }),
  cat("e5", "Home Maintenance & Warranty", { groupName: "Housing & Utilities" }),
  cat("e2", "Entertainment", { groupName: "Lifestyle & Shopping" }),
  cat("e3", "Gadget", { groupName: "My budget" }),
  cat("b1", "Utilities", { groupName: "Housing & Utilities" }),
  cat("b2", "Insurance", { groupName: "Insurance & Health" }),
  cat("b4", "Health", { groupName: "Insurance & Health" }),
  cat("b3", "Streaming plan", { groupName: "Subscriptions", sourceKind: "auto_bills" }),
  cat("d0", "Avalanche payment", { groupName: AVALANCHE_GROUP_NAME }),
  cat("d1", "Harbor Card", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts", debtId: "debt-harbor" }),
  cat("d2", "Cedar Loan (Affirm)", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts" }),
  cat("d3", "Birch Loan (Affirm)", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts" }),
  cat("d4", "Atlas Card", { groupName: "Debt — Minimum Payments", sourceKind: "auto_debts", debtId: "debt-atlas" }),
  cat("s1", "Emergency Fund", { groupName: "Savings & Debt Payoff" }),
  cat("s2", "Tax Sinking Fund", { groupName: "Savings & Debt Payoff" }),
  cat("i1", "Pat's paycheck", { kind: "income", groupName: "Income", sourceKind: "auto_bills" }),
  cat("i2", "Other Income", { kind: "income", groupName: "Income" }),
  cat("x1", "Uncategorized", { groupName: "Uncategorized", excludeFromBudget: true }),
  cat("x2", "Transfer", { groupName: "Transfer", excludeFromBudget: true }),
  cat("x3", "Ignore", { groupName: "Ignore", excludeFromBudget: true }),
];
// Budget's own month lines for them (`planSource`: "bills" = a bill backs the line, "manual" = none, "debts" = a debt's line).
const line = (categoryId: string, categoryName: string, planSource: string, extra: Partial<MonthLineLike> = {}): MonthLineLike => ({
  categoryId, categoryName, plannedAmount: "100.00", actualAmount: "40.00", kind: "expense", planSource, plannedSource: null, ...extra,
});
const WEEKLY_ITEM = "wk-item";
const LINES: MonthLineLike[] = [
  line("w1", "Groceries", "bills", { plannedSource: { bills: [{ id: WEEKLY_ITEM }] } }),
  line("w2", "Fuel", "bills", { plannedSource: { bills: [{ id: WEEKLY_ITEM }] } }),
  line("e1", "Pets", "bills"), // Budget: Bills (a bill backs it), whatever its old group said
  line("e2", "Entertainment", "manual"),
  line("e3", "Gadget", "manual"),
  line("e4", "Car Payments", "bills"), // Bills on Budget
  line("e5", "Home Maintenance & Warranty", "manual"), // Everyday on Budget, though its old group was "Housing & Utilities"
  line("b1", "Utilities", "bills"),
  line("b2", "Insurance", "bills"),
  line("b4", "Health", "manual"), // Everyday on Budget, though its old group was "Insurance & Health"
  line("b3", "Streaming plan", "bills"),
  line("d0", "Avalanche payment", "debts"),
  line("d1", "Harbor Card", "debts"),
  line("d2", "Cedar Loan (Affirm)", "debts"),
  line("d3", "Birch Loan (Affirm)", "debts"),
  line("d4", "Atlas Card", "debts"),
  line("s1", "Emergency Fund", "manual"),
  line("s2", "Tax Sinking Fund", "manual"),
  line("i1", "Pat's paycheck", "income", { kind: "income" }),
  line("i2", "Other Income", "income", { kind: "income" }),
];
const CTX = {
  weeklyIds: ["w2", "w1"],
  lines: LINES,
  weeklyItemId: WEEKLY_ITEM,
  debts: [{ id: "debt-harbor", name: "Harbor Card", type: "credit_card" }, { id: "debt-atlas", name: "Atlas Card", type: "credit_card" }, { name: "Cedar Loan (Affirm)", type: "loan" }, { name: "Birch Loan (Affirm)", type: "loan" }],
};
const names = (cs: PickerCategory[]) => cs.map((c) => c.name);
const outline = (es: PickerEntry[]): string[] =>
  es.map((e) => (e.type === "group" ? `${e.group.label}: ${names(e.group.items).join(", ")}` : `[${e.label}] ${e.groups.map((g) => g.label).join(" | ")}`));

describe("groupCategories: each kind lands in its group from data", () => {
  const g = groupCategories(CATS, CTX);
  it("weekly lines keep the split's own order", () => expect(names(g.weekly)).toEqual(["Fuel", "Groceries"]));
  it("everyday spending is what Budget calls Everyday, A to Z (Health and Home Maintenance included, savings too)", () =>
    expect(names(g.everyday)).toEqual(["Emergency Fund", "Entertainment", "Gadget", "Health", "Home Maintenance & Warranty", "Tax Sinking Fund"]));
  it("bills is what Budget calls Bills (a bill backs the line): Car Payments, Pets, Subscriptions", () =>
    expect(names(g.bills)).toEqual(["Car Payments", "Insurance", "Pets", "Streaming plan", "Utilities"]));
  it("cards and loans: Avalanche first, then cards, then loans, each A to Z", () =>
    expect(names(g.cards)).toEqual(["Avalanche payment", "Atlas Card", "Harbor Card", "Birch Loan (Affirm)", "Cedar Loan (Affirm)"]));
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
  it("with no month lines yet (still loading) a category is placed by what it is, and never by its old group name", () => {
    const g0 = groupCategories(CATS, { weeklyIds: ["w2", "w1"] });
    expect(names(g0.bills)).toEqual(["Streaming plan"]);
    expect(names(g0.everyday)).toContain("Health");
    expect(names(g0.everyday)).toContain("Utilities");
  });
});

describe("buildEntries: order, empty groups, folding", () => {
  it("no direction: seven groups in the stated order, nothing folded", () => {
    const o = outline(buildEntries(CATS, { ctx: CTX }));
    expect(o.map((x) => x.split(":")[0])).toEqual(["Weekly spending", "Everyday spending", "Bills", "Cards and loans", "Income", "Not spending"]);
  });
  it("a group with nothing in it is not shown", () => {
    const some = CATS.filter((c) => ["e2", "e3", "x1"].includes(c.id));
    expect(outline(buildEntries(some, { ctx: CTX }))).toEqual(["Everyday spending: Entertainment, Gadget", "Not spending: Uncategorized"]);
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
    expect(o[2]).toBe("[Spending and other] Weekly spending | Everyday spending | Bills | Cards and loans");
    expect(o).toHaveLength(3);
  });
  it("a search unfolds everything and finds a category that was folded away", () => {
    const o = outline(buildEntries(CATS, { ctx: CTX, direction: "in", query: "fuel" }));
    expect(o).toEqual(["Weekly spending: Fuel"]);
    expect(outline(buildEntries(CATS, { ctx: CTX, direction: "out", query: "pay" }))).toEqual(["Bills: Car Payments", "Cards and loans: Avalanche payment", "Income: Pat's paycheck"]);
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

describe("⭐ ONE GROUPING: every category sits in the same group on Budget and in the picker", () => {
  const pickerGroup = (id: string): string => {
    const g = groupCategories(CATS, CTX);
    return (Object.keys(g) as Array<keyof typeof g>).find((k) => g[k].some((c) => c.id === id))!;
  };
  // Budget's own grouping, from the same call the Budget page makes over the same lines.
  const weekly = weeklyCategoryIdsOf(LINES, WEEKLY_ITEM);
  const budget = summarizeEnvelopes(envelopesFromLines(LINES, weekly)).groups;
  const budgetGroupOf = (id: string): "bills" | "everyday" | "debt" | undefined => budget.find((g) => g.rows.some((r) => r.id === id))?.group;
  const AS_PICKER = { bills: "bills", everyday: "everyday", debt: "cards" } as const;

  it("every category with a Budget line lands in Budget's group (the weekly split's own lines lead the picker: Budget shows them under Everyday)", () => {
    const placed: string[] = [];
    for (const c of CATS) {
      const g = budgetGroupOf(c.id);
      if (!g) continue;
      placed.push(c.id);
      const expected = weekly.has(c.id) && CTX.weeklyIds.includes(c.id) ? "weekly" : AS_PICKER[g];
      expect(pickerGroup(c.id), `${c.name}: Budget says ${g}`).toBe(expected);
    }
    // the categories Budget names the owner called out
    for (const n of ["Car Payments", "Pets", "Streaming plan"]) expect(pickerGroup(CATS.find((c) => c.name === n)!.id)).toBe("bills");
    for (const n of ["Health", "Home Maintenance & Warranty"]) expect(pickerGroup(CATS.find((c) => c.name === n)!.id)).toBe("everyday");
    // nothing with a line was left out of the check
    expect(placed.length).toBeGreaterThanOrEqual(18);
  });

  it("income lines and the three system rows keep their own groups; the weekly group stays at the top", () => {
    expect(budgetGroupsOf(LINES, WEEKLY_ITEM).get("i1")).toBe("income");
    expect(pickerGroup("i1")).toBe("income");
    expect(pickerGroup("x1")).toBe("system");
    expect(outline(buildEntries(CATS, { ctx: CTX }))[0]).toBe("Weekly spending: Fuel, Groceries");
  });
});
