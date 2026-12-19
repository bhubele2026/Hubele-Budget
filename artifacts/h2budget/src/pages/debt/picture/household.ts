// A MADE-UP household for the Picture's tests: invented debts, invented figures, no real person or card.
import type { Debt } from "@workspace/api-client-react";
import { debtToSim, remainingDebtTotal } from "@/lib/debtBalance";
import { simulateWithSolvableFallback } from "@/lib/avalanche";

const row = (id: string, name: string, balance: number, apr: number, min: number): Debt =>
  ({ id, name, balance: String(balance), apr: String(apr), minPayment: String(min), status: "active", type: "other", plaidAccountId: null, pendingPaymentTotal: "0" }) as unknown as Debt;

export const DEBTS: Debt[] = [
  row("d1", "Store card", 4200, 0.2999, 130),
  row("d2", "Rewards card", 7600, 0.2749, 230),
  row("d3", "Travel card", 6300, 0.2499, 190),
  row("d4", "Personal loan", 18000, 0.145, 620),
  row("d5", "Car loan", 12400, 0.069, 380),
  row("d6", "Furniture plan", 2400, 0, 200),
];
export const EXTRA = 1250;

export function planFor(debts: Debt[] = DEBTS, extra = EXTRA) {
  const fallback = simulateWithSolvableFallback({ debts: debts.map(debtToSim), extraPerMonth: extra });
  return { sim: fallback.sim, total: remainingDebtTotal(debts) };
}
