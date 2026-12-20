// (S5) The card summary's pure rules.
//
//   classifyCardCredit   what one row did to the card: purchase · other_charge ·
//                        refund · payment · other_credit (null for $0.00)
//   amexCardLabel        a card's name: the household's, else its tier word, else Plaid's
//   avalancheRankOf      a debt's place in the avalanche order (targetIndex, repeated)
//
// The equivalence block is the load-bearing one: `computeWeeklyPayoff` now
// bills through `classifyCardCredit`, so "purchase" and "refund" must be
// exactly the tests it used before (`classifyOutflow(…).kind === "spend"`,
// `classifyRefund`) on every row.

import { describe, expect, it } from "vitest";
import {
  AMEX_TIER_LABEL,
  PFC_CARD_PAYMENT,
  amexCardLabel,
  amexEffectiveTier,
  classifyCardCredit,
  classifyOutflow,
  classifyRefund,
  creditAmount,
  spendAmount,
  type SpendContext,
  type SpendTxn,
} from "@workspace/avalanche-core";
import { avalancheRankOf } from "./avalancheSim";

const cats: SpendContext["categoriesById"] = new Map([
  ["groceries", { name: "Groceries", debtId: null, kind: "expense" }],
  ["paycheck", { name: "Paycheck", debtId: null, kind: "income" }],
  ["ignore", { name: "Ignore", debtId: null, kind: "expense" }],
  ["transfer", { name: "Transfer", debtId: null, kind: "expense" }],
  ["card-payoff", { name: "Card Payoff", debtId: "debt-1", kind: "expense" }],
]);
const ctx: SpendContext = { categoriesById: cats, debtCategoryIds: new Set(["card-payoff"]) };

/** A Plaid Amex row: negative = a charge, positive = a credit (the stored sign). */
function tx(over: Partial<SpendTxn> = {}): SpendTxn {
  return {
    amount: "-40.00",
    source: "plaid:amex",
    isTransfer: false,
    categoryId: null,
    description: "WHOLE FOODS #123",
    debtId: null,
    isExternalCardPayment: false,
    pfcDetailed: null,
    ...over,
  };
}

describe("classifyCardCredit — one bucket per card row", () => {
  it("a charge the spending rule calls spend is a purchase, filed or not", () => {
    expect(classifyCardCredit(tx(), ctx)).toBe("purchase");
    expect(classifyCardCredit(tx({ categoryId: "groceries" }), ctx)).toBe("purchase");
    // The workbook stores a charge positive.
    expect(classifyCardCredit(tx({ source: "amex", amount: "40.00" }), ctx)).toBe("purchase");
  });

  it("a charge the spending rule leaves out is other_charge: transfer, debt row, Ignore, debt category", () => {
    expect(classifyCardCredit(tx({ isTransfer: true }), ctx)).toBe("other_charge");
    expect(classifyCardCredit(tx({ debtId: "debt-9" }), ctx)).toBe("other_charge");
    expect(classifyCardCredit(tx({ categoryId: "ignore" }), ctx)).toBe("other_charge");
    expect(classifyCardCredit(tx({ categoryId: "card-payoff" }), ctx)).toBe("other_charge");
  });

  it("money back on the card is a refund (Plaid and workbook signs)", () => {
    expect(classifyCardCredit(tx({ amount: "15.00" }), ctx)).toBe("refund");
    expect(classifyCardCredit(tx({ amount: "15.00", description: "KROGER #442 REFUND" }), ctx)).toBe("refund");
    expect(classifyCardCredit(tx({ source: "amex", amount: "-15.00" }), ctx)).toBe("refund");
  });

  it("a payment to the card is a payment, never a refund", () => {
    const pay = (over: Partial<SpendTxn>) => classifyCardCredit(tx({ amount: "200.00", ...over }), ctx);
    expect(pay({ description: "ONLINE PAYMENT - THANK YOU" })).toBe("payment");
    expect(pay({ description: "AUTOPAY PYMT" })).toBe("payment");
    expect(pay({ description: "AMEX EPAYMENT ACH PMT" })).toBe("payment");
    expect(pay({ description: "MOBILE DEPOSIT", pfcDetailed: PFC_CARD_PAYMENT })).toBe("payment");
    expect(pay({ description: "MOBILE DEPOSIT", isExternalCardPayment: true })).toBe("payment");
    expect(pay({ description: "MOBILE DEPOSIT", debtId: "debt-1" })).toBe("payment");
    expect(pay({ description: "MOBILE DEPOSIT", categoryId: "card-payoff" })).toBe("payment");
    // A payment the household also flagged as a transfer is still a payment.
    expect(pay({ description: "PAYMENT RECEIVED", isTransfer: true })).toBe("payment");
  });

  it("any other credit is other_credit: a transfer, an excluded or income category, a Plaid transfer category", () => {
    const credit = (over: Partial<SpendTxn>) => classifyCardCredit(tx({ amount: "10.00", description: "BALANCE ADJ", ...over }), ctx);
    expect(credit({ isTransfer: true })).toBe("other_credit");
    expect(credit({ categoryId: "transfer" })).toBe("other_credit");
    expect(credit({ categoryId: "paycheck" })).toBe("other_credit");
    expect(credit({ pfcDetailed: "TRANSFER_IN_ACCOUNT_TRANSFER" })).toBe("other_credit");
  });

  it("(S6) a credit on another bank's card is a refund when the caller says the account is a card; a payment there stays a payment", () => {
    // Not said (every caller today reads Amex rows only): only a REFUND word makes it one.
    expect(classifyCardCredit(tx({ source: "plaid:chase", amount: "15.00" }), ctx)).toBe("other_credit");
    expect(classifyCardCredit(tx({ source: "plaid:chase", amount: "15.00", description: "TARGET REFUND" }), ctx)).toBe("refund");
    // Said: the card-ledger rule, as on an Amex source.
    const onCard = { isCardAccount: true };
    expect(classifyCardCredit(tx({ source: "plaid:chase", amount: "15.00" }), ctx, onCard)).toBe("refund");
    expect(classifyCardCredit(tx({ source: "plaid:chase", amount: "200.00", description: "Payment Thank You-Mobile" }), ctx, onCard)).toBe("payment");
    expect(classifyCardCredit(tx({ source: "plaid:chase", amount: "-40.00" }), ctx, onCard)).toBe("purchase");
  });

  it("a $0.00 row is nothing", () => {
    expect(classifyCardCredit(tx({ amount: "0.00" }), ctx)).toBeNull();
    expect(classifyCardCredit(tx({ amount: "not a number" }), ctx)).toBeNull();
  });

  it("⭐ purchase ⇔ classifyOutflow spend and refund ⇔ classifyRefund — the payoff's own tests, on 6,000 seeded rows", () => {
    // A small deterministic generator (mulberry32) so a failure reproduces.
    let seed = 0x5eed5;
    const rnd = () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const descriptions = ["WHOLE FOODS #123", "ONLINE PAYMENT - THANK YOU", "KROGER REFUND", "AMEX EPAYMENT", "ONLINE TRANSFER", "AUTOPAY", "TAX REFUND IRS", "SHELL OIL"];
    const categories = [null, "groceries", "paycheck", "ignore", "transfer", "card-payoff", "deleted-cat"];
    const pfcs = [null, PFC_CARD_PAYMENT, "TRANSFER_IN_ACCOUNT_TRANSFER", "INCOME_WAGES", "FOOD_AND_DRINK_GROCERIES"];
    const sources = ["plaid:amex", "amex", "plaid:chase", "manual"];
    let purchases = 0;
    let refunds = 0;
    for (let i = 0; i < 6000; i += 1) {
      const row = tx({
        amount: (Math.round((rnd() - 0.5) * 40000) / 100).toFixed(2),
        source: pick(sources),
        isTransfer: rnd() < 0.1,
        categoryId: pick(categories),
        description: pick(descriptions),
        debtId: rnd() < 0.05 ? "debt-1" : null,
        isExternalCardPayment: rnd() < 0.05,
        pfcDetailed: pick(pfcs),
      });
      const kind = classifyCardCredit(row, ctx);
      const label = JSON.stringify({ row });
      expect(kind === "purchase", label).toBe(classifyOutflow(row, ctx).kind === "spend");
      expect(kind === "refund", label).toBe(classifyRefund(row, ctx) !== null);
      // Every row with money in it lands somewhere; a charge is never a credit kind and back.
      if (spendAmount(row) > 0) expect(["purchase", "other_charge"], label).toContain(kind);
      else if (creditAmount(row) > 0) expect(["refund", "payment", "other_credit"], label).toContain(kind);
      else expect(kind, label).toBeNull();
      if (kind === "purchase") purchases += 1;
      if (kind === "refund") refunds += 1;
    }
    // The seeded set exercises both sides.
    expect(purchases).toBeGreaterThan(500);
    expect(refunds).toBeGreaterThan(100);
  });
});

describe("amexCardLabel — the household's name, else the tier word, else Plaid's", () => {
  it("names the card from its own account name: known words read as themselves, an unknown card shows its own name", () => {
    expect(AMEX_TIER_LABEL).toEqual({ blue: "Blue Cash", silver: "Platinum" });
    const base = { accountId: "a1", serverBrand: "silver" };
    expect(amexCardLabel({ ...base, plaidName: "Gold Card", names: { a1: "Travel card" } })).toBe("Travel card");
    expect(amexCardLabel({ ...base, plaidName: "Gold Card" })).toBe("Gold");
    expect(amexCardLabel({ ...base, plaidName: "Platinum Card\u00ae" })).toBe("Platinum");
    expect(amexCardLabel({ ...base, serverBrand: "blue", plaidName: "Blue Cash Everyday" })).toBe("Blue Cash");
    expect(amexCardLabel({ ...base, plaidName: "Delta SkyMiles Gold Card" })).toBe("Delta");
    expect(amexCardLabel({ ...base, plaidName: "Green Card" })).toBe("Green");
    // An unknown card shows its own name, never "Platinum" by default.
    expect(amexCardLabel({ ...base, plaidName: "Cedar Rewards Card\u00ae" })).toBe("Cedar Rewards Card");
    expect(amexCardLabel({ ...base, plaidName: null })).toBe("American Express");
    // The owner's tier override wins; a legacy "gold" reads Platinum.
    expect(amexCardLabel({ ...base, plaidName: "Gold Card", brands: { a1: "blue" } })).toBe("Blue Cash");
    expect(amexCardLabel({ ...base, serverBrand: "blue", plaidName: "Gold Card", brands: { a1: "gold" } })).toBe("Platinum");
    // An empty saved name is no name.
    expect(amexCardLabel({ ...base, plaidName: "Gold Card", names: { a1: "" } })).toBe("Gold");
    expect(amexEffectiveTier("a1", "gold", null)).toBe("silver");
  });
});

describe("avalancheRankOf — the avalanche order, one targetIndex at a time", () => {
  const debt = (id: string, apr: string, balance: string, status = "active") => ({ id, apr, balance, status });
  it("1 = the debt the plan attacks now; then highest APR, ties to the smaller balance", () => {
    const debts = [debt("car", "0.0600", "5000.00"), debt("amex", "0.2499", "1234.56"), debt("visa", "0.2499", "900.00"), debt("paid", "0.3000", "0.00"), debt("old", "0.3500", "800.00", "archived")];
    expect(avalancheRankOf(debts, "visa")).toBe(1);
    expect(avalancheRankOf(debts, "amex")).toBe(2);
    expect(avalancheRankOf(debts, "car")).toBe(3);
    // No balance, or not on the plan: no place in the order.
    expect(avalancheRankOf(debts, "paid")).toBeNull();
    expect(avalancheRankOf(debts, "old")).toBeNull();
    expect(avalancheRankOf(debts, "nobody")).toBeNull();
  });
});
