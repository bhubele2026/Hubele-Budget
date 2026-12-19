import { useMemo, useSyncExternalStore } from "react";

/**
 * ⭐ A CARD'S CATEGORY READS AS THE CARD DOES (fix pass 3, item 6). A bank-linked card's budget category is named after
 * the debt's saved name ("Harbor Card ••4410"); every page names the card by `debtDisplayName` ("Platinum ••4410").
 * `components/card-name-sync.tsx` (mounted once in the shell) reads the card names the app already holds and puts each
 * `saved name → card title` here; a category list (open or closed) asks `savedCardNameOf` / `useSavedCardName`.
 * A closed picker therefore asks for nothing and needs no provider. Display only: no saved name is rewritten.
 */
let names: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();

const keyOf = (s: string) => s.trim().toLowerCase();
const same = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

export function setSavedCardNames(next: ReadonlyMap<string, string>): void {
  if (same(names, next)) return;
  names = next;
  listeners.forEach((l) => l());
}

/** The category's name as the card is named everywhere else; any other name comes back as it is. */
export function savedCardNameOf(name: string): string {
  return names.get(keyOf(name)) ?? name;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Re-renders the caller when the card names arrive or change. */
export function useSavedCardName(): (name: string) => string {
  const current = useSyncExternalStore(subscribe, () => names);
  return useMemo(() => (name: string) => current.get(keyOf(name)) ?? name, [current]);
}
