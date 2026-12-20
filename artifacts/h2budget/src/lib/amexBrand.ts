import type { Settings } from "@workspace/api-client-react";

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
// The tier above only knows blue vs not-blue, so a Gold card read "Platinum". The label now comes from the account's OWN
// name: a known word reads as itself; an unknown card shows its own name; "Platinum" is never the default.
// The server's `amexCardLabel` (avalanche-core `amexCard.ts`) must apply the same rule: `cardLabel.test.ts` is its table.

/** The words a card name may carry, most specific first ("Delta SkyMiles Gold" is a Delta card). `key` is the accent token. */
export const CARD_WORDS: ReadonlyArray<{ re: RegExp; word: string; key: CardAccentKey }> = [
  { re: /\bdelta\b/i, word: "Delta", key: "delta" },
  { re: /\bhilton\b/i, word: "Hilton", key: "extra" },
  { re: /\b(bonvoy|marriott)\b/i, word: "Bonvoy", key: "extra" },
  { re: /\bblue\b/i, word: "Blue Cash", key: "blue" },
  { re: /\bplatinum\b/i, word: "Platinum", key: "silver" },
  { re: /\bgold\b/i, word: "Gold", key: "gold" },
  { re: /\bgreen\b/i, word: "Green", key: "green" },
];

/** The accent tokens a card can take (`--card-<key>` in index.css, light and dark). blue and silver are the original two. */
export type CardAccentKey = "blue" | "silver" | "gold" | "delta" | "green" | "extra";

const MARKS = /[®™©℠]/g;

/** The name a card carries on its own: marks gone, spaces collapsed, ALL CAPS in normal case. Never empty. */
export function ownCardName(plaidName: string | null | undefined): string {
  const raw = (plaidName ?? "").replace(MARKS, "").replace(/\s+/g, " ").trim();
  if (!raw) return "Card";
  return /[a-z]/.test(raw) ? raw : raw.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** The known word in a card's own name, or null. */
export function cardWordOf(plaidName: string | null | undefined): { word: string; key: CardAccentKey } | null {
  const hit = CARD_WORDS.find((w) => w.re.test(plaidName ?? ""));
  return hit ? { word: hit.word, key: hit.key } : null;
}

const OVERRIDE_WORD: Record<string, { word: string; key: CardAccentKey }> = {
  blue: { word: "Blue Cash", key: "blue" },
  silver: { word: "Platinum", key: "silver" },
  gold: { word: "Gold", key: "gold" },
};

/**
 * ⭐ THE CARD'S NAME: the household's own name for it, else the tier it chose by hand (Settings), else the known word in
 * the account's own name, else the account's own name. Never "Platinum" unless the card says it (or was set to it).
 */
export function cardLabel(input: {
  accountId: string;
  plaidName: string | null | undefined;
  names?: Readonly<Record<string, string>> | null;
  brands?: Readonly<Record<string, string>> | null;
}): string {
  const own = input.names?.[input.accountId];
  if (typeof own === "string" && own.trim()) return own.trim();
  const chosen = OVERRIDE_WORD[input.brands?.[input.accountId] ?? ""];
  if (chosen) return chosen.word;
  return cardWordOf(input.plaidName)?.word ?? ownCardName(input.plaidName);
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
  const chosen = OVERRIDE_WORD[input.brands?.[input.accountId] ?? ""];
  if (chosen) return chosen.key;
  const w = cardWordOf(input.plaidName);
  if (w) return w.key;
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
