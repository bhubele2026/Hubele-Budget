// ⭐ PENDING-AWARE DEBT BALANCE — moved verbatim from `index.ts` (which
// re-exports it), so a caller can import these without the rest of the
// package. See the long note above the re-export in `index.ts` for why the
// netting exists (Brad's call, 2026-08-23: net the pending payments everywhere).
// No dependency.

export type PendingAwareDebt = {
  balance: number | string;
  pendingPaymentTotal?: number | string | null;
};

/**
 * The portion of a debt's reported balance the user has already paid but the
 * creditor has not reported yet.
 */
export function pendingPaymentTotalOf(d: PendingAwareDebt): number {
  return d.pendingPaymentTotal != null ? Number(d.pendingPaymentTotal) || 0 : 0;
}

/**
 * (#421) Tagged checking-account payments to a debt show up immediately even
 * before the creditor reports the new balance via Plaid. We subtract any
 * pendingPaymentTotal from the reported balance so the avalanche math, the
 * totals, and the projected payoff dates reflect what the user has already
 * paid — clamped at zero so a tagging mistake can't push the balance below 0.
 */
export function effectiveDebtBalance(d: PendingAwareDebt): number {
  const reported = Number(d.balance) || 0;
  const pending = pendingPaymentTotalOf(d);
  return Math.max(0, reported - pending);
}

/**
 * ⭐ (WP4b) THE DEBTS ON THE PAYOFF PLAN: every ACTIVE debt — one population for
 * every figure ("$X left" and the names it covers, the Avalanche rows and their
 * Totals, "% paid", the milestones), so no figure drops money another counts.
 * An archived debt that still owes, or has no starting balance (taken off the
 * plan), is out of all of them. ONE exception, by owner decision (2026-12-19):
 * a FINISHED debt (`isPaidOffDebt`: archived, $0, anchored) is not on the plan
 * but keeps counting as paid in "% paid" (`payoffPct`) and its milestones; it
 * never joins "$X left", the plan rows or the minimums. A missing status reads as active, as the plan's other filters read it (the
 * server always sends one).
 *
 * History: WP4 also required an anchor (`originalBalance > 0`). The anchor is
 * written only while it is null, so a card put on the plan while it read $0.00
 * kept "0.00" after Plaid raised its balance — and dropped out of "$X left"
 * while the Accounts row, the Avalanche table and Reports still counted it.
 * (Before WP4 the filter was `status !== "paid_off"`, which nothing writes, so
 * every archived debt counted; today only a finished one does, and only in "% paid".)
 */
export function inPayoffPopulation(d: { status?: string | null }): boolean {
  return (d.status ?? "active") === "active";
}

/**
 * ⭐ A FINISHED DEBT (owner's decision, 2026-12-19): archived, owing nothing (≤ $0.005, netted) and carrying an anchor (`originalBalance` above 0).
 * It is PAID, and keeps counting toward "% paid" (its anchor is in both the basis and the paid amount) and shows on the Debt picture as a paid
 * cluster. An archived debt that still owes something, or has no anchor, was taken off the plan, not paid: it stays out of every figure.
 * ONE function owns the rule; nothing else decides it. It never puts a debt back on the plan: `inPayoffPopulation` is unchanged.
 */
export function isPaidOffDebt(d: PendingAwareDebt & { originalBalance?: number | string | null; status?: string | null }): boolean {
  return (d.status ?? "active") === "archived" && effectiveDebtBalance(d) <= 0.005 && (Number(d.originalBalance ?? 0) || 0) > 0;
}

/**
 * ⭐ (WP4b) WHAT A DEBT'S "% PAID" IS MEASURED AGAINST: the larger of its anchor
 * (`originalBalance`) and what it owes now, netted ({@link effectiveDebtBalance}).
 * A debt that owes more than its anchor — put on the plan at $0.00, or charged
 * back up past it — is 0% paid of what it owes now: in the figure, never dropped
 * and never negative. 0 for a debt that owes nothing and has no anchor.
 * Stored anchors are never rewritten; this is only how they are read.
 */
export function payoffBasisOf(d: PendingAwareDebt & { originalBalance?: number | string | null }): number {
  return Math.max(Math.max(0, Number(d.originalBalance ?? 0) || 0), effectiveDebtBalance(d));
}
