import { describe, it, expect } from "vitest";
import { amexCardLabel } from "@workspace/avalanche-core";
import { amexCardTabs } from "./amexCardTabs";
import { cardNamePrefs, cardShortName, cardTitle, productName } from "./cardName";

// ⭐ (F3, item 16) ONE SHORT NAME PER CARD: the household's name, else the Amex tier word, else the bank's product
// name without the issuer and marks; always then the one mask.
const AMEX = { accountId: "a1", name: "PLATINUM CARD®", institutionName: "American Express", institutionSlug: "amex", mask: "4410" };
const BLUE = { accountId: "a2", name: "Blue Cash Everyday®", institutionName: "American Express", institutionSlug: "amex", mask: "7731" };
const OTHER = { accountId: "c1", name: "MAPLE REWARDS CARD", institutionName: "Maple Bank", institutionSlug: "maple", mask: "5526" };

describe("cardShortName / cardTitle", () => {
  it("an Amex card reads its tier word and mask: 'Platinum ••4410', 'Blue Cash ••7731'", () => {
    expect(cardTitle(AMEX)).toBe("Platinum ••4410");
    expect(cardTitle(BLUE)).toBe("Blue Cash ••7731");
  });

  it("the household's own name (Settings) comes first, and the tier override second", () => {
    const own = cardNamePrefs({ preferences: { amexCardNames: { a1: "Travel" }, amexCardBrands: { a2: "silver" } } } as never);
    expect(cardTitle(AMEX, own)).toBe("Travel ••4410");
    expect(cardTitle(BLUE, own)).toBe("Platinum ••7731");
  });

  it("another bank's card reads its product name, no issuer, no marks, in normal case", () => {
    expect(cardTitle(OTHER)).toBe("Rewards Card ••5526");
    expect(productName({ name: "American Express PLATINUM CARD®", institutionName: "" })).toBe("Platinum Card");
    expect(productName({ name: "Chase Sapphire Preferred®", institutionName: "Chase" })).toBe("Sapphire Preferred");
    expect(productName({ name: "Freedom", institutionName: "Chase" })).toBe("Freedom");
    expect(productName({ name: null, institutionName: null })).toBe("Card");
  });

  it("no mask, no trailing space", () => {
    expect(cardTitle({ ...AMEX, mask: null })).toBe("Platinum");
    expect(cardShortName({ ...AMEX, mask: "" })).toBe("Platinum");
  });

  it("the same Amex card reads the same on the Cards tab, the server's summary name and the helper", () => {
    for (const names of [{}, { a1: "Travel" }]) {
      for (const brands of [{}, { a1: "blue" }]) {
        const settings = { preferences: { amexCardNames: names, amexCardBrands: brands } } as never;
        const [tab] = amexCardTabs([{ accountId: "a1", brand: "silver", name: AMEX.name }], settings, [{ accounts: [{ accountId: "a1", mask: "4410" }] }]);
        const server = amexCardLabel({ accountId: "a1", serverBrand: "silver", plaidName: AMEX.name, names, brands });
        const prefs = cardNamePrefs(settings);
        expect(tab!.name).toBe(`${server} ••4410`);
        expect(cardTitle(AMEX, prefs)).toBe(tab!.name);
      }
    }
  });
});
