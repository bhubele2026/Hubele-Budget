import type { Settings } from "@workspace/api-client-react";
import { cardProductName, cardShortName as coreShortName, cardTitle as coreTitle, NO_CARD_PREFS, type CardNamePrefs, type CardRef } from "@workspace/avalanche-core";
import { cardBrandOverrides } from "@/lib/amexBrand";

/**
 * ⭐ ONE SHORT NAME PER CARD, on every page ("Platinum ••4410", "Blue Cash ••7731"). The rule lives in ONE place,
 * `@workspace/avalanche-core` `cardName.ts` (fix pass 3, item 6), so the Watch's findings on the server say the same
 * words the pages do. This file only reads the household's settings into the rule's `prefs` and re-exports it.
 * Pure, display only: the saved debt name and the saved category name are never rewritten, and no figure passes through.
 */
export type { CardNamePrefs, CardRef };
export { NO_CARD_PREFS };

export function cardNamePrefs(settings: Settings | undefined | null): CardNamePrefs {
  const names = settings?.preferences?.amexCardNames as Record<string, string> | undefined;
  return { names: names ?? {}, brands: cardBrandOverrides(settings) };
}

/** The bank's product name without the issuer and marks, in normal case: "American Express PLATINUM CARD®" → "Platinum Card". */
export const productName = cardProductName;
export const cardShortName = coreShortName;
export const cardTitle = coreTitle;
