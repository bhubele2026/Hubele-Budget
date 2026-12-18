import type { Settings } from "@workspace/api-client-react";
import { nameWithMask } from "@/lib/accountIdentity";
import { BRAND_LABEL, cardBrandOverrides, effectiveBrand, type AmexTier } from "@/lib/amexBrand";

/**
 * ⭐ ONE SHORT NAME PER CARD, on every page ("Platinum ••4410", "Blue Cash ••7731"). Pure, display only: the saved
 * debt name and the saved category name are never rewritten, and no figure passes through here.
 *
 * The chain (the one the Cards page, Overview and the card tabs already use):
 *   1. the name the household gave the card (Settings → `preferences.amexCardNames`, keyed by Plaid's account_id);
 *   2. else, for an Amex card, its tier word (`BRAND_LABEL`: the owner's tier override, else the card name's guess);
 *   3. else the bank's product name, without the issuer and without marks like ®, in normal case.
 * Always followed by the one mask (`mask()`), so two cards that read alike stay apart.
 */
export interface CardNamePrefs {
  /** Household names, keyed by external Plaid account_id. */
  names: Readonly<Record<string, string>>;
  /** Tier overrides, keyed by external Plaid account_id. */
  brands: Record<string, AmexTier>;
}

export const NO_CARD_PREFS: CardNamePrefs = { names: {}, brands: {} };

export function cardNamePrefs(settings: Settings | undefined | null): CardNamePrefs {
  const names = settings?.preferences?.amexCardNames as Record<string, string> | undefined;
  return { names: names ?? {}, brands: cardBrandOverrides(settings) };
}

/** What names a card: a linked account's own fields (`accountId` is Plaid's external id, the Settings key). */
export interface CardRef {
  accountId?: string | null;
  name?: string | null;
  officialName?: string | null;
  institutionName?: string | null;
  institutionSlug?: string | null;
  mask?: string | null;
}

const MARKS = /[®™©℠]/g;

function isAmex(c: CardRef): boolean {
  const hay = `${c.institutionSlug ?? ""} ${c.institutionName ?? ""}`.toLowerCase();
  return hay.includes("amex") || hay.includes("american express") || hay.includes("american_express");
}

const startsWithWord = (s: string, prefix: string) =>
  prefix.length > 0 && s.toLowerCase().startsWith(prefix.toLowerCase()) && (s.length === prefix.length || /\W/.test(s.charAt(prefix.length)));

function titleCase(s: string): string {
  return /[a-z]/.test(s) ? s : s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** The bank's product name without the issuer and marks, in normal case: "American Express PLATINUM CARD®" → "Platinum Card". */
export function productName(c: CardRef): string {
  const raw = (c.name || c.officialName || "").replace(MARKS, "").replace(/\s+/g, " ").trim();
  let out = raw;
  const strip = (prefix: string) => {
    const rest = out.slice(prefix.length).replace(/^[\s\-–—·:]+/, "");
    if (rest) out = rest;
  };
  const inst = (c.institutionName ?? "").replace(MARKS, "").trim();
  if (startsWithWord(out, inst)) strip(inst);
  else {
    const first = inst.split(/\s+/)[0] ?? "";
    if (first.length >= 3 && startsWithWord(out, first)) strip(first);
  }
  if (startsWithWord(out, "American Express")) strip("American Express");
  else if (startsWithWord(out, "Amex")) strip("Amex");
  return titleCase(out) || (inst ? titleCase(inst) : "Card");
}

/** "Platinum", "Blue Cash", or the household's own word: no mask. */
export function cardShortName(c: CardRef, prefs: CardNamePrefs = NO_CARD_PREFS): string {
  const own = c.accountId ? prefs.names[c.accountId]?.trim() : "";
  if (own) return own;
  if (isAmex(c)) {
    const guess = /blue/i.test(`${c.name ?? ""} ${c.mask ?? ""}`) ? "blue" : "silver";
    return BRAND_LABEL[effectiveBrand(c.accountId ?? "", guess, prefs.brands)];
  }
  return productName(c);
}

/** "Platinum ••4410": the one way a card is named on a page. */
export function cardTitle(c: CardRef, prefs: CardNamePrefs = NO_CARD_PREFS): string {
  return nameWithMask(cardShortName(c, prefs), c.mask);
}
