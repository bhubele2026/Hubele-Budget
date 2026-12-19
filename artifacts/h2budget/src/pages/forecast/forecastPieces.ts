import type { CashSignal } from "@workspace/api-client-react";
import type { BankDayRow, KindedEvent } from "@/lib/forecastEventKinds";
import { shortDate } from "@/lib/dates";
import { shortEventLabel } from "@/lib/forecastEventKinds";
import type { DetailsPiece } from "@/components/details/types";
import { piece, toCents } from "@/components/details/piecesSource";

/**
 * ⭐ (click-in 2b) THE FORECAST'S FIGURES, as the dated items behind them. The cash signal's `dayItems` is the walk itself,
 * read back (the server's reconcile helper pins it): Σ the positive items is `projectedIncome`, Σ the rest negated is
 * `projectedExpenses`, `startingBalance` plus the items up to a day is that day's close, and up to the end is
 * `endingBalance`. The page already splits `dayItems` into planned items (`kinded`) and counted bank rows (`bank`); this
 * reads both, so a figure and its pieces come from one list. A payload without `dayItems` (an older one) gives nothing.
 */
type Item = { key: string; date: string; label: string; amount: number };

export const forecastItems = (kinded: readonly KindedEvent[], bank: readonly BankDayRow[]): Item[] =>
  [
    ...kinded.map((e, i) => ({ key: `p${i}`, date: e.date, label: shortEventLabel(e), amount: e.amount })), // the name the page's own list shows
    ...bank.map((b, i) => ({ key: `b${i}`, date: b.date, label: b.label, amount: b.amount })),
  ]
    .filter((it) => toCents(it.amount) !== 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount || a.key.localeCompare(b.key)));

const dated = (it: Item): DetailsPiece => piece(it.key, it.label, it.amount, shortDate(it.date));

/** Money in (`projectedIncome`) or out (`projectedExpenses`, shown as the figure shows it: a positive amount). */
export function inOutPieces(items: readonly Item[], side: "in" | "out"): DetailsPiece[] {
  return items
    .filter((it) => (side === "in" ? it.amount > 0 : it.amount < 0))
    .map((it) => (side === "in" ? dated(it) : piece(it.key, it.label, -it.amount, shortDate(it.date))));
}

/** The balance on a day (the curve's close): the day the range starts from, then every item up to and including `through`. */
export function balancePieces(proj: Pick<CashSignal, "startingBalance" | "fromDate">, items: readonly Item[], through: string): DetailsPiece[] {
  const out: DetailsPiece[] = [];
  if (proj.startingBalance != null) out.push(piece("start", "Balance to start", proj.startingBalance, proj.fromDate ? shortDate(proj.fromDate) : null));
  for (const it of items) if (it.date <= through) out.push(dated(it));
  return out;
}
