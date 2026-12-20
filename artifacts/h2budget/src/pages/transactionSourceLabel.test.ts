import { describe, expect, it } from "vitest";
import { formatTransactionSource } from "./transactions";

describe("a row's source (new bank)", () => {
  it("the issuer's checking account reads as the account's own name, never Amex-bank · Plaid", () => {
    expect(formatTransactionSource("plaid:amex-bank", "Issuer Checking")).toBe("Issuer Checking");
    expect(formatTransactionSource("plaid:amex-bank")).toBe("Bank account");
    expect(formatTransactionSource("plaid:amex-bank")).not.toMatch(/Plaid|Amex-bank/);
  });
  it("other sources read as before", () => {
    expect(formatTransactionSource("plaid:chase")).toBe("Chase · Plaid");
    expect(formatTransactionSource("manual")).toBe("Manual");
    expect(formatTransactionSource(null)).toBe("");
  });
});
