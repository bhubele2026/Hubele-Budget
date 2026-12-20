import { amexTierWord } from "./amexCard";

// ⭐ (Fix pass 3, item 6) THE ONE FUNCTION THAT NAMES A CARD, for every list, picker and sentence on the web AND for the
// Watch's findings and texts on the server. Pure, display only: the saved debt name and the saved category name are
// never rewritten, and no figure passes through here. "Platinum ••4410", "Blue Cash ••7731".
//
// The chain:
//   1. the name the household gave the card (Settings → `preferences.amexCardNames`, keyed by Plaid's account_id);
//   2. else, for an Amex card, its tier word (the owner's tier override, else the card name's guess);
//   3. else the bank's product name, without the issuer and without marks like ®, in normal case.
// Always followed by the one mask, so two cards that read alike stay apart.

export interface CardNamePrefs {
  /** Household names, keyed by external Plaid account_id. */
  names: Readonly<Record<string, string>>;
  /** Tier overrides, keyed by external Plaid account_id. */
  brands: Readonly<Record<string, string>>;
}

export const NO_CARD_PREFS: CardNamePrefs = { names: {}, brands: {} };

/** What names a card: a linked account's own fields (`accountId` is Plaid's external id, the Settings key). */
export interface CardRef {
  accountId?: string | null;
  name?: string | null;
  officialName?: string | null;
  institutionName?: string | null;
  institutionSlug?: string | null;
  mask?: string | null;
}

/** A linked account that is a credit card: Plaid type credit, or a subtype that says credit card (the web's rule, `accountIdentity.ts`). */
export function isCardAccount(a: { type?: string | null; subtype?: string | null }): boolean {
  return (a.type ?? "").trim().toLowerCase() === "credit" || (a.subtype ?? "").trim().toLowerCase().includes("credit card");
}

/** "••4410": two bullets and the last four digits; "" when there are no digits. */
export function mask(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "").slice(-4);
  return digits ? `••${digits}` : "";
}

/** "Platinum ••4410": a name followed by its mask (just the name when there is no mask). */
export function nameWithMask(name: string, raw: string | null | undefined): string {
  const m = mask(raw);
  return m ? `${name} ${m}` : name;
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
    // The tier word the owner set, else the known word the card's own name carries; a card with neither is named
    // by its own product name, never "Platinum" by default.
    const word = amexTierWord(c.accountId ?? "", `${c.name ?? ""} ${c.officialName ?? ""}`, prefs.brands);
    if (word) return word;
  }
  return productName(c);
}

/** "Platinum ••4410": the one way a card is named on a page. */
export function cardTitle(c: CardRef, prefs: CardNamePrefs = NO_CARD_PREFS): string {
  return nameWithMask(cardShortName(c, prefs), c.mask);
}

/** What a debt row carries that names it. */
export interface DebtNameInput {
  name: string;
  type?: string | null;
  plaidAccountId?: string | null;
  plaidAccount?: { name?: string | null; institutionName?: string | null; institutionSlug?: string | null; mask?: string | null } | null;
}

/**
 * ⭐ THE ONE NAME OF A DEBT. A bank-linked credit card is its card title ("Platinum ••4410"); every other debt, and a
 * card whose linked account is not in `accountsByRow`, keeps its saved name. `accountsByRow` is keyed by the linked
 * account row's id (`debt.plaidAccountId`).
 */
export function debtDisplayName(d: DebtNameInput, accountsByRow: ReadonlyMap<string, CardRef>, prefs: CardNamePrefs = NO_CARD_PREFS): string {
  if (d.type !== "credit_card" || !d.plaidAccountId) return d.name;
  const ref =
    accountsByRow.get(d.plaidAccountId) ??
    (d.plaidAccount
      ? { name: d.plaidAccount.name, institutionName: d.plaidAccount.institutionName, institutionSlug: d.plaidAccount.institutionSlug, mask: d.plaidAccount.mask }
      : null);
  return ref ? cardTitle(ref, prefs) : d.name;
}
