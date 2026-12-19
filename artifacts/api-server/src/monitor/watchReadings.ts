import { addDaysISO } from "@workspace/avalanche-core";

// (Fix pass 3, H1 items 1 and 2) Pure rules the Watch's facts use, kept apart so a test can pin each one.

const cents = (n: number): number => Math.round(n * 100);

/** One earlier look's note of the plan's payments: its next payment day, and the one after it. */
export interface PlanLook {
  ranAt: Date;
  /** What the plan said was due on the payment day (`weeks[0].due`). */
  due: number;
  /** The payment AFTER it as that look saw it (`weeks[1]`); null on a look stored before this was recorded. */
  after: { date: string; due: number } | null;
}

/**
 * ITEM 1. A missed payment is quoted at the amount the plan showed ON that day: the FIRST look made on the payment day
 * (household time zone), before a later deposit or a payment changed the plan's figure. With no look made that day, the
 * last look before it that listed the payment. Returns that look.
 */
export function quotedLook(looks: readonly PlanLook[], payDay: string, dayOf: (at: Date) => string): PlanLook | null {
  const onTheDay = looks.filter((l) => dayOf(l.ranAt) === payDay).sort((a, b) => a.ranAt.getTime() - b.ranAt.getTime());
  if (onTheDay[0]) return onTheDay[0];
  const before = looks.filter((l) => dayOf(l.ranAt) < payDay).sort((a, b) => b.ranAt.getTime() - a.ranAt.getTime());
  return before[0] ?? null;
}

/**
 * ITEM 1. When is a missed payment closed because the plan rolled it into the next one? The plan's weekly figure is the
 * room it can safely pay, not a carry, so "the next payment is big" proves nothing. The rule: take the NEXT payment's
 * due as the payment-day look recorded it (`then`), and as the plan says now (`now`). The missed payment is rolled when
 * the next payment grew by at least what was missed (to the cent): the missed money is in it.
 *   - `then` null (a look stored before the next figure was recorded): it cannot be judged, so the finding closes.
 *   - `now` null (no next payment listed): the plan has not carried it, so the miss stays open.
 *   - the next payment is on another day than it was: it cannot be compared, so the finding closes.
 */
export function rolledIntoNext(
  missed: { date: string; due: number },
  now: { date: string; due: number } | null,
  then: { date: string; due: number } | null,
): boolean {
  if (!then) return true;
  if (!now) return false;
  if (now.date !== then.date) return true;
  return cents(now.due) - cents(then.due) >= cents(missed.due) - 1;
}

/** A balance the Watch noted on one look, with the stamp the bank's own update carries. */
export interface BankReading {
  /** The household's day the look was made. */
  day: string;
  balance: number;
  /** `debts.last_balance_update` at that look (ISO), null when the debt never had one. */
  lastBalanceUpdate: string | null;
}

/**
 * ITEM 2. A reading counts only when the bank really reported it then: the debt's `last_balance_update` is on the day the
 * look was made or the day before. A balance a page view re-recorded, or a manual edit, carries an old stamp and is not a reading.
 */
export function isBankReading(r: BankReading, dayOf: (iso: string) => string): boolean {
  if (!r.lastBalanceUpdate) return false;
  const stamped = dayOf(r.lastBalanceUpdate);
  return stamped >= addDaysISO(r.day, -1) && stamped <= r.day;
}

/**
 * ITEM 2. A card's "week ago" is a real comparison only when BOTH ends are bank readings (`isBankReading`): today's from
 * a look made today or yesterday, and one from a look made 6 to 8 days back. Either one missing gives no pair.
 */
export function weekPair(rows: readonly BankReading[], todayISO: string, dayOf: (iso: string) => string): { today: number; weekAgo: number } | null {
  const real = rows.filter((r) => isBankReading(r, dayOf));
  const latestIn = (from: string, to: string): BankReading | undefined =>
    real.filter((r) => r.day >= from && r.day <= to).sort((a, b) => b.day.localeCompare(a.day))[0];
  const now = latestIn(addDaysISO(todayISO, -1), todayISO);
  const before = latestIn(addDaysISO(todayISO, -8), addDaysISO(todayISO, -6));
  return now && before ? { today: now.balance, weekAgo: before.balance } : null;
}
