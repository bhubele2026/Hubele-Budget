import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";

// ⭐ (F3, item 16) The same card prints the same name on Debt, Budget and the Register tiles: the household's name,
// else the tier word, else the bank's product name, then the mask. The saved debt name is never rewritten.
const state = vi.hoisted(() => ({
  settings: { preferences: { amexCardNames: {}, amexCardBrands: {} } } as unknown,
}));
const DEBTS = [
  { id: "d1", name: "American Express Platinum Card® ••4410", type: "credit_card", plaidAccountId: "row-1", plaidAccount: { id: "row-1", name: "PLATINUM CARD®", mask: "4410", institutionName: "American Express", institutionSlug: "amex" } },
  { id: "d2", name: "Maple Rewards Card", type: "credit_card", plaidAccountId: "row-2", plaidAccount: { id: "row-2", name: "MAPLE REWARDS CARD", mask: "5526", institutionName: "Maple Bank", institutionSlug: "maple" } },
  { id: "d3", name: "Car loan", type: "auto", plaidAccountId: null, plaidAccount: null },
  { id: "d4", name: "Store card", type: "credit_card", plaidAccountId: null, plaidAccount: null },
];
const ITEMS = [
  {
    institutionName: "American Express",
    institutionSlug: "amex",
    accounts: [{ id: "row-1", accountId: "ext-1", name: "PLATINUM CARD®", officialName: null, mask: "4410" }],
  },
  { institutionName: "Maple Bank", institutionSlug: "maple", accounts: [{ id: "row-2", accountId: "ext-2", name: "MAPLE REWARDS CARD", officialName: null, mask: "5526" }] },
];
vi.mock("@workspace/api-client-react", () => ({
  useGetSettings: () => ({ data: state.settings }),
  useListDebts: () => ({ data: DEBTS }),
  useListPlaidItems: () => ({ data: ITEMS }),
}));

import { useCardNames } from "./use-card-names";

describe("useCardNames", () => {
  it("a bank-linked card debt reads its card title; a loan and an unlinked card keep their saved names", () => {
    const { result } = renderHook(() => useCardNames());
    expect(result.current.debtName(DEBTS[0] as never)).toBe("Platinum ••4410");
    expect(result.current.debtName(DEBTS[1] as never)).toBe("Rewards Card ••5526");
    expect(result.current.debtName(DEBTS[2] as never)).toBe("Car loan");
    expect(result.current.debtName(DEBTS[3] as never)).toBe("Store card");
  });

  it("a Budget envelope or a plan line named like a linked card's saved debt name reads the card title", () => {
    const { result } = renderHook(() => useCardNames());
    expect(result.current.savedName("American Express Platinum Card® ••4410")).toBe("Platinum ••4410");
    expect(result.current.savedName("american express platinum card® ••4410")).toBe("Platinum ••4410");
    expect(result.current.savedName("Groceries")).toBe("Groceries");
    expect(result.current.savedName("Car loan")).toBe("Car loan");
  });

  it("a label that IS a linked card's saved name, or whose parts are, reads the card title; a name merely sitting inside another is untouched", () => {
    const { result } = renderHook(() => useCardNames());
    expect(result.current.inLabel("American Express Platinum Card® ••4410")).toBe("Platinum ••4410");
    expect(result.current.inLabel("Avalanche payment → American Express Platinum Card® ••4410")).toBe("Avalanche payment → Platinum ••4410");
    expect(result.current.inLabel("Avalanche payment → American Express Platinum Card® ••4410 + Car loan + Maple Rewards Card")).toBe("Avalanche payment → Platinum ••4410 + Car loan + Rewards Card ••5526");
    expect(result.current.inLabel("Car loan minimum")).toBe("Car loan minimum");
    expect(result.current.inLabel("Rent")).toBe("Rent");
    // the server names every label it builds; a card's saved name inside ANOTHER debt's name is never rewritten
    expect(result.current.inLabel("Maple Rewards Card Visa Upgrade")).toBe("Maple Rewards Card Visa Upgrade");
  });

  it("the household's name from Settings wins on every page", () => {
    state.settings = { preferences: { amexCardNames: { "ext-1": "Travel" } } };
    const { result } = renderHook(() => useCardNames());
    expect(result.current.debtName(DEBTS[0] as never)).toBe("Travel ••4410");
    expect(result.current.savedName("American Express Platinum Card® ••4410")).toBe("Travel ••4410");
    state.settings = { preferences: { amexCardNames: {}, amexCardBrands: {} } };
  });

  it("⭐ a hand-entered payment to a linked card prints the card's name now, and follows a rename; a payment to an unlinked name is left alone", () => {
    const { result } = renderHook(() => useCardNames());
    expect(result.current.inLabel("Payment — American Express Platinum Card® ••4410")).toBe("Payment — Platinum ••4410");
    expect(result.current.inLabel("Payment — American Express Platinum Card® ••4410 (PAID OFF)")).toBe("Payment — Platinum ••4410 (PAID OFF)");
    expect(result.current.inLabel("Payment — Old Card")).toBe("Payment — Old Card");
    state.settings = { preferences: { amexCardNames: { "ext-1": "Travel" } } };
    const renamed = renderHook(() => useCardNames());
    expect(renamed.result.current.inLabel("Payment — American Express Platinum Card® ••4410")).toBe("Payment — Travel ••4410");
    state.settings = { preferences: { amexCardNames: {}, amexCardBrands: {} } };
  });
});
