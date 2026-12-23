import { and, eq, inArray, gte, lte } from "drizzle-orm";
import { markPairedClaims } from "./pairedClaimCash";
import { buildLedgerSavings, type LedgerSavings } from "./savingsLedger";
import {
  db,
  debtsTable,
  recurringItemsTable,
  transactionsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  avalancheSettingsTable,
} from "@workspace/db";
import { type SnapshotAccountResolution } from "./resolveSnapshotAccount";
import { readBankSet, type BankSet } from "./bankSet";
import { ledgerActualRowsWhere, readReversalHoldRows, toCashRow } from "./ledgerCashRows";
import { expiredHoldsRuleOn, readAnsweredRows } from "./supersededPending";
import { inForecastWhere } from "./forecastInclusion";
import { householdDayOf, householdTodayDate } from "./householdClock";
import { remapOrphanResolutions, type ResolutionSchedule } from "./resolutionRemap";
import { readPausedReview } from "./oneTimeBillMove";
import {
  addDaysISO,
  classifyCashRows,
  isBankRow,
  MATCH_CONFIRMED_DESCRIPTORS,
  MATCH_EARLY_DAYS,
  matchPlansToRows,
  suggestSkippedPlans,
  minimumStatementCloseISO,
  minimumsPaidByCardLedger,
  paymentNamesCardIssuer,
  pairCardPaymentCredits,
  plansPaidInFullByName,
  SUPERSEDE_MAX_DAYS,
  type CardLedgerMinimum,
  type CardLedgerPayment,
  type PaidInFull,
  type ConfirmedRow,
  type MatchItem,
  type MatchPlan,
  type MatchRow,
  type PlanRowMatch,
  type HookCadence,
} from "@workspace/avalanche-core";
import {
  cardLedgerCreditsOf,
  cardLedgerDebtIdsOf,
  hookCardPeriodsOf,
  hookObligationsModelOn,
  loadHookPayoffs,
  readHookCards,
  readHookSettings,
  type HookCardsRead,
  type HookCheckingOutflow,
  type HookCheckingPayment,
  type HookMatchedRow,
  type HookOccurrence,
  type HookPayoff,
} from "./everydayHooks";
import { inFullDebtIdsFor } from "./cardPayoffMode";
import { patchRows, type CorrectionOverlay } from "./correctionOverlay";
import type { AvalancheOnCurve } from "./debtMinSchedule";
import type { WeeklyAvalanchePlan } from "./avalancheWeeklyPlan";
import { startLedgerBuild } from "./requestTiming";
import { NOTHING_ON_ITS_WAY, readOnItsWay, type OnItsWay } from "./onItsWay";
import {
  addDays,
  expandItem,
  fmtISO,
  isPastOneTime,
  nextBusinessDay,
  parseISO,
  type CashEvent,
} from "./cashSignal";

type RecurringRow = typeof recurringItemsTable.$inferSelect;

/** A real checking row after the snapshot anchor. */
export type LedgerActual = {
  kind: "actual";
  date: string;
  amount: number;
  /** A `matched` resolution points at this row. */
  matched: boolean;
  txnId: string;
};

/** A planned occurrence (recurring item, debt minimum, avalanche extra) still weighing on the curve. */
export type LedgerPlan = {
  kind: "plan";
  eventKind: CashEvent["kind"];
  /** The date it lands on the curve: after any reschedule, and after the past-due drag. */
  date: string;
  /** The (rescheduled) date it was due, before any drag. */
  originalDate: string;
  amount: number;
  itemId: string;
  label: string;
  /**
   * (PR-B1) The recurring item's `amount_kind`: "estimate" when the household
   * expects the amount to vary. A debt minimum or the Avalanche extra is
   * "fixed". Internal to the ledger — `computeCashSignal`'s output does not
   * carry it (the golden snapshot pins that output); the money position reads it.
   */
  amountKind: "fixed" | "estimate";
  /** Income from a one-time plan (a sold item, a refund): money in, never a paycheck. Absent otherwise. */
  oneTime?: true;
  /**
   * (PR6) The date resolutions are keyed on: the occurrence's own date, before any
   * reschedule. For a moved bill `originalDate` is the moved-to date and this is
   * the date it was moved from — Mark missed / Skip / match must send THIS.
   */
  occurrenceDate: string;
  /**
   * Present when the curve moved the plan off its due date:
   * - `overdue_assumed_unpaid` (PR6): due in [today−14, today), unresolved, and no
   *   bank row is tier-1/2 evidence that it was paid (decision 13), so it lands on
   *   the next business day;
   * - `due_today_not_posted` (PR6): due today (or, with a snapshot dated after
   *   today, up to the snapshot day) and unresolved, so it lands on the next
   *   business day and day 0 still equals the bank;
   * - `overdue_remainder_assumed_unpaid` (PR6 review): overdue, a bank row paid
   *   part of it (see `overdueAssumedPaid`), and only the unpaid remainder (over
   *   $1) lands on the next business day;
   * - `remainder_assumed_unpaid` (decision 13, round 4): due AFTER TODAY, a
   *   tier-1/2 pair paid part of it (offCurve is false for an underpayment), and
   *   only the unpaid remainder lands — on the plan's OWN date, never dragged to
   *   a business day like the overdue sibling above;
   * (PR-B2) `dragged_past_due` is retired with `keepsPreSnapshotRule`: a
   * weekly-cadence expense follows the overdue rule like any bill, and an
   * everyday hook's closed-period payoff lands as `overdue_assumed_unpaid`.
   * - `pre_window_on_first_day`: no snapshot, and due before the window, so it lands on the window's first day.
   */
  assumption?:
    | "overdue_assumed_unpaid"
    | "overdue_remainder_assumed_unpaid"
    | "remainder_assumed_unpaid"
    | "due_today_not_posted"
    | "pre_window_on_first_day";
};

/**
 * (PR6) An unresolved plan kept OFF the curve but never dropped silently: an
 * expense overdue by more than 14 days (`overdueOutsideForecast`), or income that
 * has not arrived (`incomeNotArrived`, tag `income_not_arrived`).
 */
export type LedgerListedPlan = {
  /** `<itemId>|<occurrenceDate>` — the resolution key, and `CashSignal.matches[].planKey`. */
  planKey: string;
  itemId: string;
  occurrenceDate: string;
  /** The date it was due: after any reschedule. */
  dueDate: string;
  /** Signed: negative is money out. A `partial` plan lists its remainder. */
  amount: number;
  label: string;
  /** Whole days from `dueDate` to today. */
  daysOverdue: number;
};

/**
 * (PR6 review, decision 13) An overdue plan the forecast treats as PAID because of
 * a bank row: a tier-1 or tier-2 pair (see `matchPlansToRows`), or, for a debt's
 * minimum, a payment of at least the minimum that names the card (`card_payment`)
 * or that the user tagged to that debt (`debt_tag`). Listed so it is never silent,
 * and so the user can confirm or reject the pair.
 */
export type LedgerAssumedPaidPlan = {
  planKey: string;
  itemId: string;
  occurrenceDate: string;
  dueDate: string;
  label: string;
  daysOverdue: number;
  /** Signed, like the plan. */
  planAmount: number;
  txnId: string;
  /** Signed, like the row. */
  txnAmount: number;
  /** "high" | "medium" | "low" (the pair's), "card_payment", or "debt_tag". */
  confidence: string;
  /**
   * Signed; 0 when the row paid it all (or within $1). On the curve only while
   * the plan is at most 14 days overdue (`overdue_remainder_assumed_unpaid`).
   */
  unpaidRemainder: number;
};

/**
 * ⭐ (S4) WHAT THE LEDGER DECIDED FOR ONE PLAN OCCURRENCE — recorded where the
 * plans loop decides it, never re-decided. Internal: `computeCashSignal`'s
 * output does not carry it (the golden snapshot pins that output); the banking
 * review (`GET /banking/review`) reads it.
 *   matched · partial · skipped · missed  the household's answer (a partial keeps
 *                                         its remainder, `remainder`);
 *   paid_on_evidence  a bank row the ledger counts as paying it: a tier-1/2 pair
 *                     (`offCurve`, or overdue evidence), a card payment naming the
 *                     card, a debt tag, a paycheck that arrived, an everyday hook's
 *                     payoff paid by an Amex payment;
 *   suggested         on the curve, with a tier-3 or ambiguous pair in `matches`;
 *   on_curve          on the curve, no pair;
 *   overdue_outside   overdue more than 14 days (`overdueOutsideForecast`);
 *   income_not_arrived  income due on or before today with no deposit;
 *   outside_window    due before the first of last month (or a hook occurrence
 *                     too old to size): the ledger does not decide it;
 *   not_due           dated before its item existed, or nothing to pay ($0);
 *   carried           (F1) an everyday hook occurrence whose unpaid purchases
 *                     were carried into the latest occurrence already due
 *                     (`remainder` says how much): off the curve here, never
 *                     listed (the carrier's amount holds it).
 * (F5) A missed / skipped answer on an everyday hook occurrence (obligations
 * model) is that fate only when the occurrence owes nothing; otherwise the
 * occurrence is carried / on the curve / paid on evidence like an unanswered
 * one, and `answer` keeps what the household said. A debt minimum answered
 * missed / skipped that the card's own ledger shows paid is `paid_on_evidence`
 * (`evidence: "card_ledger"`), off the curve as before.
 */
export type LedgerPlanFate =
  | "matched"
  | "partial"
  | "skipped"
  | "missed"
  | "paid_on_evidence"
  | "suggested"
  | "on_curve"
  | "overdue_outside"
  | "income_not_arrived"
  | "outside_window"
  | "not_due"
  | "carried";

export type LedgerPlanOccurrence = {
  /** `<itemId>|<occurrenceDate>` — the resolution key. */
  planKey: string;
  itemId: string;
  label: string;
  eventKind: CashEvent["kind"];
  occurrenceDate: string;
  /** The date it was due: after any reschedule, before any drag. */
  dueDate: string;
  /** Signed, as planned: the item's amount, or an everyday hook's card payoff (null when the payoff was not sized). */
  amount: number | null;
  fate: LedgerPlanFate;
  /** The bank row behind the fate: the confirmed row (matched / partial), the evidence row, or the suggested row. */
  txnId: string | null;
  /** Signed, that row's amount, when known. */
  txnAmount: number | null;
  /** Signed, what is still assumed unpaid after a partial or an evidence row (0 when paid in full); null otherwise. */
  remainder: number | null;
  /** For paid_on_evidence: the pair's confidence, "card_payment" or "debt_tag" (as `overdueAssumedPaid`). */
  evidence: string | null;
  /** The occurrence (or its unpaid remainder) still weighs on the curve. */
  onCurve: boolean;
  /** The everyday hook cadence, for a hook occurrence. */
  hookCadence: HookCadence | null;
  /**
   * (F5) The household's missed / skipped answer on an occurrence whose fate is
   * not that answer: an everyday hook occurrence whose purchases are still owed
   * (carried, on the curve, paid on evidence), or a debt minimum the card's own
   * ledger shows paid. (F5 round 2) "matched": a hook occurrence whose matched
   * row did not cover its purchases. Absent otherwise.
   */
  answer?: HookAnswer;
  /**
   * (F5 round 2) A `carried` occurrence: the day its unpaid lands on the curve,
   * with the occurrence that carries it (the drag date). Absent otherwise.
   */
  carriedTo?: string;
};

/** (F5) A household answer on an occurrence whose fate is not that answer. */
export type HookAnswer = "skipped" | "missed" | "matched";

export type LedgerItem = LedgerActual | LedgerPlan;

export type ForecastLedger = {
  daysAhead: number;
  cashBuffer: number;
  fromDateOnly: Date;
  to: Date;
  fromISO: string;
  toISO: string;
  todayISO: string;
  anchorISO: string;
  snapshotISO: string | null;
  snapshotAt: Date | null;
  snapshotSource: string | null;
  snapshotBalance: number | null;
  /**
   * (Decision 16, PR-K round 2) The account `isBankRow` treated as the bank:
   * the one resolution this whole ledger ran on, with that account's own name,
   * mask and subtype, so a caller can label the figures with the account that
   * actually produced them.
   */
  snapshotAccount: SnapshotAccountResolution;
  /** (Two banks) The linked checking accounts the figures sum, and the savings kept apart. See `bankSet.ts`. */
  bankSet: BankSet;
  /**
   * ⭐ (SAVINGS) The money active goals hold in checking, and the paychecks that feed them
   * (`savingsLedger.ts`). `savings.heldCents` leaves the curve once, at its start (`curveStartBalance`);
   * `bankToday` and `startBalanceAtAnchor` stay the bank's own figures.
   */
  savings: LedgerSavings;
  /**
   * ⭐ (ON ITS WAY) Card payments the linked cards show that the main checking account's debit has not matched yet
   * (`lib/onItsWay.ts`, the one function that decides it). Their total leaves the curve once, at its start, with the
   * held savings (`curveHeldDollars`); `bankToday` and `startBalanceAtAnchor` stay the bank's own figures. Empty for a
   * household with nothing on its way.
   */
  onItsWay: OnItsWay;
  /** The snapshot balance, or the starting balance when there is no snapshot. */
  startBalanceAtAnchor: number;
  /**
   * The snapshot rolled forward through today's checking rows (the anchor alone without a snapshot).
   * ⚠️ Unrounded: callers format it to cents.
   */
  bankToday: number;
  /**
   * (WP1) What `bankToday` adds on top of the anchor: `classifyCashRows`'
   * `throughToday` over the ledger's own rows — the rows that count, dated
   * through today, how many and what they add. `startBalanceAtAnchor + net` is
   * `bankToday`. `{ rowCount: 0, net: 0 }` without a snapshot, when nothing
   * rolls. The same figure "Why this number?" reports as `sinceAnchor`
   * (`classifyLedgerRowsThroughToday`, the same rule over the same rows).
   * ⚠️ Unrounded: callers format it to cents.
   */
  cashThroughToday: { rowCount: number; net: number };
  /**
   * Every plan and actual row, sorted by date (stable: plans before actuals on a day, each in build order).
   * ⚠️ Plans can fall OUTSIDE `[fromISO, toISO]` (a drag target past `toISO`, a plan dated before `fromISO`);
   * actuals are capped at `toISO`. Consumers window the items themselves.
   */
  items: LedgerItem[];
  /** The household's income plans (every frequency), as `selectPayday` reads them. */
  incomeItems: Array<{ id: string; amount: string; frequency: string; active: boolean }>;
  /**
   * (PR5) Plans a bank row probably paid — suggestions, never written. Each one
   * took its plan off the curve (`items`); the row itself still counts.
   */
  matches: PlanRowMatch[];
  /**
   * ⭐ (Task 6, A2) A SKIPPED occurrence the matcher pairs with a bank row the
   * main pass left free (`suggestSkippedPlans`): SUGGESTIONS ONLY — tier 3, never
   * `offCurve`, never evidence. Nothing in the ledger reads them: the occurrence
   * stays skipped (its fate, its absence from the curve), the row stays free.
   * The evidence rule (`billSuggestionsOf`, `skipped: true`) names the occurrence
   * as the target of an unresolved row's suggestion, so the household can Match
   * it (one write: the skip becomes the match) or answer "Not this". A row only
   * a "not a planned payment" answer claims is still a candidate here (that
   * answer says nothing about what the row is). Internal (not in
   * `computeCashSignal`'s output).
   */
  skippedSuggestions: PlanRowMatch[];
  /**
   * (Decision 13, round 3) `matches`' `planKey` → what is still assumed unpaid
   * after this pair (signed like the plan; 0 when paid in full) — set only for
   * an overdue pair the ledger counted paid (also in `overdueAssumedPaid`).
   * `computeCashSignal` exposes this as `CashSignal.matches[].remainderAmount`
   * so a future plan taken off the curve, never an overdue underpayment, never
   * looks fully clear to a caller reading only `offCurve`.
   */
  remainderByPlanKey: Map<string, number>;
  /** (PR6) Expenses overdue by more than 14 days: not on the curve, listed. Sorted by due date. */
  overdueOutsideForecast: LedgerListedPlan[];
  /** (PR6) Income due before today that has not arrived: not on the curve, listed. Sorted by due date. */
  incomeNotArrived: LedgerListedPlan[];
  /** (PR6 review) Overdue expenses a bank row is taken to have paid. Sorted by due date. */
  overdueAssumedPaid: LedgerAssumedPaidPlan[];
  /**
   * (S4) Every plan occurrence the ledger expanded and what it decided for it
   * (`LedgerPlanOccurrence`), in expansion order. Internal (not in
   * `computeCashSignal`'s output).
   */
  planOccurrences: LedgerPlanOccurrence[];
  /**
   * (S4) The comparison window: bank rows dated from `rowsFromISO` (today−59)
   * through today are matched to plans, and occurrences due from `plansFromISO`
   * (the first of last month) are decided (`outside_window` before it).
   */
  planComparison: { rowsFromISO: string; plansFromISO: string };
  /**
   * ⭐ (PR-B2, decision 7) The everyday hooks in force, each with its item's
   * stored amount — which the forecast IGNORES: every occurrence is the card
   * payoff instead (`everydayHooks.ts`). Banner data for the UI. Empty with no hooks.
   * (Round 2) A hook whose periods have no allowance at all keeps its stored
   * amount, so it is not listed.
   */
  hookAmountIgnored: Array<{ itemId: string; cadence: HookCadence; storedAmount: string }>;
  /**
   * (PR-B2) Each hook occurrence's payoff, keyed like `matches[].planKey`.
   * (F1) With its split: incurred / paid / carried / allowance left, the cards,
   * and the payment that paid it (`HookPayoff`).
   */
  hookPayoffs: Map<string, HookPayoff>;
  /**
   * ⭐ (F5 round 2) WHAT EACH PAYMENT PAID, by row: the everyday hook periods its
   * money was allocated to and the debt minimums the card's own ledger shows it
   * paid, each with how much (cents). One payment, every obligation it paid, once —
   * the banking review places a row against these instead of one occurrence.
   */
  paymentAllocations: Map<string, Array<{ planKey: string; cents: number }>>;
  /**
   * ⭐ (AVAL-W) The weekly avalanche this curve carries — present only with the
   * weekly cadence (never with the monthly one, whose ledger is unchanged).
   * Internal (not in `computeCashSignal`'s output); `GET /avalanche/weekly`
   * reads the same plan.
   */
  avalancheWeekly?: WeeklyAvalanchePlan;
};

/**
 * ⭐ (AVAL-W) How this ledger's avalanche reaches the curve: the month-end extra
 * (monthly cadence, as always), the weekly plan (weekly cadence), or nothing
 * (`base`: the curve the weekly plan is priced on).
 */
async function avalancheOnCurveFor(
  householdId: string,
  ownerUserId: string,
  avaSettingsRow: (typeof avalancheSettingsTable.$inferSelect) | undefined,
  manualExtra: number,
  opts: { base: boolean; correctionOverlay: CorrectionOverlay | null },
): Promise<{ onCurve: AvalancheOnCurve; plan: WeeklyAvalanchePlan | null }> {
  if (opts.base) return { onCurve: { kind: "none" }, plan: null };
  if (avaSettingsRow?.extraCadence !== "weekly") return { onCurve: { kind: "monthly", manualExtra }, plan: null };
  const { loadWeeklyAvalanchePlan, minimumsStopAfterOf } = await import("./avalancheWeeklyPlan");
  const plan = await loadWeeklyAvalanchePlan(householdId, ownerUserId, {
    correctionOverlay: opts.correctionOverlay,
  });
  if (!plan) return { onCurve: { kind: "monthly", manualExtra }, plan: null };
  return { onCurve: { kind: "weekly", weeks: plan.weeks, minimumsStopAfter: minimumsStopAfterOf(plan) }, plan };
}

/** (PR6) How far back an overdue expense still drags onto the curve (#803's floor). */
export const DRAG_LOOKBACK_DAYS = 14;

/**
 * ⭐ (SAVINGS, ON ITS WAY) EVERYTHING THAT LEAVES THE CURVE ONCE, AT ITS START, in dollars: the money active goals hold in
 * checking and the card payments on their way. The one number every walk of the ledger (the cash signal, the weekly
 * avalanche, "can we afford this") passes to `curveStartBalance`. With neither it is 0, and the curve is unchanged.
 */
export function curveHeldDollars(ledger: Pick<ForecastLedger, "savings" | "onItsWay">): number {
  return (ledger.savings.heldCents + ledger.onItsWay.cents) / 100;
}

let ledgerBuilds = 0;
/**
 * (P2) How many ledgers this process has built. Tests and the timing harness
 * read it to prove one page load builds one ledger (`ledgerShare.ts`); no
 * figure reads it.
 */
export function forecastLedgerBuildCount(): number {
  return ledgerBuilds;
}

/**
 * ⭐ THE FORECAST LEDGER (below, `buildForecastLedgerUntimed`), timed: the build
 * counts for the request that started it (`lib/requestTiming.ts`: Server-Timing
 * `ledger`, or `base400` for the weekly avalanche's base). Nothing else differs.
 */
/** The earliest day any account in the set was read: the ledger reads rows from there. */
function oldestSnapshotDay(mainDay: string | null, set: BankSet): string | null {
  if (!mainDay) return mainDay;
  let min = mainDay;
  for (const a of Object.values(set.anchors)) if (a.day < min) min = a.day;
  return min;
}

export async function buildForecastLedger(
  ...args: Parameters<typeof buildForecastLedgerUntimed>
): Promise<ForecastLedger> {
  const done = startLedgerBuild(args[2]?.avalancheBase === true);
  try {
    return await buildForecastLedgerUntimed(...args);
  } finally {
    done();
  }
}

/** Resolution statuses that close a plan occurrence for the curve. */
const CLOSING_STATUSES: ReadonlySet<string> = new Set(["matched", "skipped", "missed", "dismissed"]);

/**
 * ⭐ THE FORECAST LEDGER — everything the cash curve is made of, before any of
 * it is summed.
 *
 * Extracted verbatim from `computeCashSignal` (PR4a), which now only walks these
 * items into the daily series. `forecastLedger.golden.integration.test.ts` pins
 * the full `computeCashSignal` output recorded before the extraction.
 *
 * Anchored on the bank snapshot when present (what each row adds is
 * `classifyCashRows`, PR4e — the same rule "Why this number?" and the Sync's
 * reconciliation use):
 *   - A checking row counts unless the snapshot already holds it (PR4b,
 *     `isInSnapshot`): rows dated before the snapshot day; snapshot-day rows,
 *     unless the institution's own time shows they happened after the read;
 *     and Plaid charges the ledger already had at the read, dated up to five
 *     days after it.
 *   - A pending row its posted row replaced (PR4c, `pairPendingWithPosted`)
 *     never counts; the posted row counts only what the snapshot did not
 *     already hold of the pair.
 *   - ⭐ (PR6) OVERDUE BILLS ARE ASSUMED UNPAID — EVIDENCE, NOT THE SNAPSHOT DATE.
 *     The pre-snapshot drop (#666) and its one-day exception (#688) are gone:
 *     a Sync stamps the snapshot "now", so the drop hid every unpaid bill due
 *     before the last Sync. In order, a plan occurrence is:
 *       1. resolved (matched / skipped / missed / dismissed; a `partial` keeps
 *          its remainder) → as the resolution says;
 *       2. ⭐ (PR6 review, decision 13) PAID ON EVIDENCE, once due: a tier-1 or
 *          tier-2 pair (`matchPlansToRows`: a checking row tagged to the plan's
 *          debt; or, not ambiguous, on checking, paying the plan − max($1, 1%) to
 *          the plan + max($25, 10%), the bill's own category when it is the only
 *          active bill in it, its unique full name, or some of its name within
 *          max($1, 1%) and 5 days) to a row dated on or before today, or, for a
 *          debt minimum, a payment of at least the minimum that names the card or
 *          (debt tag) that the user tagged to that debt → off the curve and
 *          listed in `overdueAssumedPaid`; an unpaid remainder over $1 still
 *          drags (`overdue_remainder_assumed_unpaid`).
 *          ⚠️ (Decision 13) A tier-3 pair — a nameless row of the same amount, a
 *          different bill from the same payee — is a suggestion only: the plan
 *          drags (step 3) and the pair stays in `matches`. Before decision 13 any
 *          non-ambiguous pair paid it ("an unrelated row of the same amount within
 *          3 days hides an unpaid bill" was the accepted risk).
 *          A plan due AFTER today still leaves the curve only on an `offCurve` pair;
 *       3. an expense due in [today−14, today) with no such evidence → the next
 *          business day, `overdue_assumed_unpaid`;
 *          due today → the next business day, `due_today_not_posted`, so day 0
 *          still equals the bank;
 *          older than 14 days → `overdueOutsideForecast`, off the curve;
 *          income due before today → `incomeNotArrived`, off the curve;
 *       4. otherwise on its own (rescheduled) date.
 *     Occurrences dated before their item existed (anchor date, else created
 *     date; a debt's created date for its minimum) are never overdue.
 *   - ⭐ (PR-B2, decision 7) THE EVERYDAY HOOKS. The items named by
 *     `preferences.everydayHooks` (the Weekly / Monthly Spend bills) are DATES,
 *     not amounts: each occurrence is the card payoff for its period — charges
 *     plus what is left of the allowance while the period is open
 *     (`loadHookPayoffs`); the item's stored amount is ignored
 *     (`hookAmountIgnored`) — (round 2) unless the period has no allowance at
 *     all, when the stored amount stands (never $0). A due payoff (on or before today) is paid only on
 *     evidence (`payoffsPaidBy`: an Amex payment covering it after the
 *     occurrence); unpaid, it lands on the next business day — "a closed week
 *     not yet paid lands on the next business day". Hooks never enter the
 *     bill matcher. `keepsPreSnapshotRule` (PR6's temporary carve-out for
 *     weekly-cadence expenses) is deleted: any other weekly bill follows the
 *     overdue rule like every bill.
 *     ⭐ (F1, owner's answers 2026-10-14) THE OBLIGATIONS MODEL replaces the
 *     card payoff (`everydayHooks.ts`; the pre-F1 model stays behind
 *     `HOOK_OBLIGATIONS=off`): each occurrence is the purchases still unpaid on
 *     the cards paid IN FULL at its cadence (debt-linked or not — an archived
 *     debt no longer hides a card), plus earlier unpaid periods CARRIED into the
 *     latest due occurrence, plus what is left of the allowance. Payments
 *     (the checking rows no plan used, a debt tag on an in_full card's debt,
 *     the card's own payment credits) are allocated once, oldest obligation
 *     first — partial and multi-week payments included. A card on the DEBT
 *     PLAN stays out (its minimum pays it); a card the owner pays in full has
 *     no `debt:` minimum (`expandDebtMin`'s `inFull`).
 */
async function buildForecastLedgerUntimed(
  householdId: string,
  ownerUserId: string,
  opts: {
    horizonDays?: number;
    fromDate?: string;
    /**
     * ⭐ (Q1, the Q2 follow-up) A proposed fix's dry run
     * (`POST /review/proposals/:key/apply?dryRun=1`): the ledger is built as if
     * the fix were written — its rows read with the columns it writes
     * (`patchRows`, on the actual rows, the matcher's candidate rows, the cards'
     * rows and the hooks' allowance window) and the household's answers without
     * the ones it deletes and with the `matched` ones it inserts. So the
     * preview's pairing is the ledger's own, not the ledger before the fix.
     * Never shared (`computeCashSignalWithOverlay` builds it on its own); never
     * set outside a dry run; nothing is written.
     */
    correctionOverlay?: CorrectionOverlay | null;
    /**
     * ⭐ (AVAL-W) INTERNAL — the curve the weekly avalanche is priced on
     * (`avalancheWeeklyPlan.ts`): no avalanche payment at all, and every debt
     * minimum on its due days. Never set by any other caller.
     */
    avalancheBase?: boolean;
  } = {},
): Promise<ForecastLedger> {
  ledgerBuilds += 1;
  const overlay = opts.correctionOverlay ?? null;
  // ⭐ (P2) THE INDEPENDENT READS, AT ONCE. None of these depends on another
  // (each is keyed on the household or the owner alone), and the ledger never
  // writes, so reading them together changes nothing but the wait: they used
  // to run one after the other (settings, recurring, debts, the hooks, the
  // Avalanche settings, the resolutions). Each result is used exactly where
  // its read used to be.
  const [
    [settings],
    recurring,
    debtsList,
    hookSettings,
    [avaSettingsRow],
    resolutionsAsStored,
    { expandDebtPlanEvents, resolutionScheduleLookup, AVALANCHE_EXTRA_EVENT_ITEM_ID },
  ] = await Promise.all([
    db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, ownerUserId)),
    db.select().from(recurringItemsTable).where(eq(recurringItemsTable.householdId, householdId)),
    db.select().from(debtsTable).where(eq(debtsTable.householdId, householdId)),
    readHookSettings(ownerUserId),
    db.select().from(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, ownerUserId)),
    db.select().from(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, householdId)),
    import("./debtMinSchedule"),
  ]);
  // (Q1) A dry run reads the answers as the fix leaves them: its neighbours
  // gone, its `matched` answers in (the same columns `writeForecastResolution`
  // inserts). Without an overlay: the stored answers, untouched.
  const resolutionsStored = overlay
    ? [
        ...resolutionsAsStored.filter((r) => !overlay.removedResolutionIds.has(r.id)),
        ...overlay.addMatched.map((m, i) => ({
          id: `correction-overlay-${i}-${m.txnId}`,
          userId: ownerUserId,
          householdId,
          recurringItemId: m.recurringItemId,
          occurrenceDate: m.occurrenceDate,
          status: "matched",
          matchedTxnId: m.txnId,
          rescheduledTo: null,
          createdAt: new Date(),
        })),
      ]
    : resolutionsAsStored;
  const cashBuffer = Number(settings?.cashBuffer ?? 500) || 0;
  const daysAhead = opts.horizonDays ?? settings?.daysAhead ?? 90;
  // ⭐ (F1) The debts linked to a card the owner pays IN FULL: their `debt:`
  // minimum is not a payment the household makes (the hook pays the card), so
  // it is left out — as when a recurring bill is linked to the debt — and they
  // stay out of the avalanche simulation. Empty unless the owner chose in_full
  // for a card with an active debt (`inFullDebtIdsFor`).
  const inFullDebtIds = await inFullDebtIdsFor(householdId, ownerUserId, hookSettings.preferences);

  const today = new Date();
  // The household's today (America/Chicago), as a server-local midnight Date so
  // the local-field arithmetic below stays right on a UTC server.
  const todayDateOnly = householdTodayDate(today);
  const fromDateOnly = opts.fromDate ? parseISO(opts.fromDate) : todayDateOnly;
  const fromISO = fmtISO(fromDateOnly);
  const to = addDays(fromDateOnly, daysAhead);
  const toISO = fmtISO(to);

  // ⭐ (Two banks) EVERY LINKED CHECKING ACCOUNT, READ TOGETHER (`bankSet.ts`). With one bank this is the main bank
  // alone and every line below reads as it always did. With two, the start balance is the sum of their own readings
  // and each account's rows are held by its own reading.
  const bankSet = await readBankSet({ householdId, settings });
  // A half reading (a balance with no time, or a time with no balance) reads as the stored columns say, as before.
  const mainBalance =
    bankSet.mainReading?.balance ??
    (settings?.bankSnapshotBalance != null ? Number(settings.bankSnapshotBalance) : null);
  const snapshotBalance = mainBalance == null ? null : mainBalance + bankSet.othersBalance;
  const snapshotAt = bankSet.mainReading?.at ?? settings?.bankSnapshotAt ?? null;
  // The calendar day the snapshot was taken on, in the household's timezone —
  // a snapshot at 9pm Central belongs to that day, not to tomorrow in UTC.
  const snapshotISO = snapshotAt ? householdDayOf(snapshotAt) : null;

  // No snapshot → fall back to startingBalance
  const startBalanceAtAnchor = snapshotBalance ?? (Number(settings?.startingBalance ?? 0) || 0);
  // Anchor: events strictly AFTER snapshot date are projected; if no snapshot, project from today
  const todayISO = fmtISO(todayDateOnly);
  const anchorISO = snapshotISO ?? todayISO;
  // (#681) Past-due pending plans drag the projection to today+1.
  // The bank balance card and the chart's day-0 point both equal the
  // snapshot — anything past-due (still pending and unresolved) is
  // assumed to still post, just not on its original date — so the
  // projection hops it onto tomorrow and keeps re-hopping it forward
  // every real-world day until the user marks it matched, missed,
  // skipped, or dismissed.
  // (#751) Drag target is the next BUSINESS day so a Friday past-due
  // doesn't dump onto Saturday (no posting). Weekend rolls to Monday.
  const dragTargetISO = fmtISO(nextBusinessDay(todayDateOnly));
  // Past-due cutoff: any pending plan whose effective date is on or
  // before MAX(snapshot, today) is considered past-due. We compare
  // against the later of the two so a snapshot dated yesterday and a
  // pending plan dated today both qualify.
  const dragCutoffISO =
    snapshotISO && snapshotISO > todayISO ? snapshotISO : todayISO;
  // (#803) Cap how far back the drag-forward reaches. Plans older
  // than DRAG_LOOKBACK_DAYS before today are NOT dragged forward —
  // without this cap the chart spikes downward every time an
  // ancient unresolved plan gets carried onto today+1. (PR6) They are
  // no longer dropped silently: an expense lands in
  // `overdueOutsideForecast`, off the curve.
  const dragFloorISO = fmtISO(addDays(todayDateOnly, -DRAG_LOOKBACK_DAYS));
  // The drag is applied unconditionally — independent of the chart
  // window. Window placement is handled by the normal roll-forward /
  // daily-projection logic downstream: if today+1 falls inside the
  // window the dip is visible there; if it falls before the window
  // the roll-forward consumes it into startingBalance; if it falls
  // after the window the daily loop naturally ignores it. Gating on
  // window choice would make the same plan appear and disappear based
  // on which date range the user selects.
  // Expansion start: cover from min(anchor, fromDate) so we can roll the
  // balance forward to fromDate even when fromDate > anchor. We also reach
  // back to the first day of the prior month — matching the lookback the
  // Forecast register uses — so plan occurrences the user can still see
  // as "Pending plan" in the planned-items list are also expanded into
  // the projection. Without this, past-pending bills (e.g. dated before
  // the snapshot) silently disappear from the chart even though they
  // still owe and have not been matched or marked missed.
  const earliestAnchorOrFrom = anchorISO < fromISO ? parseISO(anchorISO) : fromDateOnly;
  // Reach back to the first day of the month BEFORE today — matching
  // the lookback the Forecast register uses to surface "Pending plan"
  // rows. Anchored on today (not fromDate) because the production
  // chart window is always centered on today; non-current-month
  // windows are an edge case that may under-expand past-pending
  // occurrences.
  const priorMonthStart = new Date(
    todayDateOnly.getFullYear(),
    todayDateOnly.getMonth() - 1,
    1,
  );
  const expandStart = priorMonthStart < earliestAnchorOrFrom ? priorMonthStart : earliestAnchorOrFrom;
  const expandStartISO = fmtISO(expandStart);
  // (PR6 review, M2) The off-curve lists reach back to the first of last month and
  // no further, whatever the snapshot day or the window (a January snapshot used
  // to list back to January).
  const listFromISO = fmtISO(priorMonthStart);

  // (P2) `recurring` and `debtsList` are read above, with the settings.
  const linkedRecurringByDebt = new Map<string, RecurringRow>();
  for (const r of recurring) {
    // (PR6) A one-time bill dated before today no longer links its debt: before
    // PR6 it was archived by then (see `isPastOneTime`).
    if (r.debtId && r.active === "true" && !isPastOneTime(r, todayISO) && !linkedRecurringByDebt.has(r.debtId)) {
      linkedRecurringByDebt.set(r.debtId, r);
    }
  }
  // ⭐ (PR-B2, decision 7) The everyday hooks: active, non-income items only.
  // (P2) `hookSettings` is read above, with the settings.
  const hookCadenceByItem = new Map<string, HookCadence>();
  const hookAmountIgnored: ForecastLedger["hookAmountIgnored"] = [];
  for (const [cadence, hook] of [
    ["weekly", hookSettings.hooks.weekly],
    ["monthly", hookSettings.hooks.monthly],
  ] as const) {
    if (!hook) continue;
    const item = recurring.find((r) => r.id === hook.recurringItemId);
    if (!item || item.active !== "true" || item.kind === "income") continue;
    hookCadenceByItem.set(item.id, cadence);
    hookAmountIgnored.push({ itemId: item.id, cadence, storedAmount: (Math.abs(Number(item.amount)) || 0).toFixed(2) });
  }
  const events: CashEvent[] = [];
  for (const item of recurring) events.push(...expandItem(item, expandStart, to));
  // (#687) Synthetic events (debt minimums for debts WITHOUT a linked
  // recurring item, and the "Avalanche extra payment" series) are
  // expanded from the SAME `expandStart` as real recurring items.
  // The Forecast Pending register also lists them (forecast.ts uses
  // identical `expandDebtMin`/`expandAvalancheExtra` from the prior
  // month), so if cashSignal anchors them later than the register
  // does, plans visible as "Pending plan" rows go missing from the
  // chart's drag tooltip — exactly the user's complaint about a
  // Synchrony debt-min on the snapshot date being absent while
  // Verizon/PlayStation showed up.
  //
  // The earlier (#667) anchor at snapshot+1 was meant to prevent
  // phantom pre-snapshot drag for synthetic items, but the (#666)
  // "strictly before snapshot is dropped" rule below already handles
  // that uniformly for real and synthetic events, and the (#681)
  // drag is bounded at today so there's no infinite phantom dip.
  const syntheticExpandStart = expandStart;
  // Inject monthly debt-min events for active debts WITHOUT a linked
  // recurring item — same series the Bills page renders for "Debt
  // minimums", so the projection never double-counts and never misses an
  // obligation that was synced via Plaid liabilities.
  // (P2) `expandDebtPlanEvents` comes from the import above.
  // Inject the synthetic "Avalanche extra payment" events so the cash-
  // signal projection accounts for the same end-of-month outflow that
  // the Forecast register shows. Capped server-side at the avalanche
  // payoff horizon so the projection stops once all debts are paid.
  // (P2) `avaSettingsRow` is read above, with the settings.
  // ⭐ (AVAL-W) With the weekly cadence the month-end extra is replaced by the
  // weekly plan's payments (the most that is safe each week), and each paid-off
  // debt's minimum stops after its payoff day — it is inside the weekly figure
  // from then on. The plan is priced on this same forecast built without any
  // avalanche payment (`avalancheBase`), which therefore expands none.
  const manualExtra = Number(avaSettingsRow?.manualExtra ?? 0) || 0;
  const avalanche = await avalancheOnCurveFor(householdId, ownerUserId, avaSettingsRow, manualExtra, {
    base: opts.avalancheBase === true,
    correctionOverlay: overlay,
  });
  const debtPlanEvents = (from: Date, until: Date): CashEvent[] =>
    expandDebtPlanEvents({
      debts: debtsList,
      linkedRecurringByDebt,
      inFullDebtIds,
      from,
      to: until,
      today: todayDateOnly,
      avalanche: avalanche.onCurve,
    });
  events.push(...debtPlanEvents(syntheticExpandStart, to));

  // (PR6) Each item's schedule — to map a resolution a schedule edit orphaned
  // (`remapOrphanResolutions`) — and the first day an occurrence can belong to it.
  const recurringById = new Map(recurring.map((r) => [r.id, r] as const));
  const debtById = new Map(debtsList.map((d) => [d.id, d] as const));
  const scheduleOf: (itemId: string) => ResolutionSchedule | null =
    resolutionScheduleLookup(recurring, debtsList, linkedRecurringByDebt, {
      inFullDebtIds,
      ...(avalanche.onCurve.kind === "weekly" ? { minimumsStopAfter: avalanche.onCurve.minimumsStopAfter } : {}),
    });
  // The anchor date, else the day the item was created; a debt minimum starts
  // on the debt's created day. (PR6 review, M1) The Avalanche extra starts on the
  // day its settings were last saved: setting a $500 extra on 05-05 must not drag
  // a 04-30 payment nobody scheduled. ⚠️ Saving the settings again (raising the
  // extra) moves that start to the save day.
  const itemStartISO = (itemId: string): string | null => {
    const r = recurringById.get(itemId);
    if (r) return r.anchorDate ?? householdDayOf(r.createdAt);
    if (itemId.startsWith("debt:")) {
      const d = debtById.get(itemId.slice("debt:".length));
      return d ? householdDayOf(d.createdAt) : null;
    }
    if (itemId === AVALANCHE_EXTRA_EVENT_ITEM_ID) {
      return avaSettingsRow?.updatedAt ? householdDayOf(avaSettingsRow.updatedAt) : null;
    }
    return null;
  };
  const beforeItemExisted = (ev: CashEvent): boolean => {
    const start = itemStartISO(ev.itemId);
    return start != null && ev.date < start;
  };
  // (PR-B1) A plan's amount kind travels with it onto the curve.
  const amountKindOf = (itemId: string): "fixed" | "estimate" =>
    recurringById.get(itemId)?.amountKind === "estimate" ? "estimate" : "fixed";

  // Get matched-resolutions to suppress double-count of plan items already paid for by a txn.
  //
  // (#687) PLAN-KEY suppression is account-agnostic. A `matched`
  // resolution means the user (or auto-matcher) has accepted that
  // the plan is paid — even if the matching transaction sits on a
  // non-Chase account (e.g. Amex). The bank snapshot already
  // reflects the resulting Chase balance whichever account the
  // payment came from (#666). Re-projecting these plans against
  // the snapshot double-counts and produces phantom "Pending
  // plans dragging this day" entries that the user never sees in
  // their planned-items register.
  //
  // TXN-LEVEL dedup, on the other hand, must stay Chase-only —
  // `matchedTxnIds` is consulted when iterating Chase bank
  // transactions, and a non-Chase txn id never appears there anyway.
  // Keep the `matchedTxnBankSet` lookup for that narrower purpose.
  // (P2) `resolutionsStored` is read above, with the settings; this block runs
  // before the account and row reads below so the matched rows (`matchedIds`)
  // are read together with them. It reads none of what they return.
  // (One-time bill move, round 4) A pending review on a paused bill reads as the
  // user's last answer: it holds its row exactly as that answer did, and the
  // paused bill is off the curve. Resuming the bill brings the question back.
  const pausedItemIds = new Set(recurring.filter((r) => r.active !== "true").map((r) => r.id));
  const resolutionsRead = resolutionsStored.map((r) => readPausedReview(r, pausedItemIds));
  // (PR6) A resolution a schedule edit orphaned follows its bill to the item's
  // occurrence in the same period. Read-only; the web register maps the same way.
  const resolutionsAll = remapOrphanResolutions(resolutionsRead, scheduleOf);
  // A moved bill can originate outside the expansion window. Recover that
  // occurrence before applying resolutions so moving it into view cannot
  // silently erase the payment from the cash curve.
  const eventKeys = new Set(events.map(e => `${e.itemId}|${e.date}`));
  for (const r of resolutionsAll) {
    if (r.status !== "rescheduled" || !r.recurringItemId || !r.occurrenceDate || !r.rescheduledTo || r.rescheduledTo > toISO) continue;
    const key = `${r.recurringItemId}|${r.occurrenceDate}`;
    if (eventKeys.has(key)) continue;
    const day = parseISO(r.occurrenceDate);
    const recurringItem = recurring.find(item => item.id === r.recurringItemId);
    const recovered = recurringItem ? expandItem(recurringItem, day, day) : debtPlanEvents(day, day);
    for (const event of recovered) {
      if (event.itemId !== r.recurringItemId || eventKeys.has(`${event.itemId}|${event.date}`)) continue;
      events.push(event);
      eventKeys.add(`${event.itemId}|${event.date}`);
    }
  }

  const matchedIds = Array.from(
    new Set(
      resolutionsAll
        .map((r) => r.matchedTxnId)
        .filter((x): x is string => !!x),
    ),
  );
  // Resolve the configured Chase checking account's external Plaid
  // account_id. Forecast is bank-only and scoped to this single account —
  // legacy `forecastFlag = true` rows on Amex / other depository accounts must
  // be filtered out at read time.
  //
  // ⚠️ The pointer this reads can be null or dangling, which used to freeze the
  // balance on every screen at once. `resolveSnapshotAccount` recovers the
  // account from what the snapshot remembers; see the file header for why a
  // wrong guess would be worse than a stale number.
  // (P2) Read below, at once with the actual rows and the matched rows.
  const snapshotAccountRead = Promise.resolve(bankSet.main);

  // ⭐ ONE SET OF ACTUAL ROWS FOR BOTH `bankToday` AND THE CURVE (PR4a).
  //
  // These used to be two queries over two row sets that happened to agree:
  //   - "Bank today" = snapshot rolled forward through the real ledger, the
  //     same derivation the Chase page uses (anchor + every checking-scoped
  //     txn dated strictly after the anchor day through today — pending
  //     included, no forecast_flag filter). The raw snapshot only advances on
  //     a manual Sync/Refresh, so without this roll-forward the tile drifts
  //     from the bank as webhook-synced transactions keep landing.
  //   - The curve: actual checking activity through today belongs in the
  //     opening balance regardless of review flags, and only future
  //     transactions require forecastFlag — one rule for the curve, the Review
  //     bundle and the badge: `inForecast`.
  // `inForecast` keeps every row dated on or before today, so the rows the roll
  // needed were always a subset of the curve's. ⚠️ The upper bound is the LATER
  // of the window's end and today: `bankToday` rolls through today even when
  // the chart's window ends before it (golden case "a window that ends before
  // today").
  //
  // Without a snapshot there is no roll: `bankToday` is the starting balance,
  // and the curve takes only forecast-flagged rows after today.
  //
  // ⭐ WHICH ROWS THE SNAPSHOT ALREADY HOLDS — ONE RULE, APPLIED HERE ONLY (PR4b).
  // A calendar day is not enough: the balance is read at an INSTANT. A
  // snapshot-day row can have happened after the read, and a Plaid charge dated
  // a few days ahead can already be inside it (a posted row re-keyed from its
  // pending row keeps the pending row's `created_at`). With a snapshot the
  // query therefore reads the snapshot day too, and `isInSnapshot` decides each
  // row — see there for why `created_at` never decides the snapshot day.
  // Because `bankToday` and the curve take their rows from this one loop, they
  // cannot disagree about it.
  const actualUpperISO = toISO > todayISO ? toISO : todayISO;
  // (PR4c) With a snapshot the query reaches SUPERSEDE_MAX_DAYS before the
  // anchor, where the pending half of a pair can sit. See `ledgerActualRowsWhere`.
  // ⭐ (P2) Three independent reads at once: the account the ledger runs on, the
  // actual rows (their bounds come from the settings and today only), and the
  // rows the resolutions name (`matchedIds`, above). Each result is used
  // exactly where its read used to be.
  const [snapshotAccount, actualRowsAsStored, matchedTxns] = await Promise.all([
    snapshotAccountRead,
    db
      .select()
      .from(transactionsTable)
      .where(
        ledgerActualRowsWhere({
          householdId,
          // The oldest reading of any account in the set: its rows read from there.
          snapshotDay: oldestSnapshotDay(snapshotISO, bankSet),
          todayISO,
          upperISO: actualUpperISO,
        }),
      ),
    matchedIds.length > 0
      ? db
          .select({
            id: transactionsTable.id,
            source: transactionsTable.source,
            plaidAccountId: transactionsTable.plaidAccountId,
            amount: transactionsTable.amount,
            description: transactionsTable.description,
            occurredOn: transactionsTable.occurredOn,
            // (F6 round 4) An answer naming an expired hold names no row (below).
            pending: transactionsTable.pending,
          })
          .from(transactionsTable)
          .where(
            and(
              eq(transactionsTable.householdId, householdId),
              inArray(transactionsTable.id, matchedIds),
            ),
          )
      : Promise.resolve([]),
  ]);
  // (Q1) A dry run's rows carry the columns the fix writes (no amount or date moves).
  const actualRowsAll = patchRows(actualRowsAsStored, overlay);
  // One Plaid account id with one bank (exactly as before), the list of them with two.
  const configuredCheckingExternalId: string | string[] | null =
    bankSet.externalIds && bankSet.externalIds.length > 1 ? bankSet.externalIds : snapshotAccount.externalId;
  let bankToday = startBalanceAtAnchor;
  const actuals: LedgerActual[] = [];
  // ⭐ WHAT EACH ROW ADDS — `classifyCashRows` (PR4e), the one rule shared with
  // "Why this number?" and the Sync's reconciliation. Moved verbatim from here:
  //   - held by the snapshot (PR4b, `isInSnapshot`) → 0;
  //   - not on the snapshot's account (`isBankRow`) → 0;
  //   - ⭐ A PENDING ROW ITS POSTED ROW REPLACED COUNTS ONCE (PR4c). Normally the
  //     sync re-keys the pending row onto its posted row, so they are one row.
  //     When that link is missing both rows sit here and the charge would count
  //     twice. `pairPendingWithPosted` pairs them (heuristic; see there). The
  //     pending half never counts. What the posted half adds (PR4c review):
  //       posted and pending both held by the snapshot       → 0 (the balance has it)
  //       pending CHARGE with evidence it was in the balance → posted − pending (the tip)
  //       otherwise                                          → posted, in full
  //     A held posted row whose pending half is NOT held still counts: it reached
  //     the ledger after that pending half and is dated on or after it, so it
  //     cannot be inside a balance the pending half was not. Pending deposits
  //     never leave only a difference — `available` does not hold them.
  //   - a repeated plaid transaction id → 0 (defensive only: the id is unique).
  // Rows that count are summed into `bankToday` and become actuals in the order
  // the query returned them, as before the move.
  //   - ⭐ (F6 round 3) an expired hold — pending more than 7 days after its
  //     date, never replaced — and its reversal → 0, unless the snapshot held
  //     the hold (then its reversal is the money coming back and counts). Kill
  //     switch: `EXPIRED_HOLDS_RULE=off`.
  //     (F6 round 4) A reversal comes up to 31 days after its hold: the holds
  //     before the read's lower edge are read too when one can matter
  //     (`readReversalHoldRows`; usually no query).
  const actualCashRows = await markPairedClaims(householdId, actualRowsAll.map(toCashRow), { accountExternalId: configuredCheckingExternalId, todayISO });
  const expiredRuleOn = expiredHoldsRuleOn();
  // Payment evidence reaches further than cash: unlinked and not-yet-read checking accounts too (`bankSet.ts`).
  const evidenceExternalId: string | string[] | null =
    bankSet.evidenceIds && bankSet.evidenceIds.length > 1 ? bankSet.evidenceIds : snapshotAccount.externalId;
  const cashAnchor =
    snapshotISO && snapshotAt
      ? {
          at: snapshotAt,
          day: snapshotISO,
          ...(Object.keys(bankSet.anchors).length > 0 ? { byAccount: bankSet.anchors } : {}),
        }
      : null;
  const cash = classifyCashRows(actualCashRows, {
    anchor: cashAnchor,
    accountExternalId: configuredCheckingExternalId,
    todayISO,
    expiredHolds: expiredRuleOn,
    priorRows: await readReversalHoldRows({
      householdId,
      // (Two banks) The rows were read from the earliest reading day; the older holds sit before THAT edge.
      anchorDay: oldestSnapshotDay(cashAnchor?.day ?? null, bankSet),
      accountExternalId: configuredCheckingExternalId,
      todayISO,
      rows: actualCashRows,
      ruleOn: expiredRuleOn,
    }),
  });
  for (const r of cash.rows) {
    if (!r.counts) continue;
    if (snapshotISO && r.occurredOn <= todayISO) bankToday += r.contribution;
    if (r.occurredOn <= toISO) {
      actuals.push({ kind: "actual", date: r.occurredOn, amount: r.contribution, matched: false, txnId: r.id });
    }
  }

  // ⭐ (F6 round 4, finding 9) AN ANSWER ON AN EXPIRED HOLD NAMES NO ROW. A
  // "matched" or "partial" answer whose row is an expired hold or its reversal
  // (still pending more than 7 days after its date and never replaced — a
  // payment that failed, or that posted under another row) is read as if it had
  // not been given: it settles no plan key, its row pays no Weekly Spend week
  // (`hookMatchedRows`, `matchedTxnByKey`) and no partial (`partialTxnByKey`),
  // and it lends no payee name (`confirmedRowsByItem`). The occurrence drags
  // again, and a posted twin or a card credit pays it once through the evidence
  // path — the hold counts nowhere, the forecast included (owner's rule,
  // 2026-10-15). Kill switch: `EXPIRED_HOLDS_RULE=off` (no row is then expired:
  // every answer reads as before). Usually no query: only an answer naming a
  // pending row reads.
  // ⭐ (F6 round 5, finding 5) …UNLESS ITS PAYMENT POSTED UNDER ANOTHER NAME. When
  // the expired row has exactly one POSTED TWIN (`readAnsweredRows`: same
  // account, money out, the same cents to `canSupersede`'s cap, dated 0–7 days
  // after it, not answered, tagged or claimed), the answer counts on that posted
  // row instead — read so, nothing written: it settles its plan, pays its week,
  // and the posted row is taken once (round 4 counted the bill again beside it).
  const namedTxns: Array<{ id: string; source: string | null; plaidAccountId: string | null; amount: string; description: string | null; occurredOn: string; pending: boolean | null }> = matchedTxns;
  const answeredRows = namedTxns.filter((t) =>
    resolutionsAll.some((r) => (r.status === "matched" || r.status === "partial") && r.matchedTxnId === t.id),
  );
  const answerRead = await readAnsweredRows(householdId, answeredRows, db, { today: todayISO });
  // ⭐ (Task 4, D) A PARTIAL ANSWER ON AN EVERYDAY HOOK IS READ AS NOT GIVEN.
  // A Weekly / Monthly Spend occurrence is its card payment: what it holds is
  // sized from the cards' purchases and the plan, and the payments that pay it
  // come by evidence allocation (`loadHookPayoffs`). A `partial` answer named a
  // checking row the balance already counts, and `planAmount = base − paid`
  // (below) then took that row off the occurrence a second time — while the row,
  // claimed by the answer, paid nothing by evidence. No screen writes one (the
  // ledger never pairs a hook, so the register never offers Partial on one) and
  // `POST /forecast/resolutions` refuses one; a legacy row stays stored, untouched,
  // and decides nothing: its occurrence and its row read exactly as unanswered.
  const isHookPartial = (r: { status: string; recurringItemId: string | null }): boolean =>
    r.status === "partial" && !!r.recurringItemId && hookCadenceByItem.has(r.recurringItemId);
  const resolutionsLive = (
    answerRead.expired.size === 0
      ? resolutionsAll
      : resolutionsAll.flatMap((r) => {
          if (!((r.status === "matched" || r.status === "partial") && r.matchedTxnId && answerRead.expired.has(r.matchedTxnId))) return [r];
          const twin = answerRead.postedTwinOf.get(r.matchedTxnId);
          return twin ? [{ ...r, matchedTxnId: twin.id }] : [];
        })
  ).filter((r) => !isHookPartial(r));
  // The rows the answers now name: the posted twins join the rows read above.
  const answerTxns = [
    ...namedTxns,
    ...[...answerRead.postedTwinOf.values()].filter((twin, i, all) => all.findIndex((x) => x.id === twin.id) === i && !namedTxns.some((t) => t.id === twin.id)),
  ];

  const matchedTxnBankSet = new Set<string>();
  const resolvedTxnAmount = new Map<string, number>();
  const resolvedTxnDescription = new Map<string, string | null>();
  // (F5 round 2) The day of each row an answer names: a "matched" hook row pays from it.
  const resolvedTxnDate = new Map<string, string>();
  // (P2) `matchedTxns` is read above (empty when no resolution names a row);
  // (F6 round 5) with the posted twins an answer moved to.
  for (const t of answerTxns) {
    resolvedTxnAmount.set(t.id, Number(t.amount) || 0);
    resolvedTxnDate.set(t.id, t.occurredOn);
    resolvedTxnDescription.set(t.id, t.description ?? null);
    if (isBankRow(t.source, t.plaidAccountId ?? null, evidenceExternalId)) {
      matchedTxnBankSet.add(t.id);
    }
  }
  // ⭐ (Decision 13, d) CONFIRMED ROWS — a reliable payment reference. The rows
  // the user confirmed ("matched" or "partial") for each item, newest occurrence
  // first, at most MATCH_CONFIRMED_DESCRIPTORS per item, with their description
  // AND signed amount: `descriptorsMatch` names the payee, and `inConfirmedRange`
  // (round 3) keeps that evidence from paying a charge to someone else at a
  // wildly different amount ("ZELLE TO JORDAN LEE" confirming a $1,400 Zelle to
  // someone else). No extra query: the read above already loads every resolved row.
  const confirmedRowsByItem = new Map<string, ConfirmedRow[]>();
  {
    const confirmed = resolutionsLive
      .filter((r) => (r.status === "matched" || r.status === "partial") && r.recurringItemId && r.matchedTxnId)
      .sort((a, b) => ((a.occurrenceDate ?? "") < (b.occurrenceDate ?? "") ? 1 : (a.occurrenceDate ?? "") > (b.occurrenceDate ?? "") ? -1 : 0));
    for (const r of confirmed) {
      const list = confirmedRowsByItem.get(r.recurringItemId!) ?? [];
      if (list.length >= MATCH_CONFIRMED_DESCRIPTORS) continue;
      const description = resolvedTxnDescription.get(r.matchedTxnId!);
      if (!description) continue;
      const amount = resolvedTxnAmount.get(r.matchedTxnId!);
      if (amount == null) continue;
      list.push({ description, amount });
      confirmedRowsByItem.set(r.recurringItemId!, list);
    }
  }
  const matchedPlanKeys = new Set<string>();
  const matchedTxnIds = new Set<string>();
  const rescheduledByKey = new Map<string, string>();
  // (#480) Plan occurrences the user explicitly Skipped from the Missed
  // bucket are excluded from the projected balance entirely — same key
  // shape as `matchedPlanKeys` so the existing `events` loop can drop
  // them with one extra check.
  const skippedPlanKeys = new Set<string>();
  // Plan occurrences the user explicitly marked as missed (or dismissed).
  // These stop dragging the projection — a "missed" plan means the user
  // acknowledged the bill won't actually post (or already has been
  // accounted for elsewhere). Until that mark, a past-dated pending plan
  // continues to weigh on the projection.
  const missedPlanKeys = new Set<string>();
  for (const r of resolutionsLive) {
    if (r.status === "matched") {
      // (#687) Plan-key suppression: account-agnostic.
      if (r.recurringItemId && r.occurrenceDate) {
        matchedPlanKeys.add(`${r.recurringItemId}|${r.occurrenceDate}`);
      }
      // Txn-level dedup: Chase-only — a non-Chase matched txn id
      // never appears among the actual rows anyway, so we'd never
      // collide, but keep the explicit guard so the intent is clear.
      if (r.matchedTxnId && matchedTxnBankSet.has(r.matchedTxnId)) {
        matchedTxnIds.add(r.matchedTxnId);
      }
    } else if (r.status === "partial") {
      // (PR5) A partial confirmation accepts the row like a match; its plan's
      // remainder stays scheduled (plans loop below).
      if (r.matchedTxnId && matchedTxnBankSet.has(r.matchedTxnId)) {
        matchedTxnIds.add(r.matchedTxnId);
      }
    } else if (
      r.status === "rescheduled" &&
      r.recurringItemId &&
      r.occurrenceDate &&
      r.rescheduledTo
    ) {
      rescheduledByKey.set(
        `${r.recurringItemId}|${r.occurrenceDate}`,
        r.rescheduledTo,
      );
    } else if (
      r.status === "skipped" &&
      r.recurringItemId &&
      r.occurrenceDate
    ) {
      skippedPlanKeys.add(`${r.recurringItemId}|${r.occurrenceDate}`);
    } else if (
      (r.status === "missed" || r.status === "dismissed") &&
      r.recurringItemId &&
      r.occurrenceDate
    ) {
      missedPlanKeys.add(`${r.recurringItemId}|${r.occurrenceDate}`);
    }
  }
  // (PR6) Before PR6 the Past-due card and the chart tooltip sent a moved bill's
  // moved-to date as its occurrence, so their Mark missed / Skip / match landed on
  // a key the curve never read (the register did read it). Such a resolution
  // still closes the moved occurrence — unless that date is an occurrence of the
  // item in its own right, whose resolution it is.
  const closingKeys = new Set<string>();
  // (F5) The closing answer on each key, for a moved occurrence's answer (matched or not).
  const closingStatusByKey = new Map<string, string>();
  // (F5 round 2) The row a "matched" answer names, by key.
  const matchedTxnByKey = new Map<string, string>();
  for (const r of resolutionsLive) {
    if (CLOSING_STATUSES.has(r.status) && r.recurringItemId && r.occurrenceDate) {
      closingKeys.add(`${r.recurringItemId}|${r.occurrenceDate}`);
      closingStatusByKey.set(`${r.recurringItemId}|${r.occurrenceDate}`, r.status);
      if (r.status === "matched" && r.matchedTxnId) matchedTxnByKey.set(`${r.recurringItemId}|${r.occurrenceDate}`, r.matchedTxnId);
    }
  }
  const closedAtMovedDate = (ev: CashEvent, planDate: string): boolean => {
    if (planDate === ev.date || !closingKeys.has(`${ev.itemId}|${planDate}`)) return false;
    const day = parseISO(planDate);
    return !(scheduleOf(ev.itemId)?.occurrences(day, day) ?? []).includes(planDate);
  };

  // ⭐ "PROBABLY PAID" (PR5). A planned payment a bank row probably paid leaves
  // the curve — the row already counts, so keeping the plan too would count the
  // bill twice (a $150 bill paid at $173 would weigh −$323). Read-only: nothing
  // is written; the user confirms ("matched" / "partial") or rejects
  // ("not_match") on the Forecast page. `bankToday` is final above and never
  // moves here.
  //   - Plans: unresolved occurrences dated today−45 .. today+10 (after any
  //     reschedule), from the same expansion the curve uses (it reaches back to
  //     the first of last month). Older occurrences are candidates so they
  //     compete for the rows that paid them.
  //   - Rows: checking rows dated today−59 .. today, from their own read (rows
  //     the snapshot holds are fine candidates), counted by the cash-row rule,
  //     and not claimed by any resolution other than "Not this". A posted row
  //     whose replaced pending row is claimed counts as claimed.
  //   - `matchPlansToRows` (avalanche-core) pairs them one to one.
  //   - ⚠️ (PR5 review, decision 13) ONLY a tier-1 or tier-2 pair (`offCurve`) —
  //     a checking row tagged to the plan's debt, or, not ambiguous and on
  //     checking within plan − max($1, 1%) .. plan + max($25, 10%), the bill's own
  //     category (the only active bill in it), its unique full name, or some of
  //     its name paid exactly within 5 days — takes its plan off the curve. Every
  //     other pair (tier 3) is a suggestion: the plan still counts, so an
  //     unconfirmed guess never overstates projected cash. A later
  //     occurrence also stays on the curve when an earlier occurrence of the same
  //     item that no tier-1/2 pair paid is due on or before the row: the row may
  //     be that earlier bill, paid late (PR-B2: for an outflow a tier-3 pair,
  //     named or not, is not proof; income keeps its arrival rule).
  const notMatchPairs = new Set<string>();
  const partialTxnByKey = new Map<string, string>();
  const claimedTxnIds = new Set<string>();
  // (Task 6, A2) Rows some answer other than "not a planned payment" claims: only
  // the rest may be offered to a SKIPPED occurrence as a suggestion (below).
  const claimedByDecisionTxnIds = new Set<string>();
  for (const r of resolutionsLive) {
    if (r.status === "not_match") {
      if (r.recurringItemId && r.occurrenceDate && r.matchedTxnId) {
        notMatchPairs.add(`${r.recurringItemId}|${r.occurrenceDate}#${r.matchedTxnId}`);
      }
      continue;
    }
    if (r.matchedTxnId && r.status !== "ignored_unforecasted" && r.status !== "unplanned") claimedByDecisionTxnIds.add(r.matchedTxnId);
    // (One-time bill move) A `needs_review` / `needs_review_partial` pair is in none of the key sets above,
    // so its plan is unresolved and weighs on the curve by the usual rules. It
    // still holds its row: that row waits for the user's answer on the pair and is
    // not offered to another plan meanwhile.
    if (r.matchedTxnId) claimedTxnIds.add(r.matchedTxnId);
    if (r.status === "partial" && r.recurringItemId && r.occurrenceDate && r.matchedTxnId) {
      partialTxnByKey.set(`${r.recurringItemId}|${r.occurrenceDate}`, r.matchedTxnId);
    }
  }
  // ⭐ (PR-B2, decision 7) THE HOOK OCCURRENCES TO SIZE (their payoffs are sized
  // after the matcher, below). (F1) The obligations model sizes every occurrence
  // from the first of last month (the ledger's plan window: an unpaid week stays
  // owed past the drag floor); the pre-F1 model (`HOOK_OBLIGATIONS=off`) from the
  // drag floor. Older occurrences are not sized and never reach the curve.
  // (F5) Listed before the matcher: the cards they bill are read alongside it.
  const obligationsModel = hookObligationsModelOn();
  const hookSizeFromISO = obligationsModel ? listFromISO : dragFloorISO;
  const hookOccurrences: HookOccurrence[] = [];
  const hookDueKeys = new Set<string>();
  const hookSettledKeys = new Set<string>();
  const hookReserveClosedKeys = new Set<string>();
  const hookPartialKeys = new Set<string>();
  // ⭐ (F5 round 2) A "matched" answer that names a row (obligations model): the row
  // pays that occurrence first and the rest of it pays the other weeks; purchases it
  // did not cover stay owed. A matched answer with no row still settles.
  const hookMatchedRows = new Map<string, HookMatchedRow>();
  for (const ev of events) {
    const cadence = hookCadenceByItem.get(ev.itemId);
    if (!cadence) continue;
    const key = `${ev.itemId}|${ev.date}`;
    const eff = rescheduledByKey.get(key) ?? ev.date;
    if (eff < hookSizeFromISO) continue;
    const storedCents = Math.round(Math.abs(Number(recurringById.get(ev.itemId)?.amount ?? 0)) * 100) || 0;
    hookOccurrences.push({ key, cadence, occurrenceDate: ev.date, storedCents, label: ev.label });
    // (F1) What the loader needs to pay and carry: due now, answered, partial.
    if (eff <= dragCutoffISO) hookDueKeys.add(key);
    // ⭐ (F5) Only "matched" settles a hook occurrence. Missed / skipped / dismissed
    // close its reserve; its purchases stay owed (`reserveClosedKeys`). A pre-PR6
    // answer on the moved-to date reads the same way.
    const movedAnswer = closedAtMovedDate(ev, eff) ? closingStatusByKey.get(`${ev.itemId}|${eff}`) : undefined;
    if (matchedPlanKeys.has(key) || movedAnswer === "matched") {
      const txnId = matchedPlanKeys.has(key) ? matchedTxnByKey.get(key) : matchedTxnByKey.get(`${ev.itemId}|${eff}`);
      const amount = txnId ? resolvedTxnAmount.get(txnId) : undefined;
      const on = txnId ? resolvedTxnDate.get(txnId) : undefined;
      if (obligationsModel && txnId && amount != null && amount < 0 && on) {
        hookMatchedRows.set(key, { txnId, occurredOn: on, cents: Math.round(-amount * 100) });
        hookReserveClosedKeys.add(key);
      } else hookSettledKeys.add(key);
    } else if (skippedPlanKeys.has(key) || missedPlanKeys.has(key) || movedAnswer) hookReserveClosedKeys.add(key);
    if (partialTxnByKey.has(key)) hookPartialKeys.add(key);
  }
  // ⭐ (F5) THE DEBT MINIMUMS THE CARD'S OWN LEDGER MAY PAY: each `debt:` minimum due
  // from the first of last month through the cutoff that no "matched" / partial
  // answer closed — a missed / skipped answer included (its fate reads paid when the
  // card shows the payment; the curve is unchanged). Obligations model only.
  const ledgerMinimumEvents: Array<{ ev: CashEvent; key: string; eff: string; answered: boolean }> = [];
  if (obligationsModel) {
    for (const ev of events) {
      if (!ev.itemId.startsWith("debt:") || ev.amount >= 0) continue;
      const key = `${ev.itemId}|${ev.date}`;
      const eff = rescheduledByKey.get(key) ?? ev.date;
      if (eff < listFromISO || eff > dragCutoffISO || beforeItemExisted(ev)) continue;
      if (matchedPlanKeys.has(key) || partialTxnByKey.has(key)) continue;
      const movedAnswer = closedAtMovedDate(ev, eff) ? closingStatusByKey.get(`${ev.itemId}|${eff}`) : undefined;
      if (movedAnswer === "matched") continue;
      ledgerMinimumEvents.push({ ev, key, eff, answered: skippedPlanKeys.has(key) || missedPlanKeys.has(key) || !!movedAnswer });
    }
  }
  // ⭐ (F5) THE CARDS, READ ONCE, ALONGSIDE THE ROWS BELOW: their purchases per hook
  // period and the payment credits on their own ledgers — back to the earliest due
  // minimum's cautious statement close, so a payment can pay it early or late.
  let hookCards: HookCardsRead | null = null;
  const hookCardsRead: Promise<HookCardsRead | null> = (() => {
    if (!obligationsModel || (hookOccurrences.length === 0 && ledgerMinimumEvents.length === 0)) return Promise.resolve(null);
    let creditsFrom: string | null = null;
    for (const o of hookOccurrences) if (creditsFrom === null || o.occurrenceDate < creditsFrom) creditsFrom = o.occurrenceDate;
    for (const m of ledgerMinimumEvents) {
      // (F5 round 2) From the minimum's cautious statement close: no earlier payment pays it.
      const cycleStart = minimumStatementCloseISO(m.eff);
      if (creditsFrom === null || cycleStart < creditsFrom) creditsFrom = cycleStart;
    }
    return readHookCards({
      householdId,
      ownerUserId,
      settings: hookSettings,
      periods: hookCardPeriodsOf(hookOccurrences, todayISO),
      credits: creditsFrom !== null && creditsFrom <= todayISO ? { from: creditsFrom, to: todayISO } : null,
      overlay,
    });
  })();
  // Awaited inside the row read below; a household with no rows to read still settles it there.
  hookCardsRead.catch(() => {});
  // (Debt tag) The debt a plan pays: a `debt:` minimum's, or the debt its recurring bill is linked to.
  const planDebtId = (itemId: string): string | null =>
    itemId.startsWith("debt:") ? itemId.slice("debt:".length) : (recurringById.get(itemId)?.debtId ?? null);
  // ⭐ (Decision 13) EVERY ACTIVE PLANNED ITEM — what tier 2 judges "the only
  // active bill in this category" and "no other item's full name in the row"
  // against: each recurring item marked active (whatever its dates), and each debt
  // minimum and the Avalanche extra the forecast expanded. Never just the plans
  // inside the matching window: a bill due next month still shares its category.
  // (Fix 8) A one-time item carries its date: it shares a category with a plan only
  // when dated within 31 days of it.
  const matchItems: MatchItem[] = recurring
    .filter((r) => r.active === "true")
    .map((r) => ({
      itemId: r.id,
      label: r.name,
      categoryId: r.categoryId ?? null,
      income: r.kind === "income",
      oneTimeDate: r.frequency === "onetime" ? r.anchorDate ?? null : null,
    }));
  const syntheticItemIds = new Set<string>();
  for (const ev of events) {
    if (recurringById.has(ev.itemId) || syntheticItemIds.has(ev.itemId)) continue;
    syntheticItemIds.add(ev.itemId);
    matchItems.push({ itemId: ev.itemId, label: ev.label, categoryId: null, income: ev.amount > 0 });
  }
  const planMatchFromISO = addDaysISO(todayISO, -45);
  const planMatchToISO = addDaysISO(todayISO, 10);
  const rowMatchFromISO = addDaysISO(todayISO, -59);
  const matchPlans: MatchPlan[] = [];
  // (PR6 review, M2) Overdue occurrences older than the matching window above
  // (before today−45, back to the first of last month) pair for LISTING only, so a
  // paid bill is never listed as overdue. Those pairs never reach `matches`.
  const listingPlans: MatchPlan[] = [];
  const listRowFromISO = addDaysISO(listFromISO, -MATCH_EARLY_DAYS);
  const rowReadFromISO = listRowFromISO < rowMatchFromISO ? listRowFromISO : rowMatchFromISO;
  // ⭐ (Task 6, A2) The SKIPPED occurrences in the matching window: suggestion candidates only.
  const skippedMatchPlans: MatchPlan[] = [];
  for (const ev of events) {
    // (PR-B2) A hook is a date, not a bill: it never competes for a row.
    if (hookCadenceByItem.has(ev.itemId)) continue;
    const key = `${ev.itemId}|${ev.date}`;
    if (skippedPlanKeys.has(key) && !matchedPlanKeys.has(key) && !missedPlanKeys.has(key) && !partialTxnByKey.has(key)) {
      const skippedDate = rescheduledByKey.get(key) ?? ev.date;
      if (
        skippedDate >= planMatchFromISO &&
        skippedDate <= planMatchToISO &&
        !closedAtMovedDate(ev, skippedDate) &&
        !(skippedDate <= dragCutoffISO && beforeItemExisted(ev))
      ) {
        skippedMatchPlans.push({
          key,
          itemId: ev.itemId,
          occurrenceDate: ev.date,
          date: skippedDate,
          amount: ev.amount,
          label: ev.label,
          categoryId: recurringById.get(ev.itemId)?.categoryId ?? null,
          debtId: planDebtId(ev.itemId),
          confirmedRows: confirmedRowsByItem.get(ev.itemId) ?? [],
        });
      }
    }
    if (
      matchedPlanKeys.has(key) ||
      skippedPlanKeys.has(key) ||
      missedPlanKeys.has(key) ||
      partialTxnByKey.has(key)
    ) {
      continue;
    }
    const planDate = rescheduledByKey.get(key) ?? ev.date;
    if (planDate > planMatchToISO) continue;
    const inMatchWindow = planDate >= planMatchFromISO;
    const forListing = !inMatchWindow && planDate >= listFromISO && planDate <= dragCutoffISO;
    if (!inMatchWindow && !forListing) continue;
    if (closedAtMovedDate(ev, planDate)) continue;
    // (PR6) An occurrence from before its item existed is never due, so it never
    // competes for a row (nor holds back a later occurrence's pair).
    if (planDate <= dragCutoffISO && beforeItemExisted(ev)) continue;
    // (Decision 13) The plan's own category (the only bill in it is tier-2 evidence)
    // and the debt a row's tag must name (tier 1) travel with it.
    const plan: MatchPlan = {
      key,
      itemId: ev.itemId,
      occurrenceDate: ev.date,
      date: planDate,
      amount: ev.amount,
      label: ev.label,
      categoryId: recurringById.get(ev.itemId)?.categoryId ?? null,
      debtId: planDebtId(ev.itemId),
      confirmedRows: confirmedRowsByItem.get(ev.itemId) ?? [],
    };
    if (inMatchWindow) matchPlans.push(plan);
    else listingPlans.push(plan);
  }
  let matches: PlanRowMatch[] = [];
  let listingMatches: PlanRowMatch[] = [];
  let skippedSuggestions: PlanRowMatch[] = [];
  let cardPayments: PaidInFull[] = [];
  // ⭐ (F5) The one pairing of card payment credits with the checking rows that sent
  // them (`pairCardPaymentCredits`): the matcher, the minimum rules and the hooks all
  // read it.
  let creditPairs: ReturnType<typeof pairCardPaymentCredits> | null = null;
  // (F5) The debt minimums the card's own ledger paid: planKey → the payment.
  const cardLedgerPaid = new Map<string, { txnId: string; txnAmount: number; cents: number }>();
  // Pairs that count as overdue evidence (decision 13): tier 1 or 2, so never a row tagged to another debt.
  let evidencePairs: PlanRowMatch[] = [];
  // (PR-B2) Checking rows no pair used, for the hooks' payment evidence. (F1)
  // With their debt tag: a tag on an in_full card's debt pays that card.
  let hookPaymentRows: HookCheckingPayment[] = [];
  // (F1) Every counted checking outflow in the row window, used or not: the
  // checking half of a card's own payment credit (one payment, never two).
  const hookCheckingOutflows: HookCheckingOutflow[] = [];
  const pendingTxnIds = new Set<string>();
  if (
    matchPlans.length > 0 ||
    listingPlans.length > 0 ||
    hookCadenceByItem.size > 0 ||
    ledgerMinimumEvents.length > 0 ||
    skippedMatchPlans.length > 0
  ) {
    const candidateRowsAll = patchRows(
      await db
        .select()
        .from(transactionsTable)
        .where(
          and(
            eq(transactionsTable.householdId, householdId),
            inForecastWhere(todayISO),
            gte(transactionsTable.occurredOn, addDaysISO(rowReadFromISO, -SUPERSEDE_MAX_DAYS)),
            lte(transactionsTable.occurredOn, addDaysISO(todayISO, SUPERSEDE_MAX_DAYS)),
          ),
        ),
      // (Q1) A dry run's candidates carry the columns the fix writes (a category the matcher reads).
      overlay,
    );
    const candidateCashRows = await markPairedClaims(householdId, candidateRowsAll.map(toCashRow), { accountExternalId: evidenceExternalId, todayISO });
    const classified = classifyCashRows(candidateCashRows, {
      anchor: null,
      accountExternalId: evidenceExternalId,
      todayISO,
      // (F6 round 3) An expired hold is no payment evidence and no match candidate.
      expiredHolds: expiredHoldsRuleOn(),
    });
    const matchRows: MatchRow[] = [];
    const listingRows: MatchRow[] = [];
    // (Task 6, A2) The rows a skipped occurrence may be suggested for: the match window's, less any a decision claims.
    const skippedRows: MatchRow[] = [];
    // (F5 round 2) Pending checking rows: a payment still pending cannot be in a card's balance yet.
    for (const r of candidateRowsAll) if (r.pending === true) pendingTxnIds.add(r.id);
    classified.rows.forEach((o, i) => {
      const row = candidateCashRows[i]!;
      if (!o.counts) return;
      if (row.occurredOn < rowReadFromISO || row.occurredOn > todayISO) return;
      if (row.amount < 0) {
        const tagged = candidateRowsAll[i]!;
        hookCheckingOutflows.push({
          txnId: row.id,
          occurredOn: row.occurredOn,
          cents: Math.round(-row.amount * 100),
          // (F5 round 2) The pairing's issuer-name guard, the household's tag, pending.
          namesIssuer: paymentNamesCardIssuer(row.description),
          debtId: tagged.debtId ?? null,
          pending: tagged.pending === true,
        });
      }
      const claimed = claimedTxnIds.has(row.id) || (!!o.replacedId && claimedTxnIds.has(o.replacedId));
      // (Task 6, A2) Claimed by "not a planned payment" alone: still a candidate for a skipped occurrence.
      const decided = claimedByDecisionTxnIds.has(row.id) || (!!o.replacedId && claimedByDecisionTxnIds.has(o.replacedId));
      if (claimed && decided) return;
      // (PR6 second review) PR7's card-payment signals travel with the row, for
      // `plansPaidInFullByName`: only a real card payment pays a card's minimum.
      // (Debt tag) So does the user's debt tag (PR7 rule 2) — ⚠️ (review M2) only on
      // a Plaid row on the checking account. `POST /debts/:id/payments` writes a
      // manual row tagged to the debt ("Payment — Chase Sapphire") for a payment the
      // bank also shows as its own row; counting that tag let one payment pay two
      // minimums (the log paid Sapphire by tag, the bank debit Freedom by name). A
      // manual row's tag is ignored here, so the row is read exactly as before the tag
      // rule. (`o.counts` already keeps out Plaid rows on other accounts.)
      const full = candidateRowsAll[i]!;
      // (Decision 13, fix 4) Every row here counts as checking cash (`o.counts`: a
      // Plaid row on the configured account, or a manual/imported checking row). Any
      // of them can be evidence — a cash row that proves nothing would leave its bill
      // dragging while the row also subtracts — EXCEPT a manual row carrying a debt
      // tag: a payment logged in the app against a debt (PR-F pairs those).
      const plaidChecking = !!row.plaidAccountId && isBankRow("plaid", row.plaidAccountId, evidenceExternalId);
      const onChecking = plaidChecking || !full.debtId;
      const bankTag = full.debtId && plaidChecking ? full.debtId : null;
      const candidate: MatchRow = {
        txnId: row.id,
        occurredOn: row.occurredOn,
        amount: row.amount,
        description: row.description,
        isExternalCardPayment: full.isExternalCardPayment === true,
        pfcDetailed: full.pfcDetailed ?? null,
        debtId: bankTag,
        categoryId: full.categoryId ?? null,
        onChecking,
        plaidChecking,
      };
      if (row.occurredOn >= rowMatchFromISO) skippedRows.push(candidate);
      if (claimed) return;
      if (row.occurredOn >= listRowFromISO) listingRows.push(candidate);
      if (row.occurredOn >= rowMatchFromISO) matchRows.push(candidate);
    });
    // ⭐ (F5) THE CARD'S OWN LEDGER, BEFORE THE MATCHER: each card payment credit is
    // paired once with the checking row that sent it (`pairCardPaymentCredits`). A
    // paired row is that card's payment, so it never pays another debt's plan
    // (`MatchRow.ledgerDebtIds`): a weekly card's payment can no longer pay the
    // debt-plan card's minimum because both name the issuer.
    hookCards = await hookCardsRead;
    const debtsOfCard = new Map((hookCards?.modes ?? []).map((m) => [m.accountId, m.linkedDebtIds] as const));
    if (hookCards) {
      creditPairs = pairCardPaymentCredits(cardLedgerCreditsOf(hookCards), hookCheckingOutflows, { ledgerDebtIds: cardLedgerDebtIdsOf(hookCards), todayISO });
      const ledgerDebtIdsByTxn = new Map<string, readonly string[]>();
      for (const { credit, outflow } of creditPairs) if (outflow) ledgerDebtIdsByTxn.set(outflow.txnId, debtsOfCard.get(credit.accountId) ?? []);
      for (const r of [...matchRows, ...listingRows]) {
        const ids = ledgerDebtIdsByTxn.get(r.txnId);
        if (ids) r.ledgerDebtIds = ids;
      }
    }
    // ⭐ (Decision 13) The matcher grades each pair (`tier`): 1 explicit, 2
    // obligation evidence, 3 a suggestion only. Its `offCurve` is `tier ≤ 2`.
    matches = matchPlansToRows(matchPlans, matchRows, matchItems, notMatchPairs);
    // ⭐ (Debt tag) A ROW THE USER TAGGED TO ONE DEBT IS NEVER A PAYMENT OF ANOTHER
    // DEBT'S PLAN — a `debt:` minimum, or a recurring bill linked to a debt — even
    // when the matcher paired them ("CHASE ONLINE PAYMENT" −45 tagged to Chase
    // Freedom, a day after a $40 Chase Sapphire minimum). (Decision 13) The matcher
    // grades such a pair tier 3 (`MatchPlan.debtId` vs `MatchRow.debtId`), so it:
    //   - stays in `matches` as a suggestion, but (review M1) is never `offCurve`: a
    //     row tagged to Freedom must not both pay Freedom's overdue minimum by tag
    //     and take Sapphire's upcoming minimum off the curve;
    //   - is not overdue evidence, and doesn't count as paying for the
    //     earlier-unpaid rule below;
    //   - doesn't use up its row, which stays free to pay its own debt by tag.
    // Pairs whose row carries no tag, and plans with no debt, are untouched.
    //
    // (PR5 review) A later occurrence never leaves the curve on a row dated on or
    // after an earlier occurrence of the same item that no row paid.
    // ⭐ (Decision 13) EVIDENCE THAT A PLAN WAS PAID (`isEvidence`): for an outflow, a
    // tier-1 or tier-2 pair (a tier-3 pair is a suggestion; its plan drags); for income,
    // PR6's arrival rule — a non-ambiguous deposit paired with the paycheck arrived,
    // name or not — or (PR-B2 round 4) a deposit the user tagged to the item's debt
    // (tier 1), even when a second tagged deposit makes the pair ambiguous, as a tier-1
    // outflow pair already is. It decides overdue evidence and `incomeNotArrived`
    // (below) and, since PR-B2 round 3, the hold-back here — one definition, so they can
    // never disagree.
    const isEvidence = (m: PlanRowMatch): boolean =>
      m.planAmount > 0 ? m.tier === 1 || !m.ambiguous : m.tier <= 2;
    // ⭐ (Owner decision 2026-09-15, PR-B2) "THE FORECAST MAY READ LOW, NEVER HIGH."
    // An earlier occurrence counts as paid for the hold-back exactly when its own pair
    // is evidence it was paid (`isEvidence`):
    //   - OUTFLOWS (bills, debt minimums, the Avalanche extra): tier 1 or 2 only. A
    //     tier-3 pair is a suggestion, named or not. Decision 13 round 3's "named and
    //     not ambiguous" branch read HIGH: an unrelated "CITY WATER METER FEE" −140
    //     cleared April, so April's real $150, paid late, took May off the curve while
    //     May was unpaid. The owner accepted the cost: a real but imperfect earlier
    //     payment (July's Toyota paid $685.00 on a $672.80 bill, tier 3) holds back
    //     August's exact payment, and August drags until July is confirmed in Review.
    //   - INCOME (rounds 2–3): holding a paycheck back keeps it ON the curve while its
    //     deposit is already in cash, which reads HIGH. So an earlier income occurrence
    //     counts as received exactly when it counts as arrived: its pair is not
    //     ambiguous, named or not. That can only read lower. The accepted cost: a
    //     nameless coincidental deposit on an unpaid paycheck's date clears it, and
    //     the next paycheck reads one paycheck low until the owner answers "Not this".
    // A matched or partial answer is tier 1, and an answered occurrence never reaches
    // the matcher, so it never holds anything back. A tier ≤ 2 pair is never on a row
    // tagged to another debt (`tierOf`), and the arrival rule has no tag check either.
    const planByKey = new Map(matchPlans.map((p) => [p.key, p] as const));
    const pairedKeys = new Set(matches.filter(isEvidence).map((m) => m.planKey));
    const unpaidByItem = new Map<string, string[]>();
    for (const p of matchPlans) {
      if (pairedKeys.has(p.key)) continue;
      const list = unpaidByItem.get(p.itemId) ?? [];
      list.push(p.occurrenceDate);
      unpaidByItem.set(p.itemId, list);
    }
    const rowDateById = new Map(matchRows.map((r) => [r.txnId, r.occurredOn] as const));
    // The rule applies where `offCurve` decides the curve — a plan due after the
    // cutoff (PR-B2: `keepsPreSnapshotRule` is gone) — and a pair it
    // holds back drops to tier 3, so `offCurve` stays `tier ≤ 2`. A plan already due
    // is paid on its evidence instead (the plans loop), as before.
    // (PR-B2 round 4) The rows of the pairs it holds back, kept for `usedRows` below.
    const heldBackTxnIds = new Set<string>();
    matches = matches.map((m) => {
      if (m.tier > 2) return m;
      const plan = planByKey.get(m.planKey);
      if (!plan) return m;
      if (plan.date <= dragCutoffISO) return m;
      const rowDate = rowDateById.get(m.txnId) ?? "";
      const earlierUnpaid = (unpaidByItem.get(m.planItemId) ?? []).some(
        (d) => d < m.planDate && d <= rowDate,
      );
      if (!earlierUnpaid) return m;
      heldBackTxnIds.add(m.txnId);
      return { ...m, tier: 3 as const, evidence: null, offCurve: false };
    });
    // (Debt tag, review M1) One row pays at most once: a row whose pair takes its
    // plan off the curve (`offCurve`) or counts as overdue evidence is used up.
    // (PR6 review, M2) The older overdue occurrences pair with the rows the pass
    // above left unpaired — for the lists only (listing pairs never leave the curve,
    // so only their evidence uses a row).
    // ⭐ (PR-B2 round 4, review HIGH) A HELD-BACK ROW IS USED UP TOO. The hold-back keeps
    // its pair on the curve because the row may be the earlier occurrence's late payment;
    // leaving it free let the card-payment rule (`plansPaidInFullByName`, below) spend the
    // same row on ANOTHER card's overdue minimum: one "CAPITAL ONE MOBILE PYMT" −300 was
    // held for Platinum's April and also paid Quicksilver's $40, reading high by $40.
    const usedRows = new Set(matches.filter((m) => m.offCurve || isEvidence(m)).map((m) => m.txnId));
    for (const txnId of heldBackTxnIds) usedRows.add(txnId);
    if (listingPlans.length > 0) {
      listingMatches = matchPlansToRows(
        listingPlans,
        listingRows.filter((r) => !usedRows.has(r.txnId)),
        matchItems,
        notMatchPairs,
      );
      for (const m of listingMatches) if (isEvidence(m)) usedRows.add(m.txnId);
    }
    // (PR6 review, H1-R4) A debt minimum already due is paid by a payment of at
    // least the minimum even when no pair was found ($40 due, $812.40 paid): a card
    // payment naming the card, or (debt tag) a row the user tagged to that debt.
    // Overdue evidence only.
    const pairedKeys2 = new Set([...matches, ...listingMatches].filter(isEvidence).map((m) => m.planKey));
    // ⭐ (F5) A DEBT MINIMUM THE CARD'S OWN LEDGER PAID (`minimumsPaidByCardLedger`):
    // a payment credit on the debt's card, made after the minimum's statement closed
    // (round 2: the cautious close, due − 20 days) up to the next due date, oldest
    // minimum first — one payment may pay two, each only after its own close. It
    // reads before the name rule below, which no longer sees another card's payment.
    // A missed / skipped minimum takes part too: only its fate reads it (paid, not
    // missed); it was off the curve and stays off. The checking row that sent the
    // payment must still be free; a credit with none was paid from elsewhere.
    if (creditPairs && ledgerMinimumEvents.length > 0) {
      const minimums: CardLedgerMinimum[] = ledgerMinimumEvents
        .filter((m) => !pairedKeys2.has(m.key))
        .map((m) => ({ key: m.key, debtId: m.ev.itemId.slice("debt:".length), dueDate: m.eff, cents: Math.round(Math.abs(m.ev.amount) * 100) }));
      const minimumDebtIds = new Set(minimums.map((m) => m.debtId));
      const freeRowAmount = new Map([...matchRows, ...listingRows].map((r) => [r.txnId, r.amount] as const));
      const payments: CardLedgerPayment[] = [];
      for (const { credit, outflow } of creditPairs) {
        const debtId = (debtsOfCard.get(credit.accountId) ?? []).find((d) => minimumDebtIds.has(d));
        if (!debtId) continue;
        if (outflow && (!freeRowAmount.has(outflow.txnId) || usedRows.has(outflow.txnId))) continue;
        payments.push({ txnId: outflow?.txnId ?? credit.txnId, occurredOn: credit.occurredOn, cents: credit.cents, debtId });
      }
      for (const paid of minimumsPaidByCardLedger(minimums, payments)) {
        cardLedgerPaid.set(paid.key, { txnId: paid.txnId, txnAmount: freeRowAmount.get(paid.txnId) ?? -(paid.paymentCents / 100), cents: paid.cents });
        usedRows.add(paid.txnId);
      }
    }
    const dueMinimums = [...matchPlans, ...listingPlans]
      .filter((p) => p.itemId.startsWith("debt:") && p.date <= dragCutoffISO && !pairedKeys2.has(p.key) && !cardLedgerPaid.has(p.key))
      .map((p) => ({ ...p, debtId: planDebtId(p.itemId) }));
    if (dueMinimums.length > 0) {
      cardPayments = plansPaidInFullByName(
        dueMinimums,
        listingRows.filter((r) => !usedRows.has(r.txnId)),
        notMatchPairs,
      );
    }
    evidencePairs = [...matches, ...listingMatches].filter(isEvidence);
    // (PR-B2) What is left for the hooks: rows on checking that no pair used and
    // no card-minimum rule spent. (F1) A debt-tagged row travels with its tag:
    // the loader takes it only when the debt is an in_full card's (the
    // "card_band" model, behind the kill switch, still drops every tagged row).
    const cardPaymentTxnIds = new Set(cardPayments.map((c) => c.txnId));
    hookPaymentRows = matchRows
      .filter((r) => r.onChecking && !usedRows.has(r.txnId) && !cardPaymentTxnIds.has(r.txnId))
      .map((r) => ({ txnId: r.txnId, occurredOn: r.occurredOn, amount: r.amount, description: r.description, debtId: r.debtId ?? null, pending: pendingTxnIds.has(r.txnId) }));
    // ⭐ (Task 6, A2) A SKIPPED OCCURRENCE AS A SUGGESTION, after every rule above
    // took its rows: only a row no pair, no card rule and no decision holds. Tier 3,
    // never off the curve; the fates and the curve below never read these.
    if (skippedMatchPlans.length > 0) {
      const takenTxnIds = new Set([...matches, ...listingMatches].map((m) => m.txnId));
      skippedSuggestions = suggestSkippedPlans(
        skippedMatchPlans,
        skippedRows.filter((r) => !takenTxnIds.has(r.txnId) && !usedRows.has(r.txnId) && !cardPaymentTxnIds.has(r.txnId)),
        matchItems,
        notMatchPairs,
      );
    }
  }

  // ⭐ (PR-B2, decision 7) EACH HOOK OCCURRENCE IS ITS CARD PAYMENT. Sized after the
  // matcher so the remaining allowance reads the ledger's own tier-2 pairs, exactly
  // as the money position does, and so the payments no plan used are known. (F5) The
  // occurrences, and the cards, are read before the matcher (above).
  const hookPayoffs = await loadHookPayoffs({
    householdId,
    ownerUserId,
    todayISO,
    settings: hookSettings,
    occurrences: hookOccurrences,
    tier2PairedTxnIds: new Set(matches.filter((m) => m.tier === 2 && m.offCurve).map((m) => m.txnId)),
    dueKeys: hookDueKeys,
    settledKeys: hookSettledKeys,
    reserveClosedKeys: hookReserveClosedKeys,
    partialKeys: hookPartialKeys,
    checkingPayments: hookPaymentRows,
    checkingOutflows: hookCheckingOutflows,
    cards: hookCards,
    creditPairs,
    matchedRows: hookMatchedRows,
    // (Q1) A dry run's allowance window reads the rows as the fix leaves them.
    overlay,
  });
  // (F1) The payment row behind an occurrence the evidence paid (all or part), signed like the bank.
  const hookTxnAmount = new Map<string, number>();
  for (const r of hookPaymentRows) hookTxnAmount.set(r.txnId, r.amount);
  // (Decision 13) Only tier-1/2 pairs (`offCurve`) take a plan off the curve; tier 3 is a suggestion.
  const probablyPaidKeys = new Set(matches.filter((m) => m.offCurve).map((m) => m.planKey));
  // ⭐ (PR6 review H1, decision 13) EVIDENCE THAT AN OVERDUE PLAN WAS PAID: a tier-1
  // or tier-2 pair (`isEvidence`; never a row tagged to another debt), or, for a
  // debt minimum, a card payment naming the card (decision 13's tier-2 "payment
  // reference") or a checking row tagged to that debt (tier 1).
  // Read for plans due on or before today (the plans loop), and — since decision
  // 13 round 4 — for plans due AFTER today too (the `remainder_assumed_unpaid`
  // block below drags only an underpaid future plan's remainder); a future plan
  // paid in full still needs `offCurve` (never set on a pair whose row is tagged
  // to another debt) to leave the curve.
  const paidByKey = new Map<string, { txnId: string; txnAmount: number; confidence: string }>();
  for (const m of evidencePairs) {
    // (Decision 13) A tier-1 tag pair reads as the tag, as `plansPaidInFullByName`'s does.
    const confidence = m.evidence === "debt_tag" ? "debt_tag" : m.confidence;
    paidByKey.set(m.planKey, { txnId: m.txnId, txnAmount: m.txnAmount, confidence });
  }
  // (F5) The card's own ledger, before the name rule's card payments.
  for (const [key, c] of cardLedgerPaid) {
    if (!paidByKey.has(key)) paidByKey.set(key, { txnId: c.txnId, txnAmount: c.txnAmount, confidence: "card_ledger" });
  }
  for (const c of cardPayments) {
    if (!paidByKey.has(c.planKey)) {
      paidByKey.set(c.planKey, { txnId: c.txnId, txnAmount: c.txnAmount, confidence: c.evidence });
    }
  }

  // ⭐ (S4) EACH OCCURRENCE'S FATE, recorded at every exit of the loop below —
  // what that branch already decided, never decided again. A `partial`
  // occurrence keeps "partial" wherever its remainder lands (`onCurve` says
  // whether it still weighs).
  const planOccurrences: LedgerPlanOccurrence[] = [];
  const pairByPlanKey = new Map(matches.map((m) => [m.planKey, m] as const));
  const answerByKey = new Map<string, { status: string; txnId: string | null }>();
  for (const r of resolutionsLive) {
    if (CLOSING_STATUSES.has(r.status) && r.recurringItemId && r.occurrenceDate) {
      answerByKey.set(`${r.recurringItemId}|${r.occurrenceDate}`, { status: r.status, txnId: r.matchedTxnId ?? null });
    }
  }
  type FateDetail = {
    txnId?: string | null;
    txnAmount?: number | null;
    remainder?: number | null;
    evidence?: string | null;
    onCurve?: boolean;
    /** (F5) The household's missed / skipped / matched answer, when the fate is not that answer. */
    answer?: HookAnswer | null;
  };
  const noteFate = (ev: CashEvent, key: string, dueDate: string, fate: LedgerPlanFate, d: FateDetail = {}): void => {
    const hook = hookCadenceByItem.get(ev.itemId) ?? null;
    const payoff = hook ? hookPayoffs.get(key) : undefined;
    // ⭐ (F5 round 2) WHAT THE PAYMENT PAID TOWARD THIS OCCURRENCE, never the whole row:
    // an everyday hook's payments allocated to its own period (one statement payment
    // pays several weeks), a debt minimum the card's own ledger paid (one payment pays
    // two minimums). The banking review compares the plan with it, so a payment that
    // paid three weeks is never "a different amount" against one of them.
    // `overdueAssumedPaid` still lists the row's own amount.
    let txnAmount = d.txnAmount ?? null;
    if (d.txnId && payoff?.model === "obligations" && (fate === "paid_on_evidence" || fate === "matched") && payoff.allocations.length > 0) {
      txnAmount = -(payoff.paidCents / 100);
    } else if (d.evidence === "card_ledger") {
      const c = cardLedgerPaid.get(key);
      if (c) txnAmount = -(c.cents / 100);
    }
    planOccurrences.push({
      planKey: key,
      itemId: ev.itemId,
      label: ev.label,
      eventKind: ev.kind,
      occurrenceDate: ev.date,
      dueDate,
      amount: hook ? (payoff ? -(payoff.amountCents / 100) : null) : ev.amount,
      fate,
      txnId: d.txnId ?? null,
      txnAmount,
      remainder: d.remainder ?? null,
      evidence: d.evidence ?? null,
      onCurve: d.onCurve ?? false,
      hookCadence: hook,
      ...(d.answer ? { answer: d.answer } : {}),
      // (F5 round 2) A carried occurrence's unpaid lands with its carrier, on the drag date.
      ...(fate === "carried" ? { carriedTo: dragTargetISO } : {}),
    });
  };
  /**
   * A missed / skipped answer's exit. ⭐ (F5) A debt minimum the card's own ledger
   * shows paid reads "paid" (`card_ledger`) and is listed as paid on evidence, like
   * an unanswered one; the answer is kept beside it. It was off the curve and stays
   * off, so no figure moves.
   */
  const noteAnswered = (ev: CashEvent, key: string, dueDate: string, answer: "skipped" | "missed"): void => {
    const ledgerPaid = cardLedgerPaid.get(key);
    if (ledgerPaid) {
      overdueAssumedPaid.push({
        planKey: key,
        itemId: ev.itemId,
        occurrenceDate: ev.date,
        dueDate,
        label: ev.label,
        daysOverdue: Math.round((todayDateOnly.getTime() - parseISO(dueDate).getTime()) / 86_400_000),
        planAmount: ev.amount,
        txnId: ledgerPaid.txnId,
        txnAmount: ledgerPaid.txnAmount,
        confidence: "card_ledger",
        unpaidRemainder: 0,
      });
      noteFate(ev, key, dueDate, "paid_on_evidence", { txnId: ledgerPaid.txnId, txnAmount: ledgerPaid.txnAmount, remainder: 0, evidence: "card_ledger", answer });
    } else {
      noteFate(ev, key, dueDate, answer);
    }
  };
  /** A closing answer → its fate (`dismissed` reads as missed, as the curve treats it). */
  const answeredFate = (status: string | undefined): LedgerPlanFate =>
    status === "matched" ? "matched" : status === "skipped" ? "skipped" : "missed";
  /** On the curve: "suggested" when `matches` holds a pair for it (one that decided nothing). */
  const onCurveFate = (key: string): [LedgerPlanFate, FateDetail] => {
    const m = pairByPlanKey.get(key);
    return m ? ["suggested", { txnId: m.txnId, txnAmount: m.txnAmount, onCurve: true }] : ["on_curve", { onCurve: true }];
  };

  const plans: LedgerPlan[] = [];
  const overdueOutsideForecast: LedgerListedPlan[] = [];
  const incomeNotArrived: LedgerListedPlan[] = [];
  const overdueAssumedPaid: LedgerAssumedPaidPlan[] = [];
  const remainderByPlanKey = new Map<string, number>();
  for (const ev of events) {
    const origKey = `${ev.itemId}|${ev.date}`;
    const rawEffectiveDate = rescheduledByKey.get(origKey) ?? ev.date;
    // ⭐ (PR-B2, decision 7) A hook occurrence is its card payment; the item's
    // stored amount is read only as the no-plan reserve. (F1) What it puts on the
    // curve is `curveCents`: its own unpaid purchases on the in_full cards, what
    // earlier unpaid periods carried into it, and what is left of the allowance.
    const hookCadence = hookCadenceByItem.get(ev.itemId);
    const hookPayoff = hookCadence ? hookPayoffs.get(origKey) : undefined;
    // ⭐ (F5 round 2) A "matched" hook occurrence whose row did not cover its purchases
    // (obligations model) still owes the rest: it carries, or carries the earlier
    // weeks in, like any other. Matched and owing nothing: the household's answer.
    const matchedStillOwes =
      hookPayoff?.model === "obligations" && hookMatchedRows.has(origKey) && (hookPayoff.carriedTo != null || hookPayoff.curveCents > 0);
    const matched = matchedPlanKeys.has(origKey);
    if (matched && !matchedStillOwes) {
      const txnId = answerByKey.get(origKey)?.txnId ?? null;
      noteFate(ev, origKey, rawEffectiveDate, "matched", { txnId, txnAmount: txnId ? (resolvedTxnAmount.get(txnId) ?? null) : null });
      continue;
    }
    // ⭐ (F5) A MISSED / SKIPPED ANSWER ON AN EVERYDAY HOOK OCCURRENCE CLOSES ITS
    // RESERVE, NEVER ITS PURCHASES (obligations model). The answer was given to the
    // stored reserve (before F1 every closed week dragged −$450 until answered); under
    // F1 the occurrence also stands for real purchases on the cards paid in full, and
    // those stay owed until a payment pays them. So it goes on to the hook branch
    // below — carried, dragged, or paid on evidence — with its allowance left already
    // 0 (`reserveClosedKeys`); its fate keeps the answer only when it owes nothing.
    const obligationsHook = hookPayoff?.model === "obligations";
    let hookAnswer: HookAnswer | null = matched ? "matched" : null;
    // (#480) Skipped occurrences must NOT contribute to the projection
    // (chart line, lowest, ending balance, expenseEvents markers).
    if (matched) {
      // (F5 round 2) Handled above: a matched hook occurrence that still owes.
    } else if (skippedPlanKeys.has(origKey)) {
      if (obligationsHook) hookAnswer = "skipped";
      else {
        noteAnswered(ev, origKey, rawEffectiveDate, "skipped");
        continue;
      }
    }
    // Plans the user explicitly marked missed/dismissed are likewise
    // dropped — the user has acknowledged they won't post.
    else if (missedPlanKeys.has(origKey)) {
      if (obligationsHook) hookAnswer = "missed";
      else {
        noteAnswered(ev, origKey, rawEffectiveDate, "missed");
        continue;
      }
    }
    // (PR6) A pre-PR6 Mark missed / Skip / match sent on the moved-to date.
    else if (closedAtMovedDate(ev, rawEffectiveDate)) {
      const answer = answerByKey.get(`${ev.itemId}|${rawEffectiveDate}`);
      if (obligationsHook && (answer?.status !== "matched" || matchedStillOwes)) {
        hookAnswer = answer?.status === "skipped" ? "skipped" : answer?.status === "matched" ? "matched" : "missed";
      } else {
        const txnId = answer?.status === "matched" ? answer.txnId : null;
        noteFate(ev, origKey, rawEffectiveDate, answeredFate(answer?.status), {
          txnId,
          txnAmount: txnId ? (resolvedTxnAmount.get(txnId) ?? null) : null,
        });
        continue;
      }
    }
    if (hookCadence) {
      // (S4) An unsized occurrence is too old to size.
      if (!hookPayoff) {
        noteFate(ev, origKey, rawEffectiveDate, "outside_window");
        continue;
      }
      // (F1) Its unpaid part was carried into a later due occurrence: off the curve here.
      if (hookPayoff.carriedTo) {
        noteFate(ev, origKey, rawEffectiveDate, "carried", { remainder: -(hookPayoff.incurredCents / 100), answer: hookAnswer });
        continue;
      }
      // (S4) Nothing charged, nothing left to spend, nothing paid: nothing to pay.
      // (F5) An answered one keeps its answer as its fate.
      if (hookPayoff.curveCents === 0 && !hookPayoff.evidence) {
        const fate: LedgerPlanFate = hookAnswer === "matched" ? "matched" : (hookAnswer ?? "not_due");
        noteFate(ev, origKey, rawEffectiveDate, fate, { answer: hookAnswer === "matched" ? null : hookAnswer });
        continue;
      }
      // (F5 round 2) Not due yet and already paid in full (a payment's leftover paid
      // the purchases made before it): off the curve, nothing to drag.
      if (hookPayoff.curveCents === 0 && rawEffectiveDate > dragCutoffISO && hookPayoff.evidence) {
        noteFate(ev, origKey, rawEffectiveDate, "paid_on_evidence", {
          txnId: hookPayoff.evidence.txnId,
          txnAmount: hookTxnAmount.get(hookPayoff.evidence.txnId) ?? -(hookPayoff.evidence.cents / 100),
          remainder: 0,
          evidence: "card_payment",
          answer: hookAnswer,
        });
        continue;
      }
    }
    const baseAmount = hookPayoff ? -(hookPayoff.curveCents / 100) : ev.amount;
    // (PR5) A partial confirmation leaves only the unpaid remainder scheduled.
    let planAmount = baseAmount;
    const partialTxn = partialTxnByKey.get(origKey);
    if (partialTxn) {
      const paid = resolvedTxnAmount.get(partialTxn);
      if (paid != null) {
        const remainder = Math.round((baseAmount - paid) * 100) / 100;
        if (Math.abs(remainder) <= 1 || Math.sign(remainder) !== Math.sign(baseAmount)) {
          noteFate(ev, origKey, rawEffectiveDate, "partial", { txnId: partialTxn, txnAmount: paid, remainder: 0 });
          continue;
        }
        planAmount = remainder;
      }
    }
    // (S4) Every later exit: a partial occurrence stays "partial", its remainder wherever it lands.
    const decided = (fate: LedgerPlanFate, d: FateDetail = {}): void =>
      partialTxn
        ? noteFate(ev, origKey, rawEffectiveDate, "partial", {
            txnId: partialTxn,
            txnAmount: resolvedTxnAmount.get(partialTxn) ?? null,
            remainder: planAmount,
            onCurve: d.onCurve ?? false,
          })
        : noteFate(ev, origKey, rawEffectiveDate, fate, hookAnswer ? { ...d, answer: hookAnswer } : d);
    // (PR5) A plan a bank row probably paid (`offCurve`) is off the curve until the
    // user confirms or rejects the suggestion; the row already counts. This holds
    // for a plan due after today. (PR6 review) A plan already due uses the
    // evidence rule below instead. (PR-B2) Weekly-cadence expenses no longer
    // keep the pre-PR6 rule (`keepsPreSnapshotRule`, deleted).
    if (rawEffectiveDate > dragCutoffISO && probablyPaidKeys.has(origKey)) {
      const m = pairByPlanKey.get(origKey);
      decided("paid_on_evidence", {
        txnId: m?.txnId ?? null,
        txnAmount: m?.txnAmount ?? null,
        remainder: 0,
        evidence: m ? (m.evidence === "debt_tag" ? "debt_tag" : m.confidence) : null,
      });
      continue;
    }
    // ⭐ (PR-B2) A DUE HOOK PAYMENT: "a closed week not yet paid lands on the next
    // business day" (due today: the next business day too, so day 0 equals the
    // bank). (F1) What the evidence paid is already out of `curveCents`: paid in
    // full → off the curve, listed in `overdueAssumedPaid`; paid in part → listed,
    // and only the unpaid rest lands (`overdue_remainder_assumed_unpaid`). An
    // occurrence older than the sizing window was never sized (above). A closed
    // period's charges are real whenever the hook item was created, so the
    // item's start date does not apply. The drag floor does not apply either: an
    // unpaid period stays owed until paid (the owner, 2026-10-14) — the
    // obligations model carries older ones into the latest due occurrence.
    if (hookPayoff && rawEffectiveDate <= dragCutoffISO) {
      const dueBeforeToday = rawEffectiveDate < todayISO;
      const daysOverdue = Math.round((todayDateOnly.getTime() - parseISO(rawEffectiveDate).getTime()) / 86_400_000);
      const unpaid = Math.round(planAmount * 100) / 100 || 0;
      if (hookPayoff.evidence && !partialTxn) {
        const txnId = hookPayoff.evidence.txnId;
        const txnAmount = hookTxnAmount.get(txnId) ?? -(hookPayoff.evidence.cents / 100);
        overdueAssumedPaid.push({
          planKey: origKey,
          itemId: ev.itemId,
          occurrenceDate: ev.date,
          dueDate: rawEffectiveDate,
          label: ev.label,
          daysOverdue,
          planAmount: -(hookPayoff.amountCents / 100),
          txnId,
          txnAmount,
          confidence: "card_payment",
          unpaidRemainder: unpaid,
        });
        if (unpaid < 0) {
          plans.push({
            kind: "plan",
            eventKind: ev.kind,
            date: dragTargetISO,
            originalDate: rawEffectiveDate,
            occurrenceDate: ev.date,
            amount: unpaid,
            itemId: ev.itemId,
            label: ev.label,
            amountKind: amountKindOf(ev.itemId),
            assumption: "overdue_remainder_assumed_unpaid",
          });
        }
        decided("paid_on_evidence", { txnId, txnAmount, remainder: unpaid, evidence: "card_payment", onCurve: unpaid < 0 });
        continue;
      }
      plans.push({
        kind: "plan",
        eventKind: ev.kind,
        date: dragTargetISO,
        originalDate: rawEffectiveDate,
        occurrenceDate: ev.date,
        amount: planAmount,
        itemId: ev.itemId,
        label: ev.label,
        amountKind: amountKindOf(ev.itemId),
        assumption: dueBeforeToday ? "overdue_assumed_unpaid" : "due_today_not_posted",
      });
      decided("on_curve", { onCurve: true });
      continue;
    }
    // ⭐ (PR6) DUE ON OR BEFORE TODAY (or the snapshot day, when that is later) AND
    // UNRESOLVED (handled above). Nothing lands on today, so day 0 equals the bank:
    //   - (PR6 review) PAID ON EVIDENCE — a non-ambiguous pair of any confidence,
    //     or a card payment for a debt minimum → off the curve, `overdueAssumedPaid`;
    //     a remainder over $1 drags, `overdue_remainder_assumed_unpaid`;
    //   - otherwise, expense due in [today−14, today) → next business day, `overdue_assumed_unpaid`;
    //   - expense due today → next business day, `due_today_not_posted`;
    //   - expense older than 14 days (#803's floor) → `overdueOutsideForecast`;
    //   - income due before today → `incomeNotArrived`; due today → off the curve,
    //     as before. A paycheck that has not landed never raises the curve.
    if (rawEffectiveDate <= dragCutoffISO) {
      const dueBeforeToday = rawEffectiveDate < todayISO;
      // Never due: an occurrence from before its item existed (weekly/biweekly
      // expansion walks back past the anchor, semimonthly ignores it, a debt
      // minimum starts on the debt's created day, the Avalanche extra on the day
      // its settings were saved). (PR6 review, M2) Nothing due before the first
      // of last month is dragged or listed.
      if (beforeItemExisted(ev) || rawEffectiveDate < listFromISO) {
        decided(beforeItemExisted(ev) ? "not_due" : "outside_window");
        continue;
      }
      const daysOverdue = Math.round(
        (todayDateOnly.getTime() - parseISO(rawEffectiveDate).getTime()) / 86_400_000,
      );
      const listed: LedgerListedPlan = {
        planKey: origKey,
        itemId: ev.itemId,
        occurrenceDate: ev.date,
        dueDate: rawEffectiveDate,
        amount: planAmount,
        label: ev.label,
        daysOverdue,
      };
      const paid = paidByKey.get(origKey);
      if (ev.amount >= 0) {
        // (PR6 review, M2) A deposit that paired with the paycheck arrived, name or not.
        if (ev.amount > 0 && dueBeforeToday && !paid) incomeNotArrived.push(listed);
        // (S4) Due today and not in yet reads "not arrived" too (it is off the curve either way).
        if (paid) {
          decided("paid_on_evidence", { txnId: paid.txnId, txnAmount: paid.txnAmount, remainder: 0, evidence: paid.confidence });
        } else {
          decided(ev.amount > 0 ? "income_not_arrived" : "not_due");
        }
        continue;
      }
      if (paid) {
        // ⭐ (PR6 review, H1) Paid for the curve. Only what the row did not cover drags.
        const remainder = Math.max(
          0,
          Math.round((Math.abs(planAmount) - Math.abs(paid.txnAmount)) * 100) / 100,
        );
        const signedRemainder = remainder > 1 ? -remainder : 0;
        remainderByPlanKey.set(origKey, signedRemainder);
        overdueAssumedPaid.push({
          planKey: origKey,
          itemId: ev.itemId,
          occurrenceDate: ev.date,
          dueDate: rawEffectiveDate,
          label: ev.label,
          daysOverdue,
          planAmount,
          txnId: paid.txnId,
          txnAmount: paid.txnAmount,
          confidence: paid.confidence,
          unpaidRemainder: signedRemainder,
        });
        if (remainder > 1 && rawEffectiveDate >= dragFloorISO) {
          plans.push({
            kind: "plan",
            eventKind: ev.kind,
            date: dragTargetISO,
            originalDate: rawEffectiveDate,
            occurrenceDate: ev.date,
            amount: -remainder,
            itemId: ev.itemId,
            label: ev.label,
            amountKind: amountKindOf(ev.itemId),
            assumption: "overdue_remainder_assumed_unpaid",
          });
        }
        decided("paid_on_evidence", {
          txnId: paid.txnId,
          txnAmount: paid.txnAmount,
          remainder: signedRemainder,
          evidence: paid.confidence,
          onCurve: remainder > 1 && rawEffectiveDate >= dragFloorISO,
        });
        continue;
      }
      if (rawEffectiveDate < dragFloorISO) {
        overdueOutsideForecast.push(listed);
        decided("overdue_outside");
        continue;
      }
      plans.push({
        kind: "plan",
        eventKind: ev.kind,
        date: dragTargetISO,
        originalDate: rawEffectiveDate,
        occurrenceDate: ev.date,
        amount: planAmount,
        itemId: ev.itemId,
        label: ev.label,
        amountKind: amountKindOf(ev.itemId),
        assumption: dueBeforeToday ? "overdue_assumed_unpaid" : "due_today_not_posted",
      });
      decided(...onCurveFate(origKey));
      continue;
    }
    let effectiveDate = rawEffectiveDate;
    if (!snapshotISO && effectiveDate < fromISO) {
      // No-snapshot fallback for non-drag cases (income, or windows
      // that don't include today): surface PRE-WINDOW pending plans
      // as a day-0 dip rather than silently shrinking startingBalance.
      effectiveDate = fromISO;
    }
    // ⭐ (Decision 13, round 4 — candidate C) AN EXPENSE DUE AFTER TODAY with
    // a tier ≤ 2 pair that UNDERPAID (offCurve already excluded a fully-paid pair
    // above): the plan leaves the curve, and only the unpaid remainder drags, on
    // the plan's own date — never dragged to a business day like an overdue
    // remainder. The tier gates are unchanged (round 3's); this only reaches rules
    // (a) category and (d) confirmed descriptor, since the name rules (b)/(c)/(c′)
    // already require paying ≥ plan − max($1, 1%). Fixes residual 5 (the first
    // review measured understated cash on a $5-short Verizon, a $15-short renewed
    // State Farm Insurance): the FULL plan used to keep dragging until the user
    // recorded Partial, on top of the row already having left the bank.
    if (ev.amount < 0) {
      const paidFuture = paidByKey.get(origKey);
      if (paidFuture) {
        const remainder = Math.max(
          0,
          Math.round((Math.abs(planAmount) - Math.abs(paidFuture.txnAmount)) * 100) / 100,
        );
        const signedRemainder = remainder > 1 ? -remainder : 0;
        remainderByPlanKey.set(origKey, signedRemainder);
        if (signedRemainder !== 0) {
          plans.push({
            kind: "plan",
            eventKind: ev.kind,
            date: effectiveDate,
            originalDate: rawEffectiveDate,
            occurrenceDate: ev.date,
            amount: signedRemainder,
            itemId: ev.itemId,
            label: ev.label,
            amountKind: amountKindOf(ev.itemId),
            assumption: "remainder_assumed_unpaid",
          });
        }
        decided("paid_on_evidence", {
          txnId: paidFuture.txnId,
          txnAmount: paidFuture.txnAmount,
          remainder: signedRemainder,
          evidence: paidFuture.confidence,
          onCurve: signedRemainder !== 0,
        });
        continue;
      }
    }
    plans.push({
      kind: "plan",
      eventKind: ev.kind,
      date: effectiveDate,
      originalDate: rawEffectiveDate,
      occurrenceDate: ev.date,
      amount: planAmount,
      itemId: ev.itemId,
      label: ev.label,
      amountKind: amountKindOf(ev.itemId),
      ...(effectiveDate !== rawEffectiveDate
        ? { assumption: "pre_window_on_first_day" as const }
        : {}),
    });
    decided(...onCurveFate(origKey));
  }

  // (F5 round 2) What each payment paid: hook periods (allocations) and card-ledger minimums.
  const paymentAllocations = new Map<string, Array<{ planKey: string; cents: number }>>();
  const allocate = (txnId: string, planKey: string, cents: number): void => {
    if (cents <= 0) return;
    const list = paymentAllocations.get(txnId) ?? [];
    list.push({ planKey, cents });
    paymentAllocations.set(txnId, list);
  };
  for (const [key, p] of hookPayoffs) if (p.model === "obligations") for (const a of p.allocations) allocate(a.txnId, key, a.cents);
  for (const [key, c] of cardLedgerPaid) allocate(c.txnId, key, c.cents);

  // Due date, then label, then key. ⚠️ The key embeds a random item id, so two
  // plans due the same day must be told apart by label first, or their order
  // changes from one read to the next (the golden "ties" entry caught it).
  type Sortable = { dueDate: string; label: string; planKey: string };
  const byDueDate = (a: Sortable, b: Sortable): number =>
    a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1
      : a.label < b.label ? -1 : a.label > b.label ? 1
        : a.planKey < b.planKey ? -1 : a.planKey > b.planKey ? 1 : 0;
  overdueOutsideForecast.sort(byDueDate);
  incomeNotArrived.sort(byDueDate);
  overdueAssumedPaid.sort(byDueDate);

  for (const a of actuals) a.matched = matchedTxnIds.has(a.txnId);
  // A one-time deposit is money in, never a paycheck: the plan says so, so every reader names paydays the same way.
  for (const p of plans) {
    if (p.amount > 0 && recurringById.get(p.itemId)?.frequency === "onetime") p.oneTime = true;
  }
  const items: LedgerItem[] = [...plans, ...actuals];
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const savings = await buildLedgerSavings({
    householdId,
    evidencePairs,
    resolutions: resolutionsStored,
    snapshotExternalId: snapshotAccount.externalId,
  });

  // ⭐ (ON ITS WAY) What the cards show paid that the bank has not matched. Read last, so a bank row the plan matching gave a
  // job (a plan or recurring item it matched or suggested, a stored answer's row) is never taken as a card payment's debit by
  // the loosest pass. A proposed-fix dry run reads the same holds: before and after differ by the fix alone.
  const claimedDebitIds = new Set<string>();
  for (const o of planOccurrences) if (o.txnId) claimedDebitIds.add(o.txnId);
  for (const m of [...matches, ...listingMatches, ...skippedSuggestions]) claimedDebitIds.add(m.txnId);
  for (const r of resolutionsLive) if (r.matchedTxnId) claimedDebitIds.add(r.matchedTxnId);
  const onItsWay = await readOnItsWay(householdId, { bankAccountExternalId: evidenceExternalId, hasSnapshot: snapshotBalance != null, today: todayISO, claimedDebitIds });

  return {
    daysAhead,
    cashBuffer,
    fromDateOnly,
    to,
    fromISO,
    toISO,
    todayISO,
    anchorISO,
    snapshotISO,
    snapshotAt,
    snapshotSource: settings?.bankSnapshotSource ?? null,
    snapshotBalance,
    snapshotAccount,
    bankSet,
    savings,
    startBalanceAtAnchor,
    onItsWay,
    bankToday,
    // The rows summed into `bankToday` above are exactly these: the ones that
    // count, dated on or before today — and only with a snapshot.
    cashThroughToday: snapshotISO ? { ...cash.throughToday } : { rowCount: 0, net: 0 },
    items,
    // The household's income plans, for the payday rule (`selectPayday`).
    incomeItems: recurring
      .filter((r) => r.kind === "income")
      .map((r) => ({ id: r.id, amount: r.amount, frequency: r.frequency, active: r.active === "true" })),
    matches,
    skippedSuggestions,
    remainderByPlanKey,
    overdueOutsideForecast,
    incomeNotArrived,
    overdueAssumedPaid,
    planOccurrences,
    planComparison: { rowsFromISO: rowMatchFromISO, plansFromISO: listFromISO },
    // (Round 2) The banner names a hook only where its stored amount really is
    // ignored: not when every occurrence sized fell back to it (no allowance at all).
    hookAmountIgnored: hookAmountIgnored.filter((h) => {
      const sized = hookOccurrences.filter((o) => o.key.startsWith(`${h.itemId}|`)).map((o) => hookPayoffs.get(o.key));
      return sized.length === 0 || sized.some((p) => p && !p.fromStoredAmount);
    }),
    hookPayoffs,
    paymentAllocations,
    ...(avalanche.plan ? { avalancheWeekly: avalanche.plan } : {}),
  };
}
