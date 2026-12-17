// (WSPLIT) The weekly split's pure rule: whole cents, valid only when it sums
// exactly to the weekly amount, and an overridden occurrence is left alone.

import { describe, expect, it } from "vitest";
import {
  dollarsToCents,
  isValidWeeklySplit,
  splitOccurrenceCents,
  weeklySplitProblem,
  weeklySplitTotalCents,
} from "@workspace/avalanche-core";

const lines = [
  { categoryId: "a", cents: 4000 },
  { categoryId: "b", cents: 2000 },
  { categoryId: "c", cents: 1000 },
];

describe("weekly split — validity", () => {
  it("is valid when the lines sum exactly to the weekly amount", () => {
    expect(weeklySplitTotalCents(lines)).toBe(7000);
    expect(weeklySplitProblem(lines, 7000)).toBeNull();
    expect(isValidWeeklySplit(lines, 7000)).toBe(true);
  });
  it("needs at least one line", () => {
    expect(weeklySplitProblem([], 7000)).toBe("no_lines");
  });
  it("needs every amount above zero", () => {
    expect(weeklySplitProblem([{ categoryId: "a", cents: 7000 }, { categoryId: "b", cents: 0 }], 7000)).toBe("amount_not_positive");
    expect(weeklySplitProblem([{ categoryId: "a", cents: 7100 }, { categoryId: "b", cents: -100 }], 7000)).toBe("amount_not_positive");
    expect(weeklySplitProblem([{ categoryId: "a", cents: 70.5 }], 70.5)).toBe("amount_not_positive");
    expect(weeklySplitProblem([{ categoryId: "a", cents: Number.NaN }], 7000)).toBe("amount_not_positive");
  });
  it("needs each category once", () => {
    expect(weeklySplitProblem([{ categoryId: "a", cents: 3500 }, { categoryId: "a", cents: 3500 }], 7000)).toBe("duplicate_category");
  });
  it("is off by even one cent when the sum differs", () => {
    expect(weeklySplitProblem(lines, 7001)).toBe("sum_mismatch");
    expect(weeklySplitProblem(lines, 6999)).toBe("sum_mismatch");
    expect(weeklySplitProblem(lines, Number.NaN)).toBe("sum_mismatch");
  });
});

describe("weekly split — one occurrence", () => {
  it("gives each category its line when the occurrence equals the total", () => {
    expect(splitOccurrenceCents(lines, 7000)).toEqual(lines);
  });
  it("returns null for an overridden occurrence", () => {
    expect(splitOccurrenceCents(lines, 6500)).toBeNull();
    expect(splitOccurrenceCents(lines, 7001)).toBeNull();
    expect(splitOccurrenceCents([], 0)).toBeNull();
  });
  it("hands back copies, never the caller's lines", () => {
    const out = splitOccurrenceCents(lines, 7000)!;
    out[0]!.cents = 1;
    expect(lines[0]!.cents).toBe(4000);
  });
});

describe("weekly split — dollars to cents", () => {
  it("reads numeric strings and numbers exactly", () => {
    expect(dollarsToCents("70.00")).toBe(7000);
    expect(dollarsToCents("0.07")).toBe(7);
    expect(dollarsToCents(19.99)).toBe(1999);
    expect(Number.isNaN(dollarsToCents("abc"))).toBe(true);
  });
});
