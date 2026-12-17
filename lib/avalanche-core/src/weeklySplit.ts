// ⭐ (WSPLIT) HOW THE WEEKLY EVERYDAY AMOUNT DIVIDES ACROSS CATEGORIES. Pure and
// dependency-free; every figure is whole cents.
//
// The household's weekly hook item carries one amount under one budget
// category. A split says how much of ONE occurrence belongs to each of several
// categories. It is VALID only when it has at least one line, every line is
// more than zero cents, no category repeats, and the lines add up to exactly
// the item's amount. Anything else — no split, or one the item's amount has
// since outgrown — means "behave as if there were no split".

export interface WeeklySplitCentsLine {
  categoryId: string;
  /** This category's share of one occurrence, in whole cents (> 0). */
  cents: number;
}

export type WeeklySplitProblem =
  | "no_lines"
  | "amount_not_positive"
  | "duplicate_category"
  | "sum_mismatch";

/** Whole cents of a dollar amount (a number or the "12.34" a numeric column returns). Not finite → NaN. */
export function dollarsToCents(v: string | number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : Number.NaN;
}

/** The sum of the lines, in cents. */
export function weeklySplitTotalCents(lines: readonly WeeklySplitCentsLine[]): number {
  let t = 0;
  for (const l of lines) t += l.cents;
  return t;
}

/**
 * Why `lines` is not a split of `weeklyAmountCents` (the item's absolute
 * amount), or null when it is one.
 */
export function weeklySplitProblem(
  lines: readonly WeeklySplitCentsLine[],
  weeklyAmountCents: number,
): WeeklySplitProblem | null {
  if (lines.length === 0) return "no_lines";
  const seen = new Set<string>();
  for (const l of lines) {
    if (!Number.isInteger(l.cents) || l.cents <= 0) return "amount_not_positive";
    if (seen.has(l.categoryId)) return "duplicate_category";
    seen.add(l.categoryId);
  }
  if (!Number.isInteger(weeklyAmountCents) || weeklySplitTotalCents(lines) !== weeklyAmountCents) return "sum_mismatch";
  return null;
}

export function isValidWeeklySplit(lines: readonly WeeklySplitCentsLine[], weeklyAmountCents: number): boolean {
  return weeklySplitProblem(lines, weeklyAmountCents) === null;
}

/**
 * What each category gets from ONE occurrence of `occurrenceCents`. An
 * occurrence equal to the split's total is divided as the lines say; any other
 * (an overridden occurrence) returns null, and the caller treats it as it
 * would with no split. The lines are assumed valid (`isValidWeeklySplit`).
 */
export function splitOccurrenceCents(
  lines: readonly WeeklySplitCentsLine[],
  occurrenceCents: number,
): WeeklySplitCentsLine[] | null {
  if (lines.length === 0 || occurrenceCents !== weeklySplitTotalCents(lines)) return null;
  return lines.map((l) => ({ categoryId: l.categoryId, cents: l.cents }));
}
