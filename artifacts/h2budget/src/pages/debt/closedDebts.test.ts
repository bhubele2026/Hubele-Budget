// Small truths T4.3: a linked card that reaches $0 (or a credit, paid past its balance) gets its paid-off month and
// reads "Paid off", the same as a manual debt. Made-up figures.
import { describe, it, expect } from "vitest";
import { isPaidOff, killMonthForHistory, paidOffMonthLabel } from "./closedDebts";
import { fmtMonth } from "@/lib/avalanche";
import { archivedCardWords, CARD_WORDS } from "@/lib/cardBalance";
import { paidSoFar, withPaidDebts, type PictureData } from "./picture/pictureData";

const h = (recordedOn: string, balance: string) => ({ debtId: "d1", recordedOn, balance });

describe("the paid-off month", () => {
  it("a manual debt that went 500 → 0 is paid off in the month it reached $0", () => {
    const m = killMonthForHistory([h("2026-12-18", "500.00"), h("2026-12-19", "0.00")]);
    expect(m && [m.getFullYear(), m.getMonth() + 1, m.getDate()]).toEqual([2026, 12, 19]);
  });

  it("a linked card that went 500 → a credit (paid past its balance) gets the same month", () => {
    const m = killMonthForHistory([h("2026-11-30", "500.00"), h("2026-12-19", "-12.40")]);
    expect(m && [m.getFullYear(), m.getMonth() + 1]).toEqual([2026, 12]);
  });

  it("a card that still owes has no paid-off month", () => {
    expect(killMonthForHistory([h("2026-11-30", "500.00"), h("2026-12-19", "3.00")])).toBeNull();
  });

  it("a debt that was $0 the first time it was recorded has none (nothing proves a transition)", () => {
    expect(killMonthForHistory([h("2026-12-19", "0.00")])).toBeNull();
  });
});

describe("Paid off, not Archived", () => {
  it("$0 and a credit are both paid; a balance is not", () => {
    expect(isPaidOff(0)).toBe(true);
    expect(isPaidOff(-12.4)).toBe(true);
    expect(isPaidOff(3)).toBe(false);
    expect(archivedCardWords({ debt: { balance: "-12.40" }, liability: { balance: "-12.40" } })).toBe(CARD_WORDS.archived);
    expect(archivedCardWords({ debt: { balance: "0.00" }, liability: { balance: "0.00" } })).toBe(CARD_WORDS.archived);
    expect(archivedCardWords({ debt: { balance: "0.00" }, liability: { balance: "12.40" } })).toBe(CARD_WORDS.archivedOwing);
  });
});

describe("the Debt picture draws a finished linked card as paid", () => {
  const base = { xs: [0], debts: [], paidDebts: [], debtFreeDate: "2027-01-01" } as unknown as PictureData;
  const card = (balance: string) => ({ id: "l1", name: "Maple Card", balance, originalBalance: "500.00", status: "archived", plaidAccountId: "acct-1", lastBalanceUpdate: "2026-12-19T12:00:00Z", pendingPaymentTotal: "0" });

  it("at $0.00 and at a credit, with the same paid cluster as a manual debt", () => {
    const manual = { ...card("0.00"), id: "m1", plaidAccountId: null };
    for (const b of ["0.00", "-12.40"]) {
      const p = withPaidDebts(base, [card(b), manual] as never);
      expect(p.paidDebts.map((d) => d.id).sort()).toEqual(["l1", "m1"]);
      expect(p.paidDebts.every((d) => d.paid === true && d.balance === 0 && d.basis === 500)).toBe(true);
    }
  });
});

// The real shape: an ACTIVE debt whose stored balance is the old one, with paid-and-not-yet-posted payments that cover it.
describe("a debt netted to $0 or a credit (still active, stored balance not zero) is paid, the same as a manual debt at $0", () => {
  const base = { xs: [0], debts: [], paidDebts: [], debtFreeDate: "2027-01-01" } as unknown as PictureData;
  const row = (id: string, over: Record<string, unknown>) => ({ id, name: `Debt ${id}`, originalBalance: "500.00", status: "active", plaidAccountId: null, lastBalanceUpdate: "2026-12-01T12:00:00Z", pendingPaymentTotal: null, paidOffOn: null, ...over });
  const netted = row("n1", { balance: "500.00", pendingPaymentTotal: "500.00", plaidAccountId: "acct-1", paidOffOn: "2026-12-19" });
  const credit = row("n2", { balance: "400.00", pendingPaymentTotal: "425.00", paidOffOn: "2026-12-18" });
  const part = row("p1", { balance: "500.00", pendingPaymentTotal: "100.00" });
  const manualZero = row("m1", { balance: "0.00", status: "archived" });
  const untouched = row("u1", { balance: "300.00" });

  it("the picture draws the netted and the credit debt as paid beside a manual debt at $0, and not a part-paid or untouched one", () => {
    const p = withPaidDebts(base, [netted, credit, part, manualZero, untouched] as never);
    expect(p.paidDebts.map((d) => d.id).sort()).toEqual(["m1", "n1", "n2"]);
    expect(p.paidDebts.every((d) => d.paid === true && d.balance === 0 && d.basis === 500)).toBe(true);
    // newest paid first: by the day of the payment that covered it
    expect(p.paidDebts.map((d) => d.id)[0]).toBe("n1");
  });

  it("no figure moves: paid so far is the same with the debt netted as with it archived at $0", () => {
    const a = paidSoFar([netted, part, untouched] as never);
    const b = paidSoFar([{ ...netted, status: "archived", balance: "0.00", pendingPaymentTotal: null }, part, untouched] as never);
    expect(a).toEqual(b);
  });

  it("its paid-off month is the month of the covering payment (from the server's stored-row day)", () => {
    expect(paidOffMonthLabel("2026-12-19")).toBe(fmtMonth(new Date(2026, 11, 19)));
    expect(paidOffMonthLabel(null)).toBeNull();
  });
});

describe("a debt added and set to $0 on the same day", () => {
  const first = (m: Date | null) => m && [m.getFullYear(), m.getMonth() + 1, m.getDate()];
  it("archived at $0 with an opening balance above zero, only $0 rows: the month of its first $0 row", () => {
    expect(first(killMonthForHistory([h("2026-12-19", "0.00"), h("2026-12-20", "0.00")], { openedAbove: true }))).toEqual([2026, 12, 19]);
    expect(first(killMonthForHistory([h("2026-12-19", "0.00")], { openedAbove: true }))).toEqual([2026, 12, 19]);
  });
  it("created at $0 with no opening balance still has no month", () => {
    expect(killMonthForHistory([h("2026-12-19", "0.00")])).toBeNull();
    expect(killMonthForHistory([h("2026-12-19", "0.00")], { openedAbove: false })).toBeNull();
  });
  it("a history that ever held a balance is read as before, flag or not", () => {
    expect(first(killMonthForHistory([h("2026-11-30", "500.00"), h("2026-12-19", "0.00")], { openedAbove: true }))).toEqual([2026, 12, 19]);
    expect(killMonthForHistory([h("2026-12-18", "0.00"), h("2026-12-19", "40.00")], { openedAbove: true })).toBeNull();
  });
});
