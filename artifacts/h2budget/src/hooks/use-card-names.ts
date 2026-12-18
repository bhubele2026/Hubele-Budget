import { useMemo } from "react";
import { useGetSettings, useListDebts, useListPlaidItems, type Debt } from "@workspace/api-client-react";
import { cardNamePrefs, cardTitle, type CardNamePrefs, type CardRef } from "@/lib/cardName";

/**
 * ⭐ THE CARD'S ONE NAME, for the pages that print a saved debt or envelope name. Reads the settings and the linked
 * accounts the app already holds (both are app-wide cached queries: nothing new is fetched). Display only: a debt that
 * is not a bank-linked card, an envelope that is not a card's, and anything not yet loaded keep their saved name.
 */
export interface CardNamer {
  prefs: CardNamePrefs;
  /** The debt's card title ("Platinum ••4410") when it is a bank-linked card; else its saved name. */
  debtName: (debt: Pick<Debt, "name" | "type" | "plaidAccountId" | "plaidAccount">) => string;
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
    const debtName: CardNamer["debtName"] = (d) => {
      if (!isCardDebt(d) || !d.plaidAccountId) return d.name;
      const ref =
        byRow.get(d.plaidAccountId) ??
        (d.plaidAccount
          ? { name: d.plaidAccount.name, institutionName: d.plaidAccount.institutionName, institutionSlug: d.plaidAccount.institutionSlug, mask: d.plaidAccount.mask }
          : null);
      return ref ? cardTitle(ref, prefs) : d.name;
    };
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
    const inLabel = (label: string): string => {
      for (const { from, to } of saved) {
        const at = label.toLowerCase().indexOf(from.toLowerCase());
        if (at >= 0) return label.slice(0, at) + to + label.slice(at + from.length);
      }
      return label;
    };
    return { prefs, debtName, savedName: (name) => bySaved.get(name.trim().toLowerCase()) ?? name, inLabel };
  }, [settings, items, debts]);
}
