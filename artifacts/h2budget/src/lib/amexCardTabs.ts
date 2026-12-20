import type { AmexWeeklyPayoffCard } from "@workspace/api-client-react";
import { cardBrandOverrides, cardLabel, tellApart } from "@/lib/amexBrand";
import { amexCardHref, type SectionTab } from "@/lib/navModel";
import { nameWithMask } from "@/lib/accountIdentity";

/** What the tabs read of a linked Plaid item: external account id → last four. */
export interface MaskSource {
  accounts?: ReadonlyArray<{ accountId: string; mask?: string | null }> | null;
}

/**
 * ⭐ ONE TAB PER AMEX CARD, named the way the card band names it: the name the
 * household gave it (Settings → `amexCardNames`), else its own name's known word (Platinum, Gold, Blue Cash, Delta, Green …), else
 * its own name; then `••last4` from the linked accounts. Pure — it reads data
 * the Amex page already loaded and fetches nothing. No cards yet → no tabs.
 */
export function amexCardTabs(
  cards: readonly Pick<AmexWeeklyPayoffCard, "accountId" | "brand" | "name">[] | undefined | null,
  settings: Parameters<typeof cardBrandOverrides>[0],
  items: readonly MaskSource[] | undefined | null,
): SectionTab[] {
  if (!cards || cards.length === 0) return [];
  const overrides = cardBrandOverrides(settings);
  const names = (settings?.preferences?.amexCardNames as Record<string, string> | undefined) ?? {};
  const masks = new Map<string, string>();
  for (const it of items ?? []) {
    for (const a of it.accounts ?? []) {
      const m = (a.mask ?? "").trim();
      if (a.accountId && m) masks.set(a.accountId, m);
    }
  }
  // The label comes from the card's own name (a Gold card reads Gold, an unknown one its own name); two cards that still
  // read alike are told apart by name, never by last four alone.
  const labelled = cards.map((c) => ({ accountId: c.accountId, name: cardLabel({ accountId: c.accountId, plaidName: c.name, names, brands: overrides }), mask: masks.get(c.accountId) }));
  const distinct = tellApart(labelled);
  return cards.map((c) => {
    const mask = masks.get(c.accountId);
    return {
      name: nameWithMask(distinct.get(c.accountId) ?? c.name, mask),
      href: amexCardHref(c.accountId),
      testId: `amex-card-${c.accountId}`,
    };
  });
}
