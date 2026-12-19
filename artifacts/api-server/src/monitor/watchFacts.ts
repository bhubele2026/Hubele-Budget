import { and, desc, eq, gte, inArray, isNull, isNotNull, lte, sql } from "drizzle-orm";
import {
  agentFindingsTable,
  avalancheSettingsTable,
  avalancheWeekPaymentsTable,
  db,
  debtBalanceHistoryTable,
  debtsTable,
  forecastResolutionsTable,
  plaidItemsTable,
  recurringItemsTable,
  watchRunsTable,
} from "@workspace/db";
import { addDaysISO, effectiveDebtBalance, inPayoffPopulation, isCardDebt, monthBounds, weekBounds, type MonthLineLike } from "@workspace/avalanche-core";
import type { DetailedCashSignal } from "../lib/cashSignal";
import { computePlannedMonth } from "../lib/plannedMonth";
import { buildBudgetMonthView } from "../routes/budget";
import { loadWeeklySplit } from "../lib/weeklySplitStore";
import { buildSpendingFacts, TRACKING_START } from "../lib/spendingFacts";
import { merchantSignature } from "../lib/merchantNameExtract";
import { cadenceOf, loadWeeklyAvalanchePlan, SETTLING_ANSWERS } from "../lib/avalancheWeeklyPlan";
import { withPendingPayments } from "../lib/debtPending";
import { AVALANCHE_PAYMENT_NAME } from "../lib/avalanchePaymentCategory";
import { AVALANCHE_EXTRA_EVENT_ITEM_ID } from "../lib/debtMinSchedule";
import { isSyntheticPlaidItem } from "../lib/syntheticSeedIds";
import { shortHash } from "./hash";
import { loadDebtNamer } from "../lib/debtNames";
import { quotedDue, rolledIntoNext, weekPair, type BalanceReading } from "./watchReadings";
import { householdTodayISO } from "../lib/householdClock";
import type { WatchCharge, WatchFacts, WatchWeekLine } from "./types";

// (Watch W1) ONE READ of what the new checks need beyond the monitor's facts. Read-only and free: no Plaid call, no
// model call, no write. Every figure comes from the function the owning page's endpoint calls (the budget month view,
// the spending facts the spine's week uses, the weekly split store, the forecast ledger's plan occurrences, the
// avalanche settings); nothing here is a second implementation of a calculation.

const SNAPSHOT_LOOKBACK_DAYS = 10;
const RESOLUTIONS_CAP = 3000;
const ANSWERED_CAP = 500;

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
}): Promise<WatchFacts> {
  const { householdId, ownerUserId, todayISO, cash } = args;
  const month = monthBounds(todayISO);
  const week = weekBounds(todayISO);
  const chargesFrom = monthStartBefore(month.start, 2) < TRACKING_START ? TRACKING_START : monthStartBefore(month.start, 2);

  const [split, monthView, weekFacts, allSpend, items, resolutions, answered, avalancheSettings, snapRows, debtRowsRaw] = await Promise.all([
    loadWeeklySplit(householdId, ownerUserId),
    buildBudgetMonthView({ householdId, householdOwnerId: ownerUserId, userId: ownerUserId }, month.start),
    buildSpendingFacts(householdId, week.start, week.end),
    // ⭐ THE PAGES' RULE for "a purchase": the rows this build counted as household spending (`classifyOutflow` kind
    // "spend", payment twins, replaced pending and expired holds already set aside). From the start of tracking, so
    // the first-ever charge of a merchant is seen too, with no row cap.
    buildSpendingFacts(householdId, TRACKING_START, todayISO),
    db
      .select({
        id: recurringItemsTable.id,
        name: recurringItemsTable.name,
        kind: recurringItemsTable.kind,
        active: recurringItemsTable.active,
        categoryId: recurringItemsTable.categoryId,
        amount: recurringItemsTable.amount,
      })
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
      )
      .orderBy(desc(forecastResolutionsTable.occurrenceDate))
      .limit(RESOLUTIONS_CAP),
    db
      .select({ dedupeKey: agentFindingsTable.dedupeKey })
      .from(agentFindingsTable)
      .where(
        and(
          eq(agentFindingsTable.householdId, householdId),
          eq(agentFindingsTable.kind, "repeat_unplanned"),
          isNotNull(agentFindingsTable.answer),
        ),
      )
      .limit(ANSWERED_CAP),
    db.select().from(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, ownerUserId)),
    // Bank readings only: the balance rows written on their own day (never a snapshot's carried-forward figure).
    db
      .select({
        debtId: debtBalanceHistoryTable.debtId,
        recordedOn: debtBalanceHistoryTable.recordedOn,
        balance: debtBalanceHistoryTable.balance,
      })
      .from(debtBalanceHistoryTable)
      .where(
        and(
          eq(debtBalanceHistoryTable.householdId, householdId),
          gte(debtBalanceHistoryTable.recordedOn, addDaysISO(todayISO, -SNAPSHOT_LOOKBACK_DAYS)),
          lte(debtBalanceHistoryTable.recordedOn, todayISO),
        ),
      ),
    db.select().from(debtsTable).where(eq(debtsTable.householdId, householdId)),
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
  const budgeted = new Set<string>(weekLines?.map((l) => l.categoryId) ?? []);
  for (const l of monthLines) {
    if (l.kind === "income" || l.planSource === "income") continue;
    if (num(l.plannedAmount) > 0) budgeted.add(l.categoryId);
  }

  const avalLine = monthLines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME) ?? null;

  // ── late bills ───────────────────────────────────────────────────────────
  const late = computePlannedMonth(cash.ledger.planOccurrences, todayISO, todayISO).lateItems;

  // ── charges: the pages' purchases, posted only (a held charge changes id when it posts) ──
  const posted = allSpend.spendRows
    .filter((r) => !r.pending && r.spend > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const toCharge = (r: (typeof posted)[number]): WatchCharge => ({
    id: r.id,
    date: r.date,
    spend: r2(r.spend),
    signature: merchantSignature(r.description),
    categoryId: r.categoryId,
  });
  const charges: WatchCharge[] = posted.filter((r) => r.date >= chargesFrom).map(toCharge);

  // What a plan already covers: the ledger's matches (today-45 to today+10), every plan occurrence it settled on a
  // bank row (matched, or paid on evidence), and the household's own "matched" answers (newest first, capped).
  const plannedTxnIds = new Set<string>();
  for (const m of cash.ledger.matches) plannedTxnIds.add(m.txnId);
  for (const o of cash.ledger.planOccurrences) {
    if ((o.fate === "matched" || o.fate === "paid_on_evidence") && o.txnId) plannedTxnIds.add(o.txnId);
  }
  for (const r of resolutions) if (r.txnId) plannedTxnIds.add(r.txnId);

  const active = items.filter((i) => i.active === "true");
  const plannedSignatures = [...new Set(active.map((i) => merchantSignature(i.name)).filter((s) => s !== ""))];
  const plannedItems = active
    .filter((i) => i.categoryId && Math.abs(num(i.amount)) > 0)
    .map((i) => ({ categoryId: i.categoryId as string, amount: r2(Math.abs(num(i.amount))) }));
  const subscriptionCategoryIds = [...new Set(active.filter((i) => i.kind === "subscription" && i.categoryId).map((i) => i.categoryId as string))];

  // The earliest posted charge ever from each merchant, inside the subscription categories.
  const subSet = new Set(subscriptionCategoryIds);
  const first = new Map<string, WatchFacts["subscriptionFirstSeen"][number]>();
  if (subSet.size > 0) {
    for (const r of posted) {
      if (!r.categoryId || !subSet.has(r.categoryId)) continue;
      const signature = merchantSignature(r.description);
      if (signature === "") continue;
      // `posted` is oldest first, so the first row seen for a merchant is its first charge.
      if (!first.has(signature)) first.set(signature, { signature, firstDate: r.date, txnId: r.id, spend: r2(r.spend), categoryId: r.categoryId });
    }
  }
  const subscriptionFirstSeen = [...first.values()];

  // ── avalanche ────────────────────────────────────────────────────────────
  const { cadence, weekday } = cadenceOf(avalancheSettings[0] ?? null);
  let nextWeek: WatchFacts["debt"]["nextWeek"] = null;
  let missedWeek: WatchFacts["debt"]["missedWeek"] = null;
  if (cadence === "weekly") {
    // The same plan GET /avalanche/weekly returns (it lists payment days from today on).
    const plan = await loadWeeklyAvalanchePlan(householdId, ownerUserId);
    const w0 = plan?.weeks[0];
    if (w0) nextWeek = { date: w0.date, due: r2(w0.due), answered: w0.answered };
    // The plan forgets a day once it passes, so the look remembers: the latest earlier look that listed the most
    // recent past payment day with a plan amount above $0, and the household's answer to that day now.
    let past = addDaysISO(todayISO, -1);
    for (let i = 0; i < 7 && new Date(`${past}T00:00:00Z`).getUTCDay() !== weekday; i++) past = addDaysISO(past, -1);
    // The amount is the one the plan showed ON that day: the latest look made on the payment day itself.
    const priors = await db
      .select({ ranAt: watchRunsTable.ranAt, due: sql<string>`${watchRunsTable.detail}->'debtWeek'->>'due'` })
      .from(watchRunsTable)
      .where(
        and(
          eq(watchRunsTable.householdId, householdId),
          sql`${watchRunsTable.detail}->'debtWeek'->>'date' = ${past}`,
        ),
      )
      .orderBy(desc(watchRunsTable.ranAt))
      .limit(60);
    const quoted = quotedDue(
      priors.map((p) => ({ ranAt: p.ranAt, due: Number(p.due) })),
      past,
      (at) => householdTodayISO(at),
    );
    const due = quoted ?? 0;
    if (due > 0.005) {
      const [[live], [settled]] = await Promise.all([
        db
          .select({ id: avalancheWeekPaymentsTable.id })
          .from(avalancheWeekPaymentsTable)
          .where(and(eq(avalancheWeekPaymentsTable.householdId, householdId), eq(avalancheWeekPaymentsTable.weekDate, past), isNull(avalancheWeekPaymentsTable.undoneAt)))
          .limit(1),
        db
          .select({ id: forecastResolutionsTable.id })
          .from(forecastResolutionsTable)
          .where(
            and(
              eq(forecastResolutionsTable.householdId, householdId),
              eq(forecastResolutionsTable.recurringItemId, AVALANCHE_EXTRA_EVENT_ITEM_ID),
              eq(forecastResolutionsTable.occurrenceDate, past),
              inArray(forecastResolutionsTable.status, [...SETTLING_ANSWERS]),
            ),
          )
          .limit(1),
      ]);
      // The plan forgot the day and rolled what it did not pay into its next payment: when that payment is at least
      // as big, the miss is closed (it is in the next payment); otherwise it stays open.
      if (!live && !settled && !rolledIntoNext({ date: past, due: r2(due) }, nextWeek)) missedWeek = { date: past, due: r2(due) };
    }
  }

  // ── card readings: two balances the bank itself sent (one now, one about a week ago), never a carried-forward row ──
  const netted = await withPendingPayments(householdId, debtRowsRaw);
  const cardDebts = netted.filter((d) => (d.status ?? "active") === "active" && isCardDebt({ type: d.type, name: d.name }));
  const byDebt = new Map<string, BalanceReading[]>();
  for (const r of snapRows) {
    const list = byDebt.get(r.debtId) ?? [];
    list.push({ recordedOn: r.recordedOn, balance: num(r.balance) });
    byDebt.set(r.debtId, list);
  }
  const cards: WatchFacts["snapshots"]["cards"] = [];
  const debtName = await loadDebtNamer(householdId, ownerUserId);
  for (const d of cardDebts) {
    // Only a card the bank feeds can have two bank readings.
    if (d.balanceSource !== "plaid" || !d.plaidAccountId) continue;
    const pair = weekPair(byDebt.get(d.id) ?? [], todayISO);
    if (pair) cards.push({ debtId: d.id, name: debtName(d), today: r2(pair.today), weekAgo: r2(pair.weekAgo) });
  }
  const days = new Set(snapRows.map((r) => r.recordedOn)).size;

  // The bank-data time is the top bar's stamp, by the same rule: the OLDEST `lastSyncedAt` over the household's
  // real bank connections, and null when any has never synced or there are none. A table read, never Plaid.
  const bankItems = (await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.householdId, householdId))).filter(
    (it) => !isSyntheticPlaidItem(it),
  );
  const syncTimes = bankItems.map((it) => (it.lastSyncedAt ? new Date(it.lastSyncedAt).getTime() : Number.NaN));
  const bankDataAsOf =
    bankItems.length > 0 && syncTimes.every((t) => Number.isFinite(t)) ? new Date(Math.min(...syncTimes)).toISOString() : null;

  return {
    bank: {
      bankToday: cash.signal.bankToday === null ? null : num(cash.signal.bankToday),
      dataAsOf: bankDataAsOf,
      lowestProjected: num(cash.signal.lowestProjected),
      lowestDate: cash.signal.lowestDate,
      cashBuffer: num(cash.signal.cashBuffer),
    },
    week: { start: week.start, end: week.end, lines: weekLines, weeklyAmount: split.weeklyAmountCents === null ? null : r2(split.weeklyAmountCents / 100) },
    monthLines,
    weeklyCategoryIds,
    lateItems: late.map((l) => ({ key: l.key, itemId: l.itemId, label: l.label, dueDate: l.dueDate, planned: l.planned, fate: l.fate, eventKind: l.eventKind })),
    charges,
    avalanche: avalLine ? { mtd: r2(num(avalLine.actualAmount)), planMonthly: r2(num(avalLine.plannedAmount)) } : null,
    // ⭐ The Debt page's own population (`inPayoffPopulation`: active debts), the same one the Brain's "N debts, $X owed" sums,
    // so the Record's headline, today's Debt column, the Brain and the Debt page read one figure.
    debtTotal: netted.length > 0 ? netted.filter(inPayoffPopulation).reduce((t, d) => t + Math.round(effectiveDebtBalance(d) * 100), 0) / 100 : null,
    debtSet: (() => {
      const ids = netted.filter(inPayoffPopulation).map((d) => d.id).sort();
      return ids.length > 0 ? shortHash(ids.join(",")) : null;
    })(),
    budgetedCategoryIds: [...budgeted],
    plannedItems,
    plannedTxnIds: [...plannedTxnIds],
    plannedSignatures,
    subscriptionCategoryIds,
    answeredRepeatHashes: answered.map((a) => a.dedupeKey.split(":")[1] ?? "").filter(Boolean),
    subscriptionFirstSeen,
    debt: { weekly: cadence === "weekly", nextWeek, missedWeek },
    snapshots: { days, cards },
  };
}

export { shortHash };
