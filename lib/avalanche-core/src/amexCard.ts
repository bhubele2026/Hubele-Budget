// (S5) AN AMEX CARD'S NAME, as every surface prints it. Pure, display only:
// it never touches a figure.
//
// The chain is the one the Amex card band and the W1 card tabs already use
// (`artifacts/h2budget/src/lib/amexBrand.ts` + `amexCardTabs.ts`):
//   1. the name the household gave the card (`preferences.amexCardNames[id]`);
//   2. else its tier word — the owner's tier override
//      (`preferences.amexCardBrands[id]`; a legacy "gold" reads Platinum), else
//      the server's guess from the card's name (`classifyAmexBrand`);
//   3. else Plaid's name.
// The server's `GET /amex/summary` names cards with it; the web's copy is
// pinned equal by `artifacts/h2budget/src/lib/amexCardLabelParity.test.ts`.

export type AmexTier = "blue" | "silver";

/** The tier words. "silver" is the Platinum tier (Gold is retired and reads Platinum). */
export const AMEX_TIER_LABEL: Readonly<Record<AmexTier, string>> = {
  blue: "Blue Cash",
  silver: "Platinum",
};

/** The tier a card shows: the owner's override wins over the server's guess. */
export function amexEffectiveTier(
  accountId: string,
  serverBrand: string | null | undefined,
  overrides: Readonly<Record<string, string>> | null | undefined,
): AmexTier {
  const o = overrides?.[accountId];
  if (o === "blue") return "blue";
  if (o === "silver" || o === "gold") return "silver";
  return serverBrand === "blue" ? "blue" : "silver";
}

/**
 * The words an Amex card's own name can carry, most specific first ("Delta SkyMiles Gold" is a Delta card).
 * A card whose name has none of them is named by its own account name, never by a default tier word.
 */
const KNOWN_CARD_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/delta/i, "Delta"],
  [/hilton/i, "Hilton"],
  [/bonvoy/i, "Bonvoy"],
  [/blue/i, "Blue Cash"],
  [/platinum/i, "Platinum"],
  [/green/i, "Green"],
  [/gold/i, "Gold"],
];

/** The known word an account name reads as ("Blue Cash", "Platinum", "Gold", "Delta", "Green", …), or null. */
export function amexKnownWord(name: string | null | undefined): string | null {
  const s = name ?? "";
  for (const [re, word] of KNOWN_CARD_WORDS) if (re.test(s)) return word;
  return null;
}

/** An account name as the bank wrote it, without marks like ® and runs of spaces. */
export function amexOwnName(name: string | null | undefined): string {
  return (name ?? "").replace(/[®™©℠]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * The tier word for a card whose OWNER set its tier (Settings), else the known word its own name carries, else
 * null. A card with neither is shown under its own account name by the caller.
 */
export function amexTierWord(
  accountId: string,
  plaidName: string | null | undefined,
  overrides: Readonly<Record<string, string>> | null | undefined,
): string | null {
  const o = overrides?.[accountId];
  if (o === "blue") return AMEX_TIER_LABEL.blue;
  if (o === "silver" || o === "gold") return AMEX_TIER_LABEL.silver;
  return amexKnownWord(plaidName);
}

/** ⭐ The card's name: the household's, else its tier word (the owner's, else the one its own name carries), else its own account name. */
export function amexCardLabel(input: {
  accountId: string;
  serverBrand: string | null | undefined;
  plaidName: string | null | undefined;
  names?: Readonly<Record<string, string>> | null;
  brands?: Readonly<Record<string, string>> | null;
}): string {
  const own = input.names?.[input.accountId];
  if (typeof own === "string" && own) return own;
  return amexTierWord(input.accountId, input.plaidName, input.brands) || amexOwnName(input.plaidName) || "American Express";
}
