import type { Debt, AvalancheWeeklyWeek, AvalancheWeeklyPlan, AvalancheWeeklyLastPaid } from "@workspace/api-client-react";
import { effectiveDebtBalance } from "@/lib/debtBalance";
import { fmtPct } from "@/lib/avalanche";
import { inPayoffPopulation } from "@workspace/avalanche-core/pendingDebt";
import type { DetailsPiece } from "@/components/details/types";
import { fromCents, piece, piecesCents, toCents } from "@/components/details/piecesSource";

const monthWord = (iso: string): string => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
};

/**
 * ⭐ (click-in 2b) WHAT IS LEFT, per debt. The same population and the same balance as `remainingDebtTotal`
 * (`inPayoffPopulation`, `effectiveDebtBalance`), one piece each, the largest first; a debt with nothing left is not a line.
 * Names come from the one card-name function (`useCardNames().debtName`).
 */
export function debtBalancePieces(debts: readonly Debt[] | null | undefined, nameOf: (d: Debt) => string, figure?: number | null): DetailsPiece[] {
  const out: Array<{ d: Debt; cents: number }> = [];
  for (const d of debts ?? []) {
    if (!inPayoffPopulation(d)) continue;
    const cents = toCents(effectiveDebtBalance(d));
    if (cents <= 0) continue;
    out.push({ d, cents });
  }
  out.sort((a, b) => b.cents - a.cents || nameOf(a.d).localeCompare(nameOf(b.d)));
  const parts = out.map(({ d, cents }) => piece(d.id, nameOf(d), fromCents(cents), aprText(d.apr)));
  // The figure the card shows is this same sum; a cent it does not carry is one honest line, never a footer that disagrees.
  if (figure != null) {
    const gap = toCents(figure) - piecesCents(parts);
    if (gap !== 0) parts.push(piece("unplaced", "Not placed", fromCents(gap)));
  }
  return parts;
}

function aprText(apr: string | number | null | undefined): string | null {
  const n = Number(apr);
  return apr === "" || apr == null || !(n > 0) ? null : fmtPct(n);
}

/**
 * ⭐ (click-in 2b) THE PAYOFF ORDER: the open debts in the order the plan clears them, each with the month it is gone and
 * what it owes now. The balances add up to the same "left" figure as `debtBalancePieces`. `goneOn` is the plan's day for a
 * debt (the monthly run's kill month or the weekly plan's payoff day); a debt the plan never clears is last and says so.
 */
export function payoffOrderPieces(
  debts: readonly Debt[] | null | undefined,
  orderIds: readonly string[],
  goneOn: (id: string) => string | null,
  nameOf: (d: Debt) => string,
): DetailsPiece[] {
  const byId = new Map((debts ?? []).map((d) => [d.id, d] as const));
  const rank = new Map(orderIds.map((id, i) => [id, i] as const));
  const open = [...byId.values()]
    .filter((d) => inPayoffPopulation(d) && toCents(effectiveDebtBalance(d)) > 0)
    .sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
  return open.map((d) => {
    const gone = goneOn(d.id);
    return piece(d.id, nameOf(d), effectiveDebtBalance(d), gone ? `Gone ${monthWord(gone)}` : "No payoff date");
  });
}

type Target = { debtId: string; name: string; amount: number; paidOff?: boolean };

/**
 * ⭐ (click-in 2b) "PAY THIS FRIDAY", per debt: what the week puts on each debt (the server's `targets`). They add up to
 * the figure (`week.paid`, or `lastPaid.total` for a week already marked paid); a cent the plan did not place is one
 * "Not placed" line rather than a total that disagrees.
 */
export function weekTargetPieces(targets: readonly Target[], figure: number, nameOf: (saved: string) => string): DetailsPiece[] {
  const parts = targets.map((t, i) => piece(`${t.debtId}-${i}`, nameOf(t.name), t.amount, t.paidOff ? "Pays it off" : null));
  const gap = toCents(figure) - piecesCents(parts);
  if (gap !== 0) parts.push(piece("unplaced", "Not placed", fromCents(gap)));
  return parts;
}

export function weekFigureAndTargets(
  week: AvalancheWeeklyWeek | null,
  paid: Pick<AvalancheWeeklyLastPaid, "targets" | "total"> | null,
): { figure: number; targets: Target[] } | null {
  if (paid) return { figure: paid.total, targets: paid.targets.map((t) => ({ debtId: t.debtId, name: t.name, amount: t.amount, paidOff: t.paidOff })) };
  if (!week) return null;
  return { figure: week.paid, targets: week.targets };
}

/**
 * ⭐ (click-in 2b) "PAY THIS MONTH" for a monthly household, per debt: each target's minimum and the extra on it, the
 * figure's own formula (`pages/avalanche.tsx`: several targets add `minPayment + extraForTarget`; one adds `minPayment + extra`).
 */
export function monthlyPayPieces(
  targets: ReadonlyArray<{ id: string; name: string; minPayment: number; extraForTarget: number }>,
  extra: number,
  nameOf: (saved: string) => string,
  figure?: number | null,
): DetailsPiece[] {
  const out: DetailsPiece[] = [];
  targets.forEach((t, i) => {
    const name = nameOf(t.name);
    out.push(piece(`${t.id}-min-${i}`, `${name} minimum`, t.minPayment));
    const x = targets.length > 1 ? t.extraForTarget : extra;
    if (toCents(x) !== 0) out.push(piece(`${t.id}-extra-${i}`, `${name} extra`, x));
  });
  if (figure != null) {
    const gap = toCents(figure) - piecesCents(out);
    if (gap !== 0) out.push(piece("unplaced", "Not placed", fromCents(gap)));
  }
  return out;
}

export type WeeklyPlanLike = Pick<AvalancheWeeklyPlan, "weeks" | "payoffs">;
/** The weekly plan's payoff day per debt id. */
export const weeklyGoneOn = (plan: Pick<AvalancheWeeklyPlan, "payoffs"> | undefined | null) => {
  const m = new Map((plan?.payoffs ?? []).map((p) => [p.debtId, p.date] as const));
  return (id: string): string | null => m.get(id) ?? null;
};
export { monthWord };
