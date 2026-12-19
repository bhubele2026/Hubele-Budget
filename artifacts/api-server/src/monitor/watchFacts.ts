import { and, desc, eq, gte, inArray, isNull, isNotNull, lte } from "drizzle-orm";
import {
  agentFindingsTable,
  avalancheSettingsTable,
  avalancheWeekPaymentsTable,
  db,
  debtProgressSnapshotsTable,
  debtsTable,
  forecastResolutionsTable,
  recurringItemsTable,
  transactionsTable,
} from "@workspace/db";
import { addDaysISO, monthBounds, weekBounds, type MonthLineLike } from "@workspace/avalanche-core";
import type { DetailedCashSignal } from "../lib/cashSignal";
import { computePlannedMonth } from "../lib/plannedMonth";
import { buildBudgetMonthView } from "../routes/budget";
import { loadWeeklySplit } from "../lib/weeklySplitStore";
import { buildSpendingFacts, TRACKING_START } from "../lib/spendingFacts";
import { merchantSignature } from "../lib/merchantNameExtract";
import { spendCents } from "../lib/budgetActuals";
import { cadenceOf, SETTLING_ANSWERS } from "../lib/avalancheWeeklyPlan";
import { AVALANCHE_EXTRA_EVENT_ITEM_ID } from "../lib/debtMinSchedule";
import { AVALANCHE_PAYMENT_NAME } from "../lib/avalanchePaymentCategory";
import { shortHash } from "./hash";
import type { WatchCharge, WatchFacts, WatchWeekLine } from "./types";

// (Watch W1) ONE READ of what the new checks need beyond the monitor's facts. Read-only and free: no Plaid call, no
// model call, no write. Every figure comes from the function the owning page's endpoint calls (the budget month view,
// the spending facts the spine's week uses, the weekly split store, the forecast ledger's plan occurrences, the
// avalanche settings); nothing here is a second implementation of a calculation.

const CHARGE_CAP = 4000;
const FIRST_SEEN_CAP = 6000;
const SNAPSHOT_LOOKBACK_DAYS = 10;

const num = (v: string | number | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** First day of the month `n` months before the month of `iso`. */
function monthStartBefore(iso: string, n: number): string {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 - n, 1));
  return d.toISOString().slice(0, 10);
}

export async function loadWatchFacts(args: {
  householdId: string;
  ownerUserId: string;
  todayISO: string;
  cash: DetailedCashSignal;
  dataAsOf: string | null;
}): Promise<WatchFacts> {
  const { householdId, ownerUserId, todayISO, cash } = args;
  const month = monthBounds(todayISO);
  const week = weekBounds(todayISO);
  const chargesFrom = monthStartBefore(month.start, 2) < TRACKING_START ? TRACKING_START : monthStartBefore(month.start, 2);

  const [split, monthView, weekFacts, chargeRows, items, resolutions, answered, avalancheSettings, livePayments, settlingAnswers, snapRows, debtRows] =
    await Promise.all([
      loadWeeklySplit(householdId, ownerUserId),
      buildBudgetMonthView({ householdId, householdOwnerId: ownerUserId, userId: ownerUserId }, month.start),
      buildSpendingFacts(householdId, week.start, week.end),
      db
        .select({
          id: transactionsTable.id,
          date: transactionsTable.occurredOn,
          amount: transactionsTable.amount,
          source: transactionsTable.source,
          description: transactionsTable.description,
          categoryId: transactionsTable.categoryId,
          debtId: transactionsTable.debtId,
        })
        .from(transactionsTable)
        .where(
          and(
            eq(transactionsTable.householdId, householdId),
            eq(transactionsTable.pending, false),
            eq(transactionsTable.isTransfer, false),
            eq(transactionsTable.isExternalCardPayment, false),
            gte(transactionsTable.occurredOn, chargesFrom),
            lte(transactionsTable.occurredOn, todayISO),
          ),
        )
        .orderBy(desc(transactionsTable.occurredOn))
        .limit(CHARGE_CAP),
      db
        .select({ id: recurringItemsTable.id, name: recurringItemsTable.name, kind: recurringItemsTable.kind, active: recurringItemsTable.active, categoryId: recurringItemsTable.categoryId })
        .from(recurringItemsTable)
        .where(eq(recurringItemsTable.householdId, householdId)),
      db
        .select({ txnId: forecastResolutionsTable.matchedTxnId })
        .from(forecastResolutionsTable)
        .where(
          and(
            eq(forecastResolutionsTable.householdId, householdId),
            eq(forecastResolutionsTable.status, "matched"),
            isNotNull(forecastResolutionsTable.matchedTxnId),
          ),
        ),
      db
        .select({ dedupeKey: agentFindingsTable.dedupeKey })
        .from(agentFindingsTable)
        .where(
          and(
            eq(agentFindingsTable.householdId, householdId),
            eq(agentFindingsTable.kind, "repeat_unplanned"),
            isNotNull(agentFindingsTable.answer),
          ),
        ),
      db.select().from(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, ownerUserId)),
      db
        .select({ weekDate: avalancheWeekPaymentsTable.weekDate })
        .from(avalancheWeekPaymentsTable)
        .where(
          and(
            eq(avalancheWeekPaymentsTable.householdId, householdId),
            isNull(avalancheWeekPaymentsTable.undoneAt),
            gte(avalancheWeekPaymentsTable.weekDate, week.start),
            lte(avalancheWeekPaymentsTable.weekDate, week.end),
          ),
        ),
      db
        .select({ occurrenceDate: forecastResolutionsTable.occurrenceDate })
        .from(forecastResolutionsTable)
        .where(
          and(
            eq(forecastResolutionsTable.householdId, householdId),
            eq(forecastResolutionsTable.recurringItemId, AVALANCHE_EXTRA_EVENT_ITEM_ID),
            inArray(forecastResolutionsTable.status, [...SETTLING_ANSWERS]),
            gte(forecastResolutionsTable.occurrenceDate, week.start),
            lte(forecastResolutionsTable.occurrenceDate, week.end),
          ),
        ),
      db
        .select({
          debtId: debtProgressSnapshotsTable.debtId,
          asOf: debtProgressSnapshotsTable.asOf,
          balance: debtProgressSnapshotsTable.balanceEffective,
        })
        .from(debtProgressSnapshotsTable)
        .where(
          and(
            eq(debtProgressSnapshotsTable.householdId, householdId),
            gte(debtProgressSnapshotsTable.asOf, addDaysISO(todayISO, -SNAPSHOT_LOOKBACK_DAYS)),
            lte(debtProgressSnapshotsTable.asOf, todayISO),
          ),
        ),
      db.select({ id: debtsTable.id, name: debtsTable.name, type: debtsTable.type, status: debtsTable.status }).from(debtsTable).where(eq(debtsTable.householdId, householdId)),
    ]);

  // ── this week's lines ────────────────────────────────────────────────────
  const spentByCat = new Map(weekFacts.byCategory.map((c) => [c.categoryId, c.total]));
  const weekLines: WatchWeekLine[] | null =
    split.valid && split.lines.length > 0
      ? split.lines.map((l) => ({
          categoryId: l.categoryId,
          name: l.categoryName,
          amount: r2(l.cents / 100),
          spent: r2(spentByCat.get(l.categoryId) ?? 0),
        }))
      : null;

  // ── the Budget month's lines (the over rule's input) ─────────────────────
  const monthLines = (monthView.lines ?? []) as unknown as MonthLineLike[];
  const weeklyCategoryIds: string[] = [];
  if (split.itemId) {
    for (const l of monthLines) {
      if (l.kind === "income" || l.planSource === "income") continue;
      if (l.plannedSource?.bills?.some((b) => b.id === split.itemId)) weeklyCategoryIds.push(l.categoryId);
    }
  }

  // ── late bills ───────────────────────────────────────────────────────────
  const late = computePlannedMonth(cash.ledger.planOccurrences, todayISO, todayISO).lateItems;

  // ── charges ──────────────────────────────────────────────────────────────
  const charges: WatchCharge[] = [];
  for (const r of chargeRows) {
    const spend = spendCents(r.source, Math.round(num(r.amount) * 100)) / 100;
    if (spend <= 0) continue;
    charges.push({
      id: r.id,
      date: r.date,
      spend: r2(spend),
      signature: merchantSignature(r.description),
      categoryId: r.categoryId,
      paysDebt: r.debtId !== null,
    });
  }
  const plannedTxnIds = new Set<string>();
  for (const m of cash.ledger.matches) plannedTxnIds.add(m.txnId);
  for (const r of resolutions) if (r.txnId) plannedTxnIds.add(r.txnId);

  const active = items.filter((i) => i.active === "true");
  const plannedSignatures = [...new Set(active.map((i) => merchantSignature(i.name)).filter((s) => s !== ""))];
  const subscriptionCategoryIds = [...new Set(active.filter((i) => i.kind === "subscription" && i.categoryId).map((i) => i.categoryId as string))];

  // The earliest charge ever from each merchant, inside the subscription categories.
  let subscriptionFirstSeen: WatchFacts["subscriptionFirstSeen"] = [];
  if (subscriptionCategoryIds.length > 0) {
    const rows = await db
      .select({
        id: transactionsTable.id,
        date: transactionsTable.occurredOn,
        amount: transactionsTable.amount,
        source: transactionsTable.source,
        description: transactionsTable.description,
        categoryId: transactionsTable.categoryId,
      })
      .from(transactionsTable)
      .where(
        and(
          eq(transactionsTable.householdId, householdId),
          eq(transactionsTable.pending, false),
          eq(transactionsTable.isTransfer, false),
          inArray(transactionsTable.categoryId, subscriptionCategoryIds),
          gte(transactionsTable.occurredOn, TRACKING_START),
          lte(transactionsTable.occurredOn, todayISO),
        ),
      )
      .limit(FIRST_SEEN_CAP);
    const first = new Map<string, WatchFacts["subscriptionFirstSeen"][number]>();
    for (const r of rows) {
      const spend = spendCents(r.source, Math.round(num(r.amount) * 100)) / 100;
      const signature = merchantSignature(r.description);
      if (spend <= 0 || signature === "" || !r.categoryId) continue;
      const cur = first.get(signature);
      if (!cur || r.date < cur.firstDate || (r.date === cur.firstDate && r.id < cur.txnId)) {
        first.set(signature, { signature, firstDate: r.date, txnId: r.id, spend: r2(spend), categoryId: r.categoryId });
      }
    }
    subscriptionFirstSeen = [...first.values()];
  }

  // ── avalanche ────────────────────────────────────────────────────────────
  const { cadence, weekday } = cadenceOf(avalancheSettings[0] ?? null);
  const payDate = cadence === "weekly" ? addDaysISO(week.start, weekday) : null;
  const payDateAnswered =
    payDate !== null &&
    (livePayments.some((p) => p.weekDate === payDate) || settlingAnswers.some((a) => a.occurrenceDate === payDate));
  const avalLine = monthLines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME) ?? null;

  // ── card snapshots ───────────────────────────────────────────────────────
  const cardIds = new Set(
    debtRows
      .filter((d) => (d.status ?? "active") === "active")
      .filter((d) => {
        const t = (d.type ?? "").toLowerCase();
        return t === "" || t.includes("credit") || t.includes("card");
      })
      .map((d) => d.id),
  );
  const debtNames = new Map(debtRows.map((d) => [d.id, d.name]));
  const weekAgoISO = addDaysISO(todayISO, -7);
  const byDebt = new Map<string, Array<{ asOf: string; balance: number }>>();
  for (const r of snapRows) {
    if (!cardIds.has(r.debtId)) continue;
    const list = byDebt.get(r.debtId) ?? [];
    list.push({ asOf: r.asOf, balance: num(r.balance) });
    byDebt.set(r.debtId, list);
  }
  const cards: WatchFacts["snapshots"]["cards"] = [];
  for (const [debtId, list] of byDebt) {
    list.sort((a, b) => b.asOf.localeCompare(a.asOf));
    const now = list[0];
    const before = list.find((x) => x.asOf <= weekAgoISO);
    if (now && before) cards.push({ debtId, name: debtNames.get(debtId) ?? "A card", today: r2(now.balance), weekAgo: r2(before.balance) });
  }
  const days = new Set(snapRows.map((r) => r.asOf)).size;

  return {
    bank: {
      bankToday: cash.signal.bankToday === null ? null : num(cash.signal.bankToday),
      dataAsOf: args.dataAsOf,
      lowestProjected: num(cash.signal.lowestProjected),
      lowestDate: cash.signal.lowestDate,
      cashBuffer: num(cash.signal.cashBuffer),
    },
    week: { start: week.start, end: week.end, lines: weekLines, weeklyAmount: split.weeklyAmountCents === null ? null : r2(split.weeklyAmountCents / 100) },
    monthLines,
    weeklyCategoryIds,
    lateItems: late.map((l) => ({ key: l.key, itemId: l.itemId, label: l.label, dueDate: l.dueDate, planned: l.planned })),
    charges,
    plannedTxnIds: [...plannedTxnIds],
    plannedSignatures,
    subscriptionCategoryIds,
    answeredRepeatHashes: answered.map((a) => a.dedupeKey.split(":")[1] ?? "").filter(Boolean),
    subscriptionFirstSeen,
    debt: {
      weekly: cadence === "weekly",
      payDate,
      payDateAnswered,
      planMonthly: avalLine ? r2(num(avalLine.plannedAmount)) : null,
      avalancheMtd: avalLine ? r2(num(avalLine.actualAmount)) : null,
    },
    snapshots: { days, cards },
  };
}

export { shortHash };
