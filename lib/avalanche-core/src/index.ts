// Avalanche payoff simulator. Pure functions ported from the
// original H2 codebase. Input: list of active debts + extra/mo; highest interest first.
// Output: full month-by-month payoff schedule.
//
// This is the single isomorphic math engine shared by the client
// (artifacts/h2budget/src/lib/avalanche.ts re-exports it) and the server
// (artifacts/api-server/src/lib/avalancheSim.ts reuses simulate/targetIndex).
// Keep it framework-free: no DOM, no dependencies, money stays as numbers here.
// Intl appears in exactly one place — householdTime.ts, which turns an instant
// into the household's calendar date — and is built lazily there so importing
// this package costs nothing at load time.
//
// It also holds the rules both apps must share rather than copy:
// `inForecast` (which checking rows are cash), the household calendar
// (America/Chicago today, Sunday–Saturday weeks, calendar months) and the one
// spending rule (`classifyOutflow`: what is a purchase, what is a card payment).
// (PR-B1) And the money position: the daily balance walk (`walkLedger`), what
// is safe to spend until payday and this week (`computePosition`), and the
// suggested weekly cap (`deriveWeeklyLimit`).

export { inForecast } from "./forecastInclusion";
export { AMEX_TIER_LABEL, amexCardLabel, amexEffectiveTier, amexKnownWord, amexOwnName, amexTierWord, type AmexTier } from "./amexCard";
export {
  isInSnapshot,
  pendingChargeWasInBalance,
  PLAID_HELD_AHEAD_DAYS,
  type SnapshotLedgerRow,
} from "./snapshotInclusion";
export { descriptionsFuzzyEqual, tokenizeDescription } from "./descriptionMatch";
export {
  labelEvidence,
  matchPlansToRows,
  MATCH_EARLY_DAYS,
  MATCH_LATE_DAYS,
  MATCH_CONFIRMED_DESCRIPTORS,
  MATCH_OFF_CURVE_SHARE,
  MATCH_ONE_TIME_CATEGORY_DAYS,
  MATCH_PROMPT_DAYS,
  MATCH_STOP_WORDS,
  MATCH_STRICT_DAYS,
  descriptorsMatch,
  type ConfirmedRow,
  rowInMatchWindow,
  rowWithinMatchAmount,
  rowPaysPlanInFull,
  MATCH_LOOSE_MIN_CENTS,
  MATCH_LOOSE_SHARE,
  type MatchConfidence,
  type MatchEvidence,
  type MatchItem,
  type MatchPlan,
  type MatchRow,
  type MatchTier,
  type PlanRowMatch,
} from "./planMatch";
export { plansPaidInFullByName, type PaidInFull } from "./planMatch";
export { suggestSkippedPlans } from "./planMatch";
export { pairDayDelta, pairDifference, withinStrictTolerance } from "./planMatch";
export {
  bankLineStatusOf,
  isNeedsReviewResolution,
  resolutionResolvesRow,
  rowAnswersResolve,
  type BankLineStatus,
} from "./reviewStatus";
export {
  addToBankReviewTotals,
  BANK_REVIEW_BUCKETS,
  BANK_REVIEW_KINDS,
  bankReviewKindOf,
  bankReviewPlanOutcome,
  type BankReviewPlanOutcome,
  emptyBankReviewTotals,
  placeBankReviewRow,
  summarizeBankReview,
  UNCERTAIN_REASONS,
  type UncertainReason,
  type BankReviewBucket,
  type BankReviewKind,
  type BankReviewPlacement,
  type BankReviewPlanComparison,
  type BankReviewPlanRef,
  type BankReviewReason,
  type BankReviewRowInput,
  type BankReviewRowPlacement,
  type BankReviewSummary,
  type BankReviewSummaryRow,
  type BankReviewTotalsCents,
  cashVarianceOf,
  directionOfPlanKind,
  type BankReviewCashVariance,
  type BankReviewDirection,
  type BankReviewPlanKind,
  type BankReviewVarianceKind,
  type BankReviewVarianceTotals,
} from "./bankReview";
export {
  canSupersede,
  countsNowhere,
  canBeReversal,
  expiredHolds,
  isExpiredByAge,
  notCountedIdsOf,
  type NotCountedSets,
  pairPendingWithPosted,
  pairPendingWithPostedAmong,
  REVERSAL_MAX_DAYS,
  SUPERSEDE_MAX_DAYS,
  type ExpiredHoldRow,
  type ExpiredHolds,
  type ExpiredHoldsOptions,
  type SupersedeRow,
} from "./pendingSupersede";
export {
  anchorFor,
  classifyCashRows,
  heldExpiredPairs,
  isBankRow,
  type BankAccountIds,
  type CashAnchor,
  type CashRow,
  type CashRowOutcome,
  type CashRowReason,
  type CashRowsResult,
} from "./cashRows";
// (F3) The bank balance check: the comparison's own rules on top of the cash rule, and the review's answer.
export {
  BANK_CHECK_EPSILON,
  BANK_CHECK_MAX_IDS,
  BANK_CHECK_STALE_DAYS,
  bankBalanceCheckOf,
  bankCheckLedger,
  sameAnchorMoment,
  type BankBalanceCheck,
  type BankBalanceCheckArgs,
  type BankBalanceField,
  type BankCheckCountedRow,
  type BankCheckDirection,
  type BankCheckIds,
  type BankCheckLedger,
  type BankCheckLedgerInputs,
  type BankCheckReason,
  type BankCheckRecordInput,
  type BankCheckStaleReason,
  type BankCheckStatus,
} from "./bankCheck";
export {
  CARD_PAYMENT_PATTERNS,
  CARD_PAYMENT_WORD_PREFIXES,
  GENERIC_CARD_PAYMENT_PHRASES,
  POSITIONED_ISSUER_PHRASES,
  PFC_CARD_PAYMENT,
  REFUND_MARKER_WORDS,
  categoryDirectionConflict,
  classifyOutflow,
  classifyCardCredit,
  classifyRefund,
  creditAmount,
  hasRefundMarker,
  incomeAmount,
  isRefundCandidate,
  isPaymentOrTransferCredit,
  isCardLedgerRow,
  isDebtCategory,
  isExcludedCategoryName,
  isRealIncome,
  isRealSpend,
  isUncategorizedSpend,
  matchesCardPaymentPattern,
  matchesTransferPattern,
  matchesTransferPhrase,
  normalizeDescription,
  onCardAccount,
  spendAmount,
  type CardRowKind,
  type CreditKindSignals,
  type DirectionConflict,
  type DirectionOptions,
  type OutflowClassification,
  type OutflowKind,
  type OutflowRule,
  type RefundClassification,
  type RefundOptions,
  type SpendContext,
  type SpendTxn,
} from "./spendingRule";
export {
  HOUSEHOLD_TZ,
  householdDateOf,
  householdToday,
  addDaysISO,
  dayOfWeekISO,
  weekBounds,
  monthBounds,
  samePointInPeriod,
  localDateInZone,
  zonedTimeToUtc,
} from "./householdTime";
export {
  debtFreeRange,
  isCardDebt,
  milestonesFor,
  PERCENT_MILESTONES,
  monthKeyOf,
  planAssumptions,
  type Milestone,
  type MilestoneKind,
  type PlanAssumption,
  type PlanDebt,
  type RunSummary,
  type DebtFreeRange,
} from "./debtPlan";
export { finishOrder, isoDayNumber } from "./finishOrder";
export { wholePercent, wholePercentChange } from "./wholePercent";
export {
  classifyLiabilityRow,
  decomposeDelta,
  isTransferPair,
  normalizeCardAmount,
  pairTransfers,
  type DebtDeltaDecomposition,
  type DebtEvent,
  type DebtEventKind,
  type LiabilityRowInput,
  type TransferCandidate,
} from "./debtProgress";
export {
  CARD_LEDGER_SOURCES,
  MOVEMENT_COVERAGES,
  MOVEMENT_RULES,
  allowanceRemainingCents,
  spendRowOf,
  spendNetCents,
  classifyMovement,
  netAccountOf,
  type SpendRow,
  type ClassifyMovementOptions,
  type MovementClassification,
  type MovementContext,
  type MovementCoverage,
  type MovementRow,
  type MovementRule,
  type MovementTiming,
  type RefundNets,
} from "./householdMoney";
// (Q1) The words for the week's figures (also the `./glossary` subpath).
// (F2) The evidence rule: is an unfiled outflow a purchase, a payment, or unresolved?
export {
  PFC_PRIMARIES,
  PFC_WITHDRAWAL,
  PURCHASE_PFC_PRIMARIES,
  classifyEvidence,
  namesPersonToPersonRail,
  pfcOf,
  type BillSuggestionRef,
  type CarriedPfc,
  type EvidenceClass,
  type EvidenceContext,
  type EvidenceField,
  type EvidenceItem,
  type EvidenceReason,
  type EvidenceRow,
  type EvidenceSuggestion,
  type EvidenceTarget,
  type RowEvidence,
  type SuggestionKind,
} from "./evidenceRule";
export {
  rollForwardBalance,
  curveStartBalance,
  walkLedger,
  type LedgerWalkDay,
  type LedgerWalkItem,
  type LedgerWalkResult,
} from "./ledgerWalk";
export {
  PAYDAY_MAX_DAYS,
  PAYDAY_MIN_SHARE,
  POSITION_ASSUMPTIONS,
  checkedAdjustmentCents,
  computePosition,
  PLAN_EXTRA_ITEM_ID,
  lowestUntilPaydayPlanExtraAfter,
  selectPayday,
  selectNextPaycheck,
  type MoneyPosition,
  type PositionWeekAdjustment,
  type PositionEstimate,
  type PositionEvent,
  type PositionEventKind,
  type PositionFreshness,
  type PositionIncomeItem,
  type PositionInputs,
  type PositionStatus,
  type PositionWeekRow,
  type WithinPlan,
} from "./availableToSpend";

export type SimDebt = {
  id: string;
  name: string;
  apr: number;
  balance: number;
  minPayment: number;
  status?: string;
  /** Household data: a debt the plan pays before every other. Missing = false. */
  payFirst?: boolean;
};

export type SimDebtSnapshot = {
  id: string;
  name: string;
  startBalance: number;
  endBalance: number;
  interest: number;
  minPaid: number;
  extraPaid: number;
  paidOffThisMonth: boolean;
};

export type SimMonthTarget = {
  id: string;
  name: string;
  extraPaid: number;
  killedThisMonth: boolean;
};

export type SimMonth = {
  monthIndex: number;
  date: Date;
  totalInterest: number;
  totalMinsPaid: number;
  totalExtraPaid: number;
  // Back-compat: the FIRST debt that received extra this month (or null
  // when there was no extra). Prefer `targets` for new code.
  activeTargetId: string | null;
  activeTargetName: string | null;
  // Every debt that received extra this month, in the order extra
  // cascaded into them. Empty when there was no extra to spill.
  targets: SimMonthTarget[];
  totalBalanceEnd: number;
  pctPaidOff: number;
  killedThisMonth: { id: string; name: string; apr: number; minFreed: number }[];
  perDebt: SimDebtSnapshot[];
};

export type DebtKill = {
  id: string;
  name: string;
  apr: number;
  minFreed: number;
  date: Date;
  monthIndex: number;
};

export type UnderwaterDebt = {
  id: string;
  name: string;
  apr: number;
  balance: number;
  minPayment: number;
  monthlyInterest: number;
  shortfallPerMonth: number;
};

export type SimResult = {
  months: SimMonth[];
  monthsToFreedom: number;
  debtFreeDate: Date | null;
  totalInterestPaid: number;
  startingTotalBalance: number;
  startingTotalMin: number;
  killedOrder: DebtKill[];
  ranOutOfTime: boolean;
  underwater: UnderwaterDebt[];
};

export const CENTS = 0.005;
export const MAX_MONTHS = 600;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * THE ONE payoff-order rule. Debts marked pay-first come before all others; inside each group the highest APR goes
 * first and a tie goes to the smaller balance. Negative = `a` is paid before `b`. A missing `payFirst` is false.
 */
export function comparePayoff(
  a: { balance: number; apr: number; payFirst?: boolean | null },
  b: { balance: number; apr: number; payFirst?: boolean | null },
): number {
  const fa = a.payFirst === true;
  const fb = b.payFirst === true;
  if (fa !== fb) return fa ? -1 : 1;
  if (a.apr !== b.apr) return b.apr - a.apr;
  return a.balance - b.balance;
}

// The debt that takes the next dollar: pay-first rows first, then highest interest, the smaller balance wins a tie.
export function targetIndex(rows: { balance: number; apr: number; payFirst?: boolean | null }[]): number {
  let bestIdx = -1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.balance <= CENTS) continue;
    if (bestIdx === -1 || comparePayoff(r, rows[bestIdx]) < 0) bestIdx = i;
  }
  return bestIdx;
}

// A debt is "underwater" when its monthly interest exceeds its minimum
// payment, so minimums alone will never pay it off. Computed from initial
// state, independent of whether the full plan converges.
export function identifyUnderwater(debts: SimDebt[]): UnderwaterDebt[] {
  const out: UnderwaterDebt[] = [];
  for (const d of debts) {
    if ((d.status ?? "active") !== "active") continue;
    if (!Number.isFinite(d.balance) || d.balance <= CENTS) continue;
    const apr = Number.isFinite(d.apr) ? d.apr : 0;
    if (apr <= 0) continue;
    const monthlyInterest = round2(d.balance * (apr / 12));
    const minPayment = Number.isFinite(d.minPayment) ? d.minPayment : 0;
    const shortfall = round2(monthlyInterest - minPayment);
    if (shortfall <= 0) continue;
    out.push({
      id: d.id,
      name: d.name,
      apr: d.apr,
      balance: d.balance,
      minPayment: d.minPayment,
      monthlyInterest,
      shortfallPerMonth: shortfall,
    });
  }
  return out;
}

export function simulate(opts: {
  debts: SimDebt[];
  extraPerMonth: number;
  startDate?: Date;
  /**
   * (PR-D) New card charges added each month, after interest and before any
   * payment, to the highest-rate debt (`targetIndex` with pay-first ignored). Only
   * `debtFreeRange`'s third run passes it. Absent or 0 — every other caller —
   * the block that reads it never runs and the schedule is the one this
   * function has always produced (pinned in `debtPlan.test.ts`).
   */
  newChargesPerMonth?: number;
}): SimResult {
  const startDate =
    opts.startDate ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const extra = Math.max(0, opts.extraPerMonth || 0);
  const newCharges = Math.max(0, opts.newChargesPerMonth || 0);

  const work = opts.debts
    .filter((d) => (d.status ?? "active") === "active" && d.balance > CENTS)
    .map((d) => ({
      id: d.id,
      name: d.name,
      apr: d.apr,
      balance: d.balance,
      minPayment: d.minPayment,
      payFirst: d.payFirst === true,
    }));

  const startingTotalBalance = round2(work.reduce((s, d) => s + d.balance, 0));
  const startingTotalMin = round2(work.reduce((s, d) => s + d.minPayment, 0));

  const months: SimMonth[] = [];
  const killedOrder: DebtKill[] = [];
  let totalInterestPaid = 0;

  for (let m = 1; m <= MAX_MONTHS; m++) {
    const remaining = work.filter((d) => d.balance > CENTS);
    if (remaining.length === 0) break;

    const date = new Date(startDate.getFullYear(), startDate.getMonth() + (m - 1), 1);

    let monthInterest = 0;
    const perDebt: SimDebtSnapshot[] = [];
    for (const d of work) {
      if (d.balance <= CENTS) {
        perDebt.push({
          id: d.id, name: d.name,
          startBalance: 0, endBalance: 0, interest: 0,
          minPaid: 0, extraPaid: 0, paidOffThisMonth: false,
        });
        continue;
      }
      const startBal = d.balance;
      const interest = round2(startBal * (d.apr / 12));
      d.balance = round2(startBal + interest);
      monthInterest += interest;
      perDebt.push({
        id: d.id, name: d.name,
        startBalance: startBal, endBalance: d.balance, interest,
        minPaid: 0, extraPaid: 0, paidOffThisMonth: false,
      });
    }

    if (newCharges > CENTS) {
      // New charges are modelled spending, not a payment: they ignore pay-first and land by rate alone.
      const ci = targetIndex(work.map((d) => ({ balance: d.balance, apr: d.apr })));
      if (ci !== -1) {
        work[ci].balance = round2(work[ci].balance + newCharges);
        perDebt[ci].endBalance = work[ci].balance;
      }
    }

    let monthMins = 0;
    let pool = extra;
    for (let i = 0; i < work.length; i++) {
      const d = work[i];
      if (d.balance <= CENTS) {
        pool += d.minPayment;
        continue;
      }
      const pay = Math.min(d.minPayment, d.balance);
      d.balance = round2(d.balance - pay);
      monthMins += pay;
      perDebt[i].minPaid = pay;
      perDebt[i].endBalance = d.balance;
    }

    let monthExtra = 0;
    let activeTargetId: string | null = null;
    let activeTargetName: string | null = null;
    const targetOrder: { id: string; name: string }[] = [];
    const extraByTarget = new Map<string, number>();
    while (pool > CENTS) {
      const idx = targetIndex(work);
      if (idx === -1) break;
      const d = work[idx];
      if (!extraByTarget.has(d.id)) {
        targetOrder.push({ id: d.id, name: d.name });
        extraByTarget.set(d.id, 0);
      }
      if (activeTargetId === null) {
        activeTargetId = d.id;
        activeTargetName = d.name;
      }
      const pay = Math.min(pool, d.balance);
      d.balance = round2(d.balance - pay);
      pool = round2(pool - pay);
      monthExtra += pay;
      extraByTarget.set(d.id, round2((extraByTarget.get(d.id) ?? 0) + pay));
      perDebt[idx].extraPaid = round2(perDebt[idx].extraPaid + pay);
      perDebt[idx].endBalance = d.balance;
    }

    const killedThisMonth: SimMonth["killedThisMonth"] = [];
    for (let i = 0; i < work.length; i++) {
      const d = work[i];
      const wasAliveAtMonthStart = perDebt[i].startBalance > CENTS;
      const alreadyKilled = killedOrder.some((k) => k.id === d.id);
      if (wasAliveAtMonthStart && d.balance <= CENTS && !alreadyKilled) {
        perDebt[i].paidOffThisMonth = true;
        const entry: DebtKill = {
          id: d.id, name: d.name, apr: d.apr,
          minFreed: d.minPayment, date, monthIndex: m,
        };
        killedOrder.push(entry);
        killedThisMonth.push({ id: entry.id, name: entry.name, apr: entry.apr, minFreed: entry.minFreed });
      }
    }

    const totalBalanceEnd = round2(work.reduce((s, d) => s + d.balance, 0));
    totalInterestPaid = round2(totalInterestPaid + monthInterest);

    const targets: SimMonthTarget[] = targetOrder.map((t) => ({
      id: t.id,
      name: t.name,
      extraPaid: extraByTarget.get(t.id) ?? 0,
      killedThisMonth: killedThisMonth.some((k) => k.id === t.id),
    }));

    months.push({
      monthIndex: m,
      date,
      totalInterest: round2(monthInterest),
      totalMinsPaid: round2(monthMins),
      totalExtraPaid: round2(monthExtra),
      activeTargetId,
      activeTargetName,
      targets,
      totalBalanceEnd,
      pctPaidOff: startingTotalBalance > 0
        ? Math.max(0, Math.min(1, 1 - totalBalanceEnd / startingTotalBalance))
        : 1,
      killedThisMonth,
      perDebt,
    });

    if (totalBalanceEnd <= CENTS) break;
  }

  const last = months[months.length - 1];
  const ranOutOfTime = months.length === MAX_MONTHS && (last?.totalBalanceEnd ?? 0) > CENTS;
  const monthsToFreedom = ranOutOfTime ? Infinity : months.length;
  const debtFreeDate = ranOutOfTime || months.length === 0 ? null : last.date;

  const underwater = identifyUnderwater(opts.debts);

  return {
    months,
    monthsToFreedom,
    debtFreeDate,
    totalInterestPaid,
    startingTotalBalance,
    startingTotalMin,
    killedOrder,
    ranOutOfTime,
    underwater,
  };
}

// Runs `simulate`; if it hits MAX_MONTHS and some (but not all) debts are
// underwater, re-runs on the solvable subset so callers get finite numbers.
// The full underwater list is re-attached for banners/captions.
export function simulateWithSolvableFallback(opts: {
  debts: SimDebt[];
  extraPerMonth: number;
  startDate?: Date;
}): {
  sim: SimResult;
  usingSolvableSubset: boolean;
  effectiveDebts: SimDebt[];
  excludedUnderwaterCount: number;
} {
  const rawSim = simulate(opts);
  const underwaterIds = new Set(rawSim.underwater.map((u) => u.id));
  const activeCount = opts.debts.filter(
    (d) => (d.status ?? "active") === "active",
  ).length;
  const usingSolvableSubset =
    rawSim.ranOutOfTime &&
    underwaterIds.size > 0 &&
    underwaterIds.size < activeCount;
  if (!usingSolvableSubset) {
    return {
      sim: rawSim,
      usingSolvableSubset: false,
      effectiveDebts: opts.debts,
      excludedUnderwaterCount: 0,
    };
  }
  const effectiveDebts = opts.debts.filter((d) => !underwaterIds.has(d.id));
  const fallback = simulate({ ...opts, debts: effectiveDebts });
  return {
    sim: { ...fallback, underwater: rawSim.underwater },
    usingSolvableSubset: true,
    effectiveDebts,
    excludedUnderwaterCount: rawSim.underwater.length,
  };
}

// Minimums-only sim: each debt pays exactly its own min every month, with
// no cascade of freed minimums into the next debt. Returns the same shape
// as `simulate`.
export function simulateMinimumsOnly(opts: {
  debts: SimDebt[];
  startDate?: Date;
}): SimResult {
  const startDate =
    opts.startDate ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const work = opts.debts
    .filter((d) => (d.status ?? "active") === "active" && d.balance > CENTS)
    .map((d) => ({
      id: d.id,
      name: d.name,
      apr: d.apr,
      balance: d.balance,
      minPayment: d.minPayment,
      payFirst: d.payFirst === true,
    }));
  const startingTotalBalance = round2(work.reduce((s, d) => s + d.balance, 0));
  const startingTotalMin = round2(work.reduce((s, d) => s + d.minPayment, 0));
  const months: SimMonth[] = [];
  const killedOrder: DebtKill[] = [];
  let totalInterestPaid = 0;

  for (let m = 1; m <= MAX_MONTHS; m++) {
    const remaining = work.filter((d) => d.balance > CENTS);
    if (remaining.length === 0) break;
    const date = new Date(startDate.getFullYear(), startDate.getMonth() + (m - 1), 1);

    let monthInterest = 0;
    let monthMins = 0;
    const perDebt: SimDebtSnapshot[] = [];
    for (const d of work) {
      if (d.balance <= CENTS) {
        perDebt.push({
          id: d.id, name: d.name,
          startBalance: 0, endBalance: 0, interest: 0,
          minPaid: 0, extraPaid: 0, paidOffThisMonth: false,
        });
        continue;
      }
      const startBal = d.balance;
      const interest = round2(startBal * (d.apr / 12));
      let bal = round2(startBal + interest);
      monthInterest += interest;
      const pay = Math.min(d.minPayment, bal);
      bal = round2(bal - pay);
      monthMins += pay;
      d.balance = bal;
      perDebt.push({
        id: d.id, name: d.name,
        startBalance: startBal, endBalance: bal, interest,
        minPaid: pay, extraPaid: 0, paidOffThisMonth: false,
      });
    }

    const killedThisMonth: SimMonth["killedThisMonth"] = [];
    for (let i = 0; i < work.length; i++) {
      const d = work[i];
      const wasAliveAtMonthStart = perDebt[i].startBalance > CENTS;
      const alreadyKilled = killedOrder.some((k) => k.id === d.id);
      if (wasAliveAtMonthStart && d.balance <= CENTS && !alreadyKilled) {
        perDebt[i].paidOffThisMonth = true;
        const entry: DebtKill = {
          id: d.id, name: d.name, apr: d.apr,
          minFreed: d.minPayment, date, monthIndex: m,
        };
        killedOrder.push(entry);
        killedThisMonth.push({ id: entry.id, name: entry.name, apr: entry.apr, minFreed: entry.minFreed });
      }
    }

    const totalBalanceEnd = round2(work.reduce((s, d) => s + d.balance, 0));
    totalInterestPaid = round2(totalInterestPaid + monthInterest);
    months.push({
      monthIndex: m,
      date,
      totalInterest: round2(monthInterest),
      totalMinsPaid: round2(monthMins),
      totalExtraPaid: 0,
      activeTargetId: null,
      activeTargetName: null,
      targets: [],
      totalBalanceEnd,
      pctPaidOff: startingTotalBalance > 0
        ? Math.max(0, Math.min(1, 1 - totalBalanceEnd / startingTotalBalance))
        : 1,
      killedThisMonth,
      perDebt,
    });
    if (totalBalanceEnd <= CENTS) break;
  }

  const last = months[months.length - 1];
  const ranOutOfTime = months.length === MAX_MONTHS && (last?.totalBalanceEnd ?? 0) > CENTS;
  const monthsToFreedom = ranOutOfTime ? Infinity : months.length;
  const debtFreeDate = ranOutOfTime || months.length === 0 ? null : last.date;
  const underwater = identifyUnderwater(opts.debts);

  return {
    months,
    monthsToFreedom,
    debtFreeDate,
    totalInterestPaid,
    startingTotalBalance,
    startingTotalMin,
    killedOrder,
    ranOutOfTime,
    underwater,
  };
}

// Smallest monthly extra (dollars) that pays off all active debts within
// `maxMonths`, highest interest first. Returns null when no amount works.
export function findExtraForPayoff(
  debts: SimDebt[],
  maxMonths = 60,
): number | null {
  const active = debts.filter((d) => (d.status ?? "active") === "active" && d.balance > CENTS);
  if (active.length === 0) return 0;
  const totalBalance = active.reduce((s, d) => s + d.balance, 0);
  // Upper bound: pay off everything in one month at most.
  let lo = 0;
  let hi = Math.max(totalBalance, 1000);
  // Sanity: try the upper bound first.
  const top = simulate({ debts, extraPerMonth: hi });
  if (top.ranOutOfTime || top.monthsToFreedom > maxMonths) {
    // Even paying off the entire balance in a month isn't enough? unlikely.
    return Math.ceil(hi);
  }
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const r = simulate({ debts, extraPerMonth: mid });
    if (r.ranOutOfTime || r.monthsToFreedom > maxMonths) lo = mid;
    else hi = mid;
    if (hi - lo < 25) break;
  }
  return Math.ceil(hi / 25) * 25;
}

export function monthsIfMinOnly(debt: SimDebt): number | null {
  const r = debt.apr / 12;
  const P = debt.balance;
  const M = debt.minPayment;
  if (P <= 0) return 0;
  if (M <= 0) return null;
  if (r <= 0) return Math.ceil(P / M);
  if (M <= P * r) return null;
  const n = -Math.log(1 - (r * P) / M) / Math.log(1 + r);
  return Math.ceil(n);
}

export function interestIfMinOnly(debt: SimDebt): number | null {
  const months = monthsIfMinOnly(debt);
  if (months === null) return null;
  return round2(months * debt.minPayment - debt.balance);
}

export function dailyInterest(debt: SimDebt): number {
  return round2((debt.balance * debt.apr) / 365);
}

export function sortDebts<T extends SimDebt>(debts: T[]): T[] {
  return [...debts].sort(comparePayoff);
}

// ── The debt-balance basis ──────────────────────────────────────────────────

/**
 * ⭐ THE ONE DEBT-BALANCE BASIS FOR THE WHOLE PRODUCT — CLIENT *AND* SERVER.
 *
 * ⚠️ THIS IS A MOVE, NOT A NEW CALCULATION. The body is the #421 helper
 * verbatim, which shipped file-local inside `pages/avalanche.tsx`, moved to
 * `artifacts/h2budget/src/lib/debtBalance.ts` in C3, and lands here in C10.
 * Each move widened who could reach it; nothing changed what it computes.
 *
 * It lives in `avalanche-core` — not in the web app, not in an api-server lib —
 * because this package is already the single isomorphic math engine both sides
 * import (see the file header, and `payoffPct` below). A copy on each side
 * would agree the day it was written and drift the first time one was edited;
 * that drift is the exact bug this PR closes. The client's
 * `lib/debtBalance.ts` now re-exports these, so "one implementation on the
 * client and one on the server" is satisfied by there being **one, shared**.
 *
 * Brad's call (2026-08-23): **net the pending payments everywhere.**
 *
 * ⚠️ STRUCTURAL, NOT NOMINAL, TYPES. A caller may hand us an API `Debt`
 * (strings, `pendingPaymentTotal` present) or a raw Drizzle debt row (no such
 * column). A row that cannot carry pending simply nets zero and returns its
 * reported balance — the same number it returned before — so passing an
 * un-enriched row is safe, merely un-netted. Server callers that want the
 * netting must enrich first (`lib/debtPending.ts`).
 */
// (Dashboard refinement) The two functions and their type live in
// `./pendingDebt` (a sub-path export, like `./householdTime`), so the web app's
// landing can net a debt balance without pulling this whole module — the
// payoff simulator with it — into its entry chunk. Re-exported here, unchanged.
import { effectiveDebtBalance, inPayoffPopulation, isPaidOffDebt, payoffBasisOf, type PendingAwareDebt } from "./pendingDebt";
export {
  effectiveDebtBalance,
  inPayoffPopulation,
  isPaidOffDebt,
  payoffBasisOf,
  pendingPaymentTotalOf,
  type PendingAwareDebt,
} from "./pendingDebt";

// ── Payoff progress ─────────────────────────────────────────────────────────

/**
 * ⭐ THE ONE NUMBER THE LANDING IS ALLOWED TO SHOW, AND ITS ONLY DEFINITION.
 *
 * ⚠️ THIS IS A MOVE, NOT A NEW CALCULATION. Every line below is the expression
 * that already shipped in `artifacts/h2budget/src/pages/landing.tsx`
 * (`AvalancheTile.overallPaid` — the "% paid" the Future Goal tile has been
 * rendering), lifted here verbatim so the server can serve it on `/api/spine`
 * without the client fetching every debt BALANCE just to derive a percentage.
 * The standing rule is that no landing-facing surface may carry an amount owed;
 * the only way to honour that AND keep the number is to compute the ratio where
 * the balances already live and ship only the ratio.
 *
 * ⚠️ (WP4b) EACH DEBT IS MEASURED AGAINST `max(originalBalance, owed now)`
 * (`payoffBasisOf`), NOT its anchor alone. A balance can exceed its own anchor —
 * a card charged back up past the peak we recorded, or one put on the plan
 * while it read $0.00 (the anchor is written only while it is null, so it stays
 * "0.00"). Such a debt is 0% paid of what it owes now: never a negative
 * contribution, and never dropped from the ratio — every active debt is in it,
 * the same debts "$X left" sums. (Before WP4b a debt with no anchor, or an
 * anchor of 0, was left out of both sides.)
 *
 * ⚠️ (C10) THE BALANCE SIDE IS THE **NETTED** BALANCE. A payment you have
 * already made and tagged counts as progress the moment you tag it, not weeks
 * later when the creditor gets around to reporting it — that is Brad's
 * 2026-08-23 call, applied here so the landing's "% paid" and the Avalanche
 * hero (both of which read this one number off the spine) move the moment a
 * payment is recorded. Callers must pass rows carrying `pendingPaymentTotal`
 * to get the netting; a row without it nets zero and behaves exactly as before.
 *
 * Returns percent in [0, 100] (NOT a 0–1 fraction), or `null` when no active
 * debt has a basis (none owes anything or carries an anchor) — `null` means
 * "nothing to show", never "0% paid".
 *
 * (2026-12-19) A FINISHED debt (`isPaidOffDebt`: archived, $0, anchored) also counts: its whole anchor is added to the basis and none of it is owed.
 */
export function payoffPct(
  debts: Array<
    PendingAwareDebt & {
      originalBalance?: number | string | null;
      status?: string | null;
    }
  >,
): number | null {
  // ⭐ (WP4b) Every ACTIVE debt (`inPayoffPopulation`) — the population "$X
  // left" sums — plus every FINISHED debt (`isPaidOffDebt`, whole anchor paid), each active one measured against the larger of its anchor and what it
  // owes now (`payoffBasisOf`). A debt anchored at $0.00 counts as 0% paid of
  // what it owes; it is never dropped.
  let sumBasis = 0;
  let sumOwed = 0;
  for (const d of debts) {
    if (isPaidOffDebt(d)) {
      // A finished debt keeps counting (owner, 2026-12-19): its anchor is all paid, so it adds to the basis and to what has been paid.
      sumBasis += Number(d.originalBalance);
      continue;
    }
    if (!inPayoffPopulation(d)) continue;
    const basis = payoffBasisOf(d);
    if (basis <= 0) continue;
    sumBasis += basis;
    sumOwed += effectiveDebtBalance(d);
  }
  if (sumBasis <= 0) return null;
  return Math.max(0, Math.min(1, (sumBasis - sumOwed) / sumBasis)) * 100;
}
// (PR-B2, decision 7) The everyday hooks: the funding bills become date hooks,
// each occurrence replaced by the card payoff it stands for.
export {
  accruedByCents,
  allocateHookPayments,
  capHookObligationsAtBalance,
  cardOwedNowCents,
  creditOutsideCardBalanceRead,
  hookOccurrenceAmounts,
  hookPeriodOf,
  namesCardIssuer,
  nextHookOccurrence,
  payoffsPaidBy,
  outsideCardBalanceRead,
  readEverydayHooks,
  type CardBalanceRead,
  type CardBalanceRow,
  type DuePayoff,
  type HookAllocation,
  type HookObligation,
  type HookOccurrenceAmounts,
  type HookOccurrenceFacts,
  type HookPaymentEvidence,
  type EverydayHook,
  type EverydayHooks,
  type HookCadence,
  type Payoff,
  type PayoffPaymentRow,
} from "./everydayHooks";
// (Stage 9) Category membership of an everyday hook's spending (no tags, no plans).
export { categorySpentCents, hookCategoryIds, isSpendCoverage, type CategorySpendRow } from "./categorySpend";
// (WSPLIT) The weekly everyday amount, split across categories: the rule, in whole cents.
export {
  dollarsToCents,
  isValidWeeklySplit,
  splitOccurrenceCents,
  apportionCents,
  WEEKLY_BY_DAYS_FROM,
  weeklyMonthPlan,
  weeklyMonthTotalCents,
  type WeeklyMonthPlan,
  weeklySplitProblem,
  weeklySplitTotalCents,
  type WeeklySplitCentsLine,
  type WeeklySplitProblem,
} from "./weeklySplit";
// (F5) The card's own ledger: which card a payment reached, and the debt minimums it paid.
export {
  CARD_CREDIT_PAIR_AFTER,
  CARD_CREDIT_PAIR_BEFORE,
  CARD_MINIMUM_CLOSE_DAYS,
  canPairCardCredit,
  minimumStatementCloseISO,
  minimumsPaidByCardLedger,
  pairCardPaymentCredits,
  paymentNamesCardIssuer,
  shiftMonthsISO,
  type CardLedgerCredit,
  type CardLedgerMinimum,
  type CardLedgerMinimumPaid,
  type CardLedgerOutflow,
  type CardLedgerPayment,
} from "./cardLedger";

// (PR-E) The daily progress metrics: pure sums over assembled inputs.
export {
  METRICS_VERSION,
  POINT_IN_TIME_FIELDS,
  accountsSilentDaysOf,
  computeDailyMetrics,
  discretionaryCents,
  keepPointInTime,
  monthStartOf,
  type DailyMetrics,
  type DailyMetricsInputs,
  type MetricsGoalRow,
  type MetricsSnapshotRow,
  type MetricsSpendRow,
  type MetricsWithinPlan,
  type WatchDayMetrics,
} from "./metrics";

// (PR-C) Goals and reserves: the reserve the money position holds back, the
// weekly-limit derivation's goals line, progress and the goal_behind rule.
export {
  GOAL_BEHIND_DEN,
  GOAL_BEHIND_NUM,
  GOAL_DAYS_PER_YEAR,
  GOAL_KINDS,
  GOAL_STATUSES,
  goalCurrentCents,
  goalProgress,
  goalReserveCents,
  goalsMonthlyCents,
  reservesHeldCents,
  type GoalKind,
  type GoalMathRow,
  type GoalProgress,
  type GoalStatus,
} from "./goals";

// (Watch W1) The one "over budget" rule, shared by the Overview card and the Watch checks.
export * from "./envelopeOver";
export * from "./debtBasis";
export * from "./categoryGroup";
export * from "./plainDate";

// (Watch W3) What is normal: the statistics the Watch learns from a household's own history.
export * from "./learnStats";
export * from "./rankedFixes";

// (Watch W7) The "can we afford it" evaluator, restored from before the Afford sheet was retired: the consultant (Ask) reads it.
export {
  AFFORD_ASSUMPTIONS,
  AFFORD_PURCHASE_ITEM_ID,
  AFFORD_TIGHT_PERCENT,
  AffordInputError,
  composeCutRun,
  debtFreeRangeWithCut,
  evaluateAfford,
  simulateWithCut,
  type AffordBaseline,
  type AffordCategoryPlan,
  type AffordDebtEffect,
  type AffordDelta,
  type AffordFigures,
  type AffordInputErrorCode,
  type AffordPurchase,
  type AffordResult,
  type AffordVerdict,
  type CutRange,
  type CutRun,
  type CutRunOptions,
} from "./affordScenario";

export {
  NO_CARD_PREFS,
  cardShortName,
  cardTitle,
  debtDisplayName,
  isCardAccount,
  mask as accountMask,
  nameWithMask as accountNameWithMask,
  productName as cardProductName,
  type CardNamePrefs,
  type CardRef,
  type DebtNameInput,
} from "./cardName";
export { OWN_TRANSFER_DAYS, ownTransferBlocked, ownTransferEvidence, pairOwnAccountTransfers, type OwnTransferAccountName, type OwnTransferRow } from "./ownTransfers";

// (Get it back) Card fees, credits, rewards and perks: pure sums over household rows.
export * from "./getItBack";
