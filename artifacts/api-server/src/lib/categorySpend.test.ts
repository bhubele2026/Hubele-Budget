import { describe, it, expect } from "vitest";
import { categorySpentCents, hookCategoryIds, type CategorySpendRow } from "@workspace/avalanche-core";

const row = (o: Partial<CategorySpendRow> & { spend: number }): CategorySpendRow => ({
  coverage: "needs_classification",
  account: "a1",
  categoryId: "groc",
  ...o,
});

describe("hookCategoryIds: which categories a hook occurrence measures", () => {
  it("monthly item: its own category", () => {
    expect([...hookCategoryIds({ cadence: "monthly", itemCategoryId: "own" })]).toEqual(["own"]);
  });
  it("monthly with no category: nothing is measured", () => {
    expect(hookCategoryIds({ cadence: "monthly", itemCategoryId: null }).size).toBe(0);
  });
  it("weekly item: nothing is measured, the weekly split and its own category never enter", () => {
    expect(hookCategoryIds({ cadence: "weekly", itemCategoryId: "own" }).size).toBe(0);
  });
});

describe("categorySpentCents: what a period spent in those categories", () => {
  const cats = new Set(["groc", "fuel"]);
  it("sums spending in the listed categories in cents", () => {
    expect(categorySpentCents([row({ spend: 40.25 }), row({ spend: 10, categoryId: "fuel" })], cats)).toBe(5025);
  });
  it("ignores other categories and unfiled rows", () => {
    expect(categorySpentCents([row({ spend: 40, categoryId: "fun" }), row({ spend: 9, categoryId: null })], cats)).toBe(0);
  });
  it("nets a refund on the same account, never below zero", () => {
    expect(categorySpentCents([row({ spend: 50 }), row({ spend: -15 })], cats)).toBe(3500);
    expect(categorySpentCents([row({ spend: 10 }), row({ spend: -30 })], cats)).toBe(0);
  });
  it("a refund on one account does not reduce another account's spending", () => {
    expect(categorySpentCents([row({ spend: 50 }), row({ spend: -30, account: "a2" })], cats)).toBe(5000);
  });
  it("excludes transfers and card payments (non-spend coverage) and tier-2 pairs", () => {
    expect(
      categorySpentCents(
        [row({ spend: 100, coverage: "transfer" }), row({ spend: 70, coverage: "card_payment" }), row({ spend: 25, tier2Paired: true }), row({ spend: 5 })],
        cats,
      ),
    ).toBe(500);
  });
  it("an empty category set measures nothing", () => {
    expect(categorySpentCents([row({ spend: 40 })], new Set())).toBe(0);
  });
  it("tags are inert: weekly, monthly, unplanned and reimbursable coverage count the same", () => {
    const base = categorySpentCents([row({ spend: 20 })], cats);
    for (const coverage of ["allowance_weekly", "allowance_monthly", "unplanned", "reimbursable"]) {
      expect(categorySpentCents([row({ spend: 20, coverage })], cats)).toBe(base);
    }
  });
});
