// ⭐ (PR-B1) THE MONEY POSITION — "how much can we spend right now, and are we
// within plan?" — computed, never estimated by anything but this code.
//
// The owner's question (2026-10-07 plan, "Primary purpose"): discretionary
// money until payday, and whether this week is within plan. Two ceilings, and
// the smaller one wins:
//
//   1. CASH UNTIL PAYDAY. Payday is the first paycheck still ahead on the cash
//      curve. Until it lands, the lowest end-of-day balance the curve expects
//      (every bill, debt minimum and payoff already on it) is all the cash
//      there is to work with; the household's cash buffer and any money held
//      back for goals stay out of reach:
//          availableUntilPayday = max(0, lowest before payday − buffer) — the curve is already net of reserves
//      ⭐ (Round 2, lead's ruling on PR-B1 Q1) The window is today THROUGH
//      payday, and on payday itself the bills count before the paycheck: that
//      day reads its end-of-day balance less every income event dated payday.
//      A bill the ledger lands on payday (one due today, dragged to the next
//      business day, or one simply due that day) can post before the deposit,
//      so leaving it out would read HIGH by that bill.
//   2. THE WEEK'S PLAN. The weekly cap minus what this Sunday–Saturday week has
//      already spent from it:
//          remainingWeek = weekCap + weekAdjustment − spentWeekDiscretionary
//      ⭐ (V5) `weekAdjustment` is the household's OWN choice to start this
//      week lower (last week's overage carried over; `plan_adjustments`). It
//      is whole cents and never positive — a positive value throws — so it can
//      only lower the week, never raise it. Absent, it is 0 and every figure is
//      exactly what it was before V5. `withinPlan` reads the adjusted week
//      (over = remainingWeek below zero); `weekCap` and `paceAllowedToday`
//      stay the cap the household set.
//
//   safeToSpendNow = max(0, min(remainingWeek, availableUntilPayday))
//
// "The forecast may read low, never high" (owner, 2026-09-15) carries over:
//   - only the curve's own events count, so an unconfirmed guess never raises
//     the figure (a paycheck a bank row matched away is already off the curve);
//   - available credit is never counted — a card's open-to-buy is not money;
//   - a purchase the evidence rule still calls unresolved (coverage `spending`)
//     counts AGAINST the weekly cap until it is resolved. Deliberate: an
//     unresolved purchase is still a purchase, and leaving it out would let the
//     cap read high. Matching it to a bill gives that room back;
//   - (B6) a refund (`classifyRefund`) takes its credit off the pool it nets,
//     on its own account and inside this week, never below zero
//     (`allowanceTotals`). It is bank-confirmed money back, so the room it
//     returns is real; a refund larger than the week's spend returns no more
//     than the week spent;
//   - with no bank data (`status: "no_data"`) or no curve the cash figures are
//     null — never a false zero, never a false "plenty".
//
// Pure and dependency-free (see the package header). All arithmetic is in
// whole cents; every money figure leaves as a `toFixed(2)` string.
//
// ⚠️ THE CREDIT / DEBT LAW. The returned object never carries a key naming
// credit or a limit, and never a debt balance or amount owed
// (`availableToSpend.test.ts`, and the spine's landing-law test). The weekly
// ceiling is a CAP the household set, named `weekCap`.

import { addDaysISO, dayOfWeekISO, householdDateOf, weekBounds } from "./householdTime";
import { allowanceRemainingCents, spendNetCents, type MovementCoverage } from "./householdMoney";
import type { EvidenceClass } from "./evidenceRule";

/** How far ahead a paycheck still counts as "payday" for this figure. */
export const PAYDAY_MAX_DAYS = 45;
/**
 * A deposit is a payday only when it is at least this share of the largest
 * active income plan's amount — so a $40 reimbursement plan never ends the
 * window early and makes the low point look higher than it is.
 */
export const PAYDAY_MIN_SHARE = 0.25;

export type PositionEventKind = "income" | "expense" | "actual";

/** One event on the cash curve, as the forecast ledger placed it. */
export interface PositionEvent {
  /** `YYYY-MM-DD` — the day it lands on the curve. */
  date: string;
  /** Signed dollars, like the ledger: negative is money out. */
  amount: number;
  /** A planned paycheck, a planned outflow, or a real checking row. */
  kind: PositionEventKind;
  /** The plan's item id (or synthetic id); the transaction id for an actual row. */
  itemId: string;
  label: string;
  /** The ledger's tag when it moved the plan off its due date (`overdue_assumed_unpaid`, …). */
  assumption?: string | null;
  /** "estimate" when the plan's amount is expected to vary. Absent reads "fixed". */
  amountKind?: "fixed" | "estimate";
  /** True for income from a one-time plan (a sold item, a refund): money in, never a paycheck. */
  oneTime?: boolean;
}

export interface PositionIncomeItem {
  id: string;
  amount: number | string;
  frequency: string;
  active: boolean;
}

/**
 * A row of the current household week, already classified (`classifyMovement`)
 * and sized — `allowanceRowOf` builds it.
 */
export interface PositionWeekRow {
  /** The coverage it counts in. (B6) A refund carries the coverage it nets. */
  coverage: MovementCoverage;
  /**
   * `spendAmount(row)`: positive dollars for an outflow, 0 otherwise. (B6) A
   * refund is negative (`-creditAmount(row)`): it takes money off its coverage
   * on its own account, never below zero (`allowanceTotals`).
   */
  spend: number;
  /** (B6) `netAccountOf(row)`: the account a refund nets on. Absent: one shared account. */
  account?: string;
  /**
   * (Q1) The F2 evidence rule's class for the row (`classifyEvidence`), or
   * null / absent when it says nothing. Only `unresolved` matters: such a row
   * leaves `knownWeek` (it stays in the cautious `spentWeekDiscretionary`).
   */
  evidenceClass?: EvidenceClass | null;
}

export interface PositionFreshness {
  stale: boolean;
  staleReason: string | null;
  /** When the bank balance was read (an ISO instant), or null with no snapshot. */
  asOfBank: string | null;
}

export type PositionStatus = "ready" | "tight" | "not_yet" | "no_data";

export interface PositionInputs {
  /** The household's today, `YYYY-MM-DD`. */
  todayISO: string;
  /** The curve's end-of-day balances, from today on (`computeCashSignal().daily`). */
  daily: ReadonlyArray<{ date: string; balance: string | number }>;
  /** The events on that curve (plans and real rows), in date order. */
  events: readonly PositionEvent[];
  /** The household's income plans: the largest active one sets the payday threshold. */
  incomeItems: readonly PositionIncomeItem[];
  cashBuffer: number | string;
  /** Money set aside for goals and still in checking (PR-C, `reservesHeldCents`). */
  reservesHeld?: number | string;
  /** This week's cap in dollars, or null when the household has set none. */
  weekCap: number | string | null;
  /** Every row of the current Sunday–Saturday week, classified. */
  weekRows: readonly PositionWeekRow[];
  freshness: PositionFreshness;
  /** `computeCashSignal().status`. */
  status: PositionStatus;
  /**
   * (V5) This week's carry-over, in whole cents: ≤ 0, the household's own
   * choice (`plan_adjustments`). It lowers `remainingWeek`; a positive or
   * fractional value throws. Absent / null / 0: no adjustment.
   */
  weekAdjustmentCents?: number | null;
  /** (V5) The reason the household gave for this week's adjustment. */
  weekAdjustmentReason?: string | null;
  /**
   * (V5) NEXT week's carry-over, in whole cents (≤ 0; positive throws). It
   * moves no figure this week — it only adds the assumption that next week
   * starts lower.
   */
  nextWeekAdjustmentCents?: number | null;
}

/** (V5) The week the household chose to start lower, as the position reports it. */
export interface PositionWeekAdjustment {
  /** Signed two-decimal dollars, never positive (e.g. "-40.00"). */
  amount: string;
  reason: string | null;
  /** The Sunday of the week it lowers (this week). */
  weekStart: string;
}

export type WithinPlan = "over" | "tight" | "yes";

export interface PositionEstimate {
  itemId: string;
  label: string;
  /** Signed, like the event. */
  amount: string;
  date: string;
}

export interface MoneyPosition {
  todayISO: string;
  status: PositionStatus;
  /** The payday that closes the window, or null when none is within 45 days. */
  paydayDate: string | null;
  payday: { itemId: string; label: string; amount: string } | null;
  /**
   * The window the cash figures cover, both ends inclusive. `payday`: today
   * through `endDate`, the payday — on payday the bills count and the paycheck
   * does not. `week_end`: no payday within 45 days, so today through
   * `endDate`, this week's Saturday. `lastDay` is the last day counted.
   */
  horizon: { kind: "payday" | "week_end"; endDate: string; lastDay: string };
  /**
   * The lowest end-of-day balance the curve expects in the window — payday's
   * own day read before its paycheck — or null with no curve.
   */
  lowestUntilPayday: string | null;
  lowestUntilPaydayDate: string | null;
  /** Σ |planned outflows| landing in the window, payday's own bills included. */
  committedUntilPayday: string;
  cashBuffer: string;
  reservesHeld: string;
  /** max(0, lowest − buffer − reserves); null with no bank data or no curve — never a false zero. */
  availableUntilPayday: string | null;
  weekStart: string;
  weekEnd: string;
  /** This week's cap, or null when none is set. */
  weekCap: string | null;
  /**
   * (V5) The carry-over the household chose for this week, or null. It
   * lowers `remainingWeek` (and so `safeToSpendNow`); `weekCap` stays the cap.
   */
  weekAdjustment: PositionWeekAdjustment | null;
  /** Weekly-allowance spend plus spend not yet filed: what counts against the cap. */
  spentWeekDiscretionary: string;
  /** The part of `spentWeekDiscretionary` not yet filed. */
  needsClassificationWeek: string;
  /** Spend filed unplanned this week — on top of the cap, never inside it. */
  unplannedWeek: string;
  /** Spend filed to the monthly allowance this week. */
  monthlyWeek: string;
  /** weekCap + weekAdjustment − spentWeekDiscretionary (negative when over); null with no cap. */
  remainingWeek: string | null;
  /**
   * ⭐ (Q1) "Counts toward plan" (`glossary.ts`): `spentWeekDiscretionary`
   * without its UNRESOLVED rows (the F2 evidence rule), netted the same way —
   * `evidenceSplitCents`, the call GET /money/period-breakdown's `known` is.
   */
  knownWeek: string;
  /** (Q1) "Unconfirmed": spentWeekDiscretionary − knownWeek (≥ 0). knownWeek + unresolvedWeek = spentWeekDiscretionary. */
  unresolvedWeek: string;
  /** (Q1) unresolvedWeek > max($25, 5% of the cap; $25 with no cap): the known comparison may change. */
  provisional: boolean;
  /**
   * (Q1) weekCap + weekAdjustment − knownWeek (negative when over); null with
   * no cap — never "0.00". The breakdown's `remaining`. `remainingWeek`,
   * `withinPlan` and `safeToSpendNow` stay cautious (they read the whole pool).
   */
  remainingWeekKnown: string | null;
  /** How much of the cap an even pace allows by the end of today; null with no cap. */
  paceAllowedToday: string | null;
  withinPlan: WithinPlan | null;
  /** max(0, min(remainingWeek, availableUntilPayday)); null when availableUntilPayday is null. */
  safeToSpendNow: string | null;
  confidence: "firm" | "estimated";
  estimates: PositionEstimate[];
  assumptions: string[];
  /** The bank data is stale: every figure is from the last good snapshot. */
  degraded: boolean;
  degradedReason: string | null;
}

/** Fixed wording the position always carries. */
export const POSITION_ASSUMPTIONS = {
  noCredit: "available credit is not counted",
  noBank: "no bank balance yet",
  bankFrom: (day: string) => `bank data from ${day}`,
  noPayday: `no payday in the next ${PAYDAY_MAX_DAYS} days: counted to Saturday`,
  paydayBillsFirst: "bills due on payday are counted before the paycheck",
  unfiledCounts: "spending not yet filed counts against the weekly cap",
  /** (V5) This week carries the household's own carry-over. */
  thisWeekLower: (dollars: string) => `This week starts $${dollars} lower (you chose this)`,
  /** (V5) Next week carries the household's own carry-over. */
  nextWeekLower: (dollars: string) => `Next week starts $${dollars} lower (you chose this)`,
} as const;

/**
 * (V5) A week adjustment in whole cents, checked: null/undefined/0 → 0; a
 * positive or fractional value throws (an adjustment may only LOWER a week).
 */
export function checkedAdjustmentCents(v: number | null | undefined, field: string): number {
  if (v == null || v === 0) return 0;
  if (!Number.isInteger(v)) throw new RangeError(`${field} must be whole cents`);
  if (v > 0) throw new RangeError(`${field} must not be positive: an adjustment only lowers a week`);
  return v;
}

const toCents = (v: number | string | null | undefined): number | null => {
  if (v == null) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const money = (cents: number): string => (cents / 100).toFixed(2);

/**
 * The payday the window closes on, or null: the earliest INCOME event on the
 * curve dated after today and within 45 days whose amount is at least 25% of
 * the largest active repeating income plan. One-time income (a sold item, a
 * refund) is never a payday. A paycheck a bank row already matched away
 * (confirmed, or a tier-1/2 pair) is not on the curve, so it can never be
 * chosen — the next one is.
 */
export function selectPayday(
  todayISO: string,
  events: readonly PositionEvent[],
  incomeItems: readonly PositionIncomeItem[],
): PositionEvent | null {
  let largest = 0;
  for (const item of incomeItems) {
    if (!item.active || item.frequency === "onetime") continue;
    const c = Math.abs(toCents(item.amount) ?? 0);
    if (c > largest) largest = c;
  }
  const oneTimeIds = new Set(incomeItems.filter((i) => i.frequency === "onetime").map((i) => i.id));
  const lastISO = addDaysISO(todayISO, PAYDAY_MAX_DAYS);
  let best: PositionEvent | null = null;
  for (const e of events) {
    if (e.kind !== "income") continue;
    // A one-time deposit is money in, never a paycheck.
    if (e.oneTime || oneTimeIds.has(e.itemId)) continue;
    if (e.date <= todayISO || e.date > lastISO) continue;
    const c = toCents(e.amount) ?? 0;
    // ≥ 25% of the largest active income plan, in whole cents (a quarter of an
    // integer is exact in binary, so the boundary is exact too).
    if (c <= 0 || c < largest * PAYDAY_MIN_SHARE) continue;
    if (!best || e.date < best.date) best = e;
  }
  return best;
}

/**
 * THE NEXT PAYCHECK THE CHIPS NAME: a repeating paycheck due TODAY that has not posted yet (`dueToday`: today's
 * income the ledger still holds as "not arrived"; one that posted or was answered is not in it) comes first, at its
 * own amount; otherwise `selectPayday`'s answer, the next one after today. One-time income never counts, and the
 * same 25% rule applies. `computePosition`'s window keeps using `selectPayday` alone.
 */
export function selectNextPaycheck(
  todayISO: string,
  events: readonly PositionEvent[],
  incomeItems: readonly PositionIncomeItem[],
  dueToday: readonly PositionEvent[] = [],
): PositionEvent | null {
  let largest = 0;
  for (const item of incomeItems) {
    if (!item.active || item.frequency === "onetime") continue;
    const c = Math.abs(toCents(item.amount) ?? 0);
    if (c > largest) largest = c;
  }
  const oneTimeIds = new Set(incomeItems.filter((i) => i.frequency === "onetime").map((i) => i.id));
  let today: PositionEvent | null = null;
  for (const e of dueToday) {
    if (e.kind !== "income" || e.date !== todayISO || e.oneTime || oneTimeIds.has(e.itemId)) continue;
    const c = toCents(e.amount) ?? 0;
    if (c <= 0 || c < largest * PAYDAY_MIN_SHARE) continue;
    if (!today || c > (toCents(today.amount) ?? 0)) today = e;
  }
  return today ?? selectPayday(todayISO, events, incomeItems);
}

/** The ledger's item id for the debt plan's discretionary extra payment ("Avalanche payment -> <debt>"). Debt minimums are `debt:<id>`. */
export const PLAN_EXTRA_ITEM_ID = "avalanche:extra";

/**
 * (Monitor only) The lowest end-of-day balance in `computePosition`'s window, with ONE difference: the plan's own
 * extra payment dated ON payday is read as paid after the paycheck (the household pays it by hand once the money
 * lands; it is sized from what is left after that paycheck), so payday's balance gets it added back. Everything
 * else is `computePosition`'s rule: payday's other bills count before the paycheck, minimums included, and a plan
 * extra on an earlier day counts normally. Nothing in `computePosition` reads this. Null with no payday-window
 * balance; the same date rule (first day the low is reached).
 */
export function lowestUntilPaydayPlanExtraAfter(
  inputs: Pick<PositionInputs, "todayISO" | "daily" | "events" | "incomeItems">,
): { lowest: string; date: string } | null {
  const payday = selectPayday(inputs.todayISO, inputs.events, inputs.incomeItems);
  const lastDay = payday ? payday.date : weekBounds(inputs.todayISO).end;
  let paydayIncomeCents = 0;
  let planExtraCents = 0;
  if (payday) {
    for (const e of inputs.events) {
      if (e.date !== payday.date) continue;
      if (e.kind === "income") paydayIncomeCents += toCents(e.amount) ?? 0;
      else if (e.kind === "expense" && e.itemId === PLAN_EXTRA_ITEM_ID) planExtraCents += Math.abs(toCents(e.amount) ?? 0);
    }
  }
  let lowestCents: number | null = null;
  let lowestDate: string | null = null;
  for (const d of inputs.daily) {
    if (d.date < inputs.todayISO || d.date > lastDay) continue;
    let c = toCents(d.balance);
    if (c == null) continue;
    if (payday && d.date === payday.date) c = c - paydayIncomeCents + planExtraCents;
    if (lowestCents == null || c < lowestCents) {
      lowestCents = c;
      lowestDate = d.date;
    }
  }
  return lowestCents == null || lowestDate == null ? null : { lowest: money(lowestCents), date: lowestDate };
}

/**
 * ⭐ THE MONEY POSITION. See the file header for every rule; the review note
 * (docs/reviews/2026-10-07-prb1-money-position.md) works the formulas through.
 */
export function computePosition(inputs: PositionInputs): MoneyPosition {
  const { todayISO } = inputs;
  const week = weekBounds(todayISO);
  // (V5) Checked first, so a bad adjustment never produces a figure.
  const adjustmentCents = checkedAdjustmentCents(inputs.weekAdjustmentCents, "weekAdjustmentCents");
  const nextAdjustmentCents = checkedAdjustmentCents(inputs.nextWeekAdjustmentCents, "nextWeekAdjustmentCents");

  // ── The window: today through payday, or through Saturday when no payday is near.
  const payday = selectPayday(todayISO, inputs.events, inputs.incomeItems);
  const horizon: MoneyPosition["horizon"] = payday
    ? { kind: "payday", endDate: payday.date, lastDay: payday.date }
    : { kind: "week_end", endDate: week.end, lastDay: week.end };
  const inWindow = (iso: string): boolean => iso >= todayISO && iso <= horizon.lastDay;
  // On payday the paycheck — and any other deposit plan dated that day — does
  // not count: the day's bills may post before it.
  const paydayIncome = (e: PositionEvent): boolean =>
    payday != null && e.kind === "income" && e.date === payday.date;
  let paydayIncomeCents = 0;
  for (const e of inputs.events) if (paydayIncome(e)) paydayIncomeCents += toCents(e.amount) ?? 0;

  // ── Lowest end-of-day balance in the window (first day it is reached);
  // payday's own day before its paycheck.
  let lowestCents: number | null = null;
  let lowestDate: string | null = null;
  for (const d of inputs.daily) {
    if (!inWindow(d.date)) continue;
    let c = toCents(d.balance);
    if (c == null) continue;
    if (payday && d.date === payday.date) c -= paydayIncomeCents;
    if (lowestCents == null || c < lowestCents) {
      lowestCents = c;
      lowestDate = d.date;
    }
  }

  // ── What the window holds: planned outflows, estimates, assumption tags.
  let committedCents = 0;
  let estimated = false;
  const estimates: PositionEstimate[] = [];
  const tags: string[] = [];
  for (const e of inputs.events) {
    if (!inWindow(e.date) || paydayIncome(e)) continue;
    if (e.kind === "expense") committedCents += Math.abs(toCents(e.amount) ?? 0);
    if (e.kind !== "actual" && e.amountKind === "estimate") {
      estimated = true;
      estimates.push({ itemId: e.itemId, label: e.label, amount: money(toCents(e.amount) ?? 0), date: e.date });
    }
    if (e.assumption && !tags.includes(e.assumption)) tags.push(e.assumption);
  }

  const bufferCents = toCents(inputs.cashBuffer) ?? 0;
  const reservesCents = toCents(inputs.reservesHeld ?? 0) ?? 0;
  const availableCents =
    inputs.status === "no_data" || inputs.daily.length === 0 || lowestCents == null
      ? null
      // (SAVINGS) The curve is already net of held money (`curveStartBalance`): reserves are said, not subtracted again.
      : Math.max(0, lowestCents - bufferCents);

  // ── The week: what counts against the cap, and what sits beside it.
  // (B6) Refunds net on their own account, never below zero (`allowanceTotals`);
  // with none, these are the plain sums they always were.
  const discretionary = spendNetCents(inputs.weekRows);
  const unfiled = 0;
  const unplanned = 0;
  const monthly = 0;
  // (Q1) The same pool split by the evidence rule — the period breakdown's own
  // call, so `knownWeek` is its `known` to the cent. Its `actualCents` is
  // `discretionary` by construction (both are the cap's pool, netted alike).
  const knownRowsCents = spendNetCents(
    inputs.weekRows.filter((r) => !(r.evidenceClass === "unresolved" && r.coverage === "spending" && Number(r.spend) > 0)),
  );
  const split = { knownCents: knownRowsCents, unresolvedCents: discretionary - knownRowsCents };

  const capCents = toCents(inputs.weekCap);
  let remainingCents: number | null = null;
  let paceCents: number | null = null;
  let withinPlan: WithinPlan | null = null;
  if (capCents != null) {
    // (V5) The household's own carry-over lowers the week (0 when none).
    remainingCents = allowanceRemainingCents(capCents, adjustmentCents, discretionary);
    const dow = dayOfWeekISO(todayISO); // 0 = Sunday
    const elapsedDaysInclToday = dow + 1;
    const daysLeftInclToday = 7 - dow;
    paceCents = Math.round((capCents * elapsedDaysInclToday) / 7);
    // tight: less left than an even share of the cap for the days left (today included).
    // Compared ×7 so no cent is rounded away at the boundary.
    // (V5) Over = below zero on the adjusted week (with no adjustment this is
    // exactly `spent > cap`, as before).
    if (remainingCents < 0) withinPlan = "over";
    else if (remainingCents * 7 < capCents * daysLeftInclToday) withinPlan = "tight";
    else withinPlan = "yes";
  }

  // (Q1) The plan against KNOWN purchases (the breakdown's `remaining`).
  const remainingKnownCents =
    capCents == null ? null : allowanceRemainingCents(capCents, adjustmentCents, split.knownCents);

  const safeCents =
    availableCents == null
      ? null
      : Math.max(0, remainingCents == null ? availableCents : Math.min(remainingCents, availableCents));

  // ── Assumptions: the ledger's own tags, then the fixed wording.
  const assumptions = [...tags, POSITION_ASSUMPTIONS.noCredit];
  const bankAt = inputs.freshness.asOfBank ? new Date(inputs.freshness.asOfBank) : null;
  assumptions.push(
    bankAt && Number.isFinite(bankAt.getTime())
      ? POSITION_ASSUMPTIONS.bankFrom(householdDateOf(bankAt))
      : POSITION_ASSUMPTIONS.noBank,
  );
  assumptions.push(payday ? POSITION_ASSUMPTIONS.paydayBillsFirst : POSITION_ASSUMPTIONS.noPayday);
  if (unfiled > 0 && capCents != null) assumptions.push(POSITION_ASSUMPTIONS.unfiledCounts);
  // (V5) Said only where there is a cap for it to lower.
  if (adjustmentCents < 0 && capCents != null) assumptions.push(POSITION_ASSUMPTIONS.thisWeekLower(money(-adjustmentCents)));
  if (nextAdjustmentCents < 0 && capCents != null) assumptions.push(POSITION_ASSUMPTIONS.nextWeekLower(money(-nextAdjustmentCents)));

  return {
    todayISO,
    status: inputs.status,
    paydayDate: payday ? payday.date : null,
    payday: payday ? { itemId: payday.itemId, label: payday.label, amount: money(toCents(payday.amount) ?? 0) } : null,
    horizon,
    lowestUntilPayday: lowestCents == null ? null : money(lowestCents),
    lowestUntilPaydayDate: lowestDate,
    committedUntilPayday: money(committedCents),
    cashBuffer: money(bufferCents),
    reservesHeld: money(reservesCents),
    availableUntilPayday: availableCents == null ? null : money(availableCents),
    weekStart: week.start,
    weekEnd: week.end,
    weekCap: capCents == null ? null : money(capCents),
    weekAdjustment:
      adjustmentCents < 0
        ? { amount: money(adjustmentCents), reason: inputs.weekAdjustmentReason ?? null, weekStart: week.start }
        : null,
    spentWeekDiscretionary: money(discretionary),
    needsClassificationWeek: money(unfiled),
    unplannedWeek: money(unplanned),
    monthlyWeek: money(monthly),
    remainingWeek: remainingCents == null ? null : money(remainingCents),
    knownWeek: money(split.knownCents),
    unresolvedWeek: money(split.unresolvedCents),
    provisional: split.unresolvedCents > Math.max(2500, capCents == null ? 0 : Math.round(Math.abs(capCents) * 0.05)),
    remainingWeekKnown: remainingKnownCents == null ? null : money(remainingKnownCents),
    paceAllowedToday: paceCents == null ? null : money(paceCents),
    withinPlan,
    safeToSpendNow: safeCents == null ? null : money(safeCents),
    confidence: estimated ? "estimated" : "firm",
    estimates,
    assumptions,
    degraded: inputs.freshness.stale,
    degradedReason: inputs.freshness.stale ? inputs.freshness.staleReason : null,
  };
}
