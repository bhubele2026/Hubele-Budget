import { HOUSEHOLD_TZ } from "@workspace/avalanche-core";
import { householdDayOf, householdTodayISO } from "../householdClock";

// (Watch W2) Household local time of day, from the instant, in America/Chicago. Intl does the daylight-saving
// shift, so "07:00" is 07:00 on the wall clock the day the clocks change too.

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: HOUSEHOLD_TZ,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Minutes after local midnight (0..1439) at `now` on the household clock. */
export function localMinutes(now: Date): number {
  const parts = fmt.formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return h * 60 + m;
}

export function minutesOf(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

/** True when `now` falls inside the quiet window [start, end). A window that crosses midnight wraps. Equal bounds = no quiet hours. */
export function inQuietHours(now: Date, quietStart: string, quietEnd: string): boolean {
  const t = localMinutes(now);
  const a = minutesOf(quietStart);
  const b = minutesOf(quietEnd);
  if (a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

export { householdDayOf, householdTodayISO };
