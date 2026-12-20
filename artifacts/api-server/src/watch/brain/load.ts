import { PLANNED_ITEM_FRACTION_PERCENT } from "../../monitor/detectors/repeatUnplanned";
import { loadDebtNamer } from "../../lib/debtNames";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import {
  agentFindingsTable,
  db,
  debtProgressSnapshotsTable,
  debtsTable,
  forecastResolutionsTable,
  householdMembersTable,
  householdMetricsDailyTable,
  transactionsTable,
} from "@workspace/db";
import { addDaysISO, effectiveDebtBalance, inPayoffPopulation, monthBounds, payoffPct, weekBounds, type DailyMetrics } from "@workspace/avalanche-core";
import { buildBillsSummary } from "../../lib/billsSummary";
import { buildSpendingFacts, TRACKING_START } from "../../lib/spendingFacts";
import { computeCashSignalDetailed } from "../../lib/cashSignal";
import { computeDebtPlan } from "../../lib/debtPlan";
import { loadDebtFreePlan } from "../../lib/planDebtFree";
import { withPendingPayments } from "../../lib/debtPending";
import { resolveAvalancheTargetDebt } from "../../lib/avalancheSim";
import { loadWeeklySplit } from "../../lib/weeklySplitStore";
import { spineSavingsOf } from "../../lib/savingsLedger";
import { merchantSignature } from "../../lib/merchantNameExtract";
import { AVALANCHE_PAYMENT_NAME } from "../../lib/avalanchePaymentCategory";
import { POSITION_HORIZON_DAYS } from "../../lib/moneyPosition";
import { buildBudgetMonthView } from "../../routes/budget";
import { logger } from "../../lib/logger";
import { toCents } from "./format";
import type { BrainData, WeekSpend } from "./types";

// (Watch W6) ONE READ of everything the learner derives from. Read-only and free: no Plaid call, no model call, no
// write. Every figure is taken from the function the owning page's endpoint calls:
//
//   income, bills, subscriptions   buildBillsSummary          (GET /bills/summary)
//   weekly budget and its lines    loadWeeklySplit            (the Budget page's weekly split)
//   weekly / daily / store / month buildSpendingFacts         (the spine's weeks, Reports spending: one spend rule)
//   debt balances, % paid          withPendingPayments + effectiveDebtBalance + payoffPct (GET /debts, the spine)
//   the debt the plan pays now     resolveAvalancheTargetDebt (the Avalanche page)
//   debt-free month, interest      loadDebtFreePlan           (the Debt page's own plan: weekly when the extra is weekly)
//   the extra a month              computeDebtPlan            (GET /debt-plan)
//   this month's plan payment      buildBudgetMonthView       (GET /budget/months/:m, the Avalanche payment line)
//   cushion, cash                  computeCashSignalDetailed  (the spine's 90-day signal)
//   savings                        spineSavingsOf             (the spine's `savings`)
//   low point of the month         household_metrics_daily    (the daily record the Watch writes)
//   new charges on a card          debt_progress_snapshots    (one bounded SUM, the debt snapshots' own new_charges)
//   repeat charges on no plan      agent_findings repeat_unplanned (the Watch's own finding)
//
// A piece that cannot be read comes back null and its facts are absent; the failure is logged WITHOUT any fact text.

const FULL_WEEKS = 8;
const STORE_DAYS = 90;
const LOW_LOOKBACK_DAYS = 100;
const CARD_DAYS = 30;
const DEPOSIT_LOOKBACK_DAYS = 200;
const DEPOSITS_PER_ITEM = 12;

export interface LoadOptions {
  /** First names for the given Clerk user ids, or null when they cannot be read. Tests hand this in. */
  readNames?: (userIds: string[]) => Promise<string[] | null>;
}

/** The household's first names from Clerk's `user.firstName`: the app's one source for a person's name. */
export async function readClerkFirstNames(userIds: string[]): Promise<string[] | null> {
  if (!process.env.CLERK_SECRET_KEY) return null;
  try {
    const res = await clerkClient.users.getUserList({ userId: userIds, limit: 200 });
    const list = Array.isArray(res) ? res : (res as { data: typeof res.data }).data;
    const byId = new Map(list.map((u) => [u.id, (u.firstName ?? "").trim()]));
    const names = userIds.map((id) => byId.get(id) ?? "");
    return names.every((n) => n !== "") ? names : null;
  } catch {
    return null;
  }
}

/** First names (Clerk `user.firstName`) by user id, for the ids Clerk can name. Empty when it cannot be read. */
export async function readClerkFirstNameMap(userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!process.env.CLERK_SECRET_KEY || userIds.length === 0) return out;
  try {
    const res = await clerkClient.users.getUserList({ userId: userIds, limit: 200 });
    const list = Array.isArray(res) ? res : (res as { data: typeof res.data }).data;
    for (const u of list) if ((u.firstName ?? "").trim() !== "") out.set(u.id, (u.firstName ?? "").trim());
  } catch {
    // the page then says "a member"
  }
  return out;
}

async function guarded<T>(failed: string[], what: string, householdId: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    failed.push(what);
    logger.warn({ err, householdId, piece: what }, "brain: could not read one piece; its facts are absent");
    return null;
  }
}

async function loadMembers(householdId: string, ownerUserId: string, opts: LoadOptions): Promise<BrainData["members"]> {
  const rows = await db.select({ userId: householdMembersTable.userId }).from(householdMembersTable).where(eq(householdMembersTable.householdId, householdId));
  const ids = [...new Set([ownerUserId, ...rows.map((r) => r.userId)])];
  const names = await (opts.readNames ?? readClerkFirstNames)(ids).catch(() => null);
  return { count: ids.length, firstNames: names };
}

async function loadWeeks(householdId: string, todayISO: string, firstDay: string | null): Promise<WeekSpend[]> {
  const thisWeek = weekBounds(todayISO);
  const starts = Array.from({ length: FULL_WEEKS }, (_, i) => addDaysISO(thisWeek.start, -7 * (i + 1)));
  const facts = await Promise.all(starts.map((s) => buildSpendingFacts(householdId, s, addDaysISO(s, 6))));
  return starts
    .map((start, i): WeekSpend => {
      const f = facts[i]!;
      const byCategory: Record<string, number> = {};
      for (const c of f.byCategory) byCategory[c.categoryId] = toCents(c.total);
      const dow = new Array<number>(7).fill(0);
      for (const x of f.dayOfWeek) dow[x.dow] = toCents(x.total);
      return {
        start,
        end: addDaysISO(start, 6),
        // A week that began before the household's first row is a part-week: not a week of history.
        present: firstDay !== null && start >= TRACKING_START && start >= firstDay && f.householdSpend.transactionCount > 0,
        totalCents: toCents(f.householdSpend.total),
        charges: f.householdSpend.transactionCount,
        byCategory,
        dow,
      };
    })
    .reverse();
}

/** What a plan already covers (stage 1's covered-rows rule): the ledger's matched rows, an active plan item named like the store, or a charge in a plan item's category near its size. */
export function coveredBy(
  cash: Awaited<ReturnType<typeof computeCashSignalDetailed>> | null,
  billsSummary: Awaited<ReturnType<typeof buildBillsSummary>> | null,
): { txnIds: Set<string>; signatures: Set<string>; items: Array<{ categoryId: string; amount: number }> } {
  const txnIds = new Set<string>();
  if (cash) {
    for (const m of cash.ledger.matches) txnIds.add(m.txnId);
    for (const o of cash.ledger.planOccurrences) if ((o.fate === "matched" || o.fate === "paid_on_evidence") && o.txnId) txnIds.add(o.txnId);
  }
  const active = [...(billsSummary?.bills ?? []), ...(billsSummary?.income ?? [])].filter((r) => r.item.active === "true");
  const signatures = new Set(active.map((r) => merchantSignature(r.item.name)).filter((x) => x !== ""));
  const items = active.filter((r) => r.item.categoryId && Math.abs(Number(r.item.amount)) > 0).map((r) => ({ categoryId: r.item.categoryId as string, amount: Math.abs(Number(r.item.amount)) }));
  return { txnIds, signatures, items };
}

/**
 * The store list's rows: the pages' own merchant totals (`byMerchant`) less every row a plan covers (a bill is not a
 * store; debt payments, transfers and Ignore never reach the pages' totals at all), biggest first.
 */
export function storeRows(facts: Awaited<ReturnType<typeof buildSpendingFacts>>, covered: ReturnType<typeof coveredBy>): NonNullable<BrainData["stores"]>["rows"] {
  const by = new Map<string, { name: string; cents: number; visits: number }>();
  for (const m of facts.byMerchant) by.set(merchantSignature(m.name), { name: m.name, cents: toCents(m.total), visits: m.count });
  for (const r of facts.spendRows) {
    if (!(r.spend > 0) || !r.categoryId) continue; // the pages' merchant totals count categorized rows only
    const sig = merchantSignature(r.description);
    const cur = by.get(sig);
    if (!cur) continue;
    const c = toCents(r.spend);
    const isCovered =
      covered.txnIds.has(r.id) ||
      covered.signatures.has(sig) ||
      covered.items.some((i) => i.categoryId === r.categoryId && Math.abs(c - toCents(i.amount)) * 100 <= toCents(i.amount) * PLANNED_ITEM_FRACTION_PERCENT);
    if (!isCovered) continue;
    cur.cents -= c;
    cur.visits -= 1;
  }
  return [...by]
    .filter(([, v]) => v.visits > 0 && v.cents > 0)
    .map(([signature, v]) => ({ name: v.name, signature, cents: v.cents, visits: v.visits }))
    .sort((a, b) => b.cents - a.cents || a.signature.localeCompare(b.signature));
}

export async function loadBrainData(householdId: string, ownerUserId: string, todayISO: string, opts: LoadOptions = {}): Promise<BrainData> {
  const month = monthBounds(todayISO);
  const monthsFrom = monthBounds(addDaysISO(month.start, -85)).start; // the first of the month three back
  const monthsTo = addDaysISO(month.start, -1);
  const failed: string[] = [];

  // The first day the household has any posted row: one bounded aggregate. Nothing before it counts as history.
  const firstDay = await guarded(failed, "firstDay", householdId, async () => {
    const [r] = await db
      .select({ d: sql<string | null>`min(${transactionsTable.occurredOn})` })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), eq(transactionsTable.pending, false)));
    return r?.d ?? null;
  });
  const [members, billsSummary, split, weeks, storeFacts, monthFacts, cash] = await Promise.all([
    guarded(failed, "members", householdId, () => loadMembers(householdId, ownerUserId, opts)),
    guarded(failed, "bills", householdId, () => buildBillsSummary(householdId, ownerUserId)),
    guarded(failed, "weekly", householdId, () => loadWeeklySplit(householdId, ownerUserId)),
    guarded(failed, "weeks", householdId, () => loadWeeks(householdId, todayISO, firstDay)),
    guarded(failed, "stores", householdId, () => buildSpendingFacts(householdId, addDaysISO(todayISO, -(STORE_DAYS - 1)), todayISO)),
    guarded(failed, "months", householdId, () => buildSpendingFacts(householdId, monthsFrom, monthsTo)),
    guarded(failed, "cash", householdId, () => computeCashSignalDetailed(householdId, ownerUserId, { horizonDays: POSITION_HORIZON_DAYS })),
  ]);

  // ── income and bills (the Bills page's own rows) ─────────────────────────
  let income: BrainData["income"] = null;
  let bills: BrainData["bills"] = null;
  if (billsSummary) {
    const activeIncome = billsSummary.income.filter((r) => r.item.active === "true");
    const ids = activeIncome.map((r) => r.item.id);
    const deposits = new Map<string, Array<{ date: string; cents: number }>>();
    if (ids.length > 0) {
      const rows = await guarded(failed, "deposits", householdId, () =>
        db
          .select({ itemId: forecastResolutionsTable.recurringItemId, date: transactionsTable.occurredOn, amount: transactionsTable.amount })
          .from(forecastResolutionsTable)
          .innerJoin(transactionsTable, eq(transactionsTable.id, forecastResolutionsTable.matchedTxnId))
          .where(
            and(
              eq(forecastResolutionsTable.householdId, householdId),
              eq(forecastResolutionsTable.status, "matched"),
              inArray(forecastResolutionsTable.recurringItemId, ids),
              eq(transactionsTable.householdId, householdId),
              gte(transactionsTable.occurredOn, addDaysISO(todayISO, -DEPOSIT_LOOKBACK_DAYS)),
              lte(transactionsTable.occurredOn, todayISO),
            ),
          )
          .orderBy(desc(transactionsTable.occurredOn))
          .limit(ids.length * DEPOSITS_PER_ITEM * 2),
      );
      for (const r of rows ?? []) {
        if (!r.itemId) continue;
        const list = deposits.get(r.itemId) ?? [];
        if (list.length < DEPOSITS_PER_ITEM) list.push({ date: r.date, cents: Math.abs(toCents(r.amount)) });
        deposits.set(r.itemId, list);
      }
    }
    income = {
      monthlyCents: toCents(billsSummary.monthly.income),
      items: activeIncome.map((r) => ({
        id: r.item.id,
        name: r.item.name,
        frequency: r.item.frequency,
        plannedCents: toCents(r.item.amount),
        deposits: deposits.get(r.item.id) ?? [],
      })),
    };
    // The weekly everyday item is the weekly BUDGET (its own facts), not a bill: it is left out of the bill facts and
    // out of their total, so the total here is the Bills page's total less that one row.
    const weeklyId = split?.itemId ?? null;
    const counted = billsSummary.bills.filter((r) => r.item.active === "true" && r.item.id !== weeklyId && toCents(r.monthlyAmount) > 0);
    const excluded = billsSummary.bills.filter((r) => r.item.active === "true" && r.item.id === weeklyId).reduce((t, r) => t + toCents(r.monthlyAmount), 0);
    bills = {
      monthlyCents: toCents(billsSummary.monthly.bills) - excluded,
      rows: counted.map((r) => ({ id: r.item.id, name: r.item.name, kind: r.item.kind, monthlyCents: toCents(r.monthlyAmount), dayOfMonth: r.item.frequency === "monthly" ? r.item.dayOfMonth : null })),
    };
  }

  // ── debts ────────────────────────────────────────────────────────────────
  const debts = await guarded(failed, "debts", householdId, async (): Promise<BrainData["debts"]> => {
    const rows = await db.select().from(debtsTable).where(eq(debtsTable.householdId, householdId));
    const netted = await withPendingPayments(householdId, rows);
    // A card is named the way the pages name it ("Platinum ••4410"): one function, `debtDisplayName`.
    const debtName = await loadDebtNamer(householdId, ownerUserId);
    let totalCents = 0;
    for (const d of netted) if (inPayoffPopulation(d)) totalCents += toCents(effectiveDebtBalance(d));
    const target = resolveAvalancheTargetDebt(netted);
    let plan: NonNullable<BrainData["debts"]>["plan"] = null;
    if (cash) {
      const p = await guarded(failed, "debtPlan", householdId, () => computeDebtPlan(householdId, ownerUserId, cash.signal));
      const view = await guarded(failed, "avalancheLine", householdId, () => buildBudgetMonthView({ householdId, householdOwnerId: ownerUserId, userId: ownerUserId }, month.start));
      const line = ((view?.lines ?? []) as unknown as Array<{ categoryName?: string; plannedAmount?: string | number; actualAmount?: string | number }>).find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME);
      if (p) {
        // The month and the interest left are ONE run of the plan the Debt page shows (`loadDebtFreePlan`): the weekly plan's own
        // finish and total interest when the extra is weekly, else the monthly plan's.
        const dfp = await guarded(failed, "debtFreeMonth", householdId, () => loadDebtFreePlan(householdId, ownerUserId));
        plan = {
          monthlyExtraCents: toCents(p.extraMonthly),
          debtFreeMonth: dfp?.base.debtFreeMonth ?? null,
          interestLeftCents: dfp?.base.totalInterest == null ? null : toCents(dfp.base.totalInterest),
          planMonthlyCents: line ? toCents(line.plannedAmount) : null,
          paidMtdCents: line ? toCents(line.actualAmount) : null,
        };
      }
    }
    return {
      rows: netted.map((d) => ({ id: d.id, name: debtName(d), balanceCents: toCents(effectiveDebtBalance(d)), apr: Number(d.apr) || 0, active: (d.status ?? "active") === "active" })),
      totalCents,
      payoffPct: payoffPct(netted),
      target: target ? { id: target.id, name: debtName(target) } : null,
      plan,
    };
  });

  // ── cash: the cushion, and the usual low point from the daily record ────
  const cashPart = await guarded(failed, "cashLows", householdId, async (): Promise<BrainData["cash"]> => {
    const recs = await db
      .select({ asOf: householdMetricsDailyTable.asOf, metrics: householdMetricsDailyTable.metrics })
      .from(householdMetricsDailyTable)
      .where(and(eq(householdMetricsDailyTable.householdId, householdId), gte(householdMetricsDailyTable.asOf, addDaysISO(todayISO, -LOW_LOOKBACK_DAYS)), lte(householdMetricsDailyTable.asOf, todayISO)));
    const by = new Map<string, { low: number; day: number; days: number }>();
    for (const r of recs) {
      const bal = (r.metrics as Partial<DailyMetrics>)?.watch?.bankBalance;
      if (typeof bal !== "number" || !Number.isFinite(bal)) continue;
      const m = r.asOf.slice(0, 7);
      if (m === todayISO.slice(0, 7)) continue; // the month in progress has no low point yet
      const c = toCents(bal);
      const cur = by.get(m);
      const lower = cur === undefined || c < cur.low;
      by.set(m, { low: lower ? c : cur!.low, day: lower ? Number(r.asOf.slice(8, 10)) : cur!.day, days: (cur?.days ?? 0) + 1 });
    }
    return {
      cushionCents: cash ? toCents(cash.signal.cashBuffer) : null,
      lows: [...by].sort(([a], [b]) => a.localeCompare(b)).map(([m, v]) => ({ month: m, lowCents: v.low, dayOfMonth: v.day, days: v.days })),
    };
  });

  // ── savings (the spine's read) ───────────────────────────────────────────
  let savings: BrainData["savings"] = null;
  if (cash) {
    const s = spineSavingsOf(cash.ledger.savings, cash.signal);
    if (s) savings = { name: s.name, heldCents: toCents(s.held), perPaycheckCents: toCents(s.perPaycheck) };
  }

  // ── new charges per card, last 30 days: one bounded SUM per debt ─────────
  const cards = await guarded(failed, "cards", householdId, async (): Promise<BrainData["cards"]> => {
    const since = addDaysISO(todayISO, -(CARD_DAYS - 1));
    const rows = await db
      .select({
        debtId: debtProgressSnapshotsTable.debtId,
        name: debtsTable.name,
        type: debtsTable.type,
        plaidAccountId: debtsTable.plaidAccountId,
        status: debtsTable.status,
        charges: sql<string>`coalesce(sum(${debtProgressSnapshotsTable.newCharges}), 0)`,
        days: sql<number>`count(distinct ${debtProgressSnapshotsTable.asOf})::int`,
      })
      .from(debtProgressSnapshotsTable)
      .innerJoin(debtsTable, and(eq(debtsTable.id, debtProgressSnapshotsTable.debtId), eq(debtsTable.householdId, householdId)))
      .where(and(eq(debtProgressSnapshotsTable.householdId, householdId), gte(debtProgressSnapshotsTable.asOf, since), lte(debtProgressSnapshotsTable.asOf, todayISO)))
      .groupBy(debtProgressSnapshotsTable.debtId, debtsTable.name, debtsTable.type, debtsTable.plaidAccountId, debtsTable.status);
    const cardRows = rows.filter((r) => {
      const t = (r.type ?? "").toLowerCase();
      return (r.status ?? "active") === "active" && (t === "" || t.includes("credit") || t.includes("card"));
    });
    const cardName = await loadDebtNamer(householdId, ownerUserId);
    return { days: Math.max(0, ...cardRows.map((r) => r.days)), rows: cardRows.map((r) => ({ debtId: r.debtId, name: cardName(r), cents: toCents(r.charges) })) };
  });

  // ── repeat charges on no plan: the Watch's own findings ─────────────────
  const repeats = await guarded(failed, "repeats", householdId, async (): Promise<BrainData["repeats"]> => {
    const rows = await db
      .select({ payload: agentFindingsTable.payload, firstSeen: agentFindingsTable.firstSeen })
      .from(agentFindingsTable)
      .where(and(eq(agentFindingsTable.householdId, householdId), eq(agentFindingsTable.kind, "repeat_unplanned"), gte(agentFindingsTable.firstSeen, new Date(`${addDaysISO(todayISO, -120)}T00:00:00Z`))))
      .orderBy(desc(agentFindingsTable.firstSeen))
      .limit(50);
    const by = new Map<string, number>();
    for (const r of rows) {
      const f = ((r.payload as { facts?: { merchantHash?: unknown; amounts?: unknown } } | null)?.facts ?? {}) as { merchantHash?: unknown; amounts?: unknown };
      if (typeof f.merchantHash !== "string" || !Array.isArray(f.amounts) || by.has(f.merchantHash)) continue;
      const last = Number(f.amounts[f.amounts.length - 1]);
      if (Number.isFinite(last) && last > 0) by.set(f.merchantHash, toCents(last));
    }
    return { merchants: [...by].map(([hash, cents]) => ({ hash, cents })) };
  });

  return {
    householdId,
    todayISO,
    failed,
    members: members ?? { count: 0, firstNames: null },
    income,
    bills,
    weekly: split
      ? { amountCents: split.weeklyAmountCents, valid: split.valid, lines: split.lines.map((l) => ({ categoryId: l.categoryId, name: l.categoryName, cents: l.cents })) }
      : null,
    weeks: weeks ?? [],
    stores: storeFacts
      ? {
          // Days of history inside the window: the window's own days, less any before the first row.
          daysCovered: firstDay ? Math.max(0, Math.min(storeFacts.range.daysCovered, Math.round((Date.parse(`${todayISO}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / 86_400_000) + 1)) : 0,
          rows: storeRows(storeFacts, coveredBy(cash, billsSummary)),
        }
      : null,
    repeats,
    debts,
    cash: cashPart,
    savings,
    cards,
    months: monthFacts
      ? monthFacts.monthlyTrends.filter((m) => firstDay !== null && `${m.month}-01` >= TRACKING_START && `${m.month}-01` >= firstDay && m.month < month.start.slice(0, 7)).map((m) => ({ month: m.month, totalCents: toCents(m.total) }))
      : [],
  };
}
