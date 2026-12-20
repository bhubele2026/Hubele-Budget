import type { Picture } from "./words";
import { wholePercent } from "@workspace/avalanche-core";
import { DOW_LONG, countWord, monthName, toCents, usd } from "./words";

export interface CalDay {
  date: string;
  dom: number;
  dow: number;
  inMonth: boolean;
  /** Cents spent in the weekly spending lines; null = a day to come (or before tracking began). */
  spendC: number | null;
  step: 0 | 1 | 2 | 3 | 4;
  today: boolean;
  future: boolean;
}
export interface CalWeek {
  start: string;
  end: string;
  days: CalDay[];
  started: boolean;
  totalC: number | null;
  targetC: number | null;
  diffC: number | null;
}
export interface CalendarModel {
  weeks: CalWeek[];
  /** Dollar edges of the four shades: [under a, a to 2a, 2a to 3a, 3a and up]. */
  unit: number;
  legend: string[];
  headline: string;
  description: string;
}

/** A day's step, from the household's own weekly amount: a seventh of it, to the nearest $10 (at least $10), is one step. */
export function unitOf(weeklyC: number | null): number {
  if (weeklyC === null || weeklyC <= 0) return 50;
  return Math.max(10, Math.round(weeklyC / 100 / 7 / 10) * 10);
}
export function stepOf(spendC: number | null, unit: number): 0 | 1 | 2 | 3 | 4 {
  if (spendC === null || spendC <= 0) return 0;
  const d = spendC / 100;
  return d < unit ? 1 : d < unit * 2 ? 2 : d < unit * 3 ? 3 : 4;
}

export function calendarModel(p: Picture): CalendarModel {
  const weeklyC = p.calendar.weeklyAmount === null ? null : toCents(p.calendar.weeklyAmount);
  const unit = unitOf(weeklyC);
  const weeks: CalWeek[] = p.calendar.weeks.map((w) => ({
    start: w.start,
    end: w.end,
    started: w.started,
    totalC: w.total === null ? null : toCents(w.total),
    targetC: w.target === null ? null : toCents(w.target),
    diffC: w.diff === null ? null : toCents(w.diff),
    days: w.days.map((d, i) => {
      const spendC = d.spend === null ? null : toCents(d.spend);
      return {
        date: d.date,
        dom: Number(d.date.slice(8)),
        dow: i,
        inMonth: d.inMonth,
        spendC,
        step: stepOf(spendC, unit),
        today: d.date === p.today,
        future: d.date > p.today,
      };
    }),
  }));
  // The weekday that carries the most, over the month's days so far.
  const days = weeks.flatMap((w) => w.days).filter((d) => d.inMonth && d.spendC !== null);
  const total = days.reduce((t, d) => t + (d.spendC ?? 0), 0);
  const byDow = Array.from({ length: 7 }, () => ({ c: 0, n: 0 }));
  for (const d of days) {
    byDow[d.dow]!.c += d.spendC ?? 0;
    if ((d.spendC ?? 0) > 0) byDow[d.dow]!.n += 1;
  }
  let top = 0;
  for (let i = 1; i < 7; i += 1) if (byDow[i]!.c > byDow[top]!.c) top = i;
  const month = monthName(p.monthStart);
  const enough = days.length >= 7 && total > 0 && byDow[top]!.n >= 2;
  const headline = enough
    ? `${DOW_LONG[top]} carry ${wholePercent((100 * byDow[top]!.c) / total)}% of ${month}’s weekly spending so far`
    : total > 0
      ? `${usd(total / 100)} spent on weekly lines so far in ${month}`
      : `Nothing spent on weekly lines so far in ${month}`;
  const description = enough
    ? `Each day shaded by what was spent. ${usd(total / 100)} in ${days.length} days, ${usd(byDow[top]!.c / 100)} of it on ${countWord(byDow[top]!.n).toLowerCase()} ${DOW_LONG[top]!.slice(0, -1)}${byDow[top]!.n === 1 ? "" : "s"}.`
    : "Each day shaded by what was spent in the weekly spending lines. A pattern shows once there are a week or more of days.";
  return {
    weeks,
    unit,
    legend: ["$0", `Under ${usd(unit)}`, `${usd(unit)} to ${usd(unit * 2 - 1)}`, `${usd(unit * 2)} to ${usd(unit * 3 - 1)}`, `${usd(unit * 3)} and up`],
    headline,
    description,
  };
}
