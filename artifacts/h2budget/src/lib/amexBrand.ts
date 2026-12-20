import type { Settings } from "@workspace/api-client-react";
import { amexCardLabel, amexKnownWord } from "@workspace/avalanche-core";

// Amex per-card tier. Brand is normally regex-guessed server-side from the
// card name; the user can override it (Settings preferences.amexCardBrands)
// when Plaid's name doesn't carry the tier word (e.g. two cards reading
// "Platinum"). Display metadata only — never affects financial math.

// Two tiers only: Blue and Platinum (internal key "silver"). The Gold tier is
// retired — any legacy "gold" value normalizes to Platinum below.
export type AmexTier = "blue" | "silver";
export const AMEX_TIERS: AmexTier[] = ["blue", "silver"];

export const BRAND_LABEL: Record<AmexTier, string> = {
  blue: "Blue Cash",
  silver: "Platinum",
};

/** The --card-* identity token for a tier. */
export function brandColor(tier: string): string {
  return `hsl(var(--card-${tier}))`;
}

/** The user-assigned tier overrides, keyed by external Plaid account_id. */
export function cardBrandOverrides(
  settings: Settings | undefined | null,
): Record<string, AmexTier> {
  const raw = settings?.preferences?.amexCardBrands;
  return (raw as Record<string, AmexTier> | undefined) ?? {};
}

/** Effective tier: a user override wins over the server's regex guess. */
export function effectiveBrand(
  accountId: string,
  serverBrand: string,
  overrides: Record<string, AmexTier>,
): AmexTier {
  const o = overrides[accountId];
  if (o === "blue") return "blue";
  if (o === "silver" || o === "gold") return "silver"; // legacy Gold → Platinum
  // Server guess: only Blue stays Blue; everything else (incl. legacy Gold) is Platinum.
  return serverBrand === "blue" ? "blue" : "silver";
}

// ── ⭐ A card's name and accent when there are more than two cards (new-bank change) ────────────────────────────────
// The name comes from the account's OWN name by ONE rule, avalanche-core `amexCardLabel` (the server names cards with it
// too): household name, else the tier set by hand, else the known word in the account's name (Platinum, Gold, Blue Cash,
// Delta, Green …), else the account's own name; never "Platinum" by default. This file adds the accent and the
// told-apart rule on top; the rule table is `cardLabel.test.ts`.

/** The accent tokens a card can take (`--card-<key>` in index.css, light and dark). blue and silver are the original two. */
export type CardAccentKey = "blue" | "silver" | "gold" | "delta" | "green" | "extra";

const WORD_KEY: Record<string, CardAccentKey> = { "Blue Cash": "blue", Platinum: "silver", Gold: "gold", Delta: "delta", Green: "green", Hilton: "extra", Bonvoy: "extra" };

/** The card's name (the core rule), for a card carrying its own account name. */
export function cardLabel(input: {
  accountId: string;
  plaidName: string | null | undefined;
  serverBrand?: string | null;
  names?: Readonly<Record<string, string>> | null;
  brands?: Readonly<Record<string, string>> | null;
}): string {
  return amexCardLabel({ accountId: input.accountId, serverBrand: input.serverBrand, plaidName: input.plaidName, names: input.names, brands: input.brands });
}

/**
 * The accent a card takes. The two original cards keep theirs: a chosen tier, then the server's blue/silver reading when
 * the name carries no other word. A card whose name says Gold, Delta or Green takes its own token; any other word takes
 * `extra`. Keyed by the card's own name, so it never depends on the order of the list.
 */
export function cardAccentKey(input: {
  accountId: string;
  plaidName: string | null | undefined;
  serverBrand?: string | null;
  brands?: Readonly<Record<string, string>> | null;
}): CardAccentKey {
  const o = input.brands?.[input.accountId];
  if (o === "blue") return "blue";
  if (o === "silver" || o === "gold") return "silver";
  const w = amexKnownWord(input.plaidName);
  if (w) return WORD_KEY[w] ?? "extra";
  return input.serverBrand === "blue" ? "blue" : "silver";
}

/**
 * Tell cards apart by NAME, never by last four: two cards that still read the same (same label, same mask) get " 2", " 3"
 * in the order given, so every place that names a card can show them as different. Different labels pass through.
 */
export function tellApart<T extends { accountId: string; name: string; mask?: string | null }>(cards: readonly T[]): Map<string, string> {
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const c of cards) {
    const k = `${c.name.toLowerCase()}|${c.mask ?? ""}`;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    out.set(c.accountId, n === 1 ? c.name : `${c.name} ${n}`);
  }
  return out;
}


/**
 * A card's name, from its own account name: the household's name, else the tier the owner set, else the word its
 * own name carries (Platinum, Gold, Blue Cash, Delta, Green, …), else the account's own name. Never "Platinum" by
 * default. The same function the server names it with (avalanche-core `amexCardLabel`).
 */
export function cardLabelOf(
  c: { accountId: string; brand?: string | null; name?: string | null },
  names: Readonly<Record<string, string>> | null | undefined,
  overrides: Readonly<Record<string, string>> | null | undefined,
): string {
  return amexCardLabel({ accountId: c.accountId, serverBrand: c.brand, plaidName: c.name, names, brands: overrides });
}
