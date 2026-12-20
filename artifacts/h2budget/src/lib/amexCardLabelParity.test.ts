// (S5) ONE NAME PER AMEX CARD. The server's GET /amex/summary names a card with
// avalanche-core's `amexCardLabel`; the card band and the card tabs name it with
// this app's `amexBrand.ts` chain. This pins the two equal, so a card never
// reads one name on the summary and another on its tab. Test only: no screen
// changes here.

import { describe, expect, it } from "vitest";
import { AMEX_TIER_LABEL, amexCardLabel, amexEffectiveTier } from "@workspace/avalanche-core";
import { BRAND_LABEL, effectiveBrand, type AmexTier } from "./amexBrand";
import { amexCardTabs } from "./amexCardTabs";

describe("Amex card names — the web chain = the server's", () => {
  it("the tier words are the same", () => {
    expect(BRAND_LABEL).toEqual(AMEX_TIER_LABEL);
  });

  // (New bank) The web names a card from its OWN name (Gold reads Gold; an unknown card reads its own name), and the
  // server's `amexCardLabel` still names by tier until the server side adopts the same rule. So the two are pinned equal
  // where they must already agree (a saved name, a tier chosen by hand to Blue or Platinum, a card whose own name says
  // Platinum or Blue). The cases where they differ on purpose are in `cardLabel.test.ts`, the table the server follows.
  it("the effective tier and the name agree where the rule is the same", () => {
    const overrides: Array<Record<string, AmexTier> | Record<string, never>> = [{}, { a1: "blue" }, { a1: "silver" }];
    const cases: Array<{ serverBrand: string; plaidName: string }> = [
      { serverBrand: "blue", plaidName: "Blue Cash Everyday" },
      { serverBrand: "silver", plaidName: "Platinum Card" },
    ];
    for (const { serverBrand, plaidName } of cases) {
      for (const o of overrides) {
        expect(effectiveBrand("a1", serverBrand, o as Record<string, AmexTier>)).toBe(amexEffectiveTier("a1", serverBrand, o));
        for (const names of [{}, { a1: "Travel card" }]) {
          const settings = { preferences: { amexCardBrands: o, amexCardNames: names } } as never;
          const [tab] = amexCardTabs([{ accountId: "a1", brand: serverBrand as never, name: plaidName }], settings, []);
          expect(tab!.name, `${serverBrand} ${JSON.stringify(o)} ${JSON.stringify(names)}`).toBe(
            amexCardLabel({ accountId: "a1", serverBrand, plaidName, names, brands: o }),
          );
        }
      }
    }
  });
});
