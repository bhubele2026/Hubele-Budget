import { fmtMoney } from "@/lib/money";
import type { BudgetPicture } from "@workspace/api-client-react";

/** Whole dollars on a chart; cents in the table under it. */
export const usd = (v: number | string): string => fmtMoney(v, { whole: true });
export const usdCents = (v: number | string): string => fmtMoney(v);
/** A server dollar string as whole cents, so sums never drift. */
export const toCents = (v: string | number | null | undefined): number => Math.round((Number(v) || 0) * 100);

export const WORD_COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"] as const;
export const countWord = (n: number): string => WORD_COUNT[n] ?? String(n);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (iso: string): string => MONTHS[Number(iso.slice(5, 7)) - 1] ?? "";
const MON = MONTHS.map((m) => m.slice(0, 3));
/** "Nov 29 to Dec 5", "Dec 6 to 12". */
export function weekWords(start: string, end: string): string {
  const [sm, sd, em, ed] = [Number(start.slice(5, 7)), Number(start.slice(8)), Number(end.slice(5, 7)), Number(end.slice(8))];
  return sm === em ? `${MON[sm - 1]} ${sd} to ${ed}` : `${MON[sm - 1]} ${sd} to ${MON[em - 1]} ${ed}`;
}
export const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const DOW_LONG = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"] as const;

export type Picture = BudgetPicture;
export type PictureLine = BudgetPicture["lines"][number];
