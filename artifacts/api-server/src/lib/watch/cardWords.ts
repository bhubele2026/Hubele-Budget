import { accountMask, cardProductName, cardShortName, cardTitle, isCardAccount, type CardNamePrefs, type CardRef } from "@workspace/avalanche-core";

// A stored Watch sentence keeps the words it was written with. This respells the card names in it, at read time only,
// so an old line says "Everyday ••6641" like every page does. Pure, display only: no figure passes through, and the
// stored row is never rewritten.

/** A linked account as this needs it: the fields that name a card, plus the saved name of the debt linked to it (if any). */
export interface CardWordAccount extends CardRef {
  type?: string | null;
  subtype?: string | null;
  debtName?: string | null;
}

export type CardRespeller = (text: string) => string;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Builds the respeller for a household's linked accounts. For each credit card with four digits, an old label followed by
 * one space, a mask glyph pair ("··" or "••") and the card's own digits becomes the card's current title. A label that
 * two cards with the same digits both claim is ambiguous and is left alone. Text with no match comes back unchanged.
 */
export function buildCardRespeller(accounts: readonly CardWordAccount[], prefs?: CardNamePrefs): CardRespeller {
  // key "label\0digits" -> the one title it stands for, or null when two different cards claim it
  const table = new Map<string, string | null>();
  const owner = new Map<string, number>();
  accounts.forEach((a, idx) => {
    if (!isCardAccount(a)) return;
    const digits = accountMask(a.mask).slice(2);
    if (!/^\d{4}$/.test(digits)) return;
    const title = cardTitle(a, prefs);
    const labels = new Set(
      [a.name, a.officialName, a.institutionName, cardProductName(a), a.debtName, cardShortName(a, prefs)]
        .map((s) => (s ?? "").trim())
        .filter((s) => s.length > 0),
    );
    for (const label of labels) {
      const key = `${label}\u0000${digits}`;
      if (!table.has(key)) {
        table.set(key, title);
        owner.set(key, idx);
      } else if (owner.get(key) !== idx) table.set(key, null);
    }
  });
  const labels = [...new Set([...table.keys()].map((k) => k.split("\u0000")[0]!))].sort((x, y) => y.length - x.length || (x < y ? -1 : 1));
  if (labels.length === 0) return (text) => text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${labels.map(escapeRe).join("|")}) (?:\u00B7\u00B7|\u2022\u2022)(\\d{4})(?!\\d)`, "gu");
  return (text) =>
    text.replace(re, (whole: string, label: string, digits: string) => table.get(`${label}\u0000${digits}`) ?? whole);
}
