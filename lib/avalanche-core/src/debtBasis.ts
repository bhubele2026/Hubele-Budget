// (Fix pass 3, H1 item 3 and S11) WHEN TWO DAYS' DEBT TOTALS ARE ON THE SAME BASIS. A change between two totals is a
// change in debt only when the same debts were summed. The daily record notes, per day, WHICH debts the Debt total sums
// (`ids`, the Debt page's population) and which of them still owed money (`owing`). The rule:
//   - a debt ADDED (in the later day's set, not the earlier's) breaks the basis;
//   - a debt that LEFT the set breaks it only when it still owed money on the last day it was in the set. A debt paid off
//     (its last balance was zero) leaves a real drop in debt, not a change of basis;
//   - a day with no `ids` (a row stored before they were noted) is on a basis of its own unless its older fingerprint
//     (`debtSet`, a hash of the ids) equals the neighbour's: with nothing to compare it is not guessed at. The line
//     starts at the first day that has them.

export interface BasisDay {
  date: string;
  /** The debts the day's Debt total sums, sorted. */
  ids?: readonly string[] | null;
  /** Of those, the ones that still owed money that day. */
  owing?: readonly string[] | null;
  /** Debts archived with nothing left to pay as of this day: one of these leaving the set is a payoff, never a break. */
  paidOff?: readonly string[] | null;
  /** The older fingerprint of `ids` (a hash). */
  debtSet?: string | null;
}

const marked = (d: BasisDay): boolean => !!d.ids || typeof d.debtSet === "string";

/** A day carries a basis when the hourly look noted which debts its total sums (a nightly-only day does not). */
export const hasDebtBasis = marked;

/** True when going from `earlier` to the NEXT day `later` changes WHICH debts the total sums. */
function breaks(earlier: BasisDay, later: BasisDay): boolean {
  if (!marked(earlier) || !marked(later)) return true;
  if (earlier.ids && later.ids) {
    const now = new Set(later.ids);
    const before = new Set(earlier.ids);
    for (const id of later.ids) if (!before.has(id)) return true; // added
    for (const id of earlier.ids) {
      if (now.has(id)) continue;
      // left: the last day it was in the set (the earlier day) decides; paid off = it no longer owed then
      if (later.paidOff?.includes(id)) continue; // archived at $0 by the time of the later day: a payoff
      if (earlier.owing?.includes(id)) return true;
    }
    return false;
  }
  // at least one side has only the older fingerprint: equal fingerprints are one basis, anything else is not guessed at
  return !(earlier.debtSet && later.debtSet && earlier.debtSet === later.debtSet);
}

/**
 * A basis label for each day, in the order given (oldest first): days with the same label are on one basis, and the
 * label changes where the basis breaks. A day with nothing noted gets `null` (it is on no basis).
 */
export function debtBasisLabels(days: readonly BasisDay[]): Array<string | null> {
  const out: Array<string | null> = [];
  let n = 0;
  for (let i = 0; i < days.length; i++) {
    const d = days[i]!;
    if (!marked(d)) {
      out.push(null);
      continue;
    }
    if (!(i > 0 && marked(days[i - 1]!)) || breaks(days[i - 1]!, d)) n += 1;
    out.push(`b${n}`);
  }
  return out;
}
