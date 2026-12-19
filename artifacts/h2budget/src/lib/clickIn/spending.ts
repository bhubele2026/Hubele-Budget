import type { EnvelopeRow } from "@/lib/envelopeOver";
import type { AmexSummaryCard } from "@workspace/api-client-react/features";
import type { DetailsPiece } from "@/components/details/types";
import { fromCents, piece, piecesCents, toCents } from "@/components/details/piecesSource";
import { whole } from "@/ui";

/**
 * ⭐ (click-in 2b) OVER BUDGET. One line's over amount is what it spent less what it planned (`envelopeRow`: over =
 * spent - plan, or all of it when there is no budget): the two pieces. The list of lines over is the card's own
 * `overRows`, one piece each with the amount over.
 */
export function overLineBreakdown(r: Pick<EnvelopeRow, "id" | "plan" | "spent" | "over">): DetailsPiece[] {
  const spentCents = toCents(r.spent);
  const planPart = spentCents - toCents(r.over); // = the plan, or 0 when the line has no budget (all of it is over)
  return [piece(`${r.id}-spent`, "Spent", fromCents(spentCents)), piece(`${r.id}-plan`, "Planned", fromCents(-planPart))];
}

export function overLinesPieces(rows: readonly EnvelopeRow[], nameOf: (n: string) => string): DetailsPiece[] {
  return rows.map((r) => piece(r.id, nameOf(r.name), r.over, `${whole(r.spent)} of ${whole(r.plan)}`));
}

/**
 * ⭐ (click-in 2b) WHAT IS OWED ON THE CARDS, per card (`summary.scope.cards[].owed`). The summary's total is those cards
 * added up when every card has a balance, and the anchor's own figure otherwise; a difference is one "Not on these cards" line.
 */
export function cardsOwedPieces(
  cards: ReadonlyArray<Pick<AmexSummaryCard, "accountId" | "owed" | "name" | "mask">>,
  total: string | null,
  labelOf: (c: Pick<AmexSummaryCard, "name" | "mask">) => string,
): DetailsPiece[] {
  const parts = cards
    .filter((c) => c.owed != null)
    .sort((a, b) => toCents(b.owed!) - toCents(a.owed!))
    .map((c) => piece(c.accountId, labelOf(c), c.owed!));
  if (total != null) {
    const gap = toCents(total) - piecesCents(parts);
    if (gap !== 0) parts.push(piece("other", "Not on these cards", fromCents(gap)));
  }
  return parts;
}
