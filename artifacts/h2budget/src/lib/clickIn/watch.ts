import type { DetailsPiece } from "@/components/details/types";
import { piece, piecesCents, toCents } from "@/components/details/piecesSource";
import { whole } from "@/ui";

/**
 * ⭐ (click-in 2b) A RECORD DAY'S "SPENT THIS WEEK", as the lines it was stored from. The nightly record keeps each weekly
 * line's spend (`weeklyLines`) and `weeklySpent` is exactly their sum (`metricsSnapshot`), so the pieces are the stored lines,
 * one each. Null when the stored lines do not add up to the figure to the cent (an older row): the cell then stays plain
 * rather than open a list that disagrees with it.
 */
export function recordSpentPieces(
  lines: ReadonlyArray<{ categoryId: string; name: string; spent: number; amount: number }> | null | undefined,
  figure: number | null | undefined,
): DetailsPiece[] | null {
  if (!lines || lines.length === 0 || figure == null) return null;
  const parts = [...lines]
    .sort((a, b) => toCents(b.spent) - toCents(a.spent) || a.name.localeCompare(b.name))
    .map((l) => piece(l.categoryId, l.name, l.spent, `of ${whole(l.amount)}`));
  return piecesCents(parts) === toCents(figure) ? parts : null;
}
