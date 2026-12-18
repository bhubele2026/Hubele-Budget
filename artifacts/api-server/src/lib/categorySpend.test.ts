import { describe, it, expect } from "vitest";
import { categorySpentCents, hookCategoryIds, type CategorySpendRow } from "@workspace/avalanche-core";

const row = (o: Partial<CategorySpendRow> & { spend: number }): CategorySpendRow => ({
  coverage: "spending",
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
});

describe("categorySpentCents: a split parent counts by its parts", () => {
  const cats = new Set(["mon"]);
  it("the parts replace the parent (parent in the category, 60 elsewhere + 40 in it)", () => {
    const r = row({ spend: 100, categoryId: "mon", parts: [{ categoryId: "groc", spend: 60 }, { categoryId: "mon", spend: 40 }] });
    expect(categorySpentCents([r], cats)).toBe(4000);
  });
  it("a parent filed elsewhere still counts the part that lands in the category", () => {
    const r = row({ spend: 100, categoryId: "groc", parts: [{ categoryId: "groc", spend: 60 }, { categoryId: "mon", spend: 40 }] });
    expect(categorySpentCents([r], cats)).toBe(4000);
  });
  it("a refund's parts are negative and net on the account, floored at zero", () => {
    const buy = row({ spend: 100, categoryId: "groc", parts: [{ categoryId: "mon", spend: 70 }, { categoryId: "groc", spend: 30 }] });
    const back = row({ spend: -50, categoryId: "groc", parts: [{ categoryId: "mon", spend: -20 }, { categoryId: "groc", spend: -30 }] });
    expect(categorySpentCents([buy, back], cats)).toBe(5000);
    const big = row({ spend: -90, categoryId: "groc", parts: [{ categoryId: "mon", spend: -90 }] });
    expect(categorySpentCents([buy, big], cats)).toBe(0);
  });
  it("a part with no category counts nowhere", () => {
    const r = row({ spend: 100, categoryId: "mon", parts: [{ categoryId: null, spend: 60 }, { categoryId: "mon", spend: 40 }] });
    expect(categorySpentCents([r], cats)).toBe(4000);
  });
  it("no parts given (invalid or non-adding split): the parent counts whole under its own category", () => {
    expect(categorySpentCents([row({ spend: 100, categoryId: "mon" })], cats)).toBe(10000);
    expect(categorySpentCents([row({ spend: 100, categoryId: "groc" })], cats)).toBe(0);
  });
  it("a non-spending parent's parts never count", () => {
    const r = row({ spend: 100, coverage: "transfer", parts: [{ categoryId: "mon", spend: 100 }] });
    expect(categorySpentCents([r], cats)).toBe(0);
  });
});
