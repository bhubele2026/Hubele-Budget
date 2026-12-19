import { describe, expect, it } from "vitest";
import { amexPlanLine, amexRowKind, amexSummaryPeriod, monthNameOf, rowInFigure, summaryTitle } from "./amexSummaryView";

describe("amexSummaryPeriod (W4)", () => {
  // Wed 2026-10-14, noon Chicago.
  const now = new Date("2026-10-14T17:00:00Z");
  it("Week on this month is this Sun–Sat week", () => {
    expect(amexSummaryPeriod("wk", { year: 2026, month: 9 }, now)).toEqual({ from: "2026-10-11", to: "2026-10-17" });
  });
  it("Month, and Week on another month, is that whole month", () => {
    expect(amexSummaryPeriod("mo", { year: 2026, month: 9 }, now)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(amexSummaryPeriod("wk", { year: 2026, month: 8 }, now)).toEqual({ from: "2026-09-01", to: "2026-09-30" });
  });
  it("Year is that calendar year", () => {
    expect(amexSummaryPeriod("yr", { year: 2026, month: 9 }, now)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("a period that has not started asks for nothing", () => {
    expect(amexSummaryPeriod("mo", { year: 2026, month: 10 }, now)).toBeNull();
  });
});

describe("plan line wording (W4)", () => {
  const base = { payoff: null, payoffDate: null, basis: null, debtId: null, name: null, minimum: null, avalancheRank: null, status: null };
  it("weekly hook → Saturday payoff → Forecast; debt → minimum → Debt; none → null", () => {
    expect(amexPlanLine({ ...base, kind: "weekly_hook", payoff: "600.00" })).toMatchObject({ label: "Saturday payoff", amount: "600.00", to: "/forecast" });
    expect(amexPlanLine({ ...base, kind: "monthly_hook", payoff: "200.00" })).toMatchObject({ label: "Monthly payoff", to: "/forecast" });
    expect(amexPlanLine({ ...base, kind: "debt", minimum: "35.00" })).toMatchObject({ label: "On the payoff plan: minimum", amount: "35.00", to: "/debts" });
    expect(amexPlanLine({ ...base, kind: "none" })).toBeNull();
  });
  it("a minimum that is unknown stays null (a dash on screen), not $0", () => {
    expect(amexPlanLine({ ...base, kind: "debt" })!.amount).toBeNull();
  });
});

describe("which rows a figure opens (W4)", () => {
  const tx = (over: Record<string, unknown>) =>
    ({ amount: "-10", source: "plaid", isTransfer: false, categoryId: null, description: "STORE", debtId: null, isExternalCardPayment: false, pfcDetailed: null, ...over }) as never;
  it("⭐ (2026-12-19) a wallet purchase (web id: alone) filed on a line with a purchase PFC is a purchase, as the server counts it; a fuel PREPAY, no PFC, Uncategorized, a transfer PFC or a transfer word stay other charges", () => {
    const cats = [
      { id: "fuel", name: "Fuel", kind: "expense" },
      { id: "u", name: "Uncategorized", kind: "expense", excludeFromBudget: true },
    ] as never;
    const fuel = { description: "WALLET PURCHASE FUELCO WEB ID: X7", categoryId: "fuel", pfcDetailed: "TRANSPORTATION_GAS" };
    expect(amexRowKind(tx(fuel), cats)).toBe("purchase");
    expect(amexRowKind(tx({ ...fuel, pfcDetailed: null }), cats)).toBe("other_charge");
    expect(amexRowKind(tx({ ...fuel, categoryId: "u" }), cats)).toBe("other_charge");
    expect(amexRowKind(tx({ ...fuel, pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" }), cats)).toBe("other_charge");
    expect(amexRowKind(tx({ ...fuel, description: "WALLET TRANSFER FUELCO WEB ID: X7" }), cats)).toBe("other_charge");
    expect(amexRowKind(tx({ ...fuel, description: "MURPHY FUELCO PREPAY 7134" }), cats)).toBe("other_charge");
  });
  it("purchase, payment, refund and other credit land in their own figure", () => {
    const purchase = amexRowKind(tx({}), []);
    const payment = amexRowKind(tx({ amount: "200", description: "AUTOPAY PAYMENT THANK YOU" }), []);
    const refund = amexRowKind(tx({ amount: "15", description: "REFUND STORE" }), []);
    expect([purchase, payment, refund]).toEqual(["purchase", "payment", "refund"]);
    expect(rowInFigure("purchases", purchase)).toBe(true);
    expect(rowInFigure("payments", purchase)).toBe(false);
    expect(rowInFigure("payments", payment)).toBe(true);
    expect(rowInFigure("credits", refund)).toBe(true);
    expect(rowInFigure("credits", "other_credit")).toBe(true);
    expect(rowInFigure("credits", payment)).toBe(false);
  });
});


describe("(P1) summaryTitle — the Summary is titled by its period", () => {
  const now = new Date("2026-10-14T17:00:00Z"); // Wed, noon in Chicago
  it("this week, a month, Week on another month, a year", () => {
    expect(summaryTitle("wk", { year: 2026, month: 9 }, now)).toBe("This week · Oct 11 – 17");
    expect(summaryTitle("mo", { year: 2026, month: 9 }, now)).toBe("October 2026");
    expect(summaryTitle("wk", { year: 2026, month: 8 }, now)).toBe("September 2026");
    expect(summaryTitle("yr", { year: 2026, month: 9 }, now)).toBe("2026");
    expect(monthNameOf({ year: 2026, month: 9 })).toBe("October");
  });
});
