import { describe, it, expect } from "vitest";
import { buildEntries } from "./entries";
import { cardNamePrefs } from "@/lib/cardName";

// ⭐ (F3, item 16) A card account reads its one short name; a bank account keeps its own.
const ITEMS = [
  {
    id: "item-1", institutionName: "American Express", institutionSlug: "amex", lastSyncedAt: null, lastSyncError: null,
    accounts: [{ id: "row-1", accountId: "ext-1", name: "PLATINUM CARD®", officialName: null, mask: "4410", type: "credit", subtype: "credit card" }],
  },
  {
    id: "item-2", institutionName: "Cedar Hollow Bank", institutionSlug: "bank", lastSyncedAt: null, lastSyncError: null,
    accounts: [{ id: "row-2", accountId: "ext-2", name: "Everyday Checking", officialName: null, mask: "4821", type: "depository", subtype: "checking" }],
  },
] as never;

describe("buildEntries — card names", () => {
  it("with the household's settings, a card is its short name; a checking account is unchanged", () => {
    const [card, bank] = buildEntries(ITEMS, cardNamePrefs({ preferences: {} } as never));
    expect(card!.identity.label).toBe("Platinum");
    expect(card!.identity.shortLabel).toBe("Platinum");
    expect(card!.identity.mask4).toBe("4410");
    expect(bank!.identity.label).toBe("Cedar Hollow Bank Everyday Checking");
  });
  it("the household's own name wins", () => {
    const [card] = buildEntries(ITEMS, cardNamePrefs({ preferences: { amexCardNames: { "ext-1": "Travel" } } } as never));
    expect(card!.identity.label).toBe("Travel");
  });
  it("without settings the entry is as before", () => {
    const [card] = buildEntries(ITEMS);
    expect(card!.identity.label).toBe("American Express PLATINUM CARD®");
  });
});
