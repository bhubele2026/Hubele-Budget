import { addDaysISO, monthBounds, weekBounds } from "@/lib/householdDay";
import type { RangeMode } from "@/lib/timeRange";

/**
 * (Stage 4) The Cards page's period: a Sun–Sat week, a calendar month or a calendar year of the household, found from
 * one day (`anchor`, YYYY-MM-DD). Pure date arithmetic on the household calendar; no figure is computed here.
 */
export interface CardsPeriod {
  from: string;
  to: string;
}

export function cardsPeriodOf(mode: RangeMode, anchor: string): CardsPeriod {
  if (mode === "wk") {
    const w = weekBounds(anchor);
    return { from: w.start, to: w.end };
  }
  if (mode === "mo") {
    const m = monthBounds(anchor);
    return { from: m.start, to: m.end };
  }
  const y = anchor.slice(0, 4);
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** One period back (-1) or forward (+1): a day inside the neighbouring period. */
export function shiftCardsAnchor(mode: RangeMode, anchor: string, dir: -1 | 1): string {
  if (mode === "wk") return addDaysISO(anchor, 7 * dir);
  if (mode === "mo") {
    const y = Number(anchor.slice(0, 4));
    const m = Number(anchor.slice(5, 7)) - 1 + dir;
    const d = new Date(Date.UTC(y, m, 1));
    return d.toISOString().slice(0, 10);
  }
  return `${Number(anchor.slice(0, 4)) + dir}-01-01`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const parts = (iso: string) => ({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)) - 1, d: Number(iso.slice(8, 10)) });

/** "Dec 13 – 19", "Dec 28 – Jan 3", "December 2026", "2026". */
export function cardsPeriodLabel(mode: RangeMode, p: CardsPeriod): string {
  const a = parts(p.from);
  const b = parts(p.to);
  if (mode === "yr") return String(a.y);
  if (mode === "mo") return `${MONTHS_LONG[a.m]} ${a.y}`;
  return a.m === b.m ? `${MONTHS[a.m]} ${a.d} – ${b.d}` : `${MONTHS[a.m]} ${a.d} – ${MONTHS[b.m]} ${b.d}`;
}

/** "Thu Dec 17" and "Dec 17", from a YYYY-MM-DD, never moved by the browser's time zone. */
export function dayWords(iso: string): { long: string; short: string } {
  const { y, m, d } = parts(iso);
  const wk = new Date(Date.UTC(y, m, d)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return { long: `${wk} ${MONTHS[m]} ${d}`, short: `${MONTHS[m]} ${d}` };
}

export interface DayBar {
  key: string;
  label: string;
  value: number;
}

/**
 * The server's `purchasesByDay` as bars: a week is one bar a day (Sun…Sat), a month one bar a day (labelled 1, 8, 15, 22,
 * 29), a year one bar a month (the days summed). Sums the server's per-day amounts; never recomputes a purchase.
 */
export function chargeBars(mode: RangeMode, days: ReadonlyArray<{ date: string; amount: string }>): DayBar[] {
  if (mode === "yr") {
    const byMonth = new Map<number, number>();
    for (const x of days) {
      const m = parts(x.date).m;
      byMonth.set(m, (byMonth.get(m) ?? 0) + Math.round(Number(x.amount) * 100));
    }
    return MONTHS.map((label, m) => ({ key: label, label, value: (byMonth.get(m) ?? 0) / 100 }));
  }
  return days.map((x) => {
    const { y, m, d } = parts(x.date);
    const wk = new Date(Date.UTC(y, m, d)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
    return {
      key: x.date,
      label: mode === "wk" ? wk : d % 7 === 1 ? String(d) : "",
      value: Number(x.amount),
    };
  });
}
