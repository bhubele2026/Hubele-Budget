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
  /** A label that CONTAINS a bank-linked card debt's saved name ("… minimum", "Avalanche → …"), with that name as the card title. */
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
    // Longest saved name first, so a name that sits inside another never wins.
    const saved = (debts ?? [])
      .filter(isCardDebt)
      .map((d) => ({ from: d.name.trim(), to: debtName(d) }))
      .filter((x) => x.from.length > 0 && x.from !== x.to)
      .sort((a, b) => b.from.length - a.from.length);
    // EVERY saved card name in the label becomes its card title ("Avalanche → A + B + C"), longest name first; a name that
    // sits inside another never wins, and a title is never searched again.
    const inLabel = (label: string): string => {
      const titles: string[] = [];
      let out = label;
      for (const { from, to } of saved) {
        out = out.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), () => `\u0000${titles.push(to) - 1}\u0000`);
      }
      return out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => titles[Number(i)]!);
    };
    return { prefs, debtName, savedNames: bySaved, savedName: (name) => bySaved.get(name.trim().toLowerCase()) ?? name, inLabel };
  }, [settings, items, debts]);
}
