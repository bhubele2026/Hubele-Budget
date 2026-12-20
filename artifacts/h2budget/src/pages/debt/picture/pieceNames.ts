// THE WORDS ON THE PIECES of a split debt, in one place so they are easy to change (owner, 2026-12-19).
// `n` is how many circles the debt is drawn as today; `q` counts them in the order they go: 0 is the first to vanish.
// A debt drawn as one circle has no piece name.

export const PIECE_WORDS = {
  first: "First bite",
  last: "Last one",
  almost: "Almost",
  half: "Halfway",
  second: "Dent",
  afterHalf: "Downhill",
  chunk: "Chunk",
} as const;

export function pieceName(q: number, n: number): string | null {
  if (n < 2 || q < 0 || q >= n) return null;
  if (q === 0) return PIECE_WORDS.first;
  if (q === n - 1) return PIECE_WORDS.last;
  if (n >= 3 && q === n - 2) return PIECE_WORDS.almost;
  const half = Math.ceil(n / 2) - 1;
  if (n >= 4 && q === half) return PIECE_WORDS.half;
  if (n >= 5 && q === 1) return PIECE_WORDS.second;
  if (n >= 6 && q === half + 1) return PIECE_WORDS.afterHalf;
  return `${PIECE_WORDS.chunk} ${q + 1}`;
}
