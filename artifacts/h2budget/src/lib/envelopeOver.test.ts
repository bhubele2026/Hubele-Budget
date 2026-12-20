import { describe, it, expect } from "vitest";
import {
  weeklyCategoryIdsOf,
  envelopeRow,
  envelopesFromLines,
  groupOfLine,
  summarizeEnvelopes,
  type EnvelopeInput,
} from "./envelopeOver";

const env = (over: Partial<EnvelopeInput> & { id: string }): EnvelopeInput => ({
  name: over.id,
  group: "everyday",
  plan: 0,
  spent: 0,
  ...over,
});

describe("envelopeRow", () => {
  it("is over by spent minus plan when positive", () => {
    const r = envelopeRow(env({ id: "a", plan: "100.00", spent: "130.50" }));
    expect(r.over).toBe(30.5);
    expect(r.noBudget).toBe(false);
  });
  it("is not over at or under plan", () => {
    expect(envelopeRow(env({ id: "a", plan: 100, spent: 100 })).over).toBe(0);
    expect(envelopeRow(env({ id: "a", plan: 100, spent: 40 })).over).toBe(0);
  });
  it("spending with no plan is over by all of it, marked No budget", () => {
    const r = envelopeRow(env({ id: "a", plan: 0, spent: "212.34" }));
    expect(r.over).toBe(212.34);
    expect(r.noBudget).toBe(true);
  });
  it("no plan and no spending is neither over nor No budget", () => {
    const r = envelopeRow(env({ id: "a" }));
    expect(r.over).toBe(0);
    expect(r.noBudget).toBe(false);
  });
  it("the extra-to-debt line is never over, even past its plan or with no plan", () => {
    expect(envelopeRow(env({ id: "x", group: "debt", plan: 100, spent: 900, extraToDebt: true })).over).toBe(0);
    const none = envelopeRow(env({ id: "x", group: "debt", plan: 0, spent: 900, extraToDebt: true }));
    expect(none.over).toBe(0);
    expect(none.noBudget).toBe(false);
  });
  it("a debt-minimum line (Debt payments group) is never over and never No budget, with a plan or without", () => {
    const over = envelopeRow(env({ id: "c", group: "debt", plan: 100, spent: 900 }));
    expect(over).toMatchObject({ over: 0, noBudget: false, spent: 900, plan: 100, extraToDebt: false });
    const none = envelopeRow(env({ id: "c", group: "debt", plan: 0, spent: 900 }));
    expect(none).toMatchObject({ over: 0, noBudget: false, spent: 900 });
    // The same numbers on any other group are over (a card line in Bills / Everyday is a spending line).
    expect(envelopeRow(env({ id: "c", group: "everyday", plan: 0, spent: 900 }))).toMatchObject({ over: 900, noBudget: true });
    expect(envelopeRow(env({ id: "c", group: "bills", plan: 100, spent: 900 })).over).toBe(800);
  });
  it("adds in whole cents (no float drift)", () => {
    expect(envelopeRow(env({ id: "a", plan: 0.1, spent: 0.3 })).over).toBe(0.2);
  });
});

describe("summarizeEnvelopes", () => {
  const inputs: EnvelopeInput[] = [
    env({ id: "rent", name: "Rent", group: "bills", plan: 1000, spent: 1000 }),
    env({ id: "util", name: "Utilities", group: "bills", plan: 100, spent: 160 }),
    env({ id: "shop", name: "Shopping", group: "everyday", plan: 0, spent: 300 }),
    env({ id: "dine", name: "Dining", group: "everyday", plan: 200, spent: 250 }),
    env({ id: "fun", name: "Fun", group: "everyday", plan: 50, spent: 20 }),
    env({ id: "card", name: "Card", group: "debt", plan: 100, spent: 100.01 }),
    env({ id: "extra", name: "Extra", group: "debt", plan: 500, spent: 800, extraToDebt: true }),
  ];
  const s = summarizeEnvelopes(inputs);

  it("ranks the overs biggest first and counts them", () => {
    // The debt-minimum "card" line (100.01 on a 100 plan) is not over: a debt line never is.
    expect(s.overRows.map((r) => r.id)).toEqual(["shop", "util", "dine"]);
    expect(s.overCount).toBe(3);
    expect(s.overTotal).toBe(300 + 60 + 50);
    expect(s.rows.find((r) => r.id === "card")).toMatchObject({ spent: 100.01, plan: 100, over: 0 });
  });
  it("totals spent and plan across all three groups", () => {
    expect(s.spentTotal).toBe(1000 + 160 + 300 + 250 + 20 + 100.01 + 800);
    expect(s.planTotal).toBe(1000 + 100 + 0 + 200 + 50 + 100 + 500);
  });
  it("always returns Bills, Everyday, Debt payments in that order, group totals footing", () => {
    expect(s.groups.map((g) => g.label)).toEqual(["Bills", "Everyday", "Debt payments"]);
    expect(s.groups.reduce((t, g) => t + g.spent, 0)).toBeCloseTo(s.spentTotal, 2);
    expect(s.groups.reduce((t, g) => t + g.plan, 0)).toBeCloseTo(s.planTotal, 2);
    expect(s.groups[0]!.rows.map((r) => r.id)).toEqual(["rent", "util"]);
  });
  it("an empty month gives three empty groups and zeros", () => {
    const e = summarizeEnvelopes([]);
    expect(e.overCount).toBe(0);
    expect(e.overTotal).toBe(0);
    expect(e.groups.map((g) => g.rows.length)).toEqual([0, 0, 0]);
  });
  it("breaks ties by bigger spend then name", () => {
    const t = summarizeEnvelopes([
      env({ id: "b", name: "B", plan: 10, spent: 30 }),
      env({ id: "a", name: "A", plan: 0, spent: 20 }),
      env({ id: "c", name: "C", plan: 100, spent: 120 }),
    ]);
    expect(t.overRows.map((r) => r.id)).toEqual(["c", "b", "a"]);
  });
});

describe("envelopesFromLines", () => {
  const line = (o: Record<string, string>) => ({
    categoryId: "c",
    categoryName: "N",
    plannedAmount: "0",
    actualAmount: "0",
    kind: "expense",
    planSource: "unbacked",
    ...o,
  });
  it("maps plan source to the three groups and drops income", () => {
    expect(groupOfLine(line({}))).toBe("everyday");
    expect(groupOfLine(line({ planSource: "bills" }))).toBe("bills");
    expect(groupOfLine(line({ planSource: "debts" }))).toBe("debt");
    expect(groupOfLine(line({ kind: "income", planSource: "income" }))).toBeNull();
    const got = envelopesFromLines([
      line({ categoryId: "i", kind: "income", planSource: "income" }),
      line({ categoryId: "e", categoryName: "Avalanche payment", planSource: "debts" }),
      line({ categoryId: "b", planSource: "bills", plannedAmount: "50", actualAmount: "75" }),
    ]);
    expect(got.map((g) => g.id)).toEqual(["e", "b"]);
    expect(got[0]!.extraToDebt).toBe(true);
    expect(got[1]!.extraToDebt).toBe(false);
  });
});

describe("the weekly spending amount (grouping only)", () => {
  const ln = (id: string, bills: string[], o: Record<string, string> = {}) => ({
    categoryId: id, categoryName: id, plannedAmount: "100", actualAmount: "130", kind: "expense", planSource: "bills",
    plannedSource: { bills: bills.map((b) => ({ id: b })) }, ...o,
  });
  const lines = [ln("groc", ["wk"]), ln("dine", ["wk"]), ln("rent", ["rent-bill"]), ln("pay", ["wk"], { kind: "income", planSource: "income" })];

  it("finds the categories the weekly item feeds (never income)", () => {
    expect([...weeklyCategoryIdsOf(lines, "wk")].sort()).toEqual(["dine", "groc"]);
    expect(weeklyCategoryIdsOf(lines, null).size).toBe(0);
  });
  it("moves them from Bills to Everyday and marks them weekly; no figure moves", () => {
    const plain = summarizeEnvelopes(envelopesFromLines(lines));
    const grouped = summarizeEnvelopes(envelopesFromLines(lines, weeklyCategoryIdsOf(lines, "wk")));
    expect(plain.groups[0]!.rows.map((r) => r.id).sort()).toEqual(["dine", "groc", "rent"]);
    expect(grouped.groups[0]!.rows.map((r) => r.id)).toEqual(["rent"]);
    expect(grouped.groups[1]!.rows.map((r) => r.id).sort()).toEqual(["dine", "groc"]);
    expect(grouped.groups[1]!.rows.every((r) => r.weekly)).toBe(true);
    expect(grouped.spentTotal).toBe(plain.spentTotal);
    expect(grouped.planTotal).toBe(plain.planTotal);
    expect(grouped.overTotal).toBe(plain.overTotal);
    expect(grouped.overRows.map((r) => r.id)).toEqual(plain.overRows.map((r) => r.id));
  });
  it("a weekly category that is a debt line stays a debt line", () => {
    const d = envelopesFromLines([ln("x", ["wk"], { planSource: "debts" })], ["x"]);
    expect(d[0]!.group).toBe("debt");
    expect(d[0]!.weekly).toBe(false);
  });
});
