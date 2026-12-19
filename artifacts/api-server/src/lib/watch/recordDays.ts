import type { BasisDay, DailyMetrics } from "@workspace/avalanche-core";

/** What the Debt basis rule reads from a stored day. */
export function basisDayOf(row: { asOf: string; metrics: unknown }): BasisDay {
  const w = ((row.metrics ?? {}) as Partial<DailyMetrics>).watch ?? null;
  const list = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);
  return { date: row.asOf, ids: list(w?.debtIds), owing: list(w?.debtOwing), paidOff: list((w as { debtPaidOff?: unknown } | null)?.debtPaidOff), debtSet: typeof w?.debtSet === "string" ? w.debtSet : null };
}

/**
 * (Fix pass 3, item 3) THE RECORD STARTS ON THE FIRST REAL LOOK. A day belongs on the page only when the hourly
 * watch wrote its full record (the `watch` part of the stored metrics). A day the nightly snapshot wrote alone has
 * only a Debt figure and dashes everywhere else, on a different basis from the looks that follow, so it is not shown.
 * No stored row is deleted: the page just does not show it.
 */
export function isFullRecordDay(row: { metrics: unknown }): boolean {
  const w = ((row.metrics ?? {}) as Partial<DailyMetrics>).watch;
  if (!w || typeof w !== "object") return false;
  // A record with nothing in it (every figure missing) would be a row of dashes.
  return [w.bankBalance, w.weeklySpent, w.avalancheMtd, w.needsYou].some((v) => typeof v === "number" && Number.isFinite(v));
}
