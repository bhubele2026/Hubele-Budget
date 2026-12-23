// The ONE rule for the order the plan finishes the debts (the number each debt wears: the Payoff order table,
// the Debt picture's victim numbers, the Race lanes, the pop-ups). Display order only: it never decides which
// debt gets a payment (that is `sortDebts` / `targetIndex`).

/** A debt's calendar day as a whole number (days since 1970), from "YYYY-MM-DD" (extra text after the day is ignored). */
export function isoDayNumber(iso: string): number {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
}

/**
 * The debts in the order the plan finishes them: the day each is gone, soonest first; when two go the same day the
 * pay-first debt first, then the HIGHER rate, then the name. A debt the plan never finishes (`dayOf` gives null, undefined or a number that is
 * not finite) goes last, in the same rate-then-name order. Returns a new array; the input is untouched.
 */
export function finishOrder<T extends { apr: number; name: string; id?: string; payFirst?: boolean | null }>(
  items: readonly T[],
  dayOf: (item: T) => number | null | undefined,
): T[] {
  const day = (t: T): number => {
    const d = dayOf(t);
    return d == null || !Number.isFinite(d) ? Infinity : d;
  };
  return [...items].sort((a, b) => {
    const da = day(a);
    const db = day(b);
    if (da !== db) return da < db ? -1 : 1;
    // Same day: a pay-first debt is numbered ahead (the one rule, `comparePayoff`, applied to the rate-only tie).
    if ((a.payFirst === true) !== (b.payFirst === true)) return a.payFirst === true ? -1 : 1;
    // Last tie-break: the id when the item carries one, so two debts alike in day, rate and name number the same on every surface.
    return (Number(b.apr) || 0) - (Number(a.apr) || 0) || (a.name ?? "").localeCompare(b.name ?? "") || (a.id ?? "").localeCompare(b.id ?? "");
  });
}
