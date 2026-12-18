import { householdToday } from "@/lib/householdDay";
import { rangeForMode, type DateRange, type RangeMode } from "@/lib/timeRange";

/**
 * (Stage 3) The Register's window: this week, month or year (`shift` 0), or the one `shift` steps before it (never ahead
 * of today). Week and year move by whole periods on the household calendar; the range is the same `rangeForMode` the
 * ledger always used, only anchored on another day. A choice of window, never a figure.
 */
export function shiftedRange(mode: RangeMode, shift: number, now: Date = new Date()): DateRange {
  if (shift === 0) return rangeForMode(mode, now);
  if (mode === "wk") return rangeForMode("wk", new Date(now.getTime() + shift * 7 * 86_400_000));
  const today = householdToday(now);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  // Noon UTC mid-period: inside the same household day from any browser.
  if (mode === "mo") return rangeForMode("mo", new Date(Date.UTC(y, m + shift, 15, 12)));
  return rangeForMode("yr", new Date(Date.UTC(y + shift, 5, 15, 12)));
}
