// ⭐ (PR-B1) THE MONEY POSITION'S SERVER LOADER — one read of everything
// `computePosition` (avalanche-core) needs, and nothing computed here.
//
// `GET /money/position` and the spine's `position` both come from
// `buildMoneyPosition`, so the two can never disagree
// (`spineParity.integration.test.ts` asserts it to the cent).
//
//   the curve      `computeCashSignalDetailed` — the SAME call the spine makes
//                  for its forecast fields (horizon 90), and the SAME ledger:
//                  its daily balances, the plans and rows on it, its status
//                  and buffer. Nothing is re-walked.
//   the payday     the curve's income plans + the household's income items
//                  (the largest active one sets the 25% threshold).
//   estimates      each plan on the curve carries its item's `amount_kind`.
//   the week       the current Sunday–Saturday household week, read through
//                  `loadMoneyContext` (PR-H's loader — this is its first
//                  production caller) with the ledger's tier-2 off-curve pairs
//                  as `tier2PairedTxnIds`, classified by `classifyMovement` and
//                  sized by `spendRowOf` (B6: a refund nets its account).
//                  (S3) Through `loadMovementWindow`, and the classified rows
//                  are kept on the read (`weekMovement`) for the period
//                  breakdown to group.
//   the cap        `allowance_plans` through `everydayPlanFromRows`, with the
//                  week's override from `preferences.weeklyAllowanceOverrides`.
//   freshness      `computeBankFreshness` — the spine's own bank verdict.
//   known          (Q1) the week's rows through the F2 evidence rule
//                  (`classifyEvidence`, `rowEvidence.ts`) with the bills THIS
//                  ledger only suggests (`billSuggestionsOf`): each week row
//                  carries its class, and `computePosition` splits the pool
//                  with `evidenceSplitCents` — the call the period breakdown's
//                  `known` is. No second read: the rows, the money context and
//                  the ledger are the ones above. (`glossary.ts` names them.)
//   reserves       (PR-C) `reservesHeld` — money the active goals hold back in
//                  checking (`lib/goals.ts`); a goal backed by a savings
//                  account never enters it.
//   adjustments    (V5) `plan_adjustments` rows for THIS week (it lowers
//                  `remainingWeek`) and NEXT week (an assumption only) — the
//                  household's own carry-over choice. A plain SELECT: this
//                  module never writes the table, and must not import the
//                  week-adjustment writer — the agent reads the position, and
//                  nothing it reaches may write an adjustment (the V5 laws
//                  test scans for it).
//
// ⚠️ READ-ONLY. No write, no Plaid call: it sits on the spine's path.

import { and, eq, inArray } from "drizzle-orm";
import { db, planAdjustmentsTable, recurringItemsTable, type AllowancePlan } from "@workspace/db";
import {
  addDaysISO,
  spendRowOf,
  computePosition,
  weekBounds,
  type MoneyPosition,
  type PositionEvent,
  type PositionInputs,
} from "@workspace/avalanche-core";
import { computeCashSignalDetailed, type DetailedCashSignal } from "./cashSignal";
import { computeBankFreshness, type BankFreshness } from "./bankFreshness";
import {
  loadMovementWindow,
  type ClassifiedMovement,
  type MoneyContext,
  type MoneyContextSupersede,
} from "./moneyContext";
import { TRACKING_START } from "./spendingFacts";
import { suggestionsAfter, tier2PairedAfter, type CorrectionOverlay } from "./correctionOverlay";
import { billSuggestionsOf, evidenceContextOf, rowEvidenceOf } from "./rowEvidence";
import type { BillSuggestionRef } from "@workspace/avalanche-core";

/** The horizon the spine and the Forecast tile ask for; the position reads the same curve. */
export const POSITION_HORIZON_DAYS = 90;

export interface BuildMoneyPositionOptions {
  /** The spine's own cash-signal read, so one request builds one ledger. */
  cash?: Promise<DetailedCashSignal> | DetailedCashSignal;
  /** The spine's own freshness read. */
  freshness?: Promise<BankFreshness> | BankFreshness;
  /**
   * The spine's own pending pairs: a `findSupersededPendingForRange` answer
   * whose range covers this household week (the spine reads one for its month
   * and week windows together). Omitted, `loadMoneyContext` reads them for the
   * week.
   */
  supersede?: Promise<MoneyContextSupersede> | MoneyContextSupersede;
  /**
   * (Q2) A proposed fix's dry run: the week's rows and confirmed matches as the
   * fix would leave them (`correctionOverlay.ts`). Never set outside a dry run.
   */
  overlay?: CorrectionOverlay | null;
}

/** The ledger's events on the curve, as the position reads them. */
export function positionEventsOf(ledger: DetailedCashSignal["ledger"]): PositionEvent[] {
  return ledger.items.map((it) =>
    it.kind === "plan"
      ? {
          date: it.date,
          amount: it.amount,
          kind: it.eventKind,
          itemId: it.itemId,
          label: it.label,
          assumption: it.assumption ?? null,
          amountKind: it.amountKind,
        }
      : { date: it.date, amount: it.amount, kind: "actual" as const, itemId: it.txnId, label: "" },
  );
}

/**
 * The rows a tier-2 pair matches to a bill and that pair took off the curve —
 * the bill is already in the plan, so `classifyMovement` files an unflagged
 * one `bill_matched` rather than as spending to file.
 */
export function tier2PairedTxnIdsOf(ledger: DetailedCashSignal["ledger"]): Set<string> {
  return new Set(ledger.matches.filter((m) => m.tier === 2 && m.offCurve).map((m) => m.txnId));
}

/** (V5) A `plan_adjustments` row as the position and the ways back read it. */
export interface WeekAdjustmentRead {
  weekStart: string;
  /** Whole cents, negative. */
  amountCents: number;
  reason: string | null;
}

/** (PR-F1) One read of the household: `computePosition`'s exact inputs, and the curve they came from. */
export interface MoneyPositionRead {
  inputs: PositionInputs;
  cash: DetailedCashSignal;
  /**
   * (V5) Next week as the same read sees it: its Sunday, its cap in whole
   * cents (null with none — the same $0-is-no-cap rule as this week) and the
   * carry-over already applied to it. Read for `GET /money/ways-back`.
   */
  nextWeek: { start: string; capCents: number | null; adjustment: WeekAdjustmentRead | null };
  /**
   * ⭐ (S3) The week's rows exactly as `computePosition` counted them — each row
   * and how `classifyMovement` placed it (with its rule). `inputs.weekRows` is
   * `spendRowOf` over these very entries, so the period breakdown that
   * groups them (`GET /money/period-breakdown`) adds up to `spentWeekDiscretionary`
   * by construction, never through a second read.
   */
  weekMovement: ClassifiedMovement[];
  /** (S3) The money context the week was classified with (category names, the week's overrides). */
  money: MoneyContext;
  /** (S3) The household's allowance plan rows this read capped the week with. */
  allowancePlans: AllowancePlan[];
  /**
   * (Q1) The bills this ledger only SUGGESTS for rows (`billSuggestionsOf`, a
   * dry run's overlay applied): the evidence rule read them for the week's
   * `knownWeek`, and the current week's breakdown reads the same map.
   */
  billSuggestions: ReadonlyMap<string, BillSuggestionRef>;
}

/**
 * (PR-F1) Everything `buildMoneyPosition` reads, before `computePosition` runs:
 * "Can we afford this?" (`afford.ts`) re-runs the position on these SAME
 * inputs, so the two can never read the household differently.
 * `buildMoneyPosition` is `computePosition(loadPositionInputs(...).inputs)` —
 * `GET /money/position` is byte-identical (afford.integration.test.ts).
 */
export async function loadPositionInputs(
  householdId: string,
  ownerUserId: string,
  opts: BuildMoneyPositionOptions = {},
): Promise<MoneyPositionRead> {
  const cashRead = Promise.resolve(
    opts.cash ?? computeCashSignalDetailed(householdId, ownerUserId, { horizonDays: POSITION_HORIZON_DAYS }),
  );
  const freshnessRead = Promise.resolve(opts.freshness ?? computeBankFreshness(householdId, ownerUserId));
  const [{ signal, ledger }, freshness, incomeRows] = await Promise.all([
    cashRead,
    freshnessRead,
    db
      .select({
        id: recurringItemsTable.id,
        kind: recurringItemsTable.kind,
        amount: recurringItemsTable.amount,
        frequency: recurringItemsTable.frequency,
        active: recurringItemsTable.active,
      })
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId)),
  ]);

  // The household week on the ledger's own today, clamped to the tracking
  // start exactly as the spine's `spentWeek` is (`buildSpendingFacts`).
  const todayISO = ledger.todayISO;
  const week = weekBounds(todayISO);
  const from = week.start < TRACKING_START ? TRACKING_START : week.start;
  // (S3) `loadMovementWindow` is `loadMoneyContext` + `loadMovementRows` +
  // `classifyMovement`, the same three calls as before, now shared with the
  // Monthly Spend hook and the period breakdown.
  const { money, movement: weekMovement } = await loadMovementWindow(
    householdId,
    { start: from, end: week.end },
    {
      // (Q2) A dry run drops the pairs with an occurrence the fix answers.
      tier2PairedTxnIds: opts.overlay ? tier2PairedAfter(ledger.matches, opts.overlay) : tier2PairedTxnIdsOf(ledger),
      ...(opts.supersede ? { supersede: await opts.supersede } : {}),
      ...(opts.overlay ? { overlay: opts.overlay } : {}),
    },
  );
  // (B6) `spendRowOf`: a refund carries the coverage it nets and a negative
  // amount, and its account, so `computePosition` nets it there.
  // (Q1) Each row with the F2 evidence rule's class (the breakdown's own
  // inputs: this money context, this ledger's suggestions), so the position
  // splits its pool into known / unresolved exactly as the breakdown does.
  const billSuggestions = suggestionsAfter(billSuggestionsOf(ledger, money.supersede), opts.overlay);
  const evidenceCtx = evidenceContextOf(money, billSuggestions);
  const weekRows = weekMovement.map(({ row, m }) => ({
    ...spendRowOf(row, m),
    evidenceClass: rowEvidenceOf(row, m, evidenceCtx)?.class ?? null,
  }));

  // ⭐ (Stage 12) The weekly plan is retired: no cap is read and no carry-over is applied.
  const weekCap = null;
  const nextStart = addDaysISO(week.start, 7);

  const inputs: PositionInputs = {
    todayISO,
    daily: signal.daily ?? [],
    events: positionEventsOf(ledger),
    incomeItems: incomeRows
      .filter((r) => r.kind === "income")
      .map((r) => ({ id: r.id, amount: r.amount, frequency: r.frequency, active: r.active === "true" })),
    cashBuffer: signal.cashBuffer,
    // (SAVINGS) Said, not subtracted: the curve already starts net of it (`curveStartBalance`).
    reservesHeld: (ledger.savings.heldCents / 100).toFixed(2),
    weekCap,
    weekRows,
    freshness: {
      stale: freshness.stale,
      staleReason: freshness.staleReason,
      asOfBank: signal.snapshotAt,
    },
    status: signal.status,
    weekAdjustmentCents: null,
    weekAdjustmentReason: null,
    nextWeekAdjustmentCents: null,
  };
  return {
    inputs,
    cash: { signal, ledger },
    nextWeek: { start: nextStart, capCents: null, adjustment: null },
    weekMovement,
    money,
    allowancePlans: [],
    billSuggestions,
  };
}

export async function buildMoneyPosition(
  householdId: string,
  ownerUserId: string,
  opts: BuildMoneyPositionOptions = {},
): Promise<MoneyPosition> {
  return computePosition((await loadPositionInputs(householdId, ownerUserId, opts)).inputs);
}
