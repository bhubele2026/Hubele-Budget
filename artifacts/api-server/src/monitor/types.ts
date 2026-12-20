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
  | "card_creep"
  // (Watch W3) The learned checks
  | "pace_ahead"
  | "price_creep"
  | "renewal_ahead"
  | "line_habit"
  | "category_trend"
  | "fees_interest"
  // (Watch: card plan) The household's own card-plan rules, checked daily
  | "card_plan"
  // (Watch: on its way) A card payment held against checking for more than 7 days with no bank debit
  | "on_its_way";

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
  /** (Fix pass 3) A fingerprint of which debts `debtTotal` sums; absent reads as unknown. */
  debtSet?: string | null;
  /** The ids of the debts that total sums (sorted), and of those the ones that still owe money (`debtBasis.ts`). */
  debtIds?: string[] | null;
  debtOwing?: string[] | null;
  /** Ids archived with a balance of $0.004 or less (paid off). */
  debtPaidOff?: string[] | null;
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
    /** The payment after the next one (`weeks[1]`), noted on every look so a later look can tell a roll-in from a new paycheck. */
    afterWeek?: { date: string; due: number } | null;
    /**
     * The most recent payment day that has passed (inside the last 7 days) that an earlier look saw listed with a
     * plan amount above $0, and that is neither paid ("We paid it") nor answered. Null when none, or when no earlier
     * look saw that day (the plan lists only today forward).
     */
    missedWeek: { date: string; due: number } | null;
  };
  snapshots: {
    days: number;
    cards: Array<{ debtId: string; name: string; today: number; weekAgo: number; /** Days between the two readings (6 to 8). */ days?: number }>;
    /** Each bank-fed card's balance on this look, with `debts.last_balance_update`; written into the run's detail. */
    readings?: Array<{ debtId: string; balance: number; lastBalanceUpdate: string | null }>;
    /** True when the household has at least one bank-fed card (the card-creep check can run). */
    hasBankCards?: boolean;
  };
}

/** (Watch W3) A merchant's normal, from `watch_baselines` kind `merchant` (`monitor/learn/baselines.ts` says how). */
export interface MerchantBaseline {
  hash: string;
  count: number;
  median: number;
  p90: number;
  /** Usual days between charges; null with a single charge. */
  gapDays: number | null;
  lastAmount: number;
  lastDate: string;
  /** Distinct calendar months with a charge. */
  monthsCharged: number;
  categoryId: string | null;
  /** Newest first, at most 60: lets a check leave one charge out of its own comparison. */
  charges: Array<{ id: string; date: string; amount: number }>;
}

export interface CategoryBaseline {
  categoryId: string;
  weekly: { median: number; p75: number; p90: number; weeks: number } | null;
  monthly: { median: number; months: Array<{ month: string; total: number }> } | null;
}

/** A weekly line's shape of the week, and how often it ended over. */
export interface LineBaseline {
  categoryId: string;
  /** Usual cumulative share reached by the END of each weekday (Sun..Sat); null before 4 usable weeks. */
  shares: number[] | null;
  shapeWeeks: number;
  /** Of the last `habitWeeks` full weeks, how many ended over the line's weekly amount; the average overshoot of those. */
  overWeeks: number;
  habitWeeks: number;
  /** The usual week: the median of those same weeks' totals in the line's category, dollars (what the Brain says the line "usually runs"). Absent on rows stored before it was added. */
  usualWeekly?: number;
  avgOvershoot: number;
  /** The weekly amount the habit was measured against. */
  plan: number;
}

/** A merchant charged once about a year ago (11 to 13 months before today). */
export interface YearlyBaseline {
  hash: string;
  date: string;
  amount: number;
  txnId: string;
  categoryId: string | null;
}

export interface ExpectedRuleFacts {
  id: string;
  kind: string;
  key: string;
  amountCents: number | null;
  tolerance: number;
}

/** (Watch W3) What the Watch has learned, read once per look. Present only on a Watch run. */
export interface LearnedFacts {
  /** True when the nightly pass has stored any baseline for this household. */
  hasBaselines: boolean;
  /** Months of stored history, counted from the household's first stored transaction (whole months). */
  historyMonths: number;
  /** The first stored transaction's date; null with none. */
  firstDate: string | null;
  merchants: Record<string, MerchantBaseline>;
  categories: Record<string, CategoryBaseline>;
  lines: Record<string, LineBaseline>;
  yearly: YearlyBaseline[];
  /** Dedupe keys of findings open now: the checks that share a family read it so they never double. */
  openKeys: string[];
  /** Interest and fees posted on a debt in the last 2 days, from the nightly snapshots (`debt_progress_snapshots`). */
  debtPostings: Array<{ debtId: string; name: string; asOf: string; interest: number; fees: number }>;
  /** True when some debt of the household has a ledger feed that records interest and fees. */
  debtFeedExists: boolean;
}

import type { CardPlanFacts } from "./cardPlan/types";

/** (Watch: on its way) The card payments held against checking now (`lib/onItsWay.ts`); `today` is the household's day. */
export interface OnItsWayFacts {
  today: string;
  rows: Array<{ id: string; date: string; cents: number; card: string; mask: string | null }>;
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
  /** (Watch W3) Present only on a Watch run. */
  learned?: LearnedFacts;
  /** (Watch: card plan) The household's card-plan rules and the rows they read. Present only on a Watch run. */
  cardPlan?: CardPlanFacts | null;
  /** (Watch: on its way) The payments the cards show that checking has not matched. Present only on a Watch run; null when it could not be read. */
  onItsWay?: OnItsWayFacts | null;
}

/** A Watch check that could not run: why, in plain words. */
export interface CheckSkip {
  skipped: string;
}

export type Detector = (facts: MonitorFacts) => Finding[];

/** Round to cents. */
export const r2 = (n: number): number => Math.round(n * 100) / 100;
export const toCents = (n: number): number => Math.round(n * 100);
