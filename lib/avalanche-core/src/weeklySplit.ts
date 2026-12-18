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

// ⭐ (STAGE 10) THE WEEKLY EVERYDAY AMOUNT IN A BUDGET MONTH COUNTS BY DAYS:
// amount x days in the month / 7, in whole cents, half away from zero. Only the
// Budget month plan uses it; the forecast, the cash signal and the weekly
// avalanche keep taking the weekly amount on each real occurrence date.

/**
 * The first budget month the by-days rule applies to (a month that STARTS on or
 * after this date). It is the month the rule was introduced: earlier months keep
 * counting the weekly item by its occurrences, so the past is never re-planned.
 */
export const WEEKLY_BY_DAYS_FROM = "2026-12-01";

/** round(weeklyCents x days / 7), half away from zero. Whole cents in, whole cents out. */
export function weeklyMonthTotalCents(weeklyCents: number, daysInMonth: number): number {
  const sign = weeklyCents < 0 ? -1 : 1;
  const n = Math.abs(weeklyCents) * daysInMonth;
  // floor((n / 7) + 1/2) in integers: half goes up in magnitude, i.e. away from zero.
  return sign * Math.floor((2 * n + 7) / 14);
}

/**
 * Gives `totalCents` out in proportion to `weights` (whole cents): each gets its
 * floor share, the leftover cents go one each by largest remainder, ties broken
 * by key order. The shares always add up to `totalCents` exactly. Callers
 * validate first: no weights, weights that do not add up to more than zero, or a
 * repeated key THROWS rather than return a short map that would not foot.
 */
export function apportionCents(
  totalCents: number,
  weights: ReadonlyArray<{ key: string; weight: number }>,
): Map<string, number> {
  const out = new Map<string, number>();
  const sum = weights.reduce((t, w) => t + w.weight, 0);
  if (weights.length === 0 || !(sum > 0)) throw new Error("apportionCents: no weights to share by");
  if (new Set(weights.map((w) => w.key)).size !== weights.length) throw new Error("apportionCents: a key repeats");
  const rows = weights.map((w) => {
    const num = totalCents * w.weight;
    return { key: w.key, floor: Math.floor(num / sum), rem: num - Math.floor(num / sum) * sum };
  });
  let left = totalCents - rows.reduce((t, r) => t + r.floor, 0);
  const order = [...rows].sort((a, b) => b.rem - a.rem || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const r of order) {
    if (left <= 0) break;
    r.floor += 1;
    left -= 1;
  }
  for (const r of rows) out.set(r.key, r.floor);
  return out;
}

export interface WeeklyMonthPlan {
  /** round(weekly x days / 7): the whole month for the item. */
  totalCents: number;
  /** What stays on the item's own category (everything with no split in force; the days before it with one). */
  ownCents: number;
  /** One entry per split line, in the order given; empty with no split in force this month. ownCents + these = totalCents. */
  lines: WeeklySplitCentsLine[];
}

/**
 * The weekly item's month plan. `daysBeforeSplit` is how many days of the month
 * come before the split's effective date (0 when it is in force from the first
 * day; `daysInMonth` or more, or no `lines`, means no split this month). Days
 * before the split belong to the item's own category at weekly x those days / 7;
 * the rest of the month's total is shared among the lines, by their weekly
 * amounts, with the leftover cents by largest remainder.
 */
export function weeklyMonthPlan(input: {
  weeklyCents: number;
  daysInMonth: number;
  daysBeforeSplit: number;
  lines: readonly WeeklySplitCentsLine[];
}): WeeklyMonthPlan {
  const totalCents = weeklyMonthTotalCents(input.weeklyCents, input.daysInMonth);
  const before = Math.min(Math.max(input.daysBeforeSplit, 0), input.daysInMonth);
  if (input.lines.length === 0 || before >= input.daysInMonth) {
    // No split in force this month: no line rows at all.
    return { totalCents, ownCents: totalCents, lines: [] };
  }
  const ownCents = Math.min(weeklyMonthTotalCents(input.weeklyCents, before), totalCents);
  const shares = apportionCents(
    totalCents - ownCents,
    input.lines.map((l) => ({ key: l.categoryId, weight: l.cents })),
  );
  return {
    totalCents,
    ownCents,
    lines: input.lines.map((l) => ({ categoryId: l.categoryId, cents: shares.get(l.categoryId) ?? 0 })),
  };
}
