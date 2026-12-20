// The budget actuals' sign rule: which side of a row counts as spend and which
// as inflow, per source. (The old allowance-bucket comparison was retired with
// the tags.)

import { describe, expect, it } from "vitest";
import { aggregateBudgetMonth, budgetExclusions, isExcludedShare, inflowCents, spendCents, type BudgetMonthRow } from "./budgetActuals";

describe("spendCents / inflowCents", () => {
  it("a bank row: negative is spend, positive is inflow", () => {
    expect(spendCents("plaid:chase", -5000)).toBe(5000);
    expect(spendCents("plaid:chase", 5000)).toBe(0);
    expect(inflowCents("plaid:chase", 5000)).toBe(5000);
    expect(inflowCents("plaid:chase", -5000)).toBe(0);
  });

  it("a manual card row (source amex) stores a charge as positive", () => {
    expect(spendCents("amex", 5000)).toBe(5000);
    expect(spendCents("amex", -5000)).toBe(0);
    expect(inflowCents("amex", -5000)).toBe(5000);
    expect(inflowCents("amex", 5000)).toBe(0);
  });
});

describe("aggregateBudgetMonth: excluded categories (a payment to a card H2 already reads)", () => {
  const row = (id: string, categoryId: string, amount: string, plaidAccountId: string | null = "bank"): BudgetMonthRow => ({
    id, description: id, source: "plaid:bank", amount, pending: false, isExternalCardPayment: false, plaidAccountId,
    categoryId, debtId: null, isTransfer: false, isTransferUserOverridden: false,
  } as BudgetMonthRow);
  const supersede = { replacedIds: new Set<string>(), replacedBy: new Map(), expiredIds: new Set<string>() };
  const rows = [row("pay", "cardLine", "-300.00"), row("food", "groceries", "-40.00"), row("loan", "loanLine", "-150.00")];

  it("nothing excluded: every row counts, as before", () => {
    const m = aggregateBudgetMonth(rows, supersede, { uncategorizedIds: new Set() });
    expect(m.byCategory.get("cardLine")!.spend.posted).toBe(30000);
    expect(m.shares).toHaveLength(3);
  });
  it("an excluded category gets no actual, no source breakdown and no share; the others are untouched", () => {
    const m = aggregateBudgetMonth(rows, supersede, { uncategorizedIds: new Set() }, new Map(), new Map([["cardLine", "cardAcct"]]));
    expect(m.byCategory.has("cardLine")).toBe(false);
    expect(m.byCategory.get("groceries")!.spend.posted).toBe(4000);
    expect(m.byCategory.get("loanLine")!.spend.posted).toBe(15000);
    expect(m.shares.map((s) => s.rowId)).toEqual(["food", "loan"]);
  });
  it("a split part on an excluded category is dropped; the other part stays", () => {
    const parts = new Map([["pay", [{ categoryId: "cardLine", amount: "-100.00" }, { categoryId: "groceries", amount: "-200.00" }]]]);
    const m = aggregateBudgetMonth([rows[0]!], supersede, { uncategorizedIds: new Set() }, parts, new Map([["cardLine", "cardAcct"]]));
    expect(m.byCategory.has("cardLine")).toBe(false);
    expect(m.byCategory.get("groceries")!.spend.posted).toBe(20000);
  });
});

describe("budgetExclusions / isExcludedShare", () => {
  const cats = [
    { id: "linked", debtId: "d1", sourceKind: "auto_debts" },
    { id: "unlinked", debtId: "d2", sourceKind: "auto_debts" },
    { id: "loan", debtId: "d3", sourceKind: "auto_debts" },
    { id: "avalanche", debtId: null, sourceKind: "manual" },
    { id: "manual", debtId: "d1", sourceKind: "manual" },
  ];
  const card = (debtId: string, o: object = {}) => ({ debtId, debtType: "credit_card", accountType: "credit", accountId: `a-${debtId}`, firstRowOn: "2026-01-01", ...o });
  it("only a linked credit card with a feed by the month's start; never a loan, an unlinked card, an Avalanche or manual line", () => {
    const ex = budgetExclusions(cats, [card("d1"), card("d3", { debtType: "loan" })], "2026-12-01");
    expect([...ex.entries()]).toEqual([["linked", "a-d1"]]);
  });
  it("a row ON the card's own account is never excluded; the paying side (another account, or none) is", () => {
    const ex = budgetExclusions(cats, [card("d1")], "2026-12-01");
    expect(isExcludedShare(ex, "linked", "a-d1")).toBe(false);
    expect(isExcludedShare(ex, "linked", "checking")).toBe(true);
    expect(isExcludedShare(ex, "linked", null)).toBe(true);
    expect(isExcludedShare(ex, "unlinked", "checking")).toBe(false);
  });
  it("a month before the card's feed, a feed with no rows, or an account that is not a credit card: counts as today", () => {
    expect(budgetExclusions(cats, [card("d1", { firstRowOn: "2026-12-02" })], "2026-12-01").size).toBe(0);
    expect(budgetExclusions(cats, [card("d1", { firstRowOn: null })], "2026-12-01").size).toBe(0);
    expect(budgetExclusions(cats, [card("d1", { accountType: "loan" })], "2026-12-01").size).toBe(0);
  });
});
