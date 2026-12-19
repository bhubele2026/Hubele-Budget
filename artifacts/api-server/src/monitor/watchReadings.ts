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
  /** When the bank's own figure for the card was read (`plaid_accounts.liability_last_fetched_at`, ISO), null when never. */
  lastBalanceUpdate: string | null;
  /** When the look ran (ISO): breaks a tie between two looks on the same day. */
  ranAt?: string;
}

/**
 * ITEM 2. A reading counts only when the bank really reported it then: the card's own bank fetch time (never the debt row's stamp, which a logged payment also writes) is on the day the
 * look was made or the day before. A balance a page view re-recorded, or a manual edit, carries an old stamp and is not a reading.
 */
export function isBankReading(r: BankReading, dayOf: (iso: string) => string): boolean {
  if (!r.lastBalanceUpdate) return false;
  const stamped = dayOf(r.lastBalanceUpdate);
  return stamped >= addDaysISO(r.day, -1) && stamped <= r.day;
}

/** Newest first: the later day, then the later look of that day. */
const newestFirst = (a: BankReading, b: BankReading): number => b.day.localeCompare(a.day) || (b.ranAt ?? "").localeCompare(a.ranAt ?? "");

/**
 * ITEM 2. A card's "week ago" is a real comparison only when BOTH ends are bank readings (`isBankReading`): "now" is the
 * newest real reading from a look made today or yesterday (the latest look of the day wins), and "before" the newest real
 * reading made 6 to 8 days before THAT reading's day, so the two are never closer than 6 days. Either one missing: no pair.
 */
export function weekPair(rows: readonly BankReading[], todayISO: string, dayOf: (iso: string) => string): { today: number; weekAgo: number; days: number } | null {
  const real = rows.filter((r) => isBankReading(r, dayOf)).sort(newestFirst);
  const now = real.find((r) => r.day >= addDaysISO(todayISO, -1) && r.day <= todayISO);
  if (!now) return null;
  const before = real.find((r) => r.day >= addDaysISO(now.day, -8) && r.day <= addDaysISO(now.day, -6));
  return before ? { today: now.balance, weekAgo: before.balance, days: Math.round((Date.parse(`${now.day}T00:00:00Z`) - Date.parse(`${before.day}T00:00:00Z`)) / 86_400_000) } : null;
}
