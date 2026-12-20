// The budget actuals' sign rule: which side of a row counts as spend and which
// as inflow, per source. (The old allowance-bucket comparison was retired with
// the tags.)

import { describe, expect, it } from "vitest";
import { aggregateBudgetMonth, budgetExcludedCategoryIds, inflowCents, spendCents, type BudgetMonthRow } from "./budgetActuals";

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
  const row = (id: string, categoryId: string, amount: string): BudgetMonthRow => ({
    id, description: id, source: "plaid:bank", amount, pending: false, isExternalCardPayment: false,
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
    const m = aggregateBudgetMonth(rows, supersede, { uncategorizedIds: new Set() }, new Map(), new Set(["cardLine"]));
    expect(m.byCategory.has("cardLine")).toBe(false);
    expect(m.byCategory.get("groceries")!.spend.posted).toBe(4000);
    expect(m.byCategory.get("loanLine")!.spend.posted).toBe(15000);
    expect(m.shares.map((s) => s.rowId)).toEqual(["food", "loan"]);
  });
  it("a split part on an excluded category is dropped; the other part stays", () => {
    const parts = new Map([["pay", [{ categoryId: "cardLine", amount: "-100.00" }, { categoryId: "groceries", amount: "-200.00" }]]]);
    const m = aggregateBudgetMonth([rows[0]!], supersede, { uncategorizedIds: new Set() }, parts, new Set(["cardLine"]));
    expect(m.byCategory.has("cardLine")).toBe(false);
    expect(m.byCategory.get("groceries")!.spend.posted).toBe(20000);
  });
});

describe("budgetExcludedCategoryIds", () => {
  it("only a debt line of a credit card linked to a Plaid account; a loan, an unlinked card, an Avalanche or manual line never", () => {
    const cats = [
      { id: "linked", debtId: "d1", sourceKind: "auto_debts" },
      { id: "unlinked", debtId: "d2", sourceKind: "auto_debts" },
      { id: "loan", debtId: "d3", sourceKind: "auto_debts" },
      { id: "untyped", debtId: "d4", sourceKind: "auto_debts" },
      { id: "avalanche", debtId: null, sourceKind: "manual" },
      { id: "manual", debtId: "d1", sourceKind: "manual" },
    ];
    const debts = [
      { id: "d1", type: "credit_card", plaidAccountId: "p1" },
      { id: "d2", type: "credit_card", plaidAccountId: null },
      { id: "d3", type: "loan", plaidAccountId: "p3" },
      { id: "d4", type: null, plaidAccountId: "p4" },
    ];
    expect([...budgetExcludedCategoryIds(cats, debts)]).toEqual(["linked"]);
  });
});
