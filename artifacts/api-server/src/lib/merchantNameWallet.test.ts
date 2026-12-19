// (2026-12-19) A purchase paid through a wallet is judged as its MERCHANT's store, never as the wallet's.
// Made-up merchants.
import { describe, expect, it } from "vitest";
import { cleanMerchant, merchantSignature, storeSignature, stripWalletPrefix } from "./merchantNameExtract";

describe("store names after a wallet prefix", () => {
  it("two merchants through the same wallet are two stores (before: the same store name only when the wallet prefix was all there was)", () => {
    const a = storeSignature("WALLET PURCHASE STREAMCO WEB ID: X1");
    const b = storeSignature("WALLET PURCHASE BIGSTORE WEB ID: X2");
    expect(a).toBe("streamco");
    expect(b).toBe("bigstore");
    expect(a).not.toBe(b);
  });
  it("the same merchant reached through the wallet and directly is ONE store", () => {
    expect(storeSignature("WALLET PURCHASE STREAMCO WEB ID: X1")).toBe(storeSignature("STREAMCO"));
    expect(storeSignature("PAYPAL INST XFER STREAMCO WEB ID: PAYPALSD11")).toBe(storeSignature("STREAMCO"));
    expect(storeSignature("MOBILE PURCHASE STREAMCO")).toBe("streamco");
  });
  it("the spending page's merchant name drops the wallet prefix too", () => {
    expect(cleanMerchant("WALLET PURCHASE STREAMCO WEB ID: X1")).toBe("Streamco");
    expect(cleanMerchant("PAYPAL INST XFER GAMESHOP WEB ID: PAYPALSD11")).toBe("Gameshop");
  });
  it("a description with no wallet prefix is untouched, and merchant memory keys do not change", () => {
    for (const d of ["STREAMCO", "PAYPAL *STREAMCO 402-935-7733", "ORIG CO NAME:ACME PAYROLL ORIG ID:123", "WALLET PURCHASE", "CITY WATER WEB ID: 4417"]) {
      expect(storeSignature(d), d).toBe(merchantSignature(d));
    }
    expect(stripWalletPrefix("WALLET PURCHASE")).toBe("WALLET PURCHASE"); // nothing after the prefix: nothing to keep
    expect(merchantSignature("WALLET PURCHASE STREAMCO WEB ID: X1")).toBe("wallet purchase streamco"); // memory key unchanged
  });
});
