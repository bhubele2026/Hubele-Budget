import { expandItem, fmtISO, type RecurringLite } from "@/lib/forecast";

/**
 * Pure helpers for the Bills page (Stage 7). Nothing here is a new calculation of money: dates come from the
 * app's own recurring-item expansion (`lib/forecast.expandItem`, the one the forecast has always used), amounts
 * are the items' stored amounts, and a row's status only compares two figures the bills summary already serves
 * (`monthlyAmount`, the month's plan, and `actualAmount`, what the matched bank rows paid).
 */

export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** "Week", "22nd", "Once": how often, in one word. */
export function everyLabel(item: { frequency: string; dayOfMonth?: number | null; anchorDate?: string | null }): string {
  switch (item.frequency) {
    case "weekly":
      return "Week";
    case "biweekly":
      return "2 weeks";
    case "semimonthly":
      return item.dayOfMonth ? `${ordinal(item.dayOfMonth)} & ${ordinal(Math.min(31, item.dayOfMonth + 15))}` : "Twice a month";
    case "monthly": {
      const day = item.dayOfMonth ?? (item.anchorDate ? Number(item.anchorDate.slice(8, 10)) : null);
      return day ? ordinal(day) : "Month";
    }
    case "quarterly":
      return "Quarter";
    case "annual":
      return "Year";
    case "onetime":
      return "Once";
    default:
      return item.frequency;
  }
}

export type StatusKind = "due" | "late" | "paid" | "off" | "paused" | "none";
export type BillStatus = { kind: StatusKind; /** "Paid" with no amount when it matches the plan. */ withAmount: boolean };

/**
 * This month's status of one planned item, from the two figures the summary serves.
 * - paused: the item is off.
 * - nothing matched yet: Due, or Late when its next date has passed.
 * - matched within a cent per hundred of the plan: Paid.
 * - matched, but not the plan's amount (part, or more): "Paid $X", in the same good tone as Paid (orange is only for what needs attention).
 */
export function billStatus(p: { active: boolean; planned: number; actual: number; nextOccurrence: string | null; today: string }): BillStatus {
  if (!p.active) return { kind: "paused", withAmount: false };
  if (!(p.actual > 0)) {
    return { kind: p.nextOccurrence != null && p.nextOccurrence < p.today ? "late" : "due", withAmount: false };
  }
  const ratio = p.planned > 0 ? p.actual / p.planned : 1;
  if (ratio >= 0.99 && ratio <= 1.01) return { kind: "paid", withAmount: false };
  return { kind: "off", withAmount: true };
}

export type DayBar = {
  date: string;
  day: number;
  moneyIn: number;
  moneyOut: number;
  /** After today: drawn faded. */
  future: boolean;
  isToday: boolean;
};

/** Every day of the month (`monthStart` is YYYY-MM-01), with money in and out from the items' own dates. */
export function monthDayBars(
  monthStart: string,
  items: ReadonlyArray<Omit<RecurringLite, "dayOfMonth" | "anchorDate"> & { dayOfMonth?: number | null; anchorDate?: string | null }>,
  debtMinDays: ReadonlyArray<{ day: number; amount: number }>,
  today: string,
): DayBar[] {
  const [y, m] = monthStart.split("-").map(Number);
  const days = new Date(y, m, 0).getDate();
  const first = new Date(y, m - 1, 1);
  const last = new Date(y, m - 1, days);
  const byDate = new Map<string, { moneyIn: number; moneyOut: number }>();
  const slot = (iso: string) => {
    let s = byDate.get(iso);
    if (!s) {
      s = { moneyIn: 0, moneyOut: 0 };
      byDate.set(iso, s);
    }
    return s;
  };
  for (const item of items) {
    for (const e of expandItem({ ...item, dayOfMonth: item.dayOfMonth ?? null, anchorDate: item.anchorDate ?? null }, first, last)) {
      if (e.amount > 0) slot(e.date).moneyIn += e.amount;
      else slot(e.date).moneyOut += -e.amount;
    }
  }
  for (const d of debtMinDays) {
    const day = Math.min(Math.max(1, d.day), days);
    slot(fmtISO(new Date(y, m - 1, day))).moneyOut += Math.abs(d.amount);
  }
  const out: DayBar[] = [];
  for (let day = 1; day <= days; day++) {
    const date = fmtISO(new Date(y, m - 1, day));
    const s = byDate.get(date);
    out.push({ date, day, moneyIn: s?.moneyIn ?? 0, moneyOut: s?.moneyOut ?? 0, future: date > today, isToday: date === today });
  }
  return out;
}
