import { tellApart } from "@/lib/amexBrand";

/**
 * The Cards page when there are more than two cards. Pure, display only; nothing here is a figure.
 *  - the "everything" chip reads "Both" for two cards and "All" for any other number (one card has no such chip);
 *  - every card is named by its NAME on the chips, the owed rows, the pop-up and the table: two cards that share a
 *    last four are told apart by name, never by last four alone, and two that read exactly alike get " 2".
 */
export const allChipLabel = (cardCount: number): string => (cardCount === 2 ? "Both" : "All");

export interface NamedCard {
  accountId: string;
  name: string;
  mask?: string | null;
}

/** account id → the name every place that names the card uses. */
export function distinctCardNames(cards: readonly NamedCard[]): Map<string, string> {
  return tellApart(cards);
}

/** The filter chips: the everything chip, then one per card, in the order given. */
export function cardChipOptions(cards: readonly NamedCard[]): Array<{ value: string; label: string }> {
  const names = distinctCardNames(cards);
  return [{ value: "all", label: allChipLabel(cards.length) }, ...cards.map((c) => ({ value: c.accountId, label: names.get(c.accountId) ?? c.name }))];
}
