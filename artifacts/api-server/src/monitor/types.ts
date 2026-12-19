import type { MoneyPosition } from "@workspace/avalanche-core";

// (AI-3) The proactive monitor's vocabulary. Every detector is a pure function
// of `MonitorFacts` and returns `Finding[]`; nothing here calls a model, a
// database or the clock. A finding carries REFS (ids) and FIGURES (numbers) —
// never a merchant string — so it is safe to log, to store and to hand to a
// model later.

export type FindingKind =
  | "bill_increase"
  | "category_acceleration"
  | "shortfall_before_income"
  | "duplicate_charge"
  | "goal_behind"
  | "limit_near"
  | "bank_stale"
  // (Watch W1)
  | "weekly_line"
  | "weekly_total"
  | "monthly_line"
  | "repeat_unplanned"
  | "new_subscription"
  | "big_charge"
  | "bill_late"
  | "cash_under_cushion"
  | "debt_pace"
  | "card_creep";

export type FindingSeverity = "info" | "watch" | "high";
export type FindingConfidence = "estimate" | "confirmed";

export const SEVERITY_RANK: Record<FindingSeverity, number> = { info: 0, watch: 1, high: 2 };

export interface Finding {
  kind: FindingKind;
  /** `kind:targetRef:periodBucket` — unique per household. */
  dedupeKey: string;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  /** Ids and numbers only. */
  payload: Record<string, unknown>;
}

/** One paid occurrence of a bill: a confirmed match (`matched`) or a tier-2 pair (`paired`). */
export interface BillPayment {
  date: string;
  /** Positive dollars. */
  amount: number;
  source: "matched" | "paired";
  txnId: string;
}

export interface BillFacts {
  itemId: string;
  active: boolean;
  /** Pays down a debt: a minimum that moves with the balance is not a "bill increase". */
  debtLinked: boolean;
  /** Newest first, at most 7. */
  payments: BillPayment[];
}

export interface CategoryFacts {
  categoryId: string;
  /** Month-to-date spend, dollars. */
  spentMtd: number;
  /** This month's budget line, dollars (0 = no line). */
  planned: number;
  /** Average of the trailing months' spend, dollars; null with no history. */
  trailingMonthlyAvg: number | null;
  /** A bill's category: paid in lumps on schedule, watched by bill_increase instead. */
  isBillCategory: boolean;
}

export interface RecentRow {
  id: string;
  /** YYYY-MM-DD. */
  date: string;
  /** Epoch ms of the posting instant when known, else noon UTC of `date`. */
  whenMs: number;
  /** Signed dollars: outflows negative. */
  amount: number;
  /** `merchantSignature(description)` — compared, never stored or logged. */
  signature: string;
}

/** (PR-C) A goal as the goal_behind detector reads it: the row's figures and its current amount. */
export interface GoalFacts {
  goalId: string;
  kind: string;
  status: string;
  targetAmount: number | string | null;
  manualCurrentAmount: number | string;
  plaidAccountId: string | null;
  monthlyContribution: number | string;
  targetDate: string | null;
  reservedInChecking: boolean;
  /** Dollars: the backing account's balance or the typed amount; null when unknown. */
  current: number | string | null;
}

/** (Watch W1) A posted charge, as the Watch's checks read it. `spend` is positive dollars. */
export interface WatchCharge {
  id: string;
  date: string;
  spend: number;
  /** `merchantSignature(description)`: compared and hashed, never stored. */
  signature: string;
  categoryId: string | null;
}

/** (Watch W1) One weekly split line with this week's spend. */
export interface WatchWeekLine {
  categoryId: string;
  name: string;
  /** The line's weekly amount, dollars. */
  amount: number;
  /** Spent this week (Sun to Sat) in the line's category, dollars (`buildSpendingFacts`, the spine's week). */
  spent: number;
}

/** (Watch W1) What the new checks read beyond the six detectors' facts. Every figure is another function's. */
export interface WatchFacts {
  bank: {
    bankToday: number | null;
    /** The newest stored bank sync (ISO), null when none. */
    dataAsOf: string | null;
    lowestProjected: number;
    lowestDate: string | null;
    cashBuffer: number;
  };
  week: { start: string; end: string; lines: WatchWeekLine[] | null; weeklyAmount: number | null };
  /** The Budget month's lines, as `GET /budget/months/:m` returns them (the slice the over rule reads). */
  monthLines: import("@workspace/avalanche-core").MonthLineLike[];
  weeklyCategoryIds: string[];
  lateItems: Array<{
    key: string;
    itemId: string;
    label: string;
    dueDate: string;
    planned: string | null;
    /** The ledger's fate for it (`suggested`, `partial`, `on_curve`, ...) and the plan's kind. */
    fate: string;
    eventKind: "income" | "expense";
  }>;
  /** Posted purchases, as the pages count them (`buildSpendingFacts(...).spendRows`), oldest first. */
  charges: WatchCharge[];
  /** Categories a weekly split line or a budgeted (plan above $0) monthly line covers. */
  /** The Budget month's "Avalanche payment" line: paid so far and planned, dollars; null when there is no such line. */
  avalanche: { mtd: number; planMonthly: number } | null;
  /** Σ effective (netted) debt balances over every debt: the figure the daily record and the Debt page total; null when there is no debt. */
  debtTotal: number | null;
  budgetedCategoryIds: string[];
  /** Active recurring items' category and size: a charge in that category near that size is the item. */
  plannedItems: Array<{ categoryId: string; amount: number }>;
  /** Transactions a plan or a confirmed answer already covers. */
  plannedTxnIds: string[];
  /** `merchantSignature` of every active recurring item's name. */
  plannedSignatures: string[];
  /** Categories the household files recurring subscription items under. */
  subscriptionCategoryIds: string[];
  /** Merchant hashes of repeat_unplanned findings a person already answered. */
  answeredRepeatHashes: string[];
  /** Each subscription-category merchant's earliest charge date ever, by signature. */
  subscriptionFirstSeen: Array<{ signature: string; firstDate: string; txnId: string; spend: number; categoryId: string }>;
  debt: {
    weekly: boolean;
    /** The next payment day the weekly plan lists (today or later) and what it is due to pay: the plan's own `due`. */
    nextWeek: { date: string; due: number; answered: boolean } | null;
    /**
     * The most recent payment day that has passed (inside the last 7 days) that an earlier look saw listed with a
     * plan amount above $0, and that is neither paid ("We paid it") nor answered. Null when none, or when no earlier
     * look saw that day (the plan lists only today forward).
     */
    missedWeek: { date: string; due: number } | null;
  };
  snapshots: { days: number; cards: Array<{ debtId: string; name: string; today: number; weekAgo: number }> };
}

export interface MonitorFacts {
  householdId: string;
  todayISO: string;
  nowMs: number;
  position: MoneyPosition;
  /**
   * The lowest balance until payday with payday's own plan-extra payment read as paid after the paycheck
   * (`lowestUntilPaydayPlanExtraAfter`, the position's own curve and events). Only shortfall_before_income reads it;
   * absent reads as the position's own figures.
   */
  paydayLow?: { lowest: string; date: string } | null;
  freshness: {
    stale: boolean;
    staleReason: string | null;
    /** Hours since the bank last told us anything; null when unknown. */
    quietHours: number | null;
  };
  month: { start: string; end: string; daysInMonth: number; dayOfMonth: number; daysLeft: number };
  weekStart: string;
  categories: CategoryFacts[];
  bills: BillFacts[];
  /** Posted rows of the last 72 h (plus a day of slack), both directions, transfers excluded. */
  recentRows: RecentRow[];
  /** (PR-C) The household's non-archived goals; absent reads as none. */
  goals?: GoalFacts[];
  /** (Watch W1) The categories that are lines of the valid weekly split; the weekly checks own those. Absent reads as none. */
  weeklyLineCategoryIds?: string[];
  /** (Watch W1) Present only on a Watch run. */
  watch?: WatchFacts;
}

/** A Watch check that could not run: why, in plain words. */
export interface CheckSkip {
  skipped: string;
}

export type Detector = (facts: MonitorFacts) => Finding[];

/** Round to cents. */
export const r2 = (n: number): number => Math.round(n * 100) / 100;
export const toCents = (n: number): number => Math.round(n * 100);
