// The budget actuals' sign rule: which side of a row counts as spend and which
// as inflow, per source. (The old allowance-bucket comparison was retired with
// the tags.)

import { describe, expect, it } from "vitest";
import { inflowCents, spendCents } from "./budgetActuals";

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
