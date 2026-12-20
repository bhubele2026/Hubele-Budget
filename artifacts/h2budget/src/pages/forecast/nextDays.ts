import { addDaysIso, dueNote, fullEventLabel, shortEventLabel, type BankDayRow, type KindedEvent } from "@/lib/forecastEventKinds";

/**
 * The Forecast page's day list, as pure functions: one row per payment, the day printed once, the kind of a debt payment
 * as a small tag instead of a word in its name, and a name cut at a word. Nothing here computes money: the amounts and the
 * day's close are the cash signal's own.
 */

/** A debt payment's kind: its minimum, or the weekly avalanche extra. Every other row has none. */
export type RowKind = "Min" | "Extra";

const MIN_SUFFIX = / minimum$/;
const EXTRA_PREFIX = /^Avalanche → /;

/**
 * Splits the app's short event label (`shortEventLabel`, the one the pop-ups use) into the plain name and its kind:
 * "Harbor Card minimum" → Harbor Card + Min; "Avalanche → 5 debts" → "5 debts" + Extra. The kind is never left in the name.
 */
export function splitKind(short: string): { name: string; kind: RowKind | null } {
  if (MIN_SUFFIX.test(short)) {
    const name = short.replace(MIN_SUFFIX, "").trim();
    if (name) return { name, kind: "Min" };
  }
  if (EXTRA_PREFIX.test(short)) {
    const name = short.replace(EXTRA_PREFIX, "").trim();
    if (name) return { name, kind: "Extra" };
  }
  return { name: short, kind: null };
}

/** The default room for a name before it is cut (the column also cuts with an ellipsis as a safety net). */
export const NAME_MAX = 30;

/** Cuts a name at a word with "…" when it is longer than `max`; a first word longer than `max` is cut where it stands. */
export function cutAtWord(name: string, max: number = NAME_MAX): string {
  if (name.length <= max) return name;
  const room = max - 1;
  const head = name.slice(0, room + 1);
  const at = head.lastIndexOf(" ");
  const cut = at > 0 ? head.slice(0, at) : name.slice(0, room);
  return `${cut.replace(/[\s,·+(-]+$/, "")}…`;
}

export type DayRow = {
  key: string;
  date: string;
  /** The first row of its day: the only one that prints the day. */
  first: boolean;
  /** The last row of its day: the only one that carries the day's close. */
  last: boolean;
  name: string;
  kind: RowKind | null;
  /** The whole name, for the hover. */
  title: string;
  amount: number;
  close: number;
  note?: string;
};

type Item = { name: string; kind: RowKind | null; title: string; amount: number; note?: string };

/** Rows for `[today, today + days)`: money in first, then the larger outflows; each day's last row carries the curve's close. */
export function buildDayRows(
  series: ReadonlyArray<{ rawDate: string; balance: number }>,
  kinded: readonly KindedEvent[],
  bank: readonly BankDayRow[],
  today: string,
  days: number,
): DayRow[] {
  const end = addDaysIso(today, days);
  const items = new Map<string, Item[]>();
  const put = (date: string, it: Item) => {
    const list = items.get(date) ?? [];
    list.push(it);
    items.set(date, list);
  };
  // One row per payment, on the day the curve takes the money; the avalanche payment adds a quiet "due <date>".
  for (const e of kinded) {
    const short = shortEventLabel(e);
    const { name, kind } = splitKind(short);
    put(e.date, { name, kind, title: fullEventLabel(e) ?? short, amount: e.amount, note: dueNote(e) ?? undefined });
  }
  for (const b of bank) put(b.date, { name: b.label, kind: null, title: b.label, amount: b.amount });
  const out: DayRow[] = [];
  for (const d of series) {
    if (d.rawDate < today || d.rawDate >= end || !Number.isFinite(d.balance)) continue;
    const list = items.get(d.rawDate);
    if (!list?.length) continue;
    list.sort((a, b) => (a.amount > 0 === b.amount > 0 ? Math.abs(b.amount) - Math.abs(a.amount) : a.amount > 0 ? -1 : 1));
    list.forEach((it, i) => out.push({ key: `${d.rawDate}-${i}`, date: d.rawDate, first: i === 0, last: i === list.length - 1, close: d.balance, ...it }));
  }
  return out;
}
