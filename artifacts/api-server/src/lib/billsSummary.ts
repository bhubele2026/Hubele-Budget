import { and, eq, gte, inArray, lt, lte } from "drizzle-orm";
import { withDebtNames } from "./debtNames";
import {
  db,
  recurringItemsTable,
  debtsTable,
  forecastResolutionsTable,
  transactionsTable,
  avalancheSettingsTable,
  settingsTable,
} from "@workspace/db";
import { readEverydayHooks } from "@workspace/avalanche-core";
import { expandItem, fmtISO, isPastOneTime, parseISO } from "./cashSignal";
import { householdTodayDate } from "./householdClock";
import { expiredHoldsRuleOn, readAnsweredRows } from "./supersededPending";
import { loadInFullDebtIds } from "./cardPayoffMode";
import {
  buildDebtMinSchedule,
  buildAvalancheExtraRow,
  type DebtMinRow,
} from "./debtMinSchedule";
import {
  NEEDS_REVIEW_PARTIAL_STATUS,
  NEEDS_REVIEW_STATUS,
  readPausedReview,
} from "./oneTimeBillMove";

/**
 * The Bills-summary builder.
 *
 * ⚠️ THIS IS A MOVE, NOT A REWRITE. Every line below came out of the
 * `GET /bills/summary` handler in `routes/bills.ts` unchanged; that route now
 * calls this function and serves its return value directly. It was extracted
 * the moment `/api/spine` needed "what's due next" and "how many are due",
 * because the ONLY safe way for two endpoints to agree on a bill is for them to
 * run the same code over the same rows. Deriving the next bill from the raw
 * libs instead (expandItem + buildDebtMinSchedule) would have quietly skipped
 * the suppression rules that stop a debt-linked bill being counted twice —
 * agreement by luck rather than by construction.
 */

type RecurringRow = typeof recurringItemsTable.$inferSelect;

export type BillsSummaryRow = {
  item: RecurringRow;
  nextOccurrence: string | null;
  monthlyAmount: string;
  actualAmount: string;
};

export type BillsSummary = {
  income: BillsSummaryRow[];
  bills: BillsSummaryRow[];
  debtMins: DebtMinRow[];
  monthly: {
    income: string;
    bills: string;
    /**
     * ⭐ (F2 item 4) Of `bills`, the weekly everyday item's withdrawals this month (counted on its dates, as `bills` counts
     * them): the Bills page's own "Weekly" chip. `bills` itself is unchanged (it still holds them).
     */
    weekly: string;
    /** `bills` less `weekly`: the page's "Bills" chip. */
    billsExWeekly: string;
    debtMin: string;
    totalOutflow: string;
    net: string;
    active: number;
    monthStart: string;
    monthEnd: string;
  };
};

/**
 * The household's today (America/Chicago) as a server-local midnight Date.
 * Everything bills-related — next occurrence, the month shown, archiving a
 * one-time bill whose day has passed — reads this, so none of it runs a day
 * early on a UTC server after 7pm Central.
 */
export function todayDate(): Date {
  return householdTodayDate();
}

/** (PR6) How long an unresolved one-time bill stays active after the day it was due. */
export const ONE_TIME_UNRESOLVED_KEEP_DAYS = 60;

/**
 * Archives (`active = "false"`) one-time bills whose date has passed.
 *
 * ⭐ (PR6) An UNRESOLVED one-time bill stays active while the day it is due —
 * after any reschedule — is within the last 60 days (or still ahead), so the
 * forecast can drag it (overdue up to 14 days), list it (older), or match it,
 * and a moved one-time bill can still be recovered. Before PR6 it was archived
 * the day after its date and simply vanished.
 *   - "Resolved" = a matched, skipped, missed or dismissed resolution on its
 *     occurrence — or on its moved-to date, where the pre-PR6 Past-due card
 *     wrote it. A `partial` is not resolved: a remainder may still be owed.
 *     (F6 round 6) Nor is a `matched` answer on a row still pending, until
 *     that payment posts (the row, or its posted twin once it expired).
 *   - Everything that counted only active bills treats a one-time bill dated
 *     before today as archived (`isPastOneTime`), so the Budget page plan and
 *     the Bills totals do not change.
 */
export async function archiveExpiredOneTime(householdId: string): Promise<void> {
  const today = todayDate();
  const todayISO = fmtISO(today);
  const keepFromISO = fmtISO(
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - ONE_TIME_UNRESOLVED_KEEP_DAYS),
  );
  const expired = await db
    .select({ id: recurringItemsTable.id, anchorDate: recurringItemsTable.anchorDate })
    .from(recurringItemsTable)
    .where(
      and(
        eq(recurringItemsTable.householdId, householdId),
        eq(recurringItemsTable.frequency, "onetime"),
        eq(recurringItemsTable.active, "true"),
        lt(recurringItemsTable.anchorDate, todayISO),
      ),
    );
  if (expired.length === 0) return;
  const resolutions = await db
    .select({
      recurringItemId: forecastResolutionsTable.recurringItemId,
      occurrenceDate: forecastResolutionsTable.occurrenceDate,
      status: forecastResolutionsTable.status,
      rescheduledTo: forecastResolutionsTable.rescheduledTo,
      matchedTxnId: forecastResolutionsTable.matchedTxnId,
    })
    .from(forecastResolutionsTable)
    .where(
      and(
        eq(forecastResolutionsTable.householdId, householdId),
        inArray(forecastResolutionsTable.recurringItemId, expired.map((e) => e.id)),
      ),
    );
  // ⭐ (F6 round 6, review finding 3) A "matched" answer on a row still PENDING
  // resolves the bill only once that payment posts: the row itself posts, or —
  // when it expired (pending more than 7 days after its date, never replaced) —
  // through its posted twin (`readAnsweredRows`). Until then the bill stays
  // active: an answered past one-time bill drags nowhere and counts in no total
  // (`isPastOneTime`), and if the payment failed the forecast drags it again
  // when the row expires — archiving it on the first page load would have
  // erased that. Kill switch off: as before. Usually no query: only a matched
  // answer on such a bill reads its row.
  const ruleOn = expiredHoldsRuleOn();
  const answeredIds = ruleOn
    ? [...new Set(resolutions.filter((r) => r.status === "matched" && r.matchedTxnId).map((r) => r.matchedTxnId!))]
    : [];
  const answeredRows =
    answeredIds.length === 0
      ? []
      : await db
          .select({
            id: transactionsTable.id,
            pending: transactionsTable.pending,
            plaidAccountId: transactionsTable.plaidAccountId,
            occurredOn: transactionsTable.occurredOn,
            amount: transactionsTable.amount,
          })
          .from(transactionsTable)
          .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, answeredIds)));
  const answerRead = await readAnsweredRows(householdId, answeredRows);
  const stillPending = new Set(answeredRows.filter((t) => t.pending === true).map((t) => t.id));
  const namesNoPostedRow = (txnId: string | null): boolean =>
    !!txnId && stillPending.has(txnId) && !answerRead.postedTwinOf.has(txnId);
  const archive = expired
    .filter((item) => {
      const own = resolutions.filter((r) => r.recurringItemId === item.id);
      const moved = own.find((r) => r.status === "rescheduled" && r.occurrenceDate === item.anchorDate);
      const dueISO = moved?.rescheduledTo ?? item.anchorDate!;
      // (One-time bill move, review M2d) A pair an edit put in question waits for an
      // answer: `needs_review` / `needs_review_partial` ON THE BILL'S CURRENT DATE
      // keeps it active while Forecast Review can still show it (due on or after the
      // first of last month). One on any other date, or one Review can no longer
      // show, holds nothing: the 60-day rule below applies as to any unresolved bill.
      const reviewFromISO = fmtISO(new Date(today.getFullYear(), today.getMonth() - 1, 1));
      const pendingReview = own.some(
        (r) =>
          (r.status === "needs_review" || r.status === "needs_review_partial") &&
          (r.occurrenceDate === item.anchorDate || r.occurrenceDate === dueISO),
      );
      if (pendingReview && dueISO >= reviewFromISO) return false;
      const resolved = own.some(
        (r) =>
          (r.status === "matched" || r.status === "skipped" || r.status === "missed" || r.status === "dismissed") &&
          !(r.status === "matched" && namesNoPostedRow(r.matchedTxnId)) &&
          (r.occurrenceDate === item.anchorDate || r.occurrenceDate === dueISO),
      );
      return resolved || dueISO < keepFromISO;
    })
    .map((item) => item.id);
  if (archive.length === 0) return;
  await db
    .update(recurringItemsTable)
    .set({ active: "false" })
    .where(
      and(
        eq(recurringItemsTable.householdId, householdId),
        inArray(recurringItemsTable.id, archive),
      ),
    );
  // ⭐ (One-time bill move, round 4) ARCHIVING NEVER DELETES A REVIEW. An archived
  // bill has no event, so a pending review on it could never be answered — and
  // this runs on every load of Forecast, Bills and the bill list, so deleting it
  // would erase the user's match just by opening a page. Restore the user's last
  // answer instead, deterministically, keeping its bank row: `needs_review` →
  // `matched`, `needs_review_partial` → `partial`. The bill is inactive and past,
  // so the curve cannot change; its month's actual reads what the user answered.
  const reviewOnArchived = (status: string) =>
    and(
      eq(forecastResolutionsTable.householdId, householdId),
      inArray(forecastResolutionsTable.recurringItemId, archive),
      eq(forecastResolutionsTable.status, status),
    );
  await db.update(forecastResolutionsTable).set({ status: "matched" }).where(reviewOnArchived("needs_review"));
  await db.update(forecastResolutionsTable).set({ status: "partial" }).where(reviewOnArchived("needs_review_partial"));
}

function nextOccurrenceISO(item: RecurringRow): string | null {
  const today = todayDate();
  const horizon = new Date(
    today.getFullYear() + 2,
    today.getMonth(),
    today.getDate(),
  );
  const events = expandItem(item, today, horizon);
  return events[0]?.date ?? null;
}

function monthlyAmountAbs(item: RecurringRow, from: Date, to: Date): number {
  if (item.active !== "true") return 0;
  // (PR6) A one-time bill dated before today counts as archived, as before PR6.
  if (isPastOneTime(item, fmtISO(todayDate()))) return 0;
  const events = expandItem(item, from, to);
  return events.reduce((s, e) => s + Math.abs(e.amount), 0);
}

function fixed2(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * ⭐ The amount of ONE occurrence of `item` on `dateISO` — the same expansion
 * the month total sums (`expandItem`), read for that single day. "What is due
 * next" is one payment: a $450 weekly bill is $450 on Saturday, not the
 * month's five Saturdays ($2,250, which is `monthlyAmount`). The Bills row
 * keeps the month total ("$450 weekly · ~$2,250/mo", web `billsRowAmount.ts`).
 * An item with no occurrence that day (never the case for its own
 * `nextOccurrence`) falls back to its stored per-occurrence amount.
 */
export function occurrenceAmountOn(item: RecurringRow, dateISO: string): string {
  const day = parseISO(dateISO);
  const events = expandItem(item, day, day);
  const amount = events.length > 0
    ? events.reduce((s, e) => s + Math.abs(e.amount), 0)
    : Math.abs(Number(item.amount) || 0);
  return fixed2(amount);
}

export async function buildBillsSummary(
  householdId: string,
  ownerUserId: string,
  monthParam = "",
): Promise<BillsSummary> {
  await archiveExpiredOneTime(householdId);

  const items = await db
    .select()
    .from(recurringItemsTable)
    .where(eq(recurringItemsTable.householdId, householdId));

  const debts = await withDebtNames(
    householdId,
    ownerUserId,
    await db.select().from(debtsTable).where(eq(debtsTable.householdId, householdId)),
  );

  const today = todayDate();
  // (#500) Optional ?month=YYYY-MM-01 picks which calendar month drives the
  // calendar expansion (per-row /mo hint, group totals) and matched-
  // resolution windowing (planned/actual badges). Defaults to today's
  // month so callers without the param see the prior behavior.
  const monthMatch = /^(\d{4})-(\d{2})-01$/.exec(monthParam);
  const viewYear = monthMatch ? Number(monthMatch[1]) : today.getFullYear();
  const viewMonth0 = monthMatch ? Number(monthMatch[2]) - 1 : today.getMonth();
  const monthStart = new Date(viewYear, viewMonth0, 1);
  const monthEnd = new Date(viewYear, viewMonth0 + 1, 0);
  const monthStartISO = fmtISO(monthStart);
  const monthEndISO = fmtISO(monthEnd);

  // (#70) Cross-reference matched forecast resolutions against transactions
  // to compute the actual amount paid against each recurring item this
  // month. We pull resolutions whose occurrence_date falls in the current
  // month, then sum the absolute amount of each matched bank/card txn,
  // grouped by recurringItemId.
  // (Review followup PR-C) Also pull a pending review (`needs_review` /
  // `needs_review_partial`) so a PAUSED bill's review — which every other
  // reader (the ledger, review count, the /forecast bundle) reads as the
  // user's last answer via `readPausedReview` — still counts here instead of
  // silently reporting 0.00 while paused.
  const matchedRows = await db
    .select({
      recurringItemId: forecastResolutionsTable.recurringItemId,
      matchedTxnId: forecastResolutionsTable.matchedTxnId,
      status: forecastResolutionsTable.status,
    })
    .from(forecastResolutionsTable)
    .where(
      and(
        eq(forecastResolutionsTable.householdId, householdId),
        inArray(forecastResolutionsTable.status, [
          "matched",
          NEEDS_REVIEW_STATUS,
          NEEDS_REVIEW_PARTIAL_STATUS,
        ]),
        gte(forecastResolutionsTable.occurrenceDate, monthStartISO),
        lte(forecastResolutionsTable.occurrenceDate, monthEndISO),
      ),
    );
  const pausedItemIds = new Set(
    items.filter((i) => i.active !== "true").map((i) => i.id),
  );
  const matchedResolved = matchedRows
    .map((r) => readPausedReview(r, pausedItemIds))
    .filter((r) => r.status === "matched");
  const txnIds = Array.from(
    new Set(
      matchedResolved.map((r) => r.matchedTxnId).filter((x): x is string => !!x),
    ),
  );
  const txnAmountById = new Map<string, number>();
  if (txnIds.length > 0) {
    const txns = await db
      .select({
        id: transactionsTable.id,
        amount: transactionsTable.amount,
        pending: transactionsTable.pending,
        plaidAccountId: transactionsTable.plaidAccountId,
        occurredOn: transactionsTable.occurredOn,
      })
      .from(transactionsTable)
      .where(
        and(
          eq(transactionsTable.householdId, householdId),
          inArray(transactionsTable.id, txnIds),
        ),
      );
    // ⭐ (F6 round 4, decision on finding 9) An answer whose row is an expired
    // hold names no row: it pays nothing toward "$X paid" (the forecast drags
    // the bill again — `forecastLedger`'s `resolutionsLive`).
    // ⭐ (F6 round 5, finding 5) Unless its payment posted under another name:
    // then it pays what that posted row paid (`readAnsweredRows`, the ledger's read).
    const { expired, postedTwinOf } = await readAnsweredRows(householdId, txns);
    for (const t of txns) {
      if (expired.has(t.id)) {
        const twin = postedTwinOf.get(t.id);
        if (twin) txnAmountById.set(t.id, Math.abs(Number(twin.amount) || 0));
        continue;
      }
      txnAmountById.set(t.id, Math.abs(Number(t.amount) || 0));
    }
  }
  const actualByItem = new Map<string, number>();
  for (const r of matchedResolved) {
    if (!r.recurringItemId || !r.matchedTxnId) continue;
    const amt = txnAmountById.get(r.matchedTxnId);
    if (amt === undefined) continue;
    actualByItem.set(
      r.recurringItemId,
      (actualByItem.get(r.recurringItemId) ?? 0) + amt,
    );
  }

  // Build debt-min rows + figure out which recurring items are linked to a
  // debt (so we suppress them from the regular bills list to avoid double
  // counting the same payment in bills + debt minimums).
  // (F1) A card paid in full has no minimum row: the everyday hook pays it.
  const { rows: debtMinRows, suppressedRecurringIds } = buildDebtMinSchedule(
    debts,
    items,
    today,
    { inFullDebtIds: await loadInFullDebtIds(householdId, ownerUserId) },
  );

  // Synthetic "Avalanche extra payment" locked row — surfaces the slider
  // amount as an end-of-month bill so the Bills page totals reflect what
  // the user is committing on Avalanche. Hidden when manualExtra=0 or
  // there are no active debts to attack.
  const [avaSettings] = await db
    .select()
    .from(avalancheSettingsTable)
    .where(eq(avalancheSettingsTable.userId, ownerUserId));
  const manualExtra = Number(avaSettings?.manualExtra ?? 0) || 0;
  const avalancheExtraRow = buildAvalancheExtraRow(debts, manualExtra, today);
  if (avalancheExtraRow) debtMinRows.push(avalancheExtraRow);

  const incomeRows: BillsSummaryRow[] = [];
  const billRows: BillsSummaryRow[] = [];
  let incomeTotal = 0;
  let billsTotal = 0;
  let weeklyTotal = 0;
  let active = 0;
  // ⭐ (F2 item 4) The weekly everyday item (`preferences.everydayHooks.weekly`): its withdrawals are the Weekly chip, not Bills.
  const [hookSettings] = await db
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, ownerUserId));
  const weeklyHookId = readEverydayHooks(hookSettings?.preferences ?? null).weekly?.recurringItemId ?? null;

  const sortedItems = [...items].sort((a, b) => a.name.localeCompare(b.name));
  for (const item of sortedItems) {
    if (suppressedRecurringIds.has(item.id)) continue;
    const monthlyAmount = monthlyAmountAbs(item, monthStart, monthEnd);
    const actualAmount = actualByItem.get(item.id) ?? 0;
    const row: BillsSummaryRow = {
      item,
      nextOccurrence: nextOccurrenceISO(item),
      monthlyAmount: fixed2(monthlyAmount),
      actualAmount: fixed2(actualAmount),
    };
    if (item.kind === "income") incomeRows.push(row);
    else billRows.push(row);
    if (item.active === "true" && !isPastOneTime(item, fmtISO(today))) {
      active++;
      if (item.kind === "income") incomeTotal += monthlyAmount;
      else {
        billsTotal += monthlyAmount;
        if (weeklyHookId !== null && item.id === weeklyHookId) weeklyTotal += monthlyAmount;
      }
    }
  }

  // debtMin total is exactly the sum of the locked debt-minimum rows so the
  // summary stays consistent with what the Bills page renders.
  const debtMin = debtMinRows.reduce(
    (s, r) => s + Math.abs(Number(r.amount) || 0),
    0,
  );
  const totalOutflow = billsTotal + debtMin;
  const net = incomeTotal - totalOutflow;

  return {
    income: incomeRows,
    bills: billRows,
    debtMins: debtMinRows,
    monthly: {
      income: fixed2(incomeTotal),
      bills: fixed2(billsTotal),
      weekly: fixed2(weeklyTotal),
      billsExWeekly: fixed2(billsTotal - weeklyTotal),
      debtMin: fixed2(debtMin),
      totalOutflow: fixed2(totalOutflow),
      net: fixed2(net),
      active,
      monthStart: fmtISO(monthStart),
      monthEnd: fmtISO(monthEnd),
    },
  };
}

/**
 * "What is due next, and how much is left this month" — the two facts the
 * Bills tile states, derived from the summary ABOVE rather than from the
 * database, so they can never describe a different set of bills than the Bills
 * page does.
 *
 * These are selections over already-computed rows, not new money math:
 * `nextBill.amount` is ONE payment — `occurrenceAmountOn` (the same expansion
 * the summary's month total sums, for that one date) for a bill, the debt
 * minimum's own `amount` for a debt row. (dash-accuracy, 2026-10-09: it used to
 * be the bill's `monthlyAmount`, so a $450 weekly bill read "$2,250 next".)
 *
 * - `nextBill` = the earliest upcoming occurrence across real bills AND debt
 *   minimums, on or after today. Income rows are excluded — a paycheck is not
 *   a bill. Deliberately NOT clipped to the month: on the 29th the honest
 *   answer to "what's next" is next month's rent, not "nothing".
 * - `billsDueCount` = how many of those occurrences still land inside the
 *   summary's own month window — i.e. what is left to pay this month. Clipped
 *   to the month on purpose: an unbounded "bills due" count would grow with the
 *   horizon and mean nothing.
 */
export function pickNextBill(summary: BillsSummary, today: Date): {
  nextBill: { name: string; amount: string; dueDate: string } | null;
  billsDueCount: number;
} {
  const todayISO = fmtISO(today);
  const upcoming: Array<{ name: string; amount: string; dueDate: string }> = [];

  for (const r of summary.bills) {
    if (r.item.active !== "true") continue;
    if (!r.nextOccurrence || r.nextOccurrence < todayISO) continue;
    upcoming.push({
      name: r.item.name,
      amount: occurrenceAmountOn(r.item, r.nextOccurrence),
      dueDate: r.nextOccurrence,
    });
  }
  for (const r of summary.debtMins) {
    if (!r.nextOccurrence || r.nextOccurrence < todayISO) continue;
    // Debt-min amounts are stored negative (an outflow); the bills rows are
    // stored positive. Present one sign to the caller — magnitude, matching
    // the bills rows — so the tile never renders "-$120 due".
    upcoming.push({
      name: r.debtName,
      amount: (Math.round(Math.abs(Number(r.amount) || 0) * 100) / 100).toFixed(2),
      dueDate: r.nextOccurrence,
    });
  }

  upcoming.sort((a, b) =>
    a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0,
  );

  const monthEnd = summary.monthly.monthEnd;
  return {
    nextBill: upcoming[0] ?? null,
    billsDueCount: upcoming.filter((u) => u.dueDate <= monthEnd).length,
  };
}
