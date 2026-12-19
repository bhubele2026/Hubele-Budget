// (Watch W6) Whole dollars in sentences, cents in `data`. Small helpers every derivation shares.

/** "$1,240": whole dollars, for a sentence only. */
export function say(cents: number): string {
  const r = Math.round(cents / 100);
  return `${r < 0 ? "-" : ""}$${Math.abs(r).toLocaleString("en-US")}`;
}

export function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? s[(n - 1) / 2]! : Math.round((s[n / 2 - 1]! + s[n / 2]!) / 2);
}

export const toCents = (dollars: number | string | null | undefined): number => Math.round((Number(dollars) || 0) * 100);

export const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"] as const;

export function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "YYYY-MM" or "YYYY-MM-DD" to "Dec 2026". */
export function monthWords(iso: string): string {
  const m = Number(iso.slice(5, 7));
  return `${MONTHS[m - 1] ?? iso.slice(5, 7)} ${iso.slice(0, 4)}`;
}

/** "Nov 30". */
export function dayWords(iso: string): string {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ""} ${Number(iso.slice(8, 10))}`;
}

export function ordinal(n: number): string {
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

/** Fit a sentence into the statement limit without cutting a word in half. */
export function fit(s: string, max = 240): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 120 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/, "")}.`;
}

/** A name a person typed (a bill, a card, a paycheck), flattened for one line. Never markup: it is rendered as text. */
export function tidyName(name: string, max = 40): string {
  return name.trim().replace(/\s+/g, " ").slice(0, max);
}
