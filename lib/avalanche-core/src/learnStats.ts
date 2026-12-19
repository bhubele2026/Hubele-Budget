// (Watch W3) The statistics the Watch learns what is normal from. Pure: numbers in, numbers out. Every definition
// is one line and is the only place it is written:
//
//   median          the middle value; the mean of the two middle values for an even count.
//   percentile(p)   linear interpolation between the closest ranks (the "type 7" rule), p in 0..100.
//   weekdayShares   per weekday Sun..Sat, the share of the week's spend reached by the END of that day.
//   usualShares     per weekday, the median of those shares over the weeks that spent anything.
//   usualGapDays    the median number of whole days between consecutive dates.
//   trendOf         the median of the last 3 values against the median of the 3 before them.

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : r2((s[mid - 1]! + s[mid]!) / 2);
}

export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = (Math.min(100, Math.max(0, p)) / 100) * (s.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return r2(s[lo]! + (s[hi]! - s[lo]!) * (rank - lo));
}

/** The cumulative share of the week's spend at the end of each day (7 numbers, Sun..Sat), or null for a week that spent nothing. */
export function weekdayShares(dayTotals: readonly number[]): number[] | null {
  if (dayTotals.length !== 7) return null;
  const total = dayTotals.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  let run = 0;
  return dayTotals.map((d) => {
    run += d;
    return r4(run / total);
  });
}

/** The usual cumulative share per weekday: the median over the given weeks' shares (weeks that spent nothing are left out). */
export function usualShares(weeks: ReadonlyArray<readonly number[]>): { shares: number[]; weeks: number } | null {
  const shaped = weeks.map(weekdayShares).filter((s): s is number[] => s !== null);
  if (shaped.length === 0) return null;
  const shares: number[] = [];
  for (let d = 0; d < 7; d++) {
    const m = median(shaped.map((s) => s[d]!));
    shares.push(r4(m ?? 0));
  }
  return { shares, weeks: shaped.length };
}

const dayNum = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/** The usual days between consecutive dates (YYYY-MM-DD, any order); null with fewer than two dates. */
export function usualGapDays(dates: readonly string[]): number | null {
  const s = [...new Set(dates)].sort();
  if (s.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < s.length; i++) gaps.push(dayNum(s[i]!) - dayNum(s[i - 1]!));
  return median(gaps);
}

/** The last 3 values' median against the 3 before them; null under 6 values (oldest first). */
export function trendOf(valuesOldestFirst: readonly number[]): { recent: number; before: number; rise: number } | null {
  if (valuesOldestFirst.length < 6) return null;
  const last6 = valuesOldestFirst.slice(-6);
  const before = median(last6.slice(0, 3))!;
  const recent = median(last6.slice(3))!;
  return { recent, before, rise: r2(recent - before) };
}

/** The first weekday (0..6) at or after `fromDay` where the projected week total, at the usual shape, passes `plan`; null if none. */
export function dayItRunsOut(projectedWeek: number, plan: number, shares: readonly number[], fromDay: number): number | null {
  for (let d = fromDay; d < 7; d++) if (projectedWeek * (shares[d] ?? 0) > plan) return d;
  return null;
}

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** `iso` moved by `n` calendar months, the day clamped to the month's length. */
export function addMonthsISO(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + n;
  const d = Number(iso.slice(8, 10));
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Whole months from `fromISO` to `toISO` (calendar months completed). */
export function wholeMonthsBetween(fromISO: string, toISO: string): number {
  let n = (Number(toISO.slice(0, 4)) - Number(fromISO.slice(0, 4))) * 12 + (Number(toISO.slice(5, 7)) - Number(fromISO.slice(5, 7)));
  if (Number(toISO.slice(8, 10)) < Number(fromISO.slice(8, 10))) n -= 1;
  return Math.max(0, n);
}

