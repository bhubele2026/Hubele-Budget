// ⭐ (click-in 2) THE ROWS BEHIND BANKING'S FIGURES.
//
//   In / Out          `readLedgerFlowRows`: the very SQL `readLedgerTotals` adds `moneyIn` / `moneyOut` from (the same
//                     register, the same overrides, the same filter), listed. So the rows add up to the figure to the cent.
//   Planned chips     `classifyPlannedMonth`: the one placing `computePlannedMonth` counts from, listed (done, skipped,
//                     not in, late). A chip is a COUNT of planned items, so the answer lists the items (label, due day,
//                     amount) rather than transactions.
// Both read the account and period the way `GET /banking/review` does (`buildBankingReview`): the same ledger scope, the same
// 90-day cash signal. Read only; no Plaid call.
import { computeCashSignalDetailed } from "./cashSignal";
import { POSITION_HORIZON_DAYS } from "./moneyPosition";
import { checkLedgerFilter, readLedgerFlowRows, resolveLedgerScope, loadRegister, LedgerRequestError, isCalendarDay, money } from "./bankLedger";
import { BANKING_REVIEW_MAX_DAYS } from "./bankingReview";
import { classifyPlannedMonth, type PlannedBucket } from "./plannedMonth";
import { answerOf, type ClickInAnswer } from "./clickInRows";

async function scopeOf(householdId: string, ownerUserId: string, account: string | undefined) {
  const cashPromise = Promise.resolve(computeCashSignalDetailed(householdId, ownerUserId, { horizonDays: POSITION_HORIZON_DAYS }));
  cashPromise.catch(() => {});
  const scope = await resolveLedgerScope(householdId, ownerUserId, account, { signal: cashPromise.then((c) => c.signal) });
  return { scope, cashPromise };
}

function checkRange(from: string, to: string): void {
  if (!isCalendarDay(from) || !isCalendarDay(to)) throw new LedgerRequestError(400, "invalid_range", "from and to must be YYYY-MM-DD dates");
  if (from > to) throw new LedgerRequestError(400, "invalid_range", "from must be on or before to");
  // The same cap as the figure this explains (`GET /banking/review`): a rows list is never wider than the figure it opens.
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > BANKING_REVIEW_MAX_DAYS) throw new LedgerRequestError(400, "range_too_long", `at most ${BANKING_REVIEW_MAX_DAYS} days from from to to`);
}

export async function buildFlowRows(
  householdId: string,
  ownerUserId: string,
  q: { account?: string | undefined; from: string; to: string; dir: "in" | "out"; limit?: number | undefined },
): Promise<ClickInAnswer & { dir: "in" | "out"; period: { from: string; to: string } }> {
  checkRange(q.from, q.to);
  const { scope } = await scopeOf(householdId, ownerUserId, q.account);
  const register = await loadRegister(scope);
  const rows = await readLedgerFlowRows(scope, checkLedgerFilter({ from: q.from, to: q.to }), q.dir, register);
  const answer = await answerOf(
    householdId,
    rows.map((r) => ({ txId: r.id, date: r.date, description: r.description, plaidAccountId: r.plaidAccountId, categoryId: r.categoryId, pending: r.pending, cents: r.cents })),
    q.limit,
    ownerUserId,
  );
  return { dir: q.dir, period: { from: q.from, to: q.to }, ...answer };
}

export type PlannedRowsBucket = Exclude<PlannedBucket, "upcoming">;

export interface PlannedPiece {
  id: string;
  label: string;
  dueDate: string;
  /** Signed dollars as the plan states them (money in is positive); null when the plan has no size. */
  planned: string | null;
  /** The plan's own word for where it stands. */
  state: string;
}

export async function buildPlannedRows(
  householdId: string,
  ownerUserId: string,
  q: { account?: string | undefined; to: string; bucket: PlannedRowsBucket },
): Promise<{ bucket: PlannedRowsBucket; month: string; count: number; total: string; pieces: PlannedPiece[] }> {
  if (!isCalendarDay(q.to)) throw new LedgerRequestError(400, "invalid_range", "to must be a YYYY-MM-DD date");
  const { scope, cashPromise } = await scopeOf(householdId, ownerUserId, q.account);
  const month = q.to.slice(0, 7);
  // The Planned card exists only for the forecast account (the review's `comparisonAvailable`).
  if (!scope.snapshotAccount) return { bucket: q.bucket, month, count: 0, total: "0.00", pieces: [] };
  const ledger = (await cashPromise).ledger;
  const pieces = classifyPlannedMonth(ledger.planOccurrences, ledger.todayISO, q.to)
    .filter((p) => p.bucket === q.bucket)
    .map(({ occurrence: o }) => ({
      id: o.planKey,
      label: o.label,
      dueDate: o.dueDate,
      planned: o.amount == null ? null : o.amount.toFixed(2),
      state: o.fate,
    }));
  const totalCents = pieces.reduce((t, p) => t + (p.planned == null ? 0 : Math.round(Number(p.planned) * 100)), 0);
  return { bucket: q.bucket, month, count: pieces.length, total: money(totalCents), pieces };
}
