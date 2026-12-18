// ⭐ (F1 items 3 and 4) The pure rules, pinned with made-up figures.
//   - pairManualPayments: a hand-recorded payment and its bank row are one payment
//     (same card or debt, the same amount to the cent, within 3 days, one to one).
//   - skippedOf: the bank twin is the row that does not count (the claim, when it files nowhere).
//   - withSkipped / aggregateBudgetMonth: the month counts the pair once, under the claim's envelope.
//   - unpostedPayments: a recorded payment the card has not posted is subtracted once; a posted one never.

import { describe, expect, it } from "vitest";
import { pairManualPayments } from "./debtPaymentConfirm";
import { skippedOf, twinsOf, withSkipped } from "./paymentTwins";
import { aggregateBudgetMonth, type BudgetMonthRow } from "./budgetActuals";
import { unpostedPayments } from "./linkedCardBalance";

const claim = (id: string, debtId: string, occurredOn: string, amount: number) => ({ id, debtId, occurredOn, amount });
const bank = (id: string, occurredOn: string, amount: number, over: Partial<Parameters<typeof pairManualPayments>[1][number]> = {}) => ({
  id,
  occurredOn,
  amount,
  description: "HARBOR PLATINUM CARD PAYMENT 4411",
  debtId: null,
  pending: false,
  isExternalCardPayment: false,
  pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
  ...over,
});
const names = new Map([["d-a", "Harbor Platinum"], ["d-b", "Pine Rewards"]]);

describe("pairManualPayments", () => {
  it("pairs the same card, the same cents, within 3 days", () => {
    const out = pairManualPayments([claim("c1", "d-a", "2026-12-04", -300)], [bank("b1", "2026-12-06", -300)], names);
    expect(out).toEqual([{ claimId: "c1", bankTxnId: "b1", evidence: "card_payment" }]);
  });
  it("a bank row tagged to the debt is evidence even when its words do not name the card", () => {
    const out = pairManualPayments([claim("c1", "d-a", "2026-12-04", -300)], [bank("b1", "2026-12-04", -300, { debtId: "d-a", description: "ACH TRANSFER" })], names);
    expect(out).toEqual([{ claimId: "c1", bankTxnId: "b1", evidence: "debt_tag" }]);
  });
  it("a loan payment (not a card payment) naming the same payee is the same payment too", () => {
    const out = pairManualPayments(
      [claim("c1", "d-b", "2026-12-12", -150)],
      [bank("b1", "2026-12-14", -150, { description: "PINE REWARDS LOAN PAYMENT 78", pfcDetailed: "LOAN_PAYMENTS_OTHER_PAYMENT" })],
      names,
    );
    expect(out).toEqual([{ claimId: "c1", bankTxnId: "b1", evidence: "payee_name" }]);
    // The same amount to a different payee is not.
    expect(
      pairManualPayments([claim("c1", "d-b", "2026-12-12", -150)], [bank("b1", "2026-12-14", -150, { description: "WESTWOOD DENTAL", pfcDetailed: null })], names),
    ).toEqual([]);
  });
  it("refuses 4 days apart, one cent apart, and a row tagged to another debt", () => {
    expect(pairManualPayments([claim("c1", "d-a", "2026-12-04", -300)], [bank("b1", "2026-12-08", -300)], names)).toEqual([]);
    expect(pairManualPayments([claim("c1", "d-a", "2026-12-04", -300)], [bank("b1", "2026-12-04", -300.01)], names)).toEqual([]);
    expect(pairManualPayments([claim("c1", "d-a", "2026-12-04", -300)], [bank("b1", "2026-12-04", -300, { debtId: "d-b" })], names)).toEqual([]);
  });
  it("one to one, the closest first: two claims, one row", () => {
    const out = pairManualPayments(
      [claim("c1", "d-a", "2026-12-04", -300), claim("c2", "d-a", "2026-12-05", -300)],
      [bank("b1", "2026-12-05", -300)],
      names,
    );
    expect(out).toEqual([{ claimId: "c2", bankTxnId: "b1", evidence: "card_payment" }]);
  });
});

describe("skippedOf", () => {
  it("skips the bank twin; the claim counts under its own envelope", () => {
    expect(skippedOf({ claimId: "c1", twinId: "b1", claimCategoryId: "cat-a" })).toBe("b1");
  });
  it("a claim filed nowhere is the one skipped, so the pair still counts once", () => {
    expect(skippedOf({ claimId: "c1", twinId: "b1", claimCategoryId: null })).toBe("c1");
  });
});

describe("the Budget month counts a payment pair once", () => {
  const row = (id: string, source: string, amount: string, categoryId: string | null): BudgetMonthRow => ({
    id,
    description: id,
    source,
    amount,
    pending: false,
    isExternalCardPayment: false,
    isTransfer: false,
    categoryId,
    debtId: null,
    isTransferUserOverridden: false,
  } as BudgetMonthRow);
  const rows = [
    // Pair 1: the claim under the card's own line, the bank row under Misc / Buffer.
    row("claim1", "manual", "-300.00", "cat-card"),
    row("bank1", "plaid:chase", "-300.00", "cat-misc"),
    // Pair 2: both rows in the card's own line.
    row("claim2", "manual", "-200.00", "cat-card"),
    row("bank2", "plaid:chase", "-200.00", "cat-card"),
    row("groceries", "plaid:chase", "-80.00", "cat-food"),
  ];
  const none = { replacedIds: new Set<string>(), replacedBy: new Map(), expiredIds: new Set<string>() };
  const ctx = { uncategorizedIds: new Set<string>() };
  const total = (m: ReturnType<typeof aggregateBudgetMonth>) => [...m.byCategory.values()].reduce((s, a) => s + a.spend.posted + a.spend.pending, 0);
  const spendOf = (m: ReturnType<typeof aggregateBudgetMonth>, id: string) => {
    const a = m.byCategory.get(id);
    return a ? a.spend.posted + a.spend.pending : 0;
  };

  it("before: both rows count (the fault)", () => {
    const m = aggregateBudgetMonth(rows, none, ctx);
    expect(total(m)).toBe(108000); // $1,080: each payment twice, plus groceries
  });
  it("after: the twin counts nowhere; Spent is the payments once, under the hand-recorded envelope", () => {
    const twins = twinsOf([
      { claimId: "claim1", twinId: "bank1", linked: true, claimCategoryId: "cat-card" },
      { claimId: "claim2", twinId: "bank2", linked: true, claimCategoryId: "cat-card" },
    ]);
    const m = aggregateBudgetMonth(rows, withSkipped(none, twins.skipIds), ctx);
    expect(total(m)).toBe(58000); // $580 = 300 + 200 + 80
    expect(spendOf(m, "cat-card")).toBe(50000);
    expect(spendOf(m, "cat-misc")).toBe(0);
    expect(spendOf(m, "cat-food")).toBe(8000);
  });
  it("withSkipped leaves the cached answer alone", () => {
    const out = withSkipped(none, new Set(["bank1"]));
    expect(none.expiredIds.size).toBe(0);
    expect(out.expiredIds.has("bank1")).toBe(true);
  });
});

describe("unpostedPayments (one balance for a bank-linked card)", () => {
  const rec = (id: string, occurredOn: string, dollars: number) => ({ id, occurredOn, cents: Math.round(dollars * 100) });
  const post = (id: string, occurredOn: string, dollars: number) => ({ id, occurredOn, cents: Math.round(dollars * 100) });

  it("a payment recorded and not posted is subtracted once", () => {
    const out = unpostedPayments([rec("c1", "2026-12-04", 900)], []);
    expect(out.map((c) => c.id)).toEqual(["c1"]);
    expect(out.reduce((s, c) => s + c.cents, 0)).toBe(90000);
  });
  it("a payment the card posted is not subtracted (the bank's figure already holds it)", () => {
    expect(unpostedPayments([rec("c1", "2026-12-04", 900)], [post("p1", "2026-12-07", 900)])).toEqual([]);
  });
  it("the card showing it a few days before the claim's date still counts as posted", () => {
    expect(unpostedPayments([rec("c1", "2026-12-04", 900)], [post("p1", "2026-12-01", 900)])).toEqual([]);
    expect(unpostedPayments([rec("c1", "2026-12-04", 900)], [post("p1", "2026-11-25", 900)]).map((c) => c.id)).toEqual(["c1"]);
  });
  it("two payments, one posted: only the other is subtracted", () => {
    const out = unpostedPayments([rec("c1", "2026-12-04", 900), rec("c2", "2026-12-12", 250)], [post("p1", "2026-12-06", 900)]);
    expect(out.map((c) => c.id)).toEqual(["c2"]);
  });
  it("two equal payments and one posted row: one is subtracted, never both, never neither", () => {
    const out = unpostedPayments([rec("c1", "2026-12-04", 900), rec("c2", "2026-12-11", 900)], [post("p1", "2026-12-12", 900)]);
    expect(out.map((c) => c.id)).toEqual(["c2"]);
  });
  it("a different amount does not post it", () => {
    expect(unpostedPayments([rec("c1", "2026-12-04", 900)], [post("p1", "2026-12-06", 899.99)]).map((c) => c.id)).toEqual(["c1"]);
  });
});
