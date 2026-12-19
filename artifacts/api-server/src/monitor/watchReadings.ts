import { addDaysISO } from "@workspace/avalanche-core";

// (Fix pass 3, H1 items 1 and 2) Two pure rules the Watch's facts use, kept apart so a test can pin each one.

const cents = (n: number): number => Math.round(n * 100);

/**
 * ITEM 1. A missed payment is quoted at the amount the plan showed ON THAT DAY: the latest look made on the payment
 * day itself that listed the day. A look made earlier (a plan that has since changed) is used only when no look was made
 * on the day; a plan figure from another day is never the answer when one from the day exists.
 * `runs` are the looks that listed `payDay` as the next payment, newest first.
 */
export function quotedDue(runs: ReadonlyArray<{ ranAt: Date; due: number }>, payDay: string, dayOf: (at: Date) => string): number | null {
  const onTheDay = runs.find((r) => dayOf(r.ranAt) === payDay);
  const pick = onTheDay ?? runs[0];
  return pick ? pick.due : null;
}

/**
 * ITEM 1. The plan forgets a payment day once it passes: what it did not pay moves into the NEXT payment. A missed
 * payment is closed once the plan's next payment (a later day) is at least what was missed: the payment is in it.
 * With no next payment listed, or a smaller one, the miss stays open.
 */
export function rolledIntoNext(missed: { date: string; due: number }, next: { date: string; due: number } | null): boolean {
  return !!next && next.date > missed.date && cents(next.due) >= cents(missed.due);
}

export interface BalanceReading {
  /** The day the bank reading was recorded (`debt_balance_history.recorded_on`). */
  recordedOn: string;
  balance: number;
}

/**
 * ITEM 2. A card's balance "a week ago" is a real comparison only when BOTH ends are readings recorded on their own
 * day (a row in `debt_balance_history`: the bank's balance written when it arrived), not a figure carried forward
 * from an older row. Today's reading: recorded today or yesterday. A week ago: recorded 6 to 8 days back. Either one
 * missing gives no pair, so no finding.
 */
export function weekPair(rows: readonly BalanceReading[], todayISO: string): { today: number; weekAgo: number } | null {
  const latestIn = (from: string, to: string): BalanceReading | undefined =>
    rows.filter((r) => r.recordedOn >= from && r.recordedOn <= to).sort((a, b) => b.recordedOn.localeCompare(a.recordedOn))[0];
  const now = latestIn(addDaysISO(todayISO, -1), todayISO);
  const before = latestIn(addDaysISO(todayISO, -8), addDaysISO(todayISO, -6));
  return now && before ? { today: now.balance, weekAgo: before.balance } : null;
}
