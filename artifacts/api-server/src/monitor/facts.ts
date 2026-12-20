import { withManagedLinePlan } from "../lib/avalancheLinePlan";
import { and, desc, eq, gte, isNotNull, lte } from "drizzle-orm";
import {
  db,
  budgetLinesTable,
  forecastResolutionsTable,
  recurringItemsTable,
  transactionsTable,
} from "@workspace/db";
import { addDaysISO, computePosition, lowestUntilPaydayPlanExtraAfter, monthBounds, weekBounds } from "@workspace/avalanche-core";
import { computeCashSignalDetailed } from "../lib/cashSignal";
import { computeBankFreshness } from "../lib/bankFreshness";
import { loadPositionInputs, POSITION_HORIZON_DAYS } from "../lib/moneyPosition";
import { buildSpendingFacts, TRACKING_START } from "../lib/spendingFacts";
import { householdTodayISO } from "../lib/householdClock";
import { merchantSignature } from "../lib/merchantNameExtract";
import { loadGoalsWithCurrent } from "../lib/goals";
import { loadWeeklySplit } from "../lib/weeklySplitStore";
import { readAnsweredRows } from "../lib/supersededPending";
import { loadWatchFacts } from "./watchFacts";
import { loadCardPlanFacts, withLedgerPlanned } from "./cardPlan/load";
import { loadOnItsWayFacts } from "./onItsWayFacts";
import { loadLearnedFacts } from "./learn/loadLearned";
import type { BillFacts, BillPayment, CategoryFacts, MonitorFacts, RecentRow } from "./types";

// (AI-3) ONE READ of everything the detectors need, assembled once per run.
// Read-only and free: no Plaid call, no model call. The position, the cash
// signal and the freshness verdict are the spine's own (`buildMoneyPosition`
// is handed the same ledger and verdict), so a finding can never disagree with
// the Today screen about the same fact.

const TRAILING_MONTHS = 3;
const BILL_HISTORY_DAYS = 400;
const BILL_HISTORY_KEEP = 7;
const RECENT_ROW_DAYS = 3;
const RECENT_ROW_CAP = 600;
const HOUR_MS = 3600 * 1000;

const num = (v: string | number | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));

/** First day of the month `n` months before the month of `iso`. */
function monthStartBefore(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 - n;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

export async function loadMonitorFacts(
  householdId: string,
  ownerUserId: string,
  todayISO: string = householdTodayISO(),
  now: Date = new Date(),
  opts: { watch?: boolean; force?: boolean } = {},
): Promise<MonitorFacts> {
  const cash = await computeCashSignalDetailed(householdId, ownerUserId, { horizonDays: POSITION_HORIZON_DAYS });
  const freshness = await computeBankFreshness(householdId, ownerUserId);
  // `buildMoneyPosition` is exactly `computePosition(loadPositionInputs(...).inputs)`; the same inputs also feed the
  // payday low the shortfall check reads.
  const { inputs: positionInputs } = await loadPositionInputs(householdId, ownerUserId, { cash, freshness });
  const position = computePosition(positionInputs);
  const paydayLow = lowestUntilPaydayPlanExtraAfter(positionInputs);

  const month = monthBounds(todayISO);
  const daysInMonth = Number(month.end.slice(8, 10));
  const dayOfMonth = Number(todayISO.slice(8, 10));
  const prevEnd = addDaysISO(month.start, -1);
  const trailingStartRaw = monthStartBefore(month.start, TRAILING_MONTHS);
  const trailingStart = trailingStartRaw < TRACKING_START ? TRACKING_START : trailingStartRaw;

  const [mtd, trailing, lines, items, resolutions, recent, goals, split] = await Promise.all([
    buildSpendingFacts(householdId, month.start, todayISO),
    trailingStart <= prevEnd ? buildSpendingFacts(householdId, trailingStart, prevEnd) : Promise.resolve(null),
    db
      .select({ categoryId: budgetLinesTable.categoryId, planned: budgetLinesTable.plannedAmount })
      .from(budgetLinesTable)
      .where(and(eq(budgetLinesTable.householdId, householdId), eq(budgetLinesTable.monthStart, month.start))),
    db
      .select({
        id: recurringItemsTable.id,
        kind: recurringItemsTable.kind,
        active: recurringItemsTable.active,
        categoryId: recurringItemsTable.categoryId,
        debtId: recurringItemsTable.debtId,
      })
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId)),
    db
      .select({
        itemId: forecastResolutionsTable.recurringItemId,
        txnId: transactionsTable.id,
        date: transactionsTable.occurredOn,
        amount: transactionsTable.amount,
        // (F6 round 5, finding 4) An answer on an expired hold names no payment.
        pending: transactionsTable.pending,
        plaidAccountId: transactionsTable.plaidAccountId,
      })
      .from(forecastResolutionsTable)
      .innerJoin(transactionsTable, eq(forecastResolutionsTable.matchedTxnId, transactionsTable.id))
      .where(
        and(
          eq(forecastResolutionsTable.householdId, householdId),
          eq(transactionsTable.householdId, householdId),
          eq(forecastResolutionsTable.status, "matched"),
          isNotNull(forecastResolutionsTable.recurringItemId),
          gte(transactionsTable.occurredOn, addDaysISO(todayISO, -BILL_HISTORY_DAYS)),
        ),
      )
      .orderBy(desc(transactionsTable.occurredOn))
      .limit(2000),
    db
      .select({
        id: transactionsTable.id,
        date: transactionsTable.occurredOn,
        occurredAt: transactionsTable.occurredAt,
        amount: transactionsTable.amount,
        description: transactionsTable.description,
        isTransfer: transactionsTable.isTransfer,
        isExternalCardPayment: transactionsTable.isExternalCardPayment,
      })
      .from(transactionsTable)
      .where(
        and(
          eq(transactionsTable.householdId, householdId),
          eq(transactionsTable.pending, false),
          gte(transactionsTable.occurredOn, addDaysISO(todayISO, -RECENT_ROW_DAYS)),
          lte(transactionsTable.occurredOn, todayISO),
        ),
      )
      .orderBy(desc(transactionsTable.occurredOn))
      .limit(RECENT_ROW_CAP),
    loadGoalsWithCurrent(householdId, ownerUserId),
    loadWeeklySplit(householdId, ownerUserId),
  ]);

  // Categories: this month's spend against this month's line (the managed Avalanche line reads the setting).
  const linesPlanned = await withManagedLinePlan(householdId, ownerUserId, month.start, lines, "planned", todayISO);
  const plannedByCat = new Map(linesPlanned.map((l) => [l.categoryId, num(l.planned)]));
  const trailingByCat = new Map<string, number>();
  if (trailing) {
    const months = Math.max(1, trailing.range.daysCovered / (365 / 12));
    for (const c of trailing.byCategory) trailingByCat.set(c.categoryId, c.total / months);
  }
  const billCategoryIds = new Set(
    items.filter((i) => i.kind === "bill" && i.active === "true" && i.categoryId).map((i) => i.categoryId as string),
  );
  const spentByCat = new Map(mtd.byCategory.map((c) => [c.categoryId, c.total]));
  const categories: CategoryFacts[] = [...plannedByCat.keys()].map((categoryId) => ({
    categoryId,
    spentMtd: spentByCat.get(categoryId) ?? 0,
    planned: plannedByCat.get(categoryId) ?? 0,
    trailingMonthlyAvg: trailingByCat.get(categoryId) ?? null,
    isBillCategory: billCategoryIds.has(categoryId),
  }));

  // Bills: confirmed matches, then the ledger's tier-2 pairs (estimates).
  const payments = new Map<string, BillPayment[]>();
  const seenTxn = new Set<string>();
  const addPayment = (itemId: string, p: BillPayment) => {
    if (seenTxn.has(p.txnId)) return;
    seenTxn.add(p.txnId);
    const list = payments.get(itemId);
    if (list) list.push(p);
    else payments.set(itemId, [p]);
  };
  // ⭐ (F6 round 5, finding 4) A "matched" answer whose row is an expired hold —
  // still pending more than 7 days after its date, never replaced — pays no
  // bill here either, as in Bills and the forecast (`readAnsweredRows`, their
  // read): bill_increase never reads a payment that did not happen. When that
  // payment posted under another name, the answer counts on the posted row
  // (finding 5). Kill switch off: every answer reads as before.
  const answerRead = await readAnsweredRows(
    householdId,
    resolutions.map((r) => ({ id: r.txnId, pending: r.pending, plaidAccountId: r.plaidAccountId, occurredOn: r.date, amount: r.amount })),
    db,
    { today: todayISO },
  );
  for (const r of resolutions) {
    if (answerRead.expired.has(r.txnId)) {
      const twin = answerRead.postedTwinOf.get(r.txnId);
      if (twin) addPayment(r.itemId!, { date: twin.occurredOn, amount: Math.abs(num(twin.amount)), source: "matched", txnId: twin.id });
      continue;
    }
    addPayment(r.itemId!, { date: r.date, amount: Math.abs(num(r.amount)), source: "matched", txnId: r.txnId });
  }
  for (const m of cash.ledger.matches) {
    if (m.tier !== 2) continue;
    addPayment(m.planItemId, {
      date: addDaysISO(m.planDate, m.dayDelta),
      amount: Math.abs(m.txnAmount),
      source: "paired",
      txnId: m.txnId,
    });
  }
  const bills: BillFacts[] = items
    .filter((i) => i.kind === "bill")
    .map((i) => ({
      itemId: i.id,
      active: i.active === "true",
      debtLinked: i.debtId !== null,
      payments: (payments.get(i.id) ?? [])
        .sort((a, b) => b.date.localeCompare(a.date) || Number(a.source !== "matched") - Number(b.source !== "matched"))
        .slice(0, BILL_HISTORY_KEEP),
    }));

  const recentRows: RecentRow[] = recent
    .filter((r) => !r.isTransfer && !r.isExternalCardPayment)
    .map((r) => {
      const at = r.occurredAt ? Date.parse(r.occurredAt) : Number.NaN;
      return {
        id: r.id,
        date: r.date,
        whenMs: Number.isFinite(at) ? at : Date.parse(`${r.date}T12:00:00Z`),
        amount: num(r.amount),
        signature: merchantSignature(r.description),
      };
    });

  const heard = [freshness.lastContactAt, cash.signal.snapshotAt]
    .filter((v): v is string => !!v)
    .map((v) => Date.parse(v))
    .filter((v) => Number.isFinite(v));
  const quietHours = heard.length ? Math.max(0, (now.getTime() - Math.max(...heard)) / HOUR_MS) : null;

  const watchFacts = opts.watch ? await loadWatchFacts({ householdId, ownerUserId, todayISO, cash, now }) : undefined;
  return {
    householdId,
    todayISO,
    nowMs: now.getTime(),
    position,
    paydayLow,
    freshness: { stale: freshness.stale, staleReason: freshness.staleReason, quietHours },
    month: { start: month.start, end: month.end, daysInMonth, dayOfMonth, daysLeft: daysInMonth - dayOfMonth },
    weekStart: weekBounds(todayISO).start,
    categories,
    bills,
    recentRows,
    goals,
    weeklyLineCategoryIds: split.valid ? split.lines.map((l) => l.categoryId) : [],
    // (Watch W1) The extra reads the new checks make: only on a Watch run, never on the nightly monitor.
    ...(watchFacts ? { watch: watchFacts } : {}),
    // (Watch W3) What the household's own history says is normal, read from the stored baselines.
    ...(opts.watch ? { learned: await loadLearnedFacts(householdId, todayISO) } : {}),
    // (Watch: card plan) The household's own rules and the rows they judge. A read that fails is no card plan, never a failed look.
    ...(opts.watch ? { cardPlan: withLedgerPlanned(await loadCardPlanFacts(householdId, todayISO, { force: opts.force }).catch(() => null), watchFacts) } : {}),
    // (Watch: on its way) The payments held against checking. A read that fails is no read, never a failed look.
    ...(opts.watch ? { onItsWay: await loadOnItsWayFacts(householdId, ownerUserId, todayISO).catch(() => null) } : {}),
  };
}
