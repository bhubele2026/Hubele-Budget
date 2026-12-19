import { and, desc, eq, gte, inArray, isNull, isNotNull, sql } from "drizzle-orm";
import {
  agentFindingsTable,
  avalancheSettingsTable,
  avalancheWeekPaymentsTable,
  db,
  debtsTable,
  forecastResolutionsTable,
  plaidItemsTable,
  recurringItemsTable,
  watchRunsTable,
} from "@workspace/db";
import { addDaysISO, effectiveDebtBalance, inPayoffPopulation, isCardDebt, monthBounds, weekBounds, weeklyCategoryIdsOf, type MonthLineLike } from "@workspace/avalanche-core";
import type { DetailedCashSignal } from "../lib/cashSignal";
import { computePlannedMonth } from "../lib/plannedMonth";
import { buildBudgetMonthView } from "../routes/budget";
import { loadWeeklySplit } from "../lib/weeklySplitStore";
import { buildSpendingFacts, TRACKING_START } from "../lib/spendingFacts";
import { merchantSignature } from "../lib/merchantNameExtract";
import { cadenceOf, loadWeeklyAvalanchePlan, SETTLING_ANSWERS } from "../lib/avalancheWeeklyPlan";
import { withPendingPayments } from "../lib/debtPending";
import { loadLinkedCards } from "../lib/linkedCardBalance";
import { AVALANCHE_PAYMENT_NAME } from "../lib/avalanchePaymentCategory";
import { AVALANCHE_EXTRA_EVENT_ITEM_ID } from "../lib/debtMinSchedule";
import { isSyntheticPlaidItem } from "../lib/syntheticSeedIds";
import { shortHash } from "./hash";
import { loadDebtNamer, loadLabelNamer } from "../lib/debtNames";
import { quotedLook, rolledIntoNext, weekPair, type BankReading, type PlanLook } from "./watchReadings";
import { householdDayOf, householdTodayISO } from "../lib/householdClock";
import type { WatchCharge, WatchFacts, WatchWeekLine } from "./types";

// (Watch W1) ONE READ of what the new checks need beyond the monitor's facts. Read-only and free: no Plaid call, no
// model call, no write. Every figure comes from the function the owning page's endpoint calls (the budget month view,
// the spending facts the spine's week uses, the weekly split store, the forecast ledger's plan occurrences, the
// avalanche settings); nothing here is a second implementation of a calculation.

/** How far back a look's card readings are read (the week-ago window is 6 to 8 days). */
const READING_LOOKBACK_DAYS = 9;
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
  /** The look's clock: a stored run from the same day can never outrank the current look. */
  now?: Date;
}): Promise<WatchFacts> {
  const { householdId, ownerUserId, todayISO, cash } = args;
  const month = monthBounds(todayISO);
  const week = weekBounds(todayISO);
  const chargesFrom = monthStartBefore(month.start, 2) < TRACKING_START ? TRACKING_START : monthStartBefore(month.start, 2);

  const [split, monthView, weekFacts, allSpend, items, resolutions, answered, avalancheSettings, debtRowsRaw] = await Promise.all([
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
  // The categories the weekly amount feeds: Budget's own function (`weeklyCategoryIdsOf`), the one the page and the picker read.
  const weeklyCategoryIds: string[] = [...weeklyCategoryIdsOf(monthLines, split.itemId)];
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
  let afterWeek: WatchFacts["debt"]["afterWeek"] = null;
  let missedWeek: WatchFacts["debt"]["missedWeek"] = null;
  if (cadence === "weekly") {
    // The same plan GET /avalanche/weekly returns (it lists payment days from today on).
    const plan = await loadWeeklyAvalanchePlan(householdId, ownerUserId);
    const w0 = plan?.weeks[0];
    if (w0) nextWeek = { date: w0.date, due: r2(w0.due), answered: w0.answered };
    const w1 = plan?.weeks[1];
    if (w1) afterWeek = { date: w1.date, due: r2(w1.due) };
    // The plan forgets a day once it passes, so the look remembers: the latest earlier look that listed the most
    // recent past payment day with a plan amount above $0, and the household's answer to that day now.
    let past = addDaysISO(todayISO, -1);
    for (let i = 0; i < 7 && new Date(`${past}T00:00:00Z`).getUTCDay() !== weekday; i++) past = addDaysISO(past, -1);
    // The amount is the one the plan showed ON that day: the FIRST look made on the payment day (household zone), else
    // the last look before it that listed the day. The same look's next-payment figure is the base the roll-in is judged from.
    const priors = await db
      .select({
        ranAt: watchRunsTable.ranAt,
        due: sql<string>`${watchRunsTable.detail}->'debtWeek'->>'due'`,
        afterDate: sql<string | null>`${watchRunsTable.detail}->'debtWeekAfter'->>'date'`,
        afterDue: sql<string | null>`${watchRunsTable.detail}->'debtWeekAfter'->>'due'`,
      })
      .from(watchRunsTable)
      .where(
        and(
          eq(watchRunsTable.householdId, householdId),
          sql`${watchRunsTable.detail}->'debtWeek'->>'date' = ${past}`,
        ),
      )
      .orderBy(desc(watchRunsTable.ranAt))
      .limit(120);
    const looks: PlanLook[] = priors.map((p) => ({
      ranAt: p.ranAt,
      due: Number(p.due),
      after: p.afterDate && p.afterDue !== null && Number.isFinite(Number(p.afterDue)) ? { date: p.afterDate, due: Number(p.afterDue) } : null,
    }));
    const quotedFrom = quotedLook(looks, past, (at) => householdTodayISO(at));
    const due = quotedFrom?.due ?? 0;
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
      // The plan forgot the day and may have rolled what it did not pay into its next payment: closed when that next
      // payment grew, since the payment-day look, by at least the missed amount (rolledIntoNext says the rest).
      if (!live && !settled && !rolledIntoNext({ date: past, due: r2(due) }, nextWeek, quotedFrom?.after ?? null)) missedWeek = { date: past, due: r2(due) };
    }
  }

  // ── card readings: two balances the bank itself sent (one now, one about a week ago), never a carried-forward row ──
  const netted = await withPendingPayments(householdId, debtRowsRaw);
  const cardDebts = netted.filter((d) => (d.status ?? "active") === "active" && isCardDebt({ type: d.type, name: d.name }));
  const debtName = await loadDebtNamer(householdId, ownerUserId);
  const labelName = await loadLabelNamer(householdId, ownerUserId);
  // A bank-fed card is a card the pages read the bank's figure for (`loadLinkedCards`: linked and read by the liabilities
  // feed, whatever its balance source says). Each look notes its balance with the time the bank's own figure was fetched
  // (`liabilityLastFetchedAt`), NOT the debt row's `last_balance_update`, which a logged payment and a failed fetch also
  // write. A reading counts only when that fetch is from the day of the look or the day before (`isBankReading`). The pair
  // is the newest such reading and one made 6 to 8 days before it (`weekPair`).
  const linked = await loadLinkedCards(householdId, cardDebts);
  const bankCards = cardDebts.filter((d) => linked.has(d.id));
  const lookAt = args.now ?? new Date();
  const readings: WatchFacts["snapshots"]["readings"] = bankCards.map((d) => ({
    debtId: d.id,
    balance: r2(linked.get(d.id)!.bank), // the RAW bank figure: unposted logged payments move the pages' balance, never the bank's
    lastBalanceUpdate: linked.get(d.id)!.fetchedAt ? new Date(linked.get(d.id)!.fetchedAt!).toISOString() : null,
  }));
  const earlier = await db
    .select({ ranAt: watchRunsTable.ranAt, readings: sql<unknown>`${watchRunsTable.detail}->'cardReadings'` })
    .from(watchRunsTable)
    .where(
      and(
        eq(watchRunsTable.householdId, householdId),
        gte(watchRunsTable.ranAt, new Date(`${addDaysISO(todayISO, -READING_LOOKBACK_DAYS)}T00:00:00Z`)),
        sql`${watchRunsTable.detail}->'cardReadings' is not null`,
      ),
    )
    .orderBy(watchRunsTable.ranAt);
  const byDebt = new Map<string, BankReading[]>();
  const noteReading = (debtId: string, r: BankReading) => {
    const list = byDebt.get(debtId) ?? [];
    list.push(r);
    byDebt.set(debtId, list);
  };
  for (const run of earlier) {
    if (!Array.isArray(run.readings)) continue;
    for (const r of run.readings as Array<{ debtId?: string; balance?: number; lastBalanceUpdate?: string | null }>) {
      if (!r.debtId || typeof r.balance !== "number") continue;
      noteReading(r.debtId, { day: householdDayOf(run.ranAt), balance: r.balance, lastBalanceUpdate: r.lastBalanceUpdate ?? null, ranAt: new Date(run.ranAt).toISOString() });
    }
  }
  for (const r of readings) noteReading(r.debtId, { day: todayISO, balance: r.balance, lastBalanceUpdate: r.lastBalanceUpdate, ranAt: lookAt.toISOString() });
  const cards: WatchFacts["snapshots"]["cards"] = [];
  for (const d of bankCards) {
    const pair = weekPair(byDebt.get(d.id) ?? [], todayISO, (iso) => householdDayOf(iso));
    if (pair) cards.push({ debtId: d.id, name: debtName(d), today: r2(pair.today), weekAgo: r2(pair.weekAgo), days: pair.days });
  }
  const days = new Set([...byDebt.values()].flatMap((l) => l.map((r) => r.day))).size;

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
    lateItems: late.map((l) => ({ key: l.key, itemId: l.itemId, label: labelName(l.label), dueDate: l.dueDate, planned: l.planned, fate: l.fate, eventKind: l.eventKind })),
    charges,
    avalanche: avalLine ? { mtd: r2(num(avalLine.actualAmount)), planMonthly: r2(num(avalLine.plannedAmount)) } : null,
    // ⭐ The Debt page's own population (`inPayoffPopulation`: active debts), the same one the Brain's "N debts, $X owed" sums,
    // so the Record's headline, today's Debt column, the Brain and the Debt page read one figure.
    debtTotal: netted.length > 0 ? netted.filter(inPayoffPopulation).reduce((t, d) => t + Math.round(effectiveDebtBalance(d) * 100), 0) / 100 : null,
    debtIds: netted.filter(inPayoffPopulation).map((d) => d.id).sort(),
    debtOwing: netted.filter(inPayoffPopulation).filter((d) => effectiveDebtBalance(d) > 0.004).map((d) => d.id).sort(),
    // Every payoff archives the debt in the same write that zeroes it, so a payoff is never seen active at $0: note the
    // archived debts with nothing left, so the record can tell a payoff (a real drop) from a debt that left still owing.
    debtPaidOff: netted.filter((d) => (d.status ?? "active") !== "active" && num(d.balance) <= 0.004).map((d) => d.id).sort(),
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
    debt: { weekly: cadence === "weekly", nextWeek, afterWeek, missedWeek },
    snapshots: { days, cards, readings, hasBankCards: bankCards.length > 0 },
  };
}

export { shortHash };
