import { useMemo } from "react";
import { useGetSettings, useListDebts, useListPlaidItems, type Debt } from "@workspace/api-client-react";
import { debtDisplayName } from "@workspace/avalanche-core";
import { cardNamePrefs, type CardNamePrefs, type CardRef } from "@/lib/cardName";

/**
 * ⭐ THE CARD'S ONE NAME, for the pages that print a saved debt or envelope name. Reads the settings and the linked
 * accounts the app already holds (both are app-wide cached queries: nothing new is fetched). Display only: a debt that
 * is not a bank-linked card, an envelope that is not a card's, and anything not yet loaded keep their saved name.
 */
export interface CardNamer {
  prefs: CardNamePrefs;
  /** The debt's card title ("Platinum ••4410") when it is a bank-linked card; else its saved name. */
  debtName: (debt: Pick<Debt, "name" | "type" | "plaidAccountId" | "plaidAccount">) => string;
  /** Every bank-linked card debt's saved name (lower case) → its card title: what `savedName` reads. */
  savedNames: ReadonlyMap<string, string>;
  /** An envelope or saved name that is a bank-linked card debt's saved name, as the card title; else the name itself. */
  savedName: (name: string) => string;
  /** A label that is a bank-linked card debt's saved name, or whose parts (split on " + ", " → ", " · ") each are one, with the card title. The server names every label it builds; this catches only an exact part. */
  inLabel: (label: string) => string;
}

export function useCardNames(): CardNamer {
  const { data: settings } = useGetSettings();
  const { data: debts } = useListDebts();
  const { data: items } = useListPlaidItems();
  return useMemo(() => {
    const prefs = cardNamePrefs(settings);
    const byRow = new Map<string, CardRef>();
    for (const it of items ?? []) {
      for (const a of it.accounts ?? []) {
        byRow.set(a.id, {
          accountId: a.accountId,
          name: a.name,
          officialName: a.officialName,
          institutionName: it.institutionName,
          institutionSlug: it.institutionSlug,
          mask: a.mask,
        });
      }
    }
    const isCardDebt = (d: Pick<Debt, "type" | "plaidAccountId">) => d.type === "credit_card" && !!d.plaidAccountId;
    // The one rule (`debtDisplayName`, shared with the server's Watch sentences).
    const debtName: CardNamer["debtName"] = (d) => debtDisplayName(d, byRow, prefs);
    const bySaved = new Map<string, string>();
    for (const d of debts ?? []) {
      if (isCardDebt(d)) bySaved.set(d.name.trim().toLowerCase(), debtName(d));
    }
    // The server names a card with `debtDisplayName` in every label it builds (the forecast's minimums and avalanche
    // payment, Bills, the Watch), so a label arrives named. What is left here is a label that IS a saved card name, or
    // whose parts ("A + B", "A → B", "A · B") each are one: those exact parts are renamed. A saved name that merely sits
    // inside another name is never touched.
    // A hand-entered payment ("Payment — <saved card name>", with " (PAID OFF)" when it closed the card) is a payment to that
    // card: it prints the card's title. The server names these rows through their debt link; this catches the words that
    // reach a screen without one (a forecast label, a bank-row sentence).
    const named = (part: string): string => {
      const hit = bySaved.get(part.trim().toLowerCase());
      if (hit) return hit;
      const m = /^(\s*Payment — )(.+?)( \(PAID OFF\))?(\s*)$/.exec(part);
      const card = m ? bySaved.get(m[2]!.trim().toLowerCase()) : undefined;
      return m && card ? `${m[1]}${card}${m[3] ?? ""}${m[4]}` : part;
    };
    const inLabel = (label: string): string => label.split(/(\s\+\s|\s→\s|\s·\s)/).map(named).join("");
    return { prefs, debtName, savedNames: bySaved, savedName: (name) => bySaved.get(name.trim().toLowerCase()) ?? name, inLabel };
  }, [settings, items, debts]);
}
