import { recurringItemsTable } from "@workspace/db";
import { curveStartBalance, selectNextPaycheck, walkLedger } from "@workspace/avalanche-core";
import { savingsDepositsOf } from "./savingsLedger";
import { buildForecastLedger, curveHeldDollars, type ForecastLedger, type LedgerItem } from "./forecastLedger";
import type { HookPayoff } from "./everydayHooks";
import type { CorrectionOverlay } from "./correctionOverlay";
import type { SnapshotAccountResolution } from "./resolveSnapshotAccount";
import { householdTodayISO } from "./householdClock";
import { expiredHoldsRuleOn } from "./supersededPending";
import { deepFreeze, ledgerFreezeEnabled, ledgerSharingEnabled, shareInFlight } from "./ledgerShare";
import { cachedLedgerRead } from "./ledgerCache";

type Cadence =
  | "weekly"
  | "biweekly"
  | "semimonthly"
  | "monthly"
  | "quarterly"
  | "annual"
  | "onetime";

type RecurringRow = typeof recurringItemsTable.$inferSelect;

export type CashEvent = {
  date: string;
  itemId: string;
  label: string;
  kind: "income" | "expense";
  amount: number;
};

export function parseISO(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function fmtISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

// (#751) Next business day (Mon-Fri). Used as the drag-forward target
// for past-due pending plans so the projected dip lands on a real
// posting day instead of a weekend. Saturday/Sunday roll to Monday.
export function nextBusinessDay(d: Date): Date {
  let cur = addDays(d, 1);
  while (cur.getDay() === 0 || cur.getDay() === 6) {
    cur = addDays(cur, 1);
  }
  return cur;
}

/** Sunday of the Sun–Sat week containing `date`. Accepts Date or YYYY-MM-DD. */
export function weekStartFor(date: Date | string): string {
  const d = typeof date === "string" ? parseISO(date) : new Date(date);
  const dow = d.getDay(); // 0 = Sunday
  const sunday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
  return fmtISO(sunday);
}

/** Saturday of the Sun–Sat week containing `date`. */
export function weekEndFor(date: Date | string): string {
  const sun = parseISO(weekStartFor(date));
  return fmtISO(addDays(sun, 6));
}

/**
 * (PR6) A one-time item dated before today.
 *
 * Before PR6 `archiveExpiredOneTime` set such an item inactive the day after its
 * date. It now keeps an unresolved one-time bill active for up to 60 days so the
 * forecast can drag, list or match it. Every other reader that counted only
 * active items (the Budget page plan, the Bills totals, the auto-bills category
 * heal, a debt's linked bill) treats it as archived, exactly as before.
 */
export function isPastOneTime(
  item: { frequency: string; anchorDate: string | null },
  todayISO: string,
): boolean {
  return item.frequency === "onetime" && item.anchorDate != null && item.anchorDate < todayISO;
}

function addMonths(d: Date, n: number): Date {
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), lastDay));
}

function setSafeDay(year: number, monthIdx: number, day: number): Date {
  const lastDay = new Date(year, monthIdx + 1, 0).getDate();
  return new Date(year, monthIdx, Math.min(day, lastDay));
}

export function expandItem(item: RecurringRow, from: Date, to: Date): CashEvent[] {
  if (item.active !== "true") return [];
  const out: CashEvent[] = [];
  const kind: "income" | "expense" = item.kind === "income" ? "income" : "expense";
  const sign = kind === "income" ? 1 : -1;
  const amt = Math.abs(Number(item.amount) || 0);
  const anchor = item.anchorDate ? parseISO(item.anchorDate) : from;

  const push = (d: Date) => {
    if (d < from || d > to) return;
    out.push({ date: fmtISO(d), itemId: item.id, label: item.name, kind, amount: sign * amt });
  };

  switch (item.frequency as Cadence) {
    case "onetime":
      push(anchor);
      break;
    case "weekly": {
      let cur = anchor;
      while (cur > from) cur = addDays(cur, -7);
      while (cur < from) cur = addDays(cur, 7);
      while (cur <= to) {
        push(cur);
        cur = addDays(cur, 7);
      }
      break;
    }
    case "biweekly": {
      let cur = anchor;
      while (cur > from) cur = addDays(cur, -14);
      while (cur < from) cur = addDays(cur, 14);
      while (cur <= to) {
        push(cur);
        cur = addDays(cur, 14);
      }
      break;
    }
    case "monthly": {
      const day = item.dayOfMonth ?? anchor.getDate();
      let y = from.getFullYear(),
        m = from.getMonth();
      const anchorFirst = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const fromFirst = new Date(from.getFullYear(), from.getMonth(), 1);
      if (anchorFirst > fromFirst) {
        y = anchor.getFullYear();
        m = anchor.getMonth();
      }
      let cur = setSafeDay(y, m, day);
      while (cur < from) {
        m += 1;
        if (m > 11) {
          m = 0;
          y += 1;
        }
        cur = setSafeDay(y, m, day);
      }
      while (cur <= to) {
        push(cur);
        m += 1;
        if (m > 11) {
          m = 0;
          y += 1;
        }
        cur = setSafeDay(y, m, day);
      }
      break;
    }
    case "semimonthly": {
      const d1 = item.dayOfMonth ?? anchor.getDate();
      const d2 = ((d1 + 14 - 1) % 30) + 1;
      let y = from.getFullYear(),
        m = from.getMonth();
      const days = [Math.min(d1, d2), Math.max(d1, d2)];
      while (true) {
        const a = setSafeDay(y, m, days[0]);
        const b = setSafeDay(y, m, days[1]);
        if (a > to && b > to) break;
        push(a);
        push(b);
        m += 1;
        if (m > 11) {
          m = 0;
          y += 1;
        }
      }
      break;
    }
    case "quarterly":
    case "annual": {
      const step = item.frequency === "quarterly" ? 3 : 12;
      const months = (from.getFullYear() - anchor.getFullYear()) * 12
        + from.getMonth() - anchor.getMonth();
      let occurrence = Math.floor(months / step);
      // Always calculate from the original anchor. Chaining clamped dates
      // permanently changes Jan 31 to the 30th, or Feb 29 to the 28th.
      let cur = addMonths(anchor, occurrence * step);
      while (cur < from) cur = addMonths(anchor, ++occurrence * step);
      while (cur <= to) {
        push(cur);
        cur = addMonths(anchor, ++occurrence * step);
      }
      break;
    }
  }
  return out;
}

export type CashSignal = {
  /**
   * The bank snapshot rolled forward through the ledger to today. (WP10) Null
   * with no bank snapshot — there is no bank balance, and "0.00" would read as
   * a real one. The curve (`daily`, `lowestProjected`) still runs off the
   * household's starting balance then, and `status` is `no_data`.
   */
  bankToday: string | null;
  lowestProjected: string;
  lowestDate: string | null;
  cashBuffer: string;
  status: "ready" | "tight" | "not_yet" | "no_data";
  maxSafeExtra: string;
  snapshotAt: string | null;
  snapshotSource: string | null;
  /**
   * (Decision 16, PR-K round 2) The account these figures roll forward on:
   * `resolveSnapshotAccount`'s answer, with that account's own name, mask and
   * subtype. Everything but `via` is null when it is `unresolved`. A screen
   * that names the account reads this, never a second source.
   * (WP1) With its ids — `rowId` (`plaid_accounts.id`) and `externalId` (Plaid's
   * `account_id`) — so a screen finds it in a list by id, never by mask.
   */
  account: Pick<SnapshotAccountResolution, "rowId" | "externalId" | "name" | "mask" | "subtype" | "via">;
  horizonDays?: number;
  fromDate?: string;
  toDate?: string;
  /**
   * (SAVINGS) Upcoming paydays in the window on which the raise goes to Savings. Informational:
   * they add exactly 0 to the curve (held money is already out of its start).
   */
  savingsDeposits: { date: string; amount: string; label: string }[];
  startingBalance?: string;
  /**
   * (C2) The chart's first point in one place: the day the window opens
   * (`fromDate`), the balance at the START of that day (= `startingBalance`; the
   * first plotted point, `daily[0]`, is that day's CLOSE), and the two halves of
   * "Checking today" it comes from (`bankBalanceParts`). Additive: no figure moves.
   */
  opening?: CashSignalOpening;
  endingBalance?: string;
  endingDate?: string | null;
  projectedIncome?: string;
  projectedExpenses?: string;
  acceptedImpact?: string;
  daily?: Array<{ date: string; balance: string }>;
  /**
   * Per-day expense events (planned recurring + synthesized debt-min) that
   * land inside the projection window, with their bill name and signed
   * amount. The forecast chart uses this to mark big-bill days. Income
   * events and matched-out items are excluded — only entries that actually
   * dip the balance show up.
   *
   * `itemId` is the source recurring item id (or synthesized debt-min id),
   * which lets the chart deep-link a marker click to the matching plan row
   * in the register below.
   */
  events?: Array<{
    date: string;
    label: string;
    amount: string;
    itemId: string;
    originalDate: string;
    /**
     * (PR6) Why the plan is not on its due date: `overdue_assumed_unpaid`,
     * `overdue_remainder_assumed_unpaid` (PR6 review: a bank row paid part of it),
     * `due_today_not_posted` or `pre_window_on_first_day`; null on its own date.
     * (PR-B2) `dragged_past_due` is retired with the weekly-cadence carve-out.
     */
    assumption: string | null;
    /** (PR6) `<itemId>|<occurrenceDate>` — the resolution key. */
    occurrenceKey: string;
    /** (PR6) The date resolutions are keyed on (before any reschedule). */
    occurrenceDate: string;
  }>;
  /**
   * ⭐ (T3) EVERY ITEM THE WALK APPLIED inside the window: planned income,
   * planned expenses (the same occurrences as `events`, plus any zero-amount
   * plan) and the bank rows counted after the reading. A read-only projection
   * of `walkLedger`'s own `onApply` calls — nothing is added, rounded or
   * recomputed — in a STABLE order: by day, then income, expenses, bank rows,
   * each by its label / amount (the walk applies a day's items together, so no balance
   * depends on the order inside a day, and the database's row order — which a
   * write can change — never reorders the response). For every day
   * `daily[d-1] + Σ dayItems[d].amount = daily[d]` (`startingBalance` before
   * the first day), Σ of the positive amounts is `projectedIncome` and Σ of
   * the rest, negated, is `projectedExpenses`. `kind` follows the walk's own
   * sign rule: a positive plan is `income`, any other plan `expense`, a bank
   * row `bank_row` (signed). The Forecast day panel reads it so a day's
   * opening + in − out = close.
   */
  dayItems?: CashSignalDayItem[];
  /**
   * The next paycheck: `selectPayday`'s answer (the earliest repeating income after today, within 45 days; one-time
   * deposits never count), with that paycheck's own amount. Null when none. One answer for both payday chips.
   */
  payday?: { date: string; itemId: string; label: string; amount: string } | null;
  /** (PR6) Expenses overdue by more than 14 days: off the curve, never dropped silently. */
  overdueOutsideForecast?: CashSignalListedPlan[];
  /** (PR6) Income due before today that has not arrived (`income_not_arrived`): off the curve. */
  incomeNotArrived?: CashSignalListedPlan[];
  /** (PR6 review) Overdue expenses the forecast treats as paid by a bank row (never silent). */
  overdueAssumedPaid?: CashSignalAssumedPaidPlan[];
  /**
   * ⭐ (PR-B2, decision 7) The everyday hooks in force — the Weekly / Monthly
   * Spend items whose occurrences the forecast replaces with the card payoff —
   * each with the item's stored amount, which the forecast ignores. Banner data
   * for the UI. Present only when the household has a hook.
   */
  hookAmountIgnored?: Array<{ itemId: string; cadence: "weekly" | "monthly"; storedAmount: string }>;
  /**
   * ⭐ (S2) What each everyday-hook occurrence reserves and what it was sized
   * from: `plan` — the card's charges plus what is left of the period's
   * allowance plan; `stored_amount` — no plan is set for the period, so the
   * item's own stored amount is kept (a reserve, not a spending cap). Straight
   * from the ledger's `hookPayoffs` (`fromStoredAmount`); nothing recomputed.
   * Present only when the household has a hook occurrence.
   */
  hookReserves?: CashSignalHookReserve[];
  /**
   * (PR5) Plans a bank row probably paid: each one is off the curve until the
   * user confirms ("matched"/"partial") or rejects ("not_match") it. Amounts are
   * signed like the ledger; `difference` is |txn| − |plan| (positive = paid more).
   */
  matches?: Array<{
    planKey: string;
    planItemId: string;
    planDate: string;
    txnId: string;
    planAmount: string;
    txnAmount: string;
    difference: string;
    dayDelta: number;
    confidence: string;
    ambiguous: boolean;
    /**
     * (Decision 13) What the pair proves: 1 explicit (a debt tag), 2 obligation
     * evidence (the bill's own category, its unique full name, or some of its name
     * paid exactly and promptly on checking), 3 a suggestion only.
     */
    tier: 1 | 2 | 3;
    /** Only these plans are off the curve (`tier ≤ 2`); every other match is a suggestion. */
    offCurve: boolean;
    /**
     * (Decision 13, round 3) Present only when the forecast counts the plan PAID by
     * this row (an overdue tier-1/2 pair, listed in `overdueAssumedPaid`): what is
     * still assumed unpaid, signed like the plan — "0.00" when paid in full. Only
     * that remainder stays on the curve; `offCurve` is false for an underpayment.
     */
    remainderAmount?: string;
  }>;
};

/** (T3) One item the walk applied (see `CashSignal.dayItems`). Amounts are signed like the ledger. */
export type CashSignalDayItem =
  | {
      date: string;
      kind: "income" | "expense";
      amount: string;
      label: string;
      itemId: string;
      /** `<itemId>|<occurrenceDate>` — the resolution key, as on `events`. */
      occurrenceKey: string;
      occurrenceDate: string;
      originalDate: string;
      assumption: string | null;
      /** Income from a one-time plan: money in, never a paycheck. Absent otherwise. */
      oneTime?: true;
    }
  | {
      date: string;
      kind: "bank_row";
      amount: string;
      /** `transactions.id` of the counted checking row. */
      txnId: string;
      /** A `matched` resolution points at this row. */
      matched: boolean;
    };

export type CashSignalListedPlan = {
  planKey: string;
  itemId: string;
  occurrenceDate: string;
  dueDate: string;
  amount: string;
  label: string;
  daysOverdue: number;
};

export type CashSignalAssumedPaidPlan = {
  planKey: string;
  itemId: string;
  occurrenceDate: string;
  dueDate: string;
  label: string;
  daysOverdue: number;
  planAmount: string;
  txnId: string;
  txnAmount: string;
  confidence: string;
  unpaidRemainder: string;
};

function r2(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * Runway = days until the projected balance first goes negative; `null` when it
 * never does inside the window (which is the GOOD outcome, so a consumer must
 * render `null` as "no shortfall in view", never as zero days).
 *
 * ⚠️ THIS IS A MOVE, NOT A NEW CALCULATION. Transcribed line-for-line from
 * `artifacts/h2budget/src/pages/forecast-overview.tsx` (the `runwayDays` useMemo
 * + its local `daysBetween`), which is where this number is computed for the
 * screen that shows it today. It moves here so `/api/spine` can serve it
 * alongside the low point instead of shipping the whole 90-day `daily[]` series
 * to the client and having each page walk it again — the walks were already
 * drifting (command-center.tsx walks `/forecast`'s events from the snapshot
 * balance instead, a different answer from the same question).
 *
 * ⚠️ `Date.parse(d + "T00:00:00")` is LOCAL-time on purpose — it is what the
 * client does, and both endpoints of the subtraction are parsed the same way,
 * so the difference is timezone-invariant. Do not "fix" this to UTC in
 * isolation: it would silently put the server one day off from the page.
 */
export function runwayDaysFrom(
  daily: Array<{ date: string; balance: string }> | undefined,
): number | null {
  if (!daily || !daily.length) return null;
  const num = (v: string): number => {
    const n = parseFloat(String(v ?? ""));
    return Number.isFinite(n) ? n : 0;
  };
  const daysBetween = (from: string, to: string): number => {
    const a = Date.parse(`${from}T00:00:00`);
    const b = Date.parse(`${to}T00:00:00`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    return Math.max(0, Math.round((b - a) / 86_400_000));
  };
  const first = daily[0].date;
  for (const d of daily) if (num(d.balance) < 0) return daysBetween(first, d.date);
  return null;
}

/**
 * Compute the cash signal: today's bank balance + projection of lowest balance.
 *
 * ⭐ THE LEDGER IS BUILT ELSEWHERE (PR4a). `buildForecastLedger` gathers the
 * anchor, every planned occurrence and every actual checking row — with the
 * snapshot-anchoring, resolution and drag rules documented there — and this
 * function only walks those items into the daily series and window stats.
 * `forecastLedger.golden.integration.test.ts` pins the full output recorded
 * before the extraction.
 */
export async function computeCashSignal(
  householdId: string,
  ownerUserId: string,
  opts: {
    horizonDays?: number;
    fromDate?: string;
  } = {},
): Promise<CashSignal> {
  return (await computeCashSignalDetailed(householdId, ownerUserId, opts)).signal;
}

/**
 * (PR-B1) `computeCashSignal`'s output together with the ledger it walked, so a
 * caller that needs the curve's own events (the money position: paydays,
 * estimates, the tier-2 pairs) reads the SAME ledger instead of building a
 * second one. `signal` is exactly what `computeCashSignal` returns.
 */
export type DetailedCashSignal = { signal: CashSignal; ledger: ForecastLedger };

/**
 * ⭐ (P2) EVERY INPUT THAT CAN CHANGE `computeCashSignalDetailed`'S RESULT,
 * besides the database (the write generation in `ledgerShare.ts` stands for
 * that): the household, the owner whose settings it reads, the two options
 * (`buildForecastLedger` reads no other), and the household's today — the
 * only clock the build reads (`householdTodayDate`; every later date is
 * derived from it, the snapshot's own instant, or the options).
 */
export function cashSignalShareKey(
  householdId: string,
  ownerUserId: string,
  opts: { horizonDays?: number; fromDate?: string },
  todayISO: string = householdTodayISO(),
): string {
  // (F6 round 3) The expired-hold rule's kill switch changes the result too.
  return JSON.stringify([householdId, ownerUserId, String(opts.horizonDays), String(opts.fromDate), todayISO, expiredHoldsRuleOn()]);
}

/**
 * The cash signal and the ledger it walked.
 *
 * ⭐ (P2) BUILT ONCE PER MOMENT. Concurrent callers with the same inputs
 * (`cashSignalShareKey`) await the same build — the spine, the money position,
 * the cash signal, the Amex summaries, the period breakdowns and the banking
 * review of one page load build ONE ledger instead of one each (`ledgerShare.ts`).
 * ⭐ (PERF) And it is KEPT while the household's data revision holds
 * (`ledgerCache.ts`; `LEDGER_CACHE=off` turns that off). ⚠️ The result is
 * shared: never mutate it. `LEDGER_SHARING=off` stops the in-flight sharing.
 */
export async function computeCashSignalDetailed(
  householdId: string,
  ownerUserId: string,
  opts: {
    horizonDays?: number;
    fromDate?: string;
  } = {},
): Promise<DetailedCashSignal> {
  const build = (): Promise<DetailedCashSignal> => {
    const built = buildCashSignalDetailed(householdId, ownerUserId, opts);
    return ledgerFreezeEnabled() ? built.then((r) => deepFreeze(r)) : built;
  };
  const key = cashSignalShareKey(householdId, ownerUserId, opts);
  // ⭐ (PERF) Kept while the household's data revision holds (`ledgerCache.ts`): a page's later reads and the next
  // load read this build instead of making their own. Underneath, concurrent callers still share one build.
  return cachedLedgerRead("cashSignal", householdId, key, (rev) =>
    ledgerSharingEnabled() ? shareInFlight(rev == null ? key : `${key}\u0001${rev}`, build) : build(),
  );
}

/**
 * ⭐ (Q1) The cash signal as if a proposed fix were written — the correction
 * dry run (`POST /review/proposals/:key/apply?dryRun=1`). Built on its own
 * (never shared: the share key does not carry the overlay), by the same ledger
 * rules (`buildForecastLedger`'s `correctionOverlay`); nothing is written.
 */
export async function computeCashSignalWithOverlay(
  householdId: string,
  ownerUserId: string,
  opts: { horizonDays?: number; fromDate?: string },
  correctionOverlay: CorrectionOverlay,
): Promise<DetailedCashSignal> {
  return buildCashSignalDetailed(householdId, ownerUserId, { ...opts, correctionOverlay });
}

async function buildCashSignalDetailed(
  householdId: string,
  ownerUserId: string,
  opts: {
    horizonDays?: number;
    fromDate?: string;
    correctionOverlay?: CorrectionOverlay | null;
  },
): Promise<DetailedCashSignal> {
  const ledger = await buildForecastLedger(householdId, ownerUserId, opts);
  const { items, fromISO, toISO, cashBuffer } = ledger;

  // Roll the balance forward from anchor up to (but not including) fromDate
  // so `startingBalance` reflects what the bank should be on the chart's
  // first day.
  const startingBalance = curveStartBalance(items, ledger.startBalanceAtAnchor, fromISO, curveHeldDollars(ledger));

  // ⭐ (PR-B1) The daily series in [fromDate, toDate] and the window stats —
  // `walkLedger` (avalanche-core) is this loop, moved verbatim; the three
  // accumulators below run inside it, in the order it applies each item.
  let projectedIncome = 0;
  let projectedExpenses = 0;
  let acceptedImpact = 0;
  // ⭐ (T3) The items the walk applied — `dayItems` is only this list, mapped
  // and put in a stable order. Collecting it changes nothing the walk computes.
  const applied: LedgerItem[] = [];
  const walk = walkLedger(items, startingBalance, fromISO, toISO, (it) => {
    if (it.amount > 0) projectedIncome += it.amount;
    else projectedExpenses += -it.amount;
    if (it.kind === "actual" && it.matched) acceptedImpact += it.amount;
    applied.push(it);
  });
  const { daily, lowest, lowestDate } = walk;
  const endingBalance = walk.endingBalance;
  const endingDate = toISO;

  const headroom = Math.max(0, lowest - cashBuffer);
  let status: CashSignal["status"];
  if (ledger.snapshotBalance == null) status = "no_data";
  else if (lowest >= cashBuffer + 200) status = "ready";
  else if (lowest >= cashBuffer) status = "tight";
  else status = "not_yet";

  // The chart's markers: planned expenses that actually drag the balance down
  // (negative, not matched out), in date order. `originalDate !== date` marks a
  // plan the curve moved off its due date: a past-due plan dragged forward
  // (#650), or, without a snapshot, a plan due before the window placed on its
  // first day. The ledger item's `assumption` says which.
  const expenseEvents = items.filter(
    (it): it is Extract<typeof it, { kind: "plan" }> => it.kind === "plan" && it.amount < 0,
  );

  const parts = bankBalanceParts(ledger);
  const signal: CashSignal = {
    bankToday: ledger.snapshotBalance == null ? null : r2(ledger.bankToday),
    lowestProjected: r2(lowest),
    lowestDate,
    cashBuffer: r2(cashBuffer),
    status,
    maxSafeExtra: r2(headroom),
    snapshotAt: ledger.snapshotAt ? ledger.snapshotAt.toISOString() : null,
    snapshotSource: ledger.snapshotSource,
    account: {
      rowId: ledger.snapshotAccount.rowId,
      externalId: ledger.snapshotAccount.externalId,
      name: ledger.snapshotAccount.name,
      mask: ledger.snapshotAccount.mask,
      subtype: ledger.snapshotAccount.subtype,
      via: ledger.snapshotAccount.via,
    },
    horizonDays: ledger.daysAhead,
    fromDate: fromISO,
    toDate: toISO,
    savingsDeposits: savingsDepositsOf(ledger.savings, items, fromISO, toISO),
    startingBalance: r2(startingBalance),
    opening: { date: fromISO, balance: r2(startingBalance), reading: parts.snapshot, since: parts.sinceSnapshot },
    endingBalance: r2(endingBalance),
    endingDate,
    projectedIncome: r2(projectedIncome),
    projectedExpenses: r2(projectedExpenses),
    acceptedImpact: r2(acceptedImpact),
    daily,
    events: expenseEvents
      .filter((e) => e.date >= fromISO && e.date <= toISO)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((e) => ({
        date: e.date,
        label: e.label,
        amount: r2(e.amount),
        itemId: e.itemId,
        originalDate: e.originalDate,
        assumption: e.assumption ?? null,
        occurrenceKey: `${e.itemId}|${e.occurrenceDate}`,
        occurrenceDate: e.occurrenceDate,
      })),
    matches: ledger.matches.map((m) => {
      const remainder = ledger.remainderByPlanKey.get(m.planKey);
      return {
        planKey: m.planKey,
        planItemId: m.planItemId,
        planDate: m.planDate,
        txnId: m.txnId,
        planAmount: r2(m.planAmount),
        txnAmount: r2(m.txnAmount),
        difference: r2(m.difference),
        dayDelta: m.dayDelta,
        confidence: m.confidence,
        ambiguous: m.ambiguous,
        tier: m.tier,
        offCurve: m.offCurve,
        ...(remainder !== undefined ? { remainderAmount: r2(remainder) } : {}),
      };
    }),
    dayItems: applied.map(dayItemOf).sort(byDayThenKey),
    payday: paydayOf(ledger),
    overdueOutsideForecast: ledger.overdueOutsideForecast.map(listedPlan),
    incomeNotArrived: ledger.incomeNotArrived.map(listedPlan),
    overdueAssumedPaid: ledger.overdueAssumedPaid.map((p) => ({
      planKey: p.planKey,
      itemId: p.itemId,
      occurrenceDate: p.occurrenceDate,
      dueDate: p.dueDate,
      label: p.label,
      daysOverdue: p.daysOverdue,
      planAmount: r2(p.planAmount),
      txnId: p.txnId,
      txnAmount: r2(p.txnAmount),
      confidence: p.confidence,
      unpaidRemainder: r2(p.unpaidRemainder),
    })),
    ...(ledger.hookAmountIgnored.length > 0 ? { hookAmountIgnored: ledger.hookAmountIgnored.map((h) => ({ ...h })) } : {}),
    ...(ledger.hookPayoffs.size > 0 ? { hookReserves: hookReservesOf(ledger.hookPayoffs) } : {}),
  };
  return { signal, ledger };
}

/** (S2) One everyday-hook occurrence's reserve, as the cash signal serves it. */
export interface CashSignalHookReserve {
  hook: "weekly" | "monthly";
  recurringItemId: string;
  /** `<itemId>|<occurrenceDate>` — joins `events[].occurrenceKey`. */
  planKey: string;
  occurrenceDate: string;
  /** The hook item's name. */
  label: string;
  /**
   * What the occurrence reserves before payment evidence and any review answer,
   * dollars: (F1) `incurred + paid + carried + allowanceLeft` — or, for an
   * occurrence whose unpaid part was carried on (`carriedTo`), `paid +
   * allowanceLeft`. Summed over the reserves, every obligation counts once. What
   * lands on the curve is `amount − paid`.
   */
  amount: string;
  basis: "plan" | "stored_amount";
  /** (F1) The item's stored amount (the no-plan reserve), dollars. */
  storedAmount: string;
  /** (F1) Its own period's purchases − refunds on the in_full cards still unpaid. */
  incurred: string;
  /** (F1) Payments allocated to its own period. */
  paid: string;
  /** (F1) Earlier unpaid periods carried into it. */
  carried: string;
  /** (F1) The occurrences carried in, oldest first. */
  carriedFrom: Array<{ occurrenceDate: string; periodStart: string; periodEnd: string; amount: string }>;
  /** (F1) The occurrence its unpaid part was carried into, or null. */
  carriedTo: string | null;
  /** (F1) What is left of the period's allowance (the plan's, or the stored reserve's). */
  allowanceLeft: string;
  /**
   * (F5 round 2) Its own purchases the card's live balance shows already paid
   * beyond the payments H2 sees — off the curve. Sent only when not zero, so
   * own purchases = incurred + paid + cappedByBalance.
   */
  cappedByBalance?: string;
  /** (F1) The cards the hook pays in full at its cadence, each with its own period's purchases − refunds. */
  cards: Array<{ accountId: string; name: string | null; mask: string | null; mode: "in_full" | "debt_plan" | null; amount: string }>;
}

const dollars = (cents: number): string => (cents / 100).toFixed(2);

/**
 * ⭐ (PERF) The forecast's own amount for this week's everyday spend when no weekly plan is set: the EARLIEST weekly
 * hook occurrence, when it was sized from the item's stored amount (`basis: stored_amount`) — its stored amount.
 * Null when that occurrence is sized from a plan, or there is none. Home's "Spent this week" measures against it
 * with no plan; it used to pick it out of GET /forecast/cash-signal itself, by this same rule. A selection, not a sum.
 */
export function weekForecastAmountOf(reserves: readonly CashSignalHookReserve[] | undefined): string | null {
  const weekly = (reserves ?? [])
    .filter((r) => r.hook === "weekly")
    .sort((a, b) => (a.occurrenceDate < b.occurrenceDate ? -1 : a.occurrenceDate > b.occurrenceDate ? 1 : 0))[0];
  return weekly?.basis === "stored_amount" ? (weekly.storedAmount ?? weekly.amount) : null;
}

/** ⭐ (S2) The ledger's hook payoffs as `hookReserves`, by date then hook. Reads only. */
export function hookReservesOf(payoffs: ReadonlyMap<string, HookPayoff>): CashSignalHookReserve[] {
  return [...payoffs.entries()]
    .map(([planKey, p]) => ({
      hook: p.cadence,
      recurringItemId: p.itemId,
      planKey,
      occurrenceDate: p.occurrenceDate,
      label: p.label,
      amount: dollars(p.amountCents),
      basis: p.fromStoredAmount ? ("stored_amount" as const) : ("plan" as const),
      storedAmount: dollars(p.storedCents),
      incurred: dollars(p.incurredCents),
      paid: dollars(p.paidCents),
      carried: dollars(p.carriedCents),
      carriedFrom: p.carriedFrom.map((c) => ({ occurrenceDate: c.occurrenceDate, periodStart: c.periodStart, periodEnd: c.periodEnd, amount: dollars(c.cents) })),
      carriedTo: p.carriedTo,
      allowanceLeft: dollars(p.allowanceLeftCents),
      ...(p.cappedCents > 0 ? { cappedByBalance: dollars(p.cappedCents) } : {}),
      cards: p.cards.map((c) => ({ accountId: c.accountId, name: c.name, mask: c.mask, mode: c.mode, amount: dollars(c.cents) })),
    }))
    .sort((a, b) => (a.occurrenceDate === b.occurrenceDate ? a.hook.localeCompare(b.hook) : a.occurrenceDate < b.occurrenceDate ? -1 : 1));
}

/** (WP1) The bank snapshot `bankToday` rolls forward from, as it was read. */
export type CashSignalOpening = {
  date: string;
  balance: string;
  reading: BankSnapshotPart | null;
  since: SinceSnapshotPart | null;
};
export type BankSnapshotPart = { balance: string; at: string; source: "plaid" | "manual" };
/** (WP1) What the roll-forward adds on top of it, through `through` (the household's today). */
export type SinceSnapshotPart = { net: string; count: number; through: string };

/**
 * ⭐ (WP1) THE TWO HALVES OF `bankToday`, from the ledger that computed it.
 *
 * (T1) docs/contracts/checking-balance.md: `bankToday` is "Checking today" (the
 * one balance every surface shows); `snapshot` is "Bank's last reading" (evidence,
 * never under a "today" label; a `manual` source is a typed balance, not the bank's);
 * `startingBalance` is the curve's start. Words only — nothing here changes.
 *
 * Every screen shows the balance rolled forward (`bankToday`). The account
 * pages used to show the raw snapshot beside it with no date, so one account
 * read two balances and nothing said why. These are those two halves, from
 * ONE ledger, formatted exactly as `bankToday` is (`r2`): no new figure.
 *   - `snapshot`: the balance as read, when, and from where — null without a
 *     snapshot (or without its read time). `source` is normalised like
 *     `computeBankFreshness().source`: anything not from Plaid was typed in.
 *   - `sinceSnapshot`: `ledger.cashThroughToday` — the rows that count, dated
 *     through today, and what they add. Null when the snapshot has no read
 *     time, because then nothing rolls.
 * `snapshot.balance + sinceSnapshot.net = bankToday` to the cent (both halves
 * are whole cents), and `sinceSnapshot` equals "Why this number?"'s
 * `ledger.sinceAnchor` — `spineParity.integration.test.ts` holds both.
 */
export function bankBalanceParts(ledger: ForecastLedger): {
  snapshot: BankSnapshotPart | null;
  sinceSnapshot: SinceSnapshotPart | null;
} {
  const snapshot: BankSnapshotPart | null =
    ledger.snapshotBalance != null && ledger.snapshotAt
      ? {
          balance: r2(ledger.snapshotBalance),
          at: ledger.snapshotAt.toISOString(),
          source: ledger.snapshotSource === "plaid" ? "plaid" : "manual",
        }
      : null;
  const sinceSnapshot: SinceSnapshotPart | null = ledger.snapshotISO
    ? {
        net: r2(ledger.cashThroughToday.net),
        count: ledger.cashThroughToday.rowCount,
        through: ledger.todayISO,
      }
    : null;
  return { snapshot, sinceSnapshot };
}

/** The next paycheck on the curve, by the one payday rule (`selectPayday`). */
function paydayOf(ledger: ForecastLedger): NonNullable<CashSignal["payday"]> | null {
  const events = ledger.items.flatMap((it) =>
    it.kind === "plan"
      ? [{ date: it.date, amount: it.amount, kind: it.eventKind, itemId: it.itemId, label: it.label, ...(it.oneTime ? { oneTime: true } : {}) }]
      : [],
  );
  // Today's paycheck that has not posted: the ledger holds it off the curve as "not arrived" (a posted one is
  // `paid_on_evidence`, an answered one `matched` / `skipped` / `missed`), so only that fate counts.
  const dueToday = ledger.planOccurrences
    .filter((o) => o.eventKind === "income" && o.fate === "income_not_arrived" && o.dueDate === ledger.todayISO && (o.amount ?? 0) > 0)
    .map((o) => ({ date: o.dueDate, amount: o.amount ?? 0, kind: "income" as const, itemId: o.itemId, label: o.label }));
  const p = selectNextPaycheck(ledger.todayISO, events, ledger.incomeItems, dueToday);
  return p ? { date: p.date, itemId: p.itemId, label: p.label, amount: r2(p.amount) } : null;
}

/** (T3) One applied ledger item as `CashSignal.dayItems` serves it: the walk's sign rule, `r2` amounts. */
function dayItemOf(it: LedgerItem): CashSignalDayItem {
  if (it.kind === "actual") {
    return { date: it.date, kind: "bank_row", amount: r2(it.amount), txnId: it.txnId, matched: it.matched };
  }
  return {
    date: it.date,
    kind: it.amount > 0 ? "income" : "expense",
    amount: r2(it.amount),
    label: it.label,
    itemId: it.itemId,
    occurrenceKey: `${it.itemId}|${it.occurrenceDate}`,
    occurrenceDate: it.occurrenceDate,
    originalDate: it.originalDate,
    assumption: it.assumption ?? null,
    ...(it.oneTime ? { oneTime: true as const } : {}),
  };
}

const DAY_ITEM_RANK: Record<CashSignalDayItem["kind"], number> = { income: 0, expense: 1, bank_row: 2 };
const cmpText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * (T3) A total order on what the item IS — day, kind, then its own words and
 * amount; the row / item id only breaks a tie between two otherwise identical
 * items — so the response never depends on the database's row order.
 */
function byDayThenKey(a: CashSignalDayItem, b: CashSignalDayItem): number {
  if (a.date !== b.date) return cmpText(a.date, b.date);
  const rank = DAY_ITEM_RANK[a.kind] - DAY_ITEM_RANK[b.kind];
  if (rank !== 0) return rank;
  if (a.kind === "bank_row" && b.kind === "bank_row") {
    return Number(a.amount) - Number(b.amount) || Number(a.matched) - Number(b.matched) || cmpText(a.txnId, b.txnId);
  }
  if (a.kind !== "bank_row" && b.kind !== "bank_row") {
    return (
      cmpText(a.label, b.label) ||
      cmpText(a.occurrenceDate, b.occurrenceDate) ||
      Number(a.amount) - Number(b.amount) ||
      cmpText(a.itemId, b.itemId)
    );
  }
  return 0;
}

function listedPlan(p: import("./forecastLedger").LedgerListedPlan): CashSignalListedPlan {
  return {
    planKey: p.planKey,
    itemId: p.itemId,
    occurrenceDate: p.occurrenceDate,
    dueDate: p.dueDate,
    amount: r2(p.amount),
    label: p.label,
    daysOverdue: p.daysOverdue,
  };
}
