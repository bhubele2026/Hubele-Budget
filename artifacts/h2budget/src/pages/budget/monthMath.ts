import { monthBounds } from "@/lib/householdDay";
import { monthShare } from "@/ui";

/**
 * "Day 17 of 31" and the today tick, from the app's own month boundaries (`monthBounds`) and the
 * household's today. A month already over reads "Day 31 of 31"; a month not started reads day 0 (no tick).
 */
export function monthProgress(monthStart: string, todayISO: string) {
  const { end } = monthBounds(monthStart);
  const days = Number(end.slice(8, 10));
  const day = todayISO < monthStart ? 0 : todayISO > end ? days : Number(todayISO.slice(8, 10));
  return { day, days, share: monthShare(day, days), started: day > 0 };
}

/** The last day of a month (inclusive), for a `to=` filter. */
export function monthLastDay(monthStart: string): string {
  return monthBounds(monthStart).end;
}

/** "Dec" / "December" from a YYYY-MM-01. */
export function monthWord(monthStart: string, style: "short" | "long"): string {
  return new Intl.DateTimeFormat("en-US", { month: style }).format(
    new Date(Number(monthStart.slice(0, 4)), Number(monthStart.slice(5, 7)) - 1, 1),
  );
}

/** "Dec 17" from a YYYY-MM-DD. */
export function dayWord(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(
    new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))),
  );
}

/** Percent of the plan spent, whole number; null when there is no plan. */
export function percentSpent(spent: number, plan: number): number | null {
  return plan > 0 ? Math.round((spent / plan) * 100) : null;
}
