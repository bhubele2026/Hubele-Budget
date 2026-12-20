import { managedLinePlanFor, syncManagedLinesToSetting } from "../lib/avalancheLinePlan";
import { Router, type IRouter } from "express";
import { and, eq, notInArray, sql } from "drizzle-orm";
import {
  db,
  avalancheSettingsTable,
  forecastSettingsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  transactionsTable,
} from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import { monthEndExclusive } from "../lib/monthBounds";
import { addDaysISO, householdTodayISO, monthBounds } from "../lib/householdClock";
import { expiredHoldsRuleOn, findSupersededPendingForRange } from "../lib/supersededPending";
import { loadPaymentTwins } from "../lib/paymentTwins";
import { AVALANCHE_PAYMENT_GROUP, AVALANCHE_PAYMENT_LEGACY_NAME, AVALANCHE_PAYMENT_NAME } from "../lib/avalanchePaymentCategory";
import { PayAvalancheWeekBody, UpdateAvalancheSettingsBody } from "@workspace/api-zod";
import { cadenceOf, loadWeeklyAvalanchePlan } from "../lib/avalancheWeeklyPlan";
import { withPlanDisplayNames, withTargetDisplayNames } from "../lib/debtNames";
import { payoffDayByDebt, weeklyShare } from "../lib/avalancheWeekly";
import {
  WeekPayRefusal,
  lastAvalanchePayment,
  payAvalancheWeek,
  undoAvalancheWeekPay,
} from "../lib/avalancheWeekPay";

const router: IRouter = Router();

const DEFAULTS = {
  extraSource: "manual" as const,
  extraBudgetCategoryId: null as string | null,
  manualExtra: "0",
  budgetMode: "budgeted" as const,
};

// System-managed budget category that mirrors the slider amount on the
// Avalanche page. Editing the planned amount on the budget reflects back
// into avalancheSettings.manualExtra.
// (F1 item 7) The names live in `lib/avalanchePaymentCategory.ts`, beside the lookup the weekly payment uses.
export { AVALANCHE_PAYMENT_NAME, AVALANCHE_PAYMENT_GROUP };

// Ensures a single "Avalanche payment" expense category exists for the
// household in the Avalanche group, renames any legacy "Avalanche extra"
// row to it, and upserts that month's budget_lines row with planned =
// manualExtra. Idempotent and safe to call from any GET/PUT path.
//
// (#623) avalancheSettings is a singleton-per-household keyed on the
// owner's userId; budget_categories / budget_lines / budget_months are
// multi-row, scoped by household_id. Pass both so we can read the
// singleton AND filter the multi-row tables correctly. The actor user
// id is preserved on inserts for audit (`userId: ownerUserId`).
export async function syncAvalanchePaymentCategory(
  householdId: string,
  ownerUserId: string,
  monthStart: string,
): Promise<{ categoryId: string }> {
  const settings = await ensureSettings(householdId, ownerUserId);
  const manualExtra = settings.manualExtra ?? "0";

  // 1. Rename legacy "Avalanche extra" → "Avalanche payment" if present and
  //    the new name doesn't already exist (otherwise we'll merge below).
  const [legacy] = await db
    .select()
    .from(budgetCategoriesTable)
    .where(
      and(
        eq(budgetCategoriesTable.householdId, householdId),
        eq(budgetCategoriesTable.name, AVALANCHE_PAYMENT_LEGACY_NAME),
      ),
    );
  const [existing] = await db
    .select()
    .from(budgetCategoriesTable)
    .where(
      and(
        eq(budgetCategoriesTable.householdId, householdId),
        eq(budgetCategoriesTable.name, AVALANCHE_PAYMENT_NAME),
      ),
    );

  let catId: string;
  if (legacy && !existing) {
    const [renamed] = await db
      .update(budgetCategoriesTable)
      .set({
        name: AVALANCHE_PAYMENT_NAME,
        groupName: AVALANCHE_PAYMENT_GROUP,
        kind: "expense",
        sourceKind: "manual",
      })
      .where(eq(budgetCategoriesTable.id, legacy.id))
      .returning();
    catId = renamed!.id;
  } else if (existing) {
    catId = existing.id;
    if (legacy) {
      // Both rows exist (rare). Move budget_lines from legacy to the canonical
      // row, then drop the legacy row.
      const legacyLines = await db
        .select()
        .from(budgetLinesTable)
        .where(
          and(
            eq(budgetLinesTable.householdId, householdId),
            eq(budgetLinesTable.categoryId, legacy.id),
          ),
        );
      for (const ll of legacyLines) {
        await db
          .insert(budgetLinesTable)
          .values({
            userId: ownerUserId,
            householdId,
            monthStart: ll.monthStart,
            categoryId: catId,
            plannedAmount: ll.plannedAmount,
            note: ll.note,
          })
          .onConflictDoNothing({
            target: [
              budgetLinesTable.userId,
              budgetLinesTable.monthStart,
              budgetLinesTable.categoryId,
            ],
          });
      }
      await db
        .delete(budgetCategoriesTable)
        .where(eq(budgetCategoriesTable.id, legacy.id));
    }
    if (
      existing.groupName !== AVALANCHE_PAYMENT_GROUP ||
      existing.kind !== "expense" ||
      existing.sourceKind !== "manual"
    ) {
      await db
        .update(budgetCategoriesTable)
        .set({
          groupName: AVALANCHE_PAYMENT_GROUP,
          kind: "expense",
          sourceKind: "manual",
        })
        .where(eq(budgetCategoriesTable.id, catId));
    }
  } else {
    const [created] = await db
      .insert(budgetCategoriesTable)
      .values({
        userId: ownerUserId,
        householdId,
        name: AVALANCHE_PAYMENT_NAME,
        kind: "expense",
        groupName: AVALANCHE_PAYMENT_GROUP,
        sourceKind: "manual",
        sortOrder: 800,
      })
      .onConflictDoUpdate({
        target: [budgetCategoriesTable.userId, budgetCategoriesTable.name],
        set: {
          groupName: AVALANCHE_PAYMENT_GROUP,
          kind: "expense",
          sourceKind: "manual",
        },
      })
      .returning();
    catId = created!.id;
  }

  // 2. Ensure the budget month exists, then upsert the line for this month.
  await db
    .insert(budgetMonthsTable)
    .values({ userId: ownerUserId, householdId, monthStart })
    .onConflictDoNothing();
  await db
    .insert(budgetLinesTable)
    .values({
      userId: ownerUserId,
      householdId,
      monthStart,
      categoryId: catId,
      plannedAmount: manualExtra,
      note: "Managed by Avalanche planner",
    })
    .onConflictDoUpdate({
      target: [
        budgetLinesTable.userId,
        budgetLinesTable.monthStart,
        budgetLinesTable.categoryId,
      ],
      set: { plannedAmount: manualExtra, note: "Managed by Avalanche planner" },
    });

  return { categoryId: catId };
}

// Returns whether the given budget category is the system-managed
// "Avalanche payment" line for this household.
export async function isAvalanchePaymentCategory(
  householdId: string,
  categoryId: string,
): Promise<boolean> {
  const [row] = await db
    .select()
    .from(budgetCategoriesTable)
    .where(
      and(
        eq(budgetCategoriesTable.id, categoryId),
        eq(budgetCategoriesTable.householdId, householdId),
        eq(budgetCategoriesTable.name, AVALANCHE_PAYMENT_NAME),
      ),
    );
  return !!row;
}

// (#623) Singleton-per-household: filter by the owner's userId (the PK)
// so every member of the household reads the same row. On insert we
// also stamp household_id so future household-keyed lookups work.
async function ensureSettings(householdId: string, ownerUserId: string) {
  const [row] = await db
    .select()
    .from(avalancheSettingsTable)
    .where(eq(avalancheSettingsTable.userId, ownerUserId));
  if (row) return row;
  // Upsert (not bare insert) — multiple in-flight requests for the same
  // fresh user can race past the SELECT and both attempt the INSERT,
  // colliding on the user_id PK. ON CONFLICT keeps the existing row and
  // returns it so both callers succeed.
  const [created] = await db
    .insert(avalancheSettingsTable)
    .values({ userId: ownerUserId, householdId, ...DEFAULTS })
    .onConflictDoUpdate({
      target: avalancheSettingsTable.userId,
      set: { updatedAt: new Date() },
    })
    .returning();
  return created;
}

function present(row: typeof avalancheSettingsTable.$inferSelect) {
  return {
    extraSource: row.extraSource,
    extraBudgetCategoryId: row.extraBudgetCategoryId,
    manualExtra: row.manualExtra,
    budgetMode: row.budgetMode,
    // (AVAL-W) Read safely: anything unknown reads as monthly / Friday.
    extraCadence: cadenceOf(row).cadence,
    extraWeekday: cadenceOf(row).weekday,
  };
}

/** First day of the household's current month (America/Chicago). */
function currentMonthStart(): string {
  return monthBounds(householdTodayISO()).start;
}

function monthEndStr(monthStart: string): string {
  return monthEndExclusive(monthStart);
}

/**
 * ⭐ (F6 round 4, finding 1) The "actual" sums below leave out expired holds —
 * pending more than 7 days after their date, never replaced, and their
 * reversals — as every other actual does (`findSupersededPendingForRange`).
 * A SQL condition; none with the rule off (`EXPIRED_HOLDS_RULE=off`) or when the
 * month has none. `monthEnd` is exclusive.
 */
async function expiredHoldsWhere(householdId: string, monthStart: string, monthEnd: string) {
  // ⭐ (F1 item 3) A hand-recorded payment and the bank's row for it are one payment: the bank twin counts in no actual.
  const { skipIds } = await loadPaymentTwins(householdId, monthStart, addDaysISO(monthEnd, -1));
  const left = new Set(skipIds);
  if (expiredHoldsRuleOn()) {
    const { expiredIds } = await findSupersededPendingForRange(householdId, monthStart, addDaysISO(monthEnd, -1));
    for (const id of expiredIds) left.add(id);
  }
  return left.size > 0 ? notInArray(transactionsTable.id, [...left]) : undefined;
}

export async function resolveExtraForUser(
  householdId: string,
  ownerUserId: string,
) {
  const settings = await ensureSettings(householdId, ownerUserId);
  const monthStart = currentMonthStart();
  const monthEnd = monthEndStr(monthStart);
  const source = settings.extraSource ?? "manual";
  const mode = settings.budgetMode ?? "budgeted";

  // Headroom is computed for every source so the UI can always show the
  // "Room left in budget / Over budget by" indicator next to the slider.
  const headroom = await computeBudgetHeadroom(householdId, ownerUserId, monthStart);

  if (source === "manual") {
    return {
      source: "manual" as const,
      amount: settings.manualExtra ?? "0",
      monthStart,
      availableMoney: headroom.availableMoney,
      plannedAvalanchePayment: headroom.plannedAvalanchePayment,
      plannedIncome: headroom.plannedIncome,
      plannedExpenses: headroom.plannedExpenses,
    };
  }

  if (source === "budget_line") {
    const catId = settings.extraBudgetCategoryId;
    if (!catId) {
      return {
        source,
        amount: "0",
        monthStart,
        mode,
        breakdown: { categoryId: null, categoryName: null, planned: "0", actual: "0" },
      };
    }
    const [cat] = await db
      .select()
      .from(budgetCategoriesTable)
      .where(
        and(
          eq(budgetCategoriesTable.id, catId),
          eq(budgetCategoriesTable.householdId, householdId),
        ),
      );
    const [line] = await db
      .select()
      .from(budgetLinesTable)
      .where(
        and(
          eq(budgetLinesTable.householdId, householdId),
          eq(budgetLinesTable.monthStart, monthStart),
          eq(budgetLinesTable.categoryId, catId),
        ),
      );

    const isIncome = cat?.kind === "income";
    // (F6 round 4) An expired hold counts in no actual.
    const notExpired = await expiredHoldsWhere(householdId, monthStart, monthEnd);
    // For income categories, "actual" = sum of positive amounts (incoming money).
    // For expense categories, "actual" = sum of |amount| where amount < 0 (spend).
    const [actualRow] = await db
      .select({
        total: isIncome
          ? sql<string>`coalesce(sum(case when ${transactionsTable.amount} > 0 then ${transactionsTable.amount} else 0 end)::text, '0')`
          : sql<string>`coalesce(sum(case when ${transactionsTable.amount} < 0 then -${transactionsTable.amount} else 0 end)::text, '0')`,
      })
      .from(transactionsTable)
      .where(
        and(
          eq(transactionsTable.householdId, householdId),
          eq(transactionsTable.categoryId, catId),
          sql`${transactionsTable.occurredOn} >= ${monthStart}`,
          sql`${transactionsTable.occurredOn} < ${monthEnd}`,
          // (#632 follow-up) External card payments — payments to a card
          // that is NOT in the household's avalanche (e.g. a spouse's
          // external card) — are excluded from avalanche actuals so
          // they never inflate the "extra" available for debt payoff.
          eq(transactionsTable.isExternalCardPayment, false),
          notExpired,
        ),
      );

    // The managed line itself, chosen as the extra's line, reads the setting (as the month view does).
    const managedPlan = cat?.name === AVALANCHE_PAYMENT_NAME ? await managedLinePlanFor(ownerUserId, monthStart) : null;
    const planned = managedPlan ?? line?.plannedAmount ?? "0";
    const actual = actualRow?.total ?? "0";
    const amount = mode === "actual" ? actual : planned;

    return {
      source,
      amount,
      monthStart,
      mode,
      breakdown: {
        categoryId: catId,
        categoryName: cat?.name ?? null,
        planned,
        actual,
      },
    };
  }

  // budget_net
  let income = 0;
  let expenses = 0;
  let plannedIncome = 0;
  let plannedExpenses = 0;

  // Always compute planned for breakdown clarity.
  const plannedRows = await db
    .select({
      kind: budgetCategoriesTable.kind,
      name: budgetCategoriesTable.name,
      total: sql<string>`coalesce(sum(${budgetLinesTable.plannedAmount})::text, '0')`,
    })
    .from(budgetLinesTable)
    .innerJoin(
      budgetCategoriesTable,
      eq(budgetLinesTable.categoryId, budgetCategoriesTable.id),
    )
    .where(
      and(
        eq(budgetLinesTable.householdId, householdId),
        eq(budgetLinesTable.monthStart, monthStart),
      ),
    )
    .groupBy(budgetCategoriesTable.kind, budgetCategoriesTable.name);
  // The managed Avalanche payment line is the setting from the current month on, before the totals.
  const managedPlan = await managedLinePlanFor(ownerUserId, monthStart);
  if (managedPlan !== null) {
    const managed = plannedRows.filter((r) => r.name === AVALANCHE_PAYMENT_NAME);
    if (managed.length > 0) for (const r of managed) r.total = managedPlan;
    else plannedRows.push({ kind: "expense", name: AVALANCHE_PAYMENT_NAME, total: managedPlan });
  }
  for (const r of plannedRows) {
    const v = Number(r.total);
    if (r.kind === "income") plannedIncome += v;
    else plannedExpenses += v;
  }

  if (mode === "actual") {
    // Group categorized transactions by their budget category kind so that
    // "actual" mirrors the planned-mode categorization basis. Uncategorized
    // transactions are intentionally excluded (they do not belong to any
    // budget category and so should not move the avalanche extra).
    // (F6 round 4) An expired hold counts in no actual.
    const notExpired = await expiredHoldsWhere(householdId, monthStart, monthEnd);
    const actualRows = await db
      .select({
        kind: budgetCategoriesTable.kind,
        income: sql<string>`coalesce(sum(case when ${transactionsTable.amount} > 0 then ${transactionsTable.amount} else 0 end)::text, '0')`,
        expenses: sql<string>`coalesce(sum(case when ${transactionsTable.amount} < 0 then -${transactionsTable.amount} else 0 end)::text, '0')`,
      })
      .from(transactionsTable)
      .innerJoin(
        budgetCategoriesTable,
        and(
          eq(transactionsTable.categoryId, budgetCategoriesTable.id),
          eq(budgetCategoriesTable.householdId, householdId),
        ),
      )
      .where(
        and(
          eq(transactionsTable.householdId, householdId),
          sql`${transactionsTable.occurredOn} >= ${monthStart}`,
          sql`${transactionsTable.occurredOn} < ${monthEnd}`,
          // (#632 follow-up) See per-category actual query above.
          eq(transactionsTable.isExternalCardPayment, false),
          notExpired,
        ),
      )
      .groupBy(budgetCategoriesTable.kind);
    for (const r of actualRows) {
      // Income categories contribute incoming money (positive amounts).
      // Expense categories contribute outgoing money (|negative amounts|).
      if (r.kind === "income") income += Number(r.income);
      else expenses += Number(r.expenses);
    }
  } else {
    income = plannedIncome;
    expenses = plannedExpenses;
  }

  const net = Math.max(0, income - expenses);
  return {
    source: "budget_net" as const,
    amount: net.toFixed(2),
    monthStart,
    mode,
    availableMoney: headroom.availableMoney,
    plannedAvalanchePayment: headroom.plannedAvalanchePayment,
    plannedIncome: headroom.plannedIncome,
    plannedExpenses: headroom.plannedExpenses,
    breakdown: {
      income: income.toFixed(2),
      expenses: expenses.toFixed(2),
      plannedIncome: plannedIncome.toFixed(2),
      plannedExpenses: plannedExpenses.toFixed(2),
    },
  };
}

// "Headroom" available for the avalanche payment line for the given month.
// availableMoney = plannedIncome − (plannedExpenses − plannedAvalanchePayment).
// We exclude the avalanche payment itself from the expense side so the slider
// represents "everything else is already accounted for, here's how much room
// you have to throw at debt" rather than fighting itself.
async function computeBudgetHeadroom(householdId: string, ownerUserId: string, monthStart: string) {
  const rows = await db
    .select({
      kind: budgetCategoriesTable.kind,
      name: budgetCategoriesTable.name,
      planned: sql<string>`coalesce(sum(${budgetLinesTable.plannedAmount})::text, '0')`,
    })
    .from(budgetLinesTable)
    .innerJoin(
      budgetCategoriesTable,
      eq(budgetLinesTable.categoryId, budgetCategoriesTable.id),
    )
    .where(
      and(
        eq(budgetLinesTable.householdId, householdId),
        eq(budgetLinesTable.monthStart, monthStart),
      ),
    )
    .groupBy(budgetCategoriesTable.kind, budgetCategoriesTable.name);
  // The managed line is the setting from the current month on, before any total.
  const managedPlan = await managedLinePlanFor(ownerUserId, monthStart);
  if (managedPlan !== null) {
    const managed = rows.filter((r) => r.name === AVALANCHE_PAYMENT_NAME);
    if (managed.length > 0) for (const r of managed) r.planned = managedPlan;
    else rows.push({ kind: "expense", name: AVALANCHE_PAYMENT_NAME, planned: managedPlan });
  }

  let plannedIncome = 0;
  let plannedExpenses = 0;
  let plannedAvalanchePayment = 0;
  for (const r of rows) {
    const v = Number(r.planned) || 0;
    if (r.kind === "income") plannedIncome += v;
    else plannedExpenses += v;
    if (r.name === AVALANCHE_PAYMENT_NAME) plannedAvalanchePayment = v;
  }
  const availableMoney = Math.max(
    0,
    plannedIncome - (plannedExpenses - plannedAvalanchePayment),
  );
  return {
    availableMoney: availableMoney.toFixed(2),
    plannedIncome: plannedIncome.toFixed(2),
    plannedExpenses: plannedExpenses.toFixed(2),
    plannedAvalanchePayment: plannedAvalanchePayment.toFixed(2),
  };
}

router.get("/avalanche/extra", requireAuth, async (req, res): Promise<void> => {
  // Make sure the managed "Avalanche payment" budget line for this month
  // is in sync with manualExtra before we read budget headroom.
  const monthStart = currentMonthStart();
  await syncAvalanchePaymentCategory(
    req.householdId!,
    req.householdOwnerId!,
    monthStart,
  );
  const result = await resolveExtraForUser(
    req.householdId!,
    req.householdOwnerId!,
  );
  res.json(result);
});

router.get("/avalanche/settings", requireAuth, async (req, res): Promise<void> => {
  const row = await ensureSettings(req.householdId!, req.householdOwnerId!);
  res.json(present(row));
});

router.put("/avalanche/settings", requireAuth, async (req, res): Promise<void> => {
  const parsed = UpdateAvalancheSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (parsed.data.extraWeekday !== undefined && !Number.isInteger(parsed.data.extraWeekday)) {
    res.status(400).json({ error: "extraWeekday must be a whole day, 0 (Sunday) to 6 (Saturday)" });
    return;
  }
  // ⭐ (AVAL-W) How the avalanche goes out (monthly or weekly, and on which day)
  // is the owner's to set; a member's change of either is refused. The other
  // settings keep the gate they had.
  if (
    (parsed.data.extraCadence !== undefined || parsed.data.extraWeekday !== undefined) &&
    (!req.actualUserId || req.actualUserId !== req.householdOwnerId)
  ) {
    res.status(403).json({ error: "owner_only" });
    return;
  }
  await ensureSettings(req.householdId!, req.householdOwnerId!);
  const [row] = await db
    .update(avalancheSettingsTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(avalancheSettingsTable.userId, req.householdOwnerId!))
    .returning();
  // Mirror the new manualExtra into the managed budget line for this month.
  if (parsed.data.manualExtra !== undefined) {
    await syncAvalanchePaymentCategory(
      req.householdId!,
      req.householdOwnerId!,
      currentMonthStart(),
    );
    // Every later month's stored managed row follows too (one statement); past months are left as stored.
    await syncManagedLinesToSetting(req.householdId!, row!.manualExtra ?? "0");
  }
  res.json(present(row));
});

/**
 * ⭐ (AVAL-W) The weekly avalanche: each payment day from today (the most the
 * forecast says is safe, what it pays, where it goes), the payoff dates and the
 * debt-free date — `loadWeeklyAvalanchePlan`, the plan the forecast itself puts
 * on the curve — and the household's latest "We paid it" (`lastPaid`). Monthly
 * cadence: the targets and no weeks. Read only. The pay and its undo answer
 * with the same shape, read after their write.
 */
async function weeklyResponse(householdId: string, ownerUserId: string) {
  // A read: no settings row is created here (none reads as monthly, $0).
  const [row] = await db
    .select()
    .from(avalancheSettingsTable)
    .where(eq(avalancheSettingsTable.userId, ownerUserId));
  const { cadence, weekday } = cadenceOf(row);
  const monthlyTarget = Math.round(Math.max(0, Number(row?.manualExtra ?? 0) || 0) * 100) / 100;
  const [builtPlan, storedLastPaid] = await Promise.all([
    cadence === "weekly" ? loadWeeklyAvalanchePlan(householdId, ownerUserId) : Promise.resolve(null),
    lastAvalanchePayment(householdId),
  ]);
  // The card's one name, applied AFTER the plan is built (the forecast ledger matches on the plan's own saved names).
  const plan = builtPlan ? await withPlanDisplayNames(householdId, ownerUserId, builtPlan) : null;
  // The stored pay record keeps the saved names (matching); the panel prints the same name as the weeks list.
  const lastPaid = await withTargetDisplayNames(householdId, ownerUserId, storedLastPaid);
  if (!plan) {
    // The forecast's own buffer rule (`buildForecastLedger`): $500 when unset.
    const [fs] = await db
      .select({ cashBuffer: forecastSettingsTable.cashBuffer })
      .from(forecastSettingsTable)
      .where(eq(forecastSettingsTable.userId, ownerUserId));
    return {
      cadence,
      weekday,
      monthlyTarget,
      targetWeekly: weeklyShare(monthlyTarget),
      cashBuffer: Math.round((Number(fs?.cashBuffer ?? 500) || 0) * 100) / 100,
      weeks: [],
      payoffs: [],
      debtFreeDate: null,
      curveThrough: null,
      ranOutOfTime: false,
      totalInterest: 0,
      lastPaid,
    };
  }
  return {
    cadence,
    weekday: plan.weekday,
    monthlyTarget: plan.monthlyTarget,
    targetWeekly: plan.targetWeekly,
    cashBuffer: plan.cashBuffer,
    weeks: plan.weeks,
    payoffs: plan.payoffs,
    debtFreeDate: plan.debtFreeDate,
    curveThrough: plan.curveThrough,
    ranOutOfTime: plan.ranOutOfTime,
    totalInterest: plan.totalInterest,
    lastPaid,
  };
}

/**
 * ⭐ The Debt page's Picture, weekly cadence: a READ of the same plan `weeklyResponse` returns, with what each debt
 * owes after each payment day. Nothing here is computed; `debtSeries` is the planner's own `left` per debt, and the
 * payoff day and the first day the extra lands on a debt come from the plan's own `payoffs` and `targets`.
 */
async function weeklyPictureResponse(householdId: string, ownerUserId: string) {
  const [row] = await db.select().from(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, ownerUserId));
  const { cadence } = cadenceOf(row);
  const builtPlan = cadence === "weekly" ? await loadWeeklyAvalanchePlan(householdId, ownerUserId) : null;
  const plan = builtPlan ? await withPlanDisplayNames(householdId, ownerUserId, builtPlan) : null;
  if (!plan) {
    return { cadence, today: householdTodayISO(), weeks: [], debts: [], debtFreeDate: null, ranOutOfTime: false };
  }
  const payoffOn = payoffDayByDebt(plan);
  return {
    cadence,
    today: plan.todayISO,
    weeks: plan.weeks.map((w) => w.date),
    debts: plan.debtSeries.map((d) => {
      const first = plan.weeks.findIndex((w) => w.targets.some((t) => t.debtId === d.debtId && t.amount > 0));
      return {
        debtId: d.debtId,
        name: d.name,
        apr: d.apr,
        balance: d.balance,
        owed: d.owed,
        firstExtraWeek: first < 0 ? null : first,
        payoffDate: payoffOn.get(d.debtId) ?? null,
      };
    }),
    debtFreeDate: plan.debtFreeDate,
    ranOutOfTime: plan.ranOutOfTime,
  };
}

router.get("/avalanche/weekly/picture", requireAuth, async (req, res): Promise<void> => {
  res.json(await weeklyPictureResponse(req.householdId!, req.householdOwnerId!));
});

router.get("/avalanche/weekly", requireAuth, async (req, res): Promise<void> => {
  res.json(await weeklyResponse(req.householdId!, req.householdOwnerId!));
});

/**
 * ⭐ (AVAL-W) "We paid it": close one week and lower each manual debt it pays
 * (`payAvalancheWeek`). Any household member. Refusals write nothing.
 */
router.post("/avalanche/weekly/pay", requireAuth, async (req, res): Promise<void> => {
  const parsed = PayAvalancheWeekBody.safeParse(req.body ?? {});
  try {
    const payment = await payAvalancheWeek(
      req.householdId!,
      req.householdOwnerId!,
      req.userId!,
      parsed.success ? parsed.data.date : undefined,
    );
    res.status(201).json({ payment, plan: await weeklyResponse(req.householdId!, req.householdOwnerId!) });
  } catch (e) {
    if (e instanceof WeekPayRefusal) {
      res.status(e.status).json(e.body());
      return;
    }
    throw e;
  }
});

/** ⭐ (AVAL-W) Undo one "We paid it", whole and exactly, or nothing (`undoAvalancheWeekPay`). Any household member. */
router.post("/avalanche/weekly/pay/:id/undo", requireAuth, async (req, res): Promise<void> => {
  try {
    const payment = await undoAvalancheWeekPay(req.householdId!, req.userId!, String(req.params.id));
    res.json({ payment, plan: await weeklyResponse(req.householdId!, req.householdOwnerId!) });
  } catch (e) {
    if (e instanceof WeekPayRefusal) {
      res.status(e.status).json(e.body());
      return;
    }
    throw e;
  }
});

export default router;
