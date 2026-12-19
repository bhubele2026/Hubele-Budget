import { whole, cents } from "@/ui";
import { aprWords, longMonth, type PictureData, type PictureDebt } from "@/pages/debt/picture/pictureData";
import type { DetailsPiece } from "@/components/details/types";
import { fromCents, piece, toCents } from "@/components/details/piecesSource";

/**
 * ⭐ (click-in 2b) THE DEBT PICTURE'S MARKS, as pieces. Nothing is simulated: every number is a reading of the same
 * `PictureData` the chart draws (the plan's own run).
 *   - a MONTH (Mountain): each debt's balance at that point, with what the plan pays it in that month (monthly plan) or how
 *     far it fell since the point before (weekly plan); they add up to the point's total (`totals[i]`).
 *   - a DEBT (Race bar): what the plan pays it to its payoff month, split into minimums and extra (monthly plan); a weekly
 *     plan's picture carries balances only, so it opens the balance.
 */
export function monthPieces(p: PictureData, index: number): { title: string; pieces: DetailsPiece[] } {
  const label = p.labels?.[index] ?? (index === 0 ? "Today" : `Point ${index}`);
  const pieces: DetailsPiece[] = [];
  for (const d of p.debts) {
    const bal = d.series[index] ?? 0;
    if (toCents(bal) <= 0) continue;
    let sub: string | null = null;
    if (index > 0) {
      if (d.paid) sub = `Paid ${cents(d.paid[index] ?? 0)}`;
      else sub = `Down ${cents((d.series[index - 1] ?? 0) - bal)}`;
    }
    pieces.push(piece(d.id, d.name, bal, sub));
  }
  pieces.sort((a, b) => toCents(b.value) - toCents(a.value) || a.label.localeCompare(b.label));
  return { title: index === 0 ? "Debts today" : `Debts in ${label}`, pieces };
}

export function debtMarkPieces(d: PictureDebt): { title: string; pieces: DetailsPiece[]; note: string } {
  const note = `Balance ${whole(d.balance)} · ${aprWords(d.apr)} · gone ${longMonth(d.payoffDate)}`;
  if (d.minPaidTotal != null && d.extraPaidTotal != null) {
    const pieces = [piece("min", "Minimum payments", d.minPaidTotal)];
    if (toCents(d.extraPaidTotal) !== 0) pieces.push(piece("extra", "Extra payments", d.extraPaidTotal, d.firstExtraDate ? `From ${longMonth(d.firstExtraDate)}` : null));
    return { title: `${d.name}, paid by the plan`, pieces, note };
  }
  return { title: d.name, pieces: [piece("balance", "Balance today", fromCents(toCents(d.balance)))], note };
}
