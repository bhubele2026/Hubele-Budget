import type { DetailsAnswer, DetailsPiece, RowsSource } from "./types";

/** Dollars (number or "12.30") to whole cents. */
export const toCents = (v: number | string): number => Math.round(Number(v) * 100);
/** Whole cents to a two-decimal dollar string. */
export const fromCents = (c: number): string => (c / 100).toFixed(2);

/** One piece from dollars: the amount is kept to the cent. */
export const piece = (key: string, label: string, dollars: number | string, sub?: string | null): DetailsPiece => ({
  key,
  label,
  sub: sub ?? null,
  value: fromCents(toCents(dollars)),
});

/** The sum of a list of pieces, in whole cents: the figure the pop-up's footer shows. */
export const piecesCents = (pieces: ReadonlyArray<DetailsPiece>): number => pieces.reduce((s, p) => s + toCents(p.value ?? 0), 0);

/**
 * ⭐ (click-in 2b) A figure that is a BALANCE or a PLAN number (not a sum of transactions) opens the pieces that add up to
 * it. The page already holds the figure's data, so the answer is handed to the pop-up whole (`initialData`): it opens
 * full, with no loading frame, and the query key carries the pieces themselves, so a changed figure is a new answer.
 * The footer's total is the sum of the pieces, to the cent; the tests prove it equals the figure the owning function gave.
 */
export function piecesSource(input: {
  id: string;
  title: string;
  /** What one piece is called beside the count ("debt" → "3 debts"). */
  noun: { one: string; many: string };
  empty: string;
  pieces: ReadonlyArray<DetailsPiece>;
  labelHead?: string;
  subHead?: string;
  amountHead?: string;
  note?: string | null;
  /** "count": the header's big figure is the number of pieces (for pieces that carry no dollars). */
  figure?: "money" | "count";
}): RowsSource {
  const total = fromCents(piecesCents(input.pieces));
  const answer: DetailsAnswer = { total, count: input.pieces.length, capped: false, rows: [], pieces: input.pieces, note: input.note ?? null };
  return {
    id: `pieces:${input.id}`,
    title: input.title,
    noun: input.noun,
    empty: input.empty,
    rowSign: 1,
    pieces: true,
    expectedCount: input.pieces.length,
    ...(input.labelHead ? { labelHead: input.labelHead } : {}),
    ...(input.subHead ? { subHead: input.subHead } : {}),
    ...(input.amountHead ? { amountHead: input.amountHead } : {}),
    ...(input.figure ? { figure: input.figure } : {}),
    query: {
      queryKey: ["pieces", input.id, total, input.pieces.map((p) => `${p.key}:${p.value}:${p.sub ?? ""}`).join("|")],
      queryFn: async () => answer,
      initialData: answer,
      staleTime: Infinity,
      gcTime: 60_000,
    },
  };
}
