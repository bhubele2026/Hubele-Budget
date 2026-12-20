// Small truths T4.3: a linked card that reaches $0 (or a credit, paid past its balance) gets its paid-off month and
// reads "Paid off", the same as a manual debt. Made-up figures.
import { describe, it, expect } from "vitest";
import { isPaidOff, killMonthForHistory } from "./closedDebts";
import { archivedCardWords, CARD_WORDS } from "@/lib/cardBalance";
import { withPaidDebts, type PictureData } from "./picture/pictureData";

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
