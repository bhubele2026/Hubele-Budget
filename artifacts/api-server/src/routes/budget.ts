import { Router, type IRouter } from "express";
import { and, eq, ne, sql, asc, desc, lt, gte, inArray, isNull, notInArray } from "drizzle-orm";
import { findSupersededPendingForRange } from "../lib/supersededPending";
import { uncategorizedCategoryIds } from "../lib/pendingFiling";
import { aggregateBudgetMonth } from "../lib/budgetActuals";
import { patchRows, patchSupersede, type CorrectionOverlay } from "../lib/correctionOverlay";
import { reconcileMonthSpend, type MonthSpendReconciliation } from "../lib/spendingReconcile";
import { TRACKING_START } from "../lib/spendingFacts";
import { todayDate } from "../lib/billsSummary";
import { expandSplits, loadSplitsByTxn } from "../lib/categorizer/splits";
import {
  db,
  avalancheSettingsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  debtsTable,
  mappingRulesTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { requireAuth } from "../middlewares/requireAuth";
import {
  syncAvalanchePaymentCategory,
  isAvalanchePaymentCategory,
  AVALANCHE_PAYMENT_NAME,
} from "./avalanche";
import {
  CreateCategoryBody,
  DeleteCategoryParams,
  UpdateCategoryBody,
  UpdateCategoryParams,
  GetBudgetMonthParams,
  PinBudgetLineBody,
  PinBudgetMonthBody,
  PinBudgetMonthParams,
  SetWeeklySplitBody,
  UpsertBudgetLineBody,
} from "@workspace/api-zod";
import {
  BUDGET_CATEGORY_MIGRATION_MAP,
  SEED_CATEGORIES,
  SEED_GROUP_ORDER,
  SEED_MONTH,
  SEED_RECURRING_ITEMS,
  IGNORE_CATEGORY_NAME,
  TRANSFER_CATEGORY_NAME,
  UNCATEGORIZED_CATEGORY_NAME,
} from "../lib/budgetSeed";
import {
  SEED_MAPPING_RULES,
  SEED_MAPPING_PRIORITY,
} from "../lib/mappingSeed";
import { expandItem, parseISO, addDays, isPastOneTime, fmtISO } from "../lib/cashSignal";
import { addDaysISO, householdTodayISO } from "../lib/householdClock";
import { logger } from "../lib/logger";
import { planSourceOf, rollUpPlanBySource } from "../lib/budgetPlanSource";
import { buildAllowanceRollup } from "../lib/budgetAllowance";
import { loadAllowancePlans, planRowsOf } from "../lib/allowancePlans";
import {
  allowancePlanInEffect,
  dollarsToCents,
  weeklyMonthTotalCents,
  weeklySplitProblem,
  weekBounds,
} from "@workspace/avalanche-core";
import {
  loadWeeklySplit,
  ownCategoryUsable,
  readWeeklyHookItem,
  countsByDays,
  daysInclusive,
  weeklyHookMonthShares,
  splittableCategory,
  usableWeeklySplit,
  weeklySplitShares,
  type StoredWeeklySplit,
} from "../lib/weeklySplitStore";
import { monthEndExclusive, daysInMonth } from "../lib/monthBounds";
import { syncAutoDebtCategories } from "../lib/budgetDebtSync";
import { loadCardAccountIds } from "../lib/cardAccounts";
import {
  SEED_ACTOR,
  SYSTEM_ACTOR,
  recordRuleChanges,
  ruleSnapshot,
  type RuleChange,
} from "../lib/mappingRuleAudit";

const router: IRouter = Router();

// Task #690 — dedicated manual bucket on the Budget page for personal
// one-off envelopes that aren't backed by a bill (e.g. "Birthday gifts",
// "Kid's soccer"). Categories with `sourceKind='manual'` and
// `groupName=MY_BUDGET_GROUP` render in a separate card below the
// canonical bill-backed groups. Exported so the same string is reused
// on both the API response and the frontend.
export const MY_BUDGET_GROUP = "My budget";
// Group name used for auto-pulled budget lines that are created on the fly
// from recurring bills/income that the user added (e.g. via Forecast Review's
// "Add as bill" flow) without picking an existing budget category. These
// lines auto-track the recurring item's monthly total — editing the bill
// updates the budget line.
const RECURRING_BILLS_GROUP = "Recurring Bills";
const RECURRING_INCOME_GROUP = "Income";
const RECURRING_AUTO_BASE_SORT = 9000;

// Ensure every active recurring INCOME item is linked to an `auto_bills`
// budget category so paychecks/other income flow into the Budget page
// automatically. Expense bills are intentionally NOT auto-categorized —
// the user assigns each expense bill to one of the curated manual
// categories (Utilities, Insurance, Car Payments, etc.) on the Bills page,
// and the Budget page rolls those amounts up into the linked category.
// This avoids the duplicate-row problem where every bill spawned its own
// "Recurring Bills" entry alongside the user's existing envelopes.
// Idempotent data heal for users whose recurring expense bills were
// previously linked to per-bill `auto_bills` expense categories (the old
// "Recurring Bills" group). Re-points each known bill name to the
// appropriate manual category, then removes an auto_bills EXPENSE category
// with no active recurring item linked ONLY when nothing else references it
// (see step 2). It has no gate and runs once per process, so after every
// deploy: it must never delete data a user can see.
const BILL_NAME_TO_MANUAL_CATEGORY: Readonly<Record<string, string>> = {
  "Water/Sewer": "Utilities",
  "MGE Electric & Gas": "Utilities",
  "Verizon Wireless": "Utilities",
  "State Farm Insurance": "Insurance",
  "State Farm": "Insurance",
  "TruStage / Ethos": "Insurance",
  "Toyota Lease": "Car Payments",
  "Hannah's Car (UW Credit Union)": "Car Payments",
  "Kwik Trip / gas": "Gas, Maintenance & Parking",
  "PlayStation Network": "Subscriptions",
  "Dog Waste Removal": "Pets",
};

// In-process per-user gates for the idempotent corrective passes below.
// Each pass is a one-time backfill — running it once per process boot per
// user is sufficient. Without this, every GET /api/budget/months/:m re-scanned
// every category + recurring item for the user, adding ~1.5s of pointless
// DB churn to a hot path that the dashboard hits twice per page load.
const HEAL_BILL_LINKS_DONE = new Set<string>();

// Same in-memory once-per-process pattern for the one-time category
// migrate/ensure passes in GET /budget/months/:monthStart — they cost
// ~15 queries and only matter once per household.
const oneTimeEnsuresDone = new Set<string>();
const ENSURE_UNCATEGORIZED_DONE = new Set<string>();
const ENSURE_TRANSFER_DONE = new Set<string>();
const ENSURE_IGNORE_DONE = new Set<string>();

async function healLegacyRecurringBillLinks(householdId: string): Promise<void> {
  if (HEAL_BILL_LINKS_DONE.has(householdId)) return;
  // Step 1: relink known bill names to their manual category if such a
  // category exists for this household. No-op if the recurring item is already
  // linked to the right category.
  const billNames = Object.keys(BILL_NAME_TO_MANUAL_CATEGORY);
  const targetNames = Array.from(
    new Set(Object.values(BILL_NAME_TO_MANUAL_CATEGORY)),
  );

  const cats = await db
    .select({
      id: budgetCategoriesTable.id,
      name: budgetCategoriesTable.name,
      sourceKind: budgetCategoriesTable.sourceKind,
      kind: budgetCategoriesTable.kind,
    })
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId));
  const manualByName = new Map<string, string>();
  for (const c of cats) {
    if (c.sourceKind === "manual" && targetNames.includes(c.name)) {
      manualByName.set(c.name, c.id);
    }
  }

  const items = await db
    .select()
    .from(recurringItemsTable)
    .where(eq(recurringItemsTable.householdId, householdId));
  for (const item of items) {
    if (!billNames.includes(item.name)) continue;
    const targetCatName = BILL_NAME_TO_MANUAL_CATEGORY[item.name]!;
    const targetCatId = manualByName.get(targetCatName);
    if (!targetCatId) continue;
    if (item.categoryId === targetCatId) continue;
    await db
      .update(recurringItemsTable)
      .set({ categoryId: targetCatId })
      .where(
        and(
          eq(recurringItemsTable.id, item.id),
          eq(recurringItemsTable.householdId, householdId),
        ),
      );
  }

  // Step 2: cascade-delete any auto_bills EXPENSE category for this household
  // that has no active recurring item still linked to it. Income auto_bills
  // categories (paychecks) are preserved.
  const autoExpenseCats = cats.filter(
    (c) => c.sourceKind === "auto_bills" && c.kind === "expense",
  );
  if (autoExpenseCats.length === 0) {
    HEAL_BILL_LINKS_DONE.add(householdId);
    return;
  }

  const stillLinked = new Set<string>();
  const refreshedItems = await db
    .select({
      categoryId: recurringItemsTable.categoryId,
      active: recurringItemsTable.active,
      frequency: recurringItemsTable.frequency,
      anchorDate: recurringItemsTable.anchorDate,
    })
    .from(recurringItemsTable)
    .where(eq(recurringItemsTable.householdId, householdId));
  for (const r of refreshedItems) {
    // (PR6) A one-time bill dated before today counts as archived, as before PR6.
    if (r.active === "true" && !isPastOneTime(r, householdTodayISO()) && r.categoryId) stillLinked.add(r.categoryId);
  }

  const orphans = autoExpenseCats.filter((c) => !stillLinked.has(c.id));
  if (orphans.length === 0) {
    HEAL_BILL_LINKS_DONE.add(householdId);
    return;
  }

  // ⚠️ Deploy safety (owner decision 3). This step used to delete each such
  // category's budget lines and mapping rules, set its transactions'
  // category to NULL and delete the category, after every deploy, including
  // the category of a one-time bill whose date had simply passed. Now a
  // category is removed only when nothing points at it: no transaction,
  // mapping rule, budget line, recurring item (active or not) or Avalanche
  // extra category. Nothing is nulled and nothing cascades. The reference
  // check sits inside the DELETE, so it is made by the statement that deletes.
  const removed = await db
    .delete(budgetCategoriesTable)
    .where(
      and(
        eq(budgetCategoriesTable.householdId, householdId),
        inArray(
          budgetCategoriesTable.id,
          orphans.map((c) => c.id),
        ),
        sql`not exists (select 1 from transactions t where t.category_id = budget_categories.id)`,
        sql`not exists (select 1 from mapping_rules r where r.category_id = budget_categories.id)`,
        sql`not exists (select 1 from budget_lines l where l.category_id = budget_categories.id)`,
        sql`not exists (select 1 from recurring_items i where i.category_id = budget_categories.id)`,
        sql`not exists (select 1 from avalanche_settings a where a.extra_budget_category_id = budget_categories.id)`,
      ),
    )
    .returning({ id: budgetCategoriesTable.id });
  const removedIds = new Set(removed.map((r) => r.id));
  const kept = orphans.filter((c) => !removedIds.has(c.id));
  if (kept.length > 0) {
    logger.info(
      { householdId, keptStillReferenced: kept.map((c) => c.name) },
      "[budget] legacy bill-category heal kept unlinked auto_bills categories that are still referenced",
    );
  }
  if (removedIds.size > 0) {
    logger.info(
      {
        householdId,
        removedUnreferenced: orphans.filter((c) => removedIds.has(c.id)).map((c) => c.name),
      },
      "[budget] legacy bill-category heal removed unlinked auto_bills categories nothing references",
    );
  }
  HEAL_BILL_LINKS_DONE.add(householdId);
}

async function syncAutoBillsFromRecurring(
  householdId: string,
  userId: string,
): Promise<void> {
  const items = (
    await db
      .select()
      .from(recurringItemsTable)
      .where(
        and(
          eq(recurringItemsTable.householdId, householdId),
          eq(recurringItemsTable.active, "true"),
        ),
      )
  ).filter((i) => i.kind === "income" && !isPastOneTime(i, householdTodayISO()));
  if (items.length === 0) return;

  // A recurring item needs an auto category when it has no categoryId, OR
  // its categoryId points to a category that no longer exists (orphaned).
  const linkedIds = Array.from(
    new Set(
      items
        .map((i) => i.categoryId)
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const validIds = new Set<string>();
  if (linkedIds.length > 0) {
    const found = await db
      .select({ id: budgetCategoriesTable.id })
      .from(budgetCategoriesTable)
      .where(
        and(
          eq(budgetCategoriesTable.householdId, householdId),
          inArray(budgetCategoriesTable.id, linkedIds),
        ),
      );
    for (const r of found) validIds.add(r.id);
  }
  const needsCategory = items.filter(
    (i) => !i.categoryId || !validIds.has(i.categoryId),
  );
  if (needsCategory.length === 0) return;

  // Existing categories indexed by name so we can reuse one if a category
  // with the same name already exists (avoids unique-constraint conflicts
  // when a user re-adds a bill they previously linked manually).
  const existingByName = new Map<string, { id: string; sourceKind: string }>();
  {
    const all = await db
      .select({
        id: budgetCategoriesTable.id,
        name: budgetCategoriesTable.name,
        sourceKind: budgetCategoriesTable.sourceKind,
      })
      .from(budgetCategoriesTable)
      .where(eq(budgetCategoriesTable.householdId, householdId));
    for (const c of all) existingByName.set(c.name, c);
  }

  let nextSort = RECURRING_AUTO_BASE_SORT;
  for (const item of needsCategory) {
    const existing = existingByName.get(item.name);
    let categoryId: string;
    if (existing) {
      categoryId = existing.id;
    } else {
      const isIncome = item.kind === "income";
      const [row] = await db
        .insert(budgetCategoriesTable)
        .values({
          userId,
          householdId,
          name: item.name,
          kind: isIncome ? "income" : "expense",
          groupName: isIncome ? RECURRING_INCOME_GROUP : RECURRING_BILLS_GROUP,
          sourceKind: "auto_bills",
          sortOrder: nextSort++,
        })
        .onConflictDoNothing({
          target: [budgetCategoriesTable.householdId, budgetCategoriesTable.name],
        })
        .returning({ id: budgetCategoriesTable.id });
      if (row) {
        categoryId = row.id;
      } else {
        // Concurrent insert raced us — re-read.
        const [reread] = await db
          .select({ id: budgetCategoriesTable.id })
          .from(budgetCategoriesTable)
          .where(
            and(
              eq(budgetCategoriesTable.householdId, householdId),
              eq(budgetCategoriesTable.name, item.name),
            ),
          );
        if (!reread) continue;
        categoryId = reread.id;
      }
      existingByName.set(item.name, { id: categoryId, sourceKind: "auto_bills" });
    }

    await db
      .update(recurringItemsTable)
      .set({ categoryId })
      .where(
        and(
          eq(recurringItemsTable.id, item.id),
          eq(recurringItemsTable.householdId, householdId),
        ),
      );
  }
}

type BudgetTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Lock the household owner's settings row for the rest of `tx` and return its
// preferences, creating the row when there is none. The one-time passes below
// take this lock BEFORE they read their gate: the same SELECT … FOR UPDATE that
// PUT /settings takes (routes/settings.ts), so a pass and a settings save queue
// instead of one writing the other's keys away. The gate is then written with
// jsonb_set, which touches that one key and nothing else. A null (or non-object)
// column becomes {} first, because jsonb_set cannot set a key inside null.
async function lockOwnerPreferences(
  tx: BudgetTx,
  householdOwnerId: string,
  householdId: string,
): Promise<Record<string, unknown>> {
  await tx
    .insert(settingsTable)
    .values({ userId: householdOwnerId, householdId, preferences: {} })
    .onConflictDoNothing({ target: settingsTable.userId });
  const [row] = await tx
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, householdOwnerId))
    .for("update");
  const prefs = row?.preferences;
  if (prefs && typeof prefs === "object" && !Array.isArray(prefs)) {
    return prefs as Record<string, unknown>;
  }
  await tx
    .update(settingsTable)
    .set({ preferences: {} })
    .where(eq(settingsTable.userId, householdOwnerId));
  return {};
}

// Names the legacy (pre-#65) seed already had and the V2 seed kept unchanged,
// read from budgetSeed.ts at 4676c214^. They say nothing about which list a
// household is on: "Misc / Buffer" is both a legacy seed row and a target.
const LEGACY_SEED_NAMES_KEPT_BY_V2: ReadonlySet<string> = new Set([
  "Brad's paycheck (KFI)",
  "Hannah's paycheck (Exact)",
  "HELOC (Figure)",
  "Kids' Savings / 529",
  "Misc / Buffer",
  "Mortgage (Lakeview)",
  "Tax Sinking Fund",
]);

// Targets only the V2 list ever created (17 names: "Utilities", "Groceries",
// "Subscriptions", …). A household holding any of them has been migrated or was
// seeded on V2; the legacy seed had none of them.
const V2_ONLY_TARGET_NAMES: ReadonlySet<string> = new Set(
  Object.values(BUDGET_CATEGORY_MIGRATION_MAP).filter(
    (n) =>
      !LEGACY_SEED_NAMES_KEPT_BY_V2.has(n) &&
      !Object.prototype.hasOwnProperty.call(BUDGET_CATEGORY_MIGRATION_MAP, n),
  ),
);

// First month after the consolidation shipped (4676c214, 2026-05-03). A legacy
// category with a budget line or a transaction in or after this month has been
// used since the V2 era began, so the migration leaves it alone (as it does any
// legacy category a mapping rule points at).
const V2_POST_ERA_MONTH = "2026-06-01";

// One-time consolidation of the legacy ~45-category budget seed into the
// ~22-category list (task #65), gated by `settings.preferences.budgetCategoriesV2`.
//
// ⚠️ Deploy safety (owner decision 3). The gate alone is not trusted: it has
// been lost before (a PUT /settings stripped it), and the in-process set resets
// on every deploy. "Already migrated" is decided from the DATA:
//   - any V2-only target category exists, or no legacy source name exists
//     → write the gate and change NOTHING else (no merge, no delete, no
//       group/order reset). A legacy-named category in such a household was
//       made by the user after the migration ("Gaming subs" is a legacy name).
//   - otherwise the household is treated as pre-migration and is migrated as
//     before, except that a legacy category is left in place (never merged or
//     deleted) when a mapping rule points at it, or it has a budget line or a
//     transaction dated in or after V2_POST_ERA_MONTH.
//
// The migration, for each old → new mapping:
//   - Find/create the new target category (matching the new SEED metadata)
//   - Sum old budget_lines.planned_amount into the new line per month
//   - Re-point transactions.category_id, recurring_items.category_id,
//     mapping_rules.category_id, and avalanche_settings.extra_budget_category_id
//   - Delete the old category
// For categories that stay (same name), it also refreshes group_name and
// sort_order to match the new seed so the UI groups them correctly.
async function migrateBudgetCategoriesV2(
  householdId: string,
  householdOwnerId: string,
  userId: string,
): Promise<void> {
  // Cheap unlocked read first: the common case is a set gate.
  const [s] = await db
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, householdOwnerId));
  const gate = (s?.preferences as Record<string, unknown> | null) ?? null;
  if (gate && gate.budgetCategoriesV2 === true) return;

  await db.transaction(async (tx) => {
    const prefs = await lockOwnerPreferences(tx, householdOwnerId, householdId);
    // Another process may have finished the pass while this one waited.
    if (prefs.budgetCategoriesV2 === true) return;
    const writeGate = () =>
      tx
        .update(settingsTable)
        .set({
          preferences: sql`jsonb_set(${settingsTable.preferences}, '{budgetCategoriesV2}', 'true'::jsonb, true)`,
        })
        .where(eq(settingsTable.userId, householdOwnerId));

    const cats = await tx
      .select()
      .from(budgetCategoriesTable)
      .where(eq(budgetCategoriesTable.householdId, householdId));

    const v2TargetsPresent = cats.filter((c) => V2_ONLY_TARGET_NAMES.has(c.name));
    const legacyNamesPresent = cats
      .filter(
        (c) =>
          Object.prototype.hasOwnProperty.call(BUDGET_CATEGORY_MIGRATION_MAP, c.name) &&
          BUDGET_CATEGORY_MIGRATION_MAP[c.name] !== c.name,
      )
      .map((c) => c.name);
    if (v2TargetsPresent.length > 0 || legacyNamesPresent.length === 0) {
      logger.info(
        {
          householdId,
          v2TargetCategories: v2TargetsPresent.length,
          legacyNamedCategoriesLeftAlone: legacyNamesPresent,
        },
        "[budget] category consolidation gate was missing; household is already on the V2 list, so only the gate was written",
      );
      await writeGate();
      return;
    }

    const byName = new Map(cats.map((c) => [c.name, c]));
    const leftInPlace: Array<{
      name: string;
      budgetLineSinceV2: boolean;
      transactionSinceV2: boolean;
      mappingRule: boolean;
    }> = [];

    // Build sortOrder lookup from the new seed.
    const sortOrderByGroup = new Map<string, number>();
    SEED_GROUP_ORDER.forEach((g, i) => sortOrderByGroup.set(g, i * 100));
    const seedByName = new Map(SEED_CATEGORIES.map((s) => [s.name, s]));
    const seedIndex = new Map(SEED_CATEGORIES.map((s, i) => [s.name, i]));

    // Helper: find or create the new target category by name with seed metadata.
    const ensureCategory = async (newName: string) => {
      let cur = byName.get(newName);
      if (cur) return cur;
      const seed = seedByName.get(newName);
      const groupName = seed?.groupName ?? "Other";
      const kind = seed?.kind ?? "expense";
      const sourceKind = seed?.sourceKind ?? "manual";
      const groupBase = sortOrderByGroup.get(groupName) ?? 9999;
      const sortOrder = groupBase + (seedIndex.get(newName) ?? 0);
      const [row] = await tx
        .insert(budgetCategoriesTable)
        .values({
          userId,
          householdId,
          name: newName,
          kind,
          groupName,
          sourceKind,
          sortOrder,
        })
        .onConflictDoUpdate({
          target: [budgetCategoriesTable.householdId, budgetCategoriesTable.name],
          set: { groupName, sortOrder },
        })
        .returning();
      if (row) byName.set(row.name, row);
      return row!;
    };

    // 1. Process every old → new mapping where the old category still exists.
    for (const [oldName, newName] of Object.entries(
      BUDGET_CATEGORY_MIGRATION_MAP,
    )) {
      const oldCat = byName.get(oldName);
      if (!oldCat) continue;
      if (oldName === newName) continue;
      // Never merge or delete a legacy category the household has used since
      // the V2 era began: a budget line or a transaction dated in or after
      // V2_POST_ERA_MONTH, or any mapping rule pointing at it.
      const [postEraLine] = await tx
        .select({ id: budgetLinesTable.id })
        .from(budgetLinesTable)
        .where(
          and(
            eq(budgetLinesTable.categoryId, oldCat.id),
            gte(budgetLinesTable.monthStart, V2_POST_ERA_MONTH),
          ),
        )
        .limit(1);
      const [postEraTxn] = await tx
        .select({ id: transactionsTable.id })
        .from(transactionsTable)
        .where(
          and(
            eq(transactionsTable.categoryId, oldCat.id),
            gte(transactionsTable.occurredOn, V2_POST_ERA_MONTH),
          ),
        )
        .limit(1);
      const [rule] = await tx
        .select({ id: mappingRulesTable.id })
        .from(mappingRulesTable)
        .where(eq(mappingRulesTable.categoryId, oldCat.id))
        .limit(1);
      if (postEraLine || postEraTxn || rule) {
        leftInPlace.push({
          name: oldName,
          budgetLineSinceV2: Boolean(postEraLine),
          transactionSinceV2: Boolean(postEraTxn),
          mappingRule: Boolean(rule),
        });
        continue;
      }
      const newCat = await ensureCategory(newName);
      if (!newCat || newCat.id === oldCat.id) continue;

      // Re-point references on tables that hold category_id.
      await tx
        .update(transactionsTable)
        .set({ categoryId: newCat.id })
        .where(
          and(
            eq(transactionsTable.householdId, householdId),
            eq(transactionsTable.categoryId, oldCat.id),
          ),
        );

      await tx
        .update(recurringItemsTable)
        .set({ categoryId: newCat.id })
        .where(
          and(
            eq(recurringItemsTable.householdId, householdId),
            eq(recurringItemsTable.categoryId, oldCat.id),
          ),
        );

      // (WP5b) Unreachable today — a rule on the old category leaves it in
      // place above — but should that guard ever loosen, the re-point is
      // still recorded: an edit (stamps updated_at) by the system.
      const repointedRules = await tx
        .update(mappingRulesTable)
        .set({ categoryId: newCat.id, updatedAt: sql`now()` })
        .where(
          and(
            eq(mappingRulesTable.householdId, householdId),
            eq(mappingRulesTable.categoryId, oldCat.id),
          ),
        )
        .returning();
      await recordRuleChanges(
        tx,
        repointedRules.map(
          (r): RuleChange => ({
            householdId,
            ruleId: r.id,
            action: "updated",
            actor: SYSTEM_ACTOR,
            previous: { ...ruleSnapshot(r), categoryId: oldCat.id },
            next: ruleSnapshot(r),
            note: `Category "${oldName}" was merged into "${newName}".`,
          }),
        ),
      );

      await tx
        .update(avalancheSettingsTable)
        .set({ extraBudgetCategoryId: newCat.id })
        .where(
          and(
            eq(avalancheSettingsTable.userId, householdOwnerId),
            eq(avalancheSettingsTable.extraBudgetCategoryId, oldCat.id),
          ),
        );

      // Merge budget_lines: sum planned_amount per month into the new
      // category's line. We rely on the unique (householdId, monthStart, categoryId)
      // index — for each month where both old and new lines exist we sum then
      // delete the old; where only old exists we re-point it.
      const oldLines = await tx
        .select()
        .from(budgetLinesTable)
        .where(
          and(
            eq(budgetLinesTable.householdId, householdId),
            eq(budgetLinesTable.categoryId, oldCat.id),
          ),
        );

      for (const ol of oldLines) {
        const [existingNewLine] = await tx
          .select()
          .from(budgetLinesTable)
          .where(
            and(
              eq(budgetLinesTable.householdId, householdId),
              eq(budgetLinesTable.monthStart, ol.monthStart),
              eq(budgetLinesTable.categoryId, newCat.id),
            ),
          );

        if (existingNewLine) {
          const summed = (
            (parseFloat(existingNewLine.plannedAmount) || 0) +
            (parseFloat(ol.plannedAmount) || 0)
          ).toFixed(2);
          const mergedNote =
            existingNewLine.note && ol.note && existingNewLine.note !== ol.note
              ? `${existingNewLine.note} · ${ol.note}`
              : existingNewLine.note ?? ol.note ?? null;
          await tx
            .update(budgetLinesTable)
            .set({ plannedAmount: summed, note: mergedNote })
            .where(eq(budgetLinesTable.id, existingNewLine.id));
          await tx
            .delete(budgetLinesTable)
            .where(eq(budgetLinesTable.id, ol.id));
        } else {
          await tx
            .update(budgetLinesTable)
            .set({ categoryId: newCat.id })
            .where(eq(budgetLinesTable.id, ol.id));
        }
      }

      // Finally delete the old, now-orphan category row.
      await tx
        .delete(budgetCategoriesTable)
        .where(eq(budgetCategoriesTable.id, oldCat.id));
      byName.delete(oldName);
    }

    // 2. Refresh group_name / sort_order on every category whose name matches
    //    the new seed (covers categories that stayed but moved groups).
    for (const seed of SEED_CATEGORIES) {
      const cur = byName.get(seed.name);
      if (!cur) continue;
      const groupBase = sortOrderByGroup.get(seed.groupName) ?? 9999;
      const sortOrder = groupBase + (seedIndex.get(seed.name) ?? 0);
      if (cur.groupName !== seed.groupName || cur.sortOrder !== sortOrder) {
        await tx
          .update(budgetCategoriesTable)
          .set({ groupName: seed.groupName, sortOrder })
          .where(eq(budgetCategoriesTable.id, cur.id));
      }
    }

    if (leftInPlace.length > 0) {
      logger.info(
        { householdId, legacyCategoriesLeftAlone: leftInPlace },
        `[budget] category consolidation left in place legacy categories with a mapping rule, or a budget line or transaction in or after ${V2_POST_ERA_MONTH}`,
      );
    }

    // 3. Set the gate (one key, under the row lock) so this runs once.
    await writeGate();
  });
}

// The retired one-time May 2026 reset (task #106), gate
// `settings.preferences.budgetMay2026AmountsV1`.
//
// ⚠️ Deploy safety (owner decision 3). It used to overwrite 24 May 2026 planned
// lines with hard-coded amounts and pin May (undoing #777). It now changes NO
// budget data: when the gate is missing it only writes the gate. budget_lines
// has no updated_at, history or "set by" column, so an edit cannot be detected,
// and seeding already writes the same May amounts. An insert-only variant was
// also dropped: with only a September line, reading May stored the canonical
// amount and later months carried it forward.
const MAY_2026_MONTH = "2026-05-01";

async function reconcileMay2026Amounts(
  householdId: string,
  householdOwnerId: string,
): Promise<void> {
  // Cheap unlocked read first: the common case is a set gate.
  const [s] = await db
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, householdOwnerId));
  const gate = (s?.preferences as Record<string, unknown> | null) ?? null;
  if (gate && gate.budgetMay2026AmountsV1 === true) return;

  await db.transaction(async (tx) => {
    const prefs = await lockOwnerPreferences(tx, householdOwnerId, householdId);
    // Another process may have written the gate while this one waited.
    if (prefs.budgetMay2026AmountsV1 === true) return;
    logger.info(
      { householdId },
      "[budget] May 2026 amounts gate was missing; only the gate was written, no budget data changed",
    );
    await tx
      .update(settingsTable)
      .set({
        preferences: sql`jsonb_set(${settingsTable.preferences}, '{budgetMay2026AmountsV1}', 'true'::jsonb, true)`,
      })
      .where(eq(settingsTable.userId, householdOwnerId));
  });
}

// (#474) Idempotently ensure the system-managed "Uncategorized" category
// exists for the user. Picked on Transactions/Chase/Amex to mark a row as
// triaged without contaminating budget math. Stored with
// `exclude_from_budget=true` so the Budget page filters it out of every
// roll-up (planned, actual, group, summary) — same way transfers are
// excluded from actuals. Idempotent via the (userId, name) unique index;
// also self-heals legacy rows that pre-date the flag by flipping it on.
async function ensureUncategorizedCategory(
  householdId: string,
  userId: string,
): Promise<void> {
  if (ENSURE_UNCATEGORIZED_DONE.has(householdId)) return;
  const sortOrderByGroup = new Map<string, number>();
  SEED_GROUP_ORDER.forEach((g, i) => sortOrderByGroup.set(g, i * 100));
  // Park it well after the canonical groups so any debug surface that
  // ignores `exclude_from_budget` still renders it last.
  const sortOrder = (SEED_GROUP_ORDER.length + 10) * 100;
  await db
    .insert(budgetCategoriesTable)
    .values({
      userId,
      householdId,
      name: UNCATEGORIZED_CATEGORY_NAME,
      kind: "expense",
      groupName: UNCATEGORIZED_CATEGORY_NAME,
      sourceKind: "manual",
      sortOrder,
      excludeFromBudget: true,
    })
    .onConflictDoUpdate({
      target: [budgetCategoriesTable.householdId, budgetCategoriesTable.name],
      set: { excludeFromBudget: true },
    });
  ENSURE_UNCATEGORIZED_DONE.add(householdId);
}

// (#607) Mirror of `ensureUncategorizedCategory` for the system-managed
// "Transfer" category. Picked on a transaction's category picker to
// classify the row as an internal transfer without contaminating budget
// math. Stored with `exclude_from_budget=true` so the Budget page filters
// it out of every roll-up. Idempotent via the (userId, name) unique
// index; also self-heals legacy rows by flipping the flag on.
async function ensureTransferCategory(
  householdId: string,
  userId: string,
): Promise<void> {
  if (ENSURE_TRANSFER_DONE.has(householdId)) return;
  // Park it well after the canonical groups so any debug surface that
  // ignores `exclude_from_budget` still renders it last (one slot after
  // the Uncategorized row).
  const sortOrder = (SEED_GROUP_ORDER.length + 11) * 100;
  await db
    .insert(budgetCategoriesTable)
    .values({
      userId,
      householdId,
      name: TRANSFER_CATEGORY_NAME,
      kind: "expense",
      groupName: TRANSFER_CATEGORY_NAME,
      sourceKind: "manual",
      sortOrder,
      excludeFromBudget: true,
    })
    .onConflictDoUpdate({
      target: [budgetCategoriesTable.householdId, budgetCategoriesTable.name],
      set: { excludeFromBudget: true },
    });
  ENSURE_TRANSFER_DONE.add(householdId);
}

// (#624) Mirror of `ensureUncategorizedCategory` / `ensureTransferCategory`
// for the system-managed "Ignore" category. Picked on a transaction's
// category picker to drop the row from every Budget/Reports roll-up while
// leaving balance math untouched (balance helpers sum by amount/account
// scope only and never filter by category). Stored with
// `exclude_from_budget=true` so the same Budget filter that hides
// Uncategorized/Transfer hides Ignore too. Idempotent via the
// (userId, name) unique index; also self-heals legacy rows that pre-date
// the flag by flipping it on.
async function ensureIgnoreCategory(
  householdId: string,
  userId: string,
): Promise<void> {
  if (ENSURE_IGNORE_DONE.has(householdId)) return;
  // Park it well after the canonical groups so any debug surface that
  // ignores `exclude_from_budget` still renders it last (one slot after
  // the Transfer row).
  const sortOrder = (SEED_GROUP_ORDER.length + 12) * 100;
  await db
    .insert(budgetCategoriesTable)
    .values({
      userId,
      householdId,
      name: IGNORE_CATEGORY_NAME,
      kind: "expense",
      groupName: IGNORE_CATEGORY_NAME,
      sourceKind: "manual",
      sortOrder,
      excludeFromBudget: true,
    })
    .onConflictDoUpdate({
      target: [budgetCategoriesTable.householdId, budgetCategoriesTable.name],
      set: { excludeFromBudget: true },
    });
  ENSURE_IGNORE_DONE.add(householdId);
}

// ⭐ (WSPLIT) THE WEEKLY EVERYDAY AMOUNT, SPLIT ACROSS EXPENSE CATEGORIES. The
// lines are a split only while they add up exactly to the weekly hook item's
// current amount; the Budget month plans each category from them and nothing
// else reads them. GET reports the lines as stored with `valid`; PUT replaces
// them (household owner only), refusing anything that is not a valid split.
const weeklySplitView = (s: StoredWeeklySplit) => ({
  weeklyItemId: s.itemId,
  weeklyAmount: s.weeklyAmountCents === null ? null : (s.weeklyAmountCents / 100).toFixed(2),
  effectiveFrom: s.effectiveFrom,
  lines: s.lines.map((l) => ({
    categoryId: l.categoryId,
    categoryName: l.categoryName,
    amount: (l.cents / 100).toFixed(2),
  })),
  valid: s.valid,
});

router.get("/budget/weekly-split", requireAuth, async (req, res): Promise<void> => {
  const split = await loadWeeklySplit(req.householdId!, req.householdOwnerId!);
  // `valid` is the month's own test (usableWeeklySplit over the categories it shows),
  // so valid: true means the month applies the split (from its date on, unless pinned).
  const shown = (
    await db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, req.householdId!))
  ).filter((c) => !c.excludeFromBudget);
  res.json(weeklySplitView({ ...split, valid: usableWeeklySplit(split, shown, "9999-12-31") !== null }));
});

router.put("/budget/weekly-split", requireAuth, async (req, res): Promise<void> => {
  if (!req.actualUserId || req.actualUserId !== req.householdOwnerId) {
    res.status(403).json({ error: "Only the household owner sets the weekly split" });
    return;
  }
  const householdId = req.householdId!;
  const ownerId = req.householdOwnerId!;
  const parsed = SetWeeklySplitBody.strict().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message, code: "invalid_split" });
    return;
  }
  const wanted = parsed.data.lines.map((l) => ({ categoryId: l.categoryId, cents: dollarsToCents(l.amount) }));
  type Refusal = { code: "no_weekly_item" | "invalid_split" | "not_expense_category" | "item_not_splittable"; error: string };
  let refusal: Refusal | null = null;
  await db.transaction(async (tx) => {
    // The same per-household lock PUT /settings and the budget passes take (the
    // owner's settings row, FOR UPDATE): two saves queue instead of interleaving.
    await lockOwnerPreferences(tx, ownerId, householdId);
    // Clearing needs no weekly item and no check: it only removes lines.
    if (wanted.length > 0) {
      const item = await readWeeklyHookItem(householdId, ownerId, tx);
      if (!item) {
        refusal = { code: "no_weekly_item", error: "There is no weekly everyday item to split" };
        return;
      }
      const problem = weeklySplitProblem(wanted, item.amountCents);
      if (problem) {
        refusal = {
          code: "invalid_split",
          error:
            problem === "sum_mismatch"
              ? "The lines must add up to the weekly amount"
              : problem === "duplicate_category"
                ? "Each category can appear once"
                : "Every amount must be more than 0",
        };
        return;
      }
      const cats = await tx
        .select({
          id: budgetCategoriesTable.id,
          kind: budgetCategoriesTable.kind,
          sourceKind: budgetCategoriesTable.sourceKind,
          excludeFromBudget: budgetCategoriesTable.excludeFromBudget,
          name: budgetCategoriesTable.name,
        })
        .from(budgetCategoriesTable)
        .where(eq(budgetCategoriesTable.householdId, householdId));
      // The month ignores a split on an income item, or one filed under a category
      // it cannot split from; storing one would only mislead.
      const own = cats.find((c) => c.id === item.categoryId);
      if (item.kind === "income" || !own || !ownCategoryUsable(own)) {
        refusal = { code: "item_not_splittable", error: "The weekly item must be an expense filed under an ordinary expense category" };
        return;
      }
      const ok = new Set(cats.filter(splittableCategory).map((c) => c.id));
      if (wanted.some((w) => !ok.has(w.categoryId))) {
        refusal = { code: "not_expense_category", error: "Each line must be one of this household's expense categories" };
        return;
      }
    }
    // One effective date for the whole split: kept when replacing a split, the
    // first of the household's current month when there is none yet.
    const [prior] = await tx
      .select({ effectiveFrom: weeklySplitLinesTable.effectiveFrom })
      .from(weeklySplitLinesTable)
      .where(eq(weeklySplitLinesTable.householdId, householdId))
      .orderBy(asc(weeklySplitLinesTable.effectiveFrom))
      .limit(1);
    const effectiveFrom = prior?.effectiveFrom ?? `${householdTodayISO().slice(0, 7)}-01`;
    await tx.delete(weeklySplitLinesTable).where(eq(weeklySplitLinesTable.householdId, householdId));
    if (wanted.length > 0) {
      await tx.insert(weeklySplitLinesTable).values(
        wanted.map((w) => ({ householdId, categoryId: w.categoryId, amount: (w.cents / 100).toFixed(2), effectiveFrom })),
      );
    }
  });
  if (refusal) {
    res.status(400).json(refusal);
    return;
  }
  res.json(weeklySplitView(await loadWeeklySplit(householdId, ownerId)));
});

router.get("/budget/categories", requireAuth, async (req, res): Promise<void> => {
  const householdId = req.householdId!;
  const userId = req.userId!;
  // (PR-E) Read-only: no seed, no system-category ensure (see prepareBudgetCategories).
  void userId;
  const rows = await db
    .select()
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId))
    .orderBy(asc(budgetCategoriesTable.sortOrder), asc(budgetCategoriesTable.name));
  res.json(rows);
});

router.post(
  "/budget/categories",
  requireAuth,
  async (req, res): Promise<void> => {
    await prepareBudgetCategories(req.householdId!, req.householdOwnerId!, req.userId!);
    const parsed = CreateCategoryBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const data = parsed.data;
    const [row] = await db
      .insert(budgetCategoriesTable)
      .values({
        userId: req.userId!,
        householdId: req.householdId!,
        name: data.name,
        kind: data.kind ?? "expense",
        groupName: data.groupName ?? "Other",
        sourceKind: data.sourceKind ?? "manual",
        sortOrder: data.sortOrder ?? 0,
      })
      .onConflictDoUpdate({
        target: [budgetCategoriesTable.householdId, budgetCategoriesTable.name],
        set: {
          kind: data.kind ?? "expense",
          ...(data.groupName ? { groupName: data.groupName } : {}),
          ...(data.sourceKind ? { sourceKind: data.sourceKind } : {}),
        },
      })
      .returning();
    res.status(201).json(row);
  },
);

// Task #692 — partial update for a category. Powers the Budget page's
// inline rename input and the up/down reorder buttons on My budget
// envelopes. Any field may be omitted; `name` collisions return 409 so
// the UI can surface a friendly "already taken" message and the user
// can re-edit without losing the input. We never let `name` be set to
// the system-managed "Uncategorized" label (it's the lazy-insert target
// for orphaned txns and renaming a user row over it would collapse two
// distinct buckets), and we coerce blank names to a 400 so the row's
// name never silently becomes "".
router.patch(
  "/budget/categories/:id",
  requireAuth,
  async (req, res): Promise<void> => {
    await prepareBudgetCategories(req.householdId!, req.householdOwnerId!, req.userId!);
    const params = UpdateCategoryParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = UpdateCategoryBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const householdId = req.householdId!;
    const [existing] = await db
      .select()
      .from(budgetCategoriesTable)
      .where(
        and(
          eq(budgetCategoriesTable.id, params.data.id),
          eq(budgetCategoriesTable.householdId, householdId),
        ),
      )
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: "category not found" });
      return;
    }
    const data = body.data;
    const updates: Record<string, unknown> = {};
    // (#692) Renames are restricted to sourceKind="manual" rows. The
    // auto_bills / auto_debts categories are rebuilt from their backing
    // recurring item / debt every time those change, so a rename here
    // would silently get clobbered and confuse the user. The frontend
    // already hides the rename affordance off those rows; this is the
    // server-side belt-and-suspenders.
    if (typeof data.name === "string") {
      if (existing.sourceKind !== "manual") {
        res.status(400).json({
          error:
            "Only manual categories can be renamed — bill- and debt-backed envelopes are managed automatically.",
        });
        return;
      }
      const trimmed = data.name.trim();
      if (!trimmed) {
        res.status(400).json({ error: "name cannot be blank" });
        return;
      }
      if (trimmed === UNCATEGORIZED_CATEGORY_NAME) {
        res.status(400).json({
          error: `name "${UNCATEGORIZED_CATEGORY_NAME}" is reserved`,
        });
        return;
      }
      // (#701) Pre-check duplicates so we return a friendly 409 with the
      // taken name in the message, instead of letting the (household_id,
      // name) unique index throw a generic 500. The UI surfaces this
      // verbatim as a destructive toast.
      if (trimmed !== existing.name) {
        const [dup] = await db
          .select({ id: budgetCategoriesTable.id })
          .from(budgetCategoriesTable)
          .where(
            and(
              eq(budgetCategoriesTable.householdId, householdId),
              eq(budgetCategoriesTable.name, trimmed),
            ),
          )
          .limit(1);
        if (dup && dup.id !== existing.id) {
          res.status(409).json({
            error: `A category named "${trimmed}" already exists.`,
          });
          return;
        }
      }
      updates.name = trimmed;
    }
    if (typeof data.sortOrder === "number") {
      updates.sortOrder = data.sortOrder;
    }
    if (Object.keys(updates).length === 0) {
      res.json(existing);
      return;
    }
    try {
      const [row] = await db
        .update(budgetCategoriesTable)
        .set(updates)
        .where(
          and(
            eq(budgetCategoriesTable.id, params.data.id),
            eq(budgetCategoriesTable.householdId, householdId),
          ),
        )
        .returning();
      if (!row) {
        res.status(404).json({ error: "not found" });
        return;
      }
      res.json(row);
    } catch (e) {
      // Race-condition fallback for the unique-name pre-check above.
      const msg = (e as Error).message ?? "";
      if (/unique|duplicate/i.test(msg) && typeof updates.name === "string") {
        res.status(409).json({
          error: `A category named "${updates.name}" already exists.`,
        });
        return;
      }
      throw e;
    }
  },
);

router.delete(
  "/budget/categories/:id",
  requireAuth,
  async (req, res): Promise<void> => {
    await prepareBudgetCategories(req.householdId!, req.householdOwnerId!, req.userId!);
    const params = DeleteCategoryParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    await db
      .delete(budgetCategoriesTable)
      .where(
        and(
          eq(budgetCategoriesTable.id, params.data.id),
          eq(budgetCategoriesTable.householdId, req.householdId!),
        ),
      );
    res.sendStatus(204);
  },
);

// Per-user gates for the lazy seed-defaults heal triggered from
// GET /budget/categories. The transaction body itself is fully
// idempotent, but on a fresh user it does ~50 inserts, so we only
// want to pay for it on the first /budget/categories hit per process.
//
// Three pieces of state cooperate:
//   - DONE: terminal "this user already has the seed". Skips all work.
//   - INFLIGHT: shared Promise for the currently-running seed attempt
//     so two concurrent first GETs from the same user share one pass
//     instead of double-seeding (which a Set-only gate would allow).
//   - FAILED_AT: cooldown timestamp so a persistent seed failure
//     doesn't hot-loop on every poll.
const ENSURE_SEEDED_DEFAULTS_DONE = new Set<string>();
const ENSURE_SEEDED_DEFAULTS_INFLIGHT = new Map<string, Promise<void>>();
const ENSURE_SEEDED_DEFAULTS_FAILED_AT = new Map<string, number>();
const ENSURE_SEEDED_DEFAULTS_FAILURE_COOLDOWN_MS = 60_000;

// Test hook: forget every once-per-process gate in this file, which is what a
// deploy does, so a test can run the one-time passes again in one process.
export function _resetBudgetOneTimePassGatesForTests(): void {
  HEAL_BILL_LINKS_DONE.clear();
  oneTimeEnsuresDone.clear();
  ENSURE_UNCATEGORIZED_DONE.clear();
  ENSURE_TRANSFER_DONE.clear();
  ENSURE_IGNORE_DONE.clear();
  ENSURE_SEEDED_DEFAULTS_DONE.clear();
  ENSURE_SEEDED_DEFAULTS_INFLIGHT.clear();
  ENSURE_SEEDED_DEFAULTS_FAILED_AT.clear();
}

type SeedDefaultsResult = {
  categoriesInserted: number;
  linesInserted: number;
  mappingRulesInserted: number;
  alreadySeeded: boolean;
};

// The full default seed, unchanged: categories, the May 2026 month and lines,
// bills and mapping rules, each filled in by name. Its only caller is
// seedDefaultsOnce, which runs it inside its own transaction (this body is a
// savepoint there) and only for a household that has never been seeded.
async function seedDefaultsForUser(
  outer: BudgetTx,
  householdId: string,
  userId: string,
): Promise<SeedDefaultsResult> {
  return outer.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(budgetCategoriesTable)
        .where(eq(budgetCategoriesTable.householdId, householdId));
      const byName = new Map(existing.map((c) => [c.name, c]));

      let categoriesInserted = 0;
      const sortOrderByGroup = new Map<string, number>();
      SEED_GROUP_ORDER.forEach((g, i) => sortOrderByGroup.set(g, i * 100));

      for (let i = 0; i < SEED_CATEGORIES.length; i++) {
        const seed = SEED_CATEGORIES[i]!;
        const groupBase = sortOrderByGroup.get(seed.groupName) ?? 9999;
        const sortOrder = groupBase + i;
        const cur = byName.get(seed.name);
        if (!cur) {
          // onConflictDoUpdate keeps the seed transaction safe when
          // another code path (e.g. ensureUncategorizedCategory called
          // from POST /transactions) has already inserted a row with
          // the same (householdId, name) before this lazy seed fires. The
          // update is a no-op shape-wise; we just need a returning row
          // to populate byName for downstream budget_lines linking.
          const [row] = await tx
            .insert(budgetCategoriesTable)
            .values({
              userId,
              householdId,
              name: seed.name,
              kind: seed.kind,
              groupName: seed.groupName,
              sourceKind: seed.sourceKind,
              sortOrder,
              excludeFromBudget: seed.excludeFromBudget ?? false,
            })
            .onConflictDoUpdate({
              target: [budgetCategoriesTable.householdId, budgetCategoriesTable.name],
              set: {
                groupName: seed.groupName,
                sourceKind: seed.sourceKind,
                kind: seed.kind,
                excludeFromBudget: seed.excludeFromBudget ?? false,
                sortOrder,
              },
            })
            .returning();
          if (row) byName.set(row.name, row);
          categoriesInserted++;
        } else if (
          cur.groupName !== seed.groupName ||
          cur.sourceKind !== seed.sourceKind ||
          cur.kind !== seed.kind ||
          cur.excludeFromBudget !== (seed.excludeFromBudget ?? false)
        ) {
          // Backfill metadata for existing categories without overwriting their identity.
          await tx
            .update(budgetCategoriesTable)
            .set({
              groupName: seed.groupName,
              sourceKind: seed.sourceKind,
              kind: seed.kind,
              excludeFromBudget: seed.excludeFromBudget ?? false,
              sortOrder,
            })
            .where(eq(budgetCategoriesTable.id, cur.id));
        }
      }

      // Ensure budget month row.
      await tx
        .insert(budgetMonthsTable)
        .values({ userId, householdId, monthStart: SEED_MONTH })
        .onConflictDoNothing();

      // Seed recurring items that back auto_bills budget categories.
      // Bills link by `categoryName` (so the recurring row name and category
      // name can differ); legacy/income items fall back to a name match.
      // Idempotent skip-by-name at the *group* level: if the household already
      // has any recurring row with a given seed name we leave the entire
      // group untouched (preserves user edits). Duplicate names in the seed
      // (e.g. two PlayStation Network rows on day 5 / day 16) are still
      // inserted atomically on a fresh household because the existence check
      // runs against the pre-seed table snapshot only.
      const existingRecurring = await tx
        .select()
        .from(recurringItemsTable)
        .where(eq(recurringItemsTable.householdId, householdId));
      const existingRecurringNames = new Set(existingRecurring.map((r) => r.name));
      for (const r of SEED_RECURRING_ITEMS) {
        if (existingRecurringNames.has(r.name)) continue;
        const cat = byName.get(r.categoryName ?? r.name);
        await tx.insert(recurringItemsTable).values({
          userId,
          householdId,
          name: r.name,
          kind: r.kind,
          amount: r.amount,
          frequency: r.frequency,
          dayOfMonth: r.dayOfMonth,
          anchorDate: r.anchorDate,
          active: "true",
          categoryId: cat?.id ?? null,
        });
      }

      const existingLines = await tx
        .select()
        .from(budgetLinesTable)
        .where(
          and(
            eq(budgetLinesTable.householdId, householdId),
            eq(budgetLinesTable.monthStart, SEED_MONTH),
          ),
        );
      const lineByCat = new Map(existingLines.map((l) => [l.categoryId, l]));

      let linesInserted = 0;
      for (const seed of SEED_CATEGORIES) {
        // (#474) Excluded categories (e.g. Uncategorized) never get a
        // budget_lines row — they're not part of the budget.
        if (seed.excludeFromBudget) continue;
        const cat = byName.get(seed.name);
        if (!cat) continue;
        const cur = lineByCat.get(cat.id);
        if (!cur) {
          await tx
            .insert(budgetLinesTable)
            .values({
              userId,
              householdId,
              monthStart: SEED_MONTH,
              categoryId: cat.id,
              plannedAmount: seed.planned,
              note: seed.note,
            })
            .onConflictDoNothing({
              target: [
                budgetLinesTable.householdId,
                budgetLinesTable.monthStart,
                budgetLinesTable.categoryId,
              ],
            });
          linesInserted++;
        } else if (cur.note == null && seed.note != null) {
          // Backfill missing notes only; do not overwrite planned amount.
          await tx
            .update(budgetLinesTable)
            .set({ note: seed.note })
            .where(eq(budgetLinesTable.id, cur.id));
        }
      }

      // Seed mapping rules. Idempotent on (householdId, pattern) — we skip seeding
      // any pattern the household already has a rule for. Existing user-created
      // rules (including different categoryId mappings for the same pattern)
      // are left untouched so manual customizations survive re-seeds.
      const existingRules = await tx
        .select()
        .from(mappingRulesTable)
        .where(eq(mappingRulesTable.householdId, householdId));
      const existingPatterns = new Set(
        existingRules.map((r) => r.pattern.toLowerCase()),
      );
      let mappingRulesInserted = 0;
      // (WP5b) Each starter rule is recorded as "seeded" by the seed, in this
      // same transaction.
      const seededRules: RuleChange[] = [];
      for (const seed of SEED_MAPPING_RULES) {
        if (existingPatterns.has(seed.pattern.toLowerCase())) continue;
        const cat = byName.get(seed.categoryName);
        if (!cat) continue;
        const [seeded] = await tx
          .insert(mappingRulesTable)
          .values({
            userId,
            householdId,
            pattern: seed.pattern,
            matchType: "contains",
            categoryId: cat.id,
            priority: SEED_MAPPING_PRIORITY,
          })
          .returning();
        seededRules.push({
          householdId,
          ruleId: seeded!.id,
          action: "seeded",
          actor: SEED_ACTOR,
          previous: null,
          next: ruleSnapshot(seeded!),
        });
        mappingRulesInserted++;
      }
      await recordRuleChanges(tx, seededRules);

      return {
        categoriesInserted,
        linesInserted,
        mappingRulesInserted,
        alreadySeeded:
          categoriesInserted === 0 &&
          linesInserted === 0 &&
          mappingRulesInserted === 0,
      };
    });
}

// Server-owned preference key (routes/settings.ts SERVER_OWNED_PREFERENCE_KEYS):
// when the household's defaults were settled, as an ISO timestamp. Written
// once, either with the full seed or instead of it.
const DEFAULTS_SEEDED_KEY = "defaultsSeededAt";

// Categories the server makes on its own, which say nothing about whether the
// household has been set up: the three system rows, the Avalanche payment row
// (every month read makes it) and one auto_debts row per active debt (every
// month read syncs them). A month read can land before the first category read
// on a brand-new household, so these must not block its first seed.
const SERVER_MADE_CATEGORY_NAMES = [
  UNCATEGORIZED_CATEGORY_NAME,
  TRANSFER_CATEGORY_NAME,
  IGNORE_CATEGORY_NAME,
  AVALANCHE_PAYMENT_NAME,
];

const NOTHING_SEEDED: SeedDefaultsResult = {
  categoriesInserted: 0,
  linesInserted: 0,
  mappingRulesInserted: 0,
  alreadySeeded: true,
};

// ⚠️ Owner decision 3, extended: a deploy must never re-create a category, bill
// or rule the household deleted. The seed used to run whenever any seed
// category name was missing, and the in-process gate is empty after every
// deploy, so a deleted "Entertainment" or "Weekly Spend" came back on the first
// category read after each deploy.
//
// The defaults are now settled once per household, decided under the owner's
// settings row lock (the lock PUT /settings takes):
//   - marker present → nothing.
//   - no marker, and the household has any category it made (not a
//     SERVER_MADE_CATEGORY_NAMES row, not auto_debts), any recurring item or
//     any mapping rule → write the marker, seed NOTHING. This is every
//     household seeded before the marker existed.
//   - no marker and none of those → the full seed exactly as before, then the
//     marker, in one transaction (a failed seed leaves no marker).
// The marker is written with jsonb_set, so no other preference key changes.
async function seedDefaultsOnce(
  householdId: string,
  householdOwnerId: string,
  userId: string,
): Promise<SeedDefaultsResult> {
  // Cheap unlocked read first: the common case is a written marker.
  const [s] = await db
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, householdOwnerId));
  const stored = (s?.preferences as Record<string, unknown> | null) ?? null;
  if (stored && stored[DEFAULTS_SEEDED_KEY] != null) return NOTHING_SEEDED;

  return db.transaction(async (tx) => {
    const prefs = await lockOwnerPreferences(tx, householdOwnerId, householdId);
    // Another request may have settled the defaults while this one waited.
    if (prefs[DEFAULTS_SEEDED_KEY] != null) return NOTHING_SEEDED;

    const [ownCategory] = await tx
      .select({ id: budgetCategoriesTable.id })
      .from(budgetCategoriesTable)
      .where(
        and(
          eq(budgetCategoriesTable.householdId, householdId),
          notInArray(budgetCategoriesTable.name, SERVER_MADE_CATEGORY_NAMES),
          ne(budgetCategoriesTable.sourceKind, "auto_debts"),
        ),
      )
      .limit(1);
    const [recurringItem] = await tx
      .select({ id: recurringItemsTable.id })
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId))
      .limit(1);
    const [mappingRule] = await tx
      .select({ id: mappingRulesTable.id })
      .from(mappingRulesTable)
      .where(eq(mappingRulesTable.householdId, householdId))
      .limit(1);

    let result = NOTHING_SEEDED;
    if (ownCategory || recurringItem || mappingRule) {
      logger.info(
        {
          householdId,
          hasCategories: Boolean(ownCategory),
          hasRecurringItems: Boolean(recurringItem),
          hasMappingRules: Boolean(mappingRule),
        },
        "[budget] defaults marker was missing; household already has its own data, so only the marker was written and nothing was seeded",
      );
    } else {
      result = await seedDefaultsForUser(tx, householdId, userId);
      logger.info(
        { householdId, ...result },
        "[budget] seeded the defaults for an empty household and wrote the marker",
      );
    }
    await tx
      .update(settingsTable)
      .set({
        preferences: sql`jsonb_set(${settingsTable.preferences}, '{defaultsSeededAt}', to_jsonb(${new Date().toISOString()}::text), true)`,
      })
      .where(eq(settingsTable.userId, householdOwnerId));
    return result;
  });
}

// (#594-followup) Lazy-trigger the seed on the first read, so e2e
// specs that just call GET /budget/categories (and poll for length>0)
// see the full default seed without depending on the frontend
// useEffect that fires on /budget mount. Per-process gated; the
// household-level decision is seedDefaultsOnce's.
async function ensureSeededDefaults(
  householdId: string,
  householdOwnerId: string,
  userId: string,
): Promise<void> {
  if (ENSURE_SEEDED_DEFAULTS_DONE.has(householdId)) return;
  const existingInflight = ENSURE_SEEDED_DEFAULTS_INFLIGHT.get(householdId);
  if (existingInflight) {
    // Concurrent first-hit: piggy-back on the in-flight attempt instead of
    // running a second seed transaction in parallel (which would duplicate
    // ~50 inserts and risk unique-constraint races on the seed rows).
    await existingInflight;
    return;
  }
  const failedAt = ENSURE_SEEDED_DEFAULTS_FAILED_AT.get(householdId);
  if (
    failedAt !== undefined &&
    Date.now() - failedAt < ENSURE_SEEDED_DEFAULTS_FAILURE_COOLDOWN_MS
  ) {
    // Recent failure: don't hot-loop on every poll. The cooldown still
    // expires on its own so a transient DB blip eventually self-heals
    // on the next /budget/categories hit.
    return;
  }
  const attempt = (async () => {
    // It no longer fills in missing seed names: that re-created whatever the
    // household had deleted, on every deploy. The categories the server makes
    // before a first seed (system rows, Avalanche payment, auto_debts) do not
    // block it, which was the partial-seed bug the old name check fixed.
    try {
      await seedDefaultsOnce(householdId, householdOwnerId, userId);
      ENSURE_SEEDED_DEFAULTS_DONE.add(householdId);
      ENSURE_SEEDED_DEFAULTS_FAILED_AT.delete(householdId);
    } catch (err) {
      ENSURE_SEEDED_DEFAULTS_FAILED_AT.set(householdId, Date.now());
      console.error("[budget] ensureSeededDefaults failed", {
        householdId,
        userId,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  })();
  ENSURE_SEEDED_DEFAULTS_INFLIGHT.set(householdId, attempt);
  try {
    await attempt;
  } finally {
    ENSURE_SEEDED_DEFAULTS_INFLIGHT.delete(householdId);
  }
}

type BudgetLineRow = typeof budgetLinesTable.$inferSelect;
type BudgetCategoryRow = typeof budgetCategoriesTable.$inferSelect;

/**
 * (PR-E) For every MANUAL category that doesn't yet have a line for `monthStart`,
 * clone its most recent prior month's planned amount + note. Auto-pulled
 * categories (auto_bills / auto_debts) are skipped: their amounts derive from
 * Bills / Debts on each request.
 *
 * `persist: false` (the GET) returns the lines with the carried ones added in
 * memory (`id` null, as the response already allows) and writes nothing.
 * `persist: true` (prepareBudgetMonth) inserts them and re-reads.
 */
async function carryForwardLines(opts: {
  householdId: string;
  userId: string;
  monthStart: string;
  cats: BudgetCategoryRow[];
  lines: BudgetLineRow[];
  persist: boolean;
}): Promise<BudgetLineRow[]> {
  const { householdId, userId, monthStart, cats, lines, persist } = opts;
  const manualCategoryIds = cats.filter((c) => c.sourceKind === "manual").map((c) => c.id);
  if (manualCategoryIds.length === 0) return lines;
  const haveLineForCat = new Set(
    lines.filter((l) => manualCategoryIds.includes(l.categoryId)).map((l) => l.categoryId),
  );
  const missingManualIds = manualCategoryIds.filter((id) => !haveLineForCat.has(id));
  if (missingManualIds.length === 0) return lines;

  // One query, one row per category (window function).
  const priorLines = await db.execute<{
    category_id: string;
    planned_amount: string;
    note: string | null;
  }>(sql`
    SELECT category_id, planned_amount, note
    FROM (
      SELECT
        category_id,
        planned_amount,
        note,
        ROW_NUMBER() OVER (
          PARTITION BY category_id
          ORDER BY month_start DESC
        ) AS rn
      FROM budget_lines
      WHERE household_id = ${householdId}
        AND month_start < ${monthStart}
        AND category_id IN (${sql.join(
          missingManualIds.map((id) => sql`${id}`),
          sql`, `,
        )})
    ) t
    WHERE rn = 1
  `);
  // node-postgres returns a QueryResult with `.rows`; older drizzle typings
  // sometimes hint an array directly. Handle both shapes.
  const carry = (
    Array.isArray(priorLines)
      ? priorLines
      : ((priorLines as unknown as { rows?: unknown[] }).rows ?? [])
  ) as Array<{ category_id: string; planned_amount: string; note: string | null }>;
  if (carry.length === 0) return lines;

  if (!persist) {
    const epoch = new Date(0);
    const synthetic = carry.map(
      (l) =>
        ({
          id: null,
          userId,
          householdId,
          monthStart,
          categoryId: l.category_id,
          plannedAmount: l.planned_amount,
          note: l.note,
          pinned: false,
          createdAt: epoch,
        }) as unknown as BudgetLineRow,
    );
    return [...lines, ...synthetic];
  }

  await db
    .insert(budgetMonthsTable)
    .values({ userId, householdId, monthStart })
    .onConflictDoNothing();
  await db
    .insert(budgetLinesTable)
    .values(
      carry.map((l) => ({
        userId,
        householdId,
        monthStart,
        categoryId: l.category_id,
        plannedAmount: l.planned_amount,
        note: l.note,
      })),
    )
    .onConflictDoNothing({
      target: [budgetLinesTable.householdId, budgetLinesTable.monthStart, budgetLinesTable.categoryId],
    });
  return db
    .select()
    .from(budgetLinesTable)
    .where(and(eq(budgetLinesTable.householdId, householdId), eq(budgetLinesTable.monthStart, monthStart)));
}

/**
 * (PR-E) What `GET /budget/categories` used to do on the way to answering, for
 * the callers that may write: the default seed (a never-seeded household only,
 * once) and the system categories (Uncategorized, Transfer, Ignore). The budget
 * category WRITE routes run it first, so the first write to a never-seeded
 * household is what seeds it; a read no longer does.
 */
export async function prepareBudgetCategories(
  householdId: string,
  householdOwnerId: string,
  userId: string,
  opts: { seed?: boolean } = {},
): Promise<void> {
  if (opts.seed !== false) await ensureSeededDefaults(householdId, householdOwnerId, userId);
  await ensureUncategorizedCategory(householdId, userId);
  await ensureTransferCategory(householdId, userId);
  await ensureIgnoreCategory(householdId, userId);
}

/**
 * (PR-E) EVERYTHING `GET /budget/months/:monthStart` USED TO WRITE, in the
 * order it wrote it, for the callers that may write: `POST /budget/lines`, the
 * pin routes (via `snapshotAutoLinesForMonth`) and the nightly
 * `metrics.snapshot` job. Idempotent; the once-per-process gates are the ones
 * the GET used.
 *
 *   v2 category migration + system categories (once per process) → May-2026
 *   gate → auto_debts → bill links → auto_bills → Avalanche payment line →
 *   carry-forward lines for `monthStart`.
 *
 * It does not seed (see `prepareBudgetCategories`).
 */
export async function prepareBudgetMonth(
  householdId: string,
  householdOwnerId: string,
  userId: string,
  monthStart: string,
): Promise<void> {
  // Below the data floor there is nothing to prepare (the GET answers empty).
  if (monthStart < "2026-04-01") return;
  if (!oneTimeEnsuresDone.has(householdId)) {
    await migrateBudgetCategoriesV2(householdId, householdOwnerId, userId);
    await ensureUncategorizedCategory(householdId, userId);
    await ensureTransferCategory(householdId, userId);
    await ensureIgnoreCategory(householdId, userId);
    oneTimeEnsuresDone.add(householdId);
  }
  if (monthStart === MAY_2026_MONTH) await reconcileMay2026Amounts(householdId, householdOwnerId);
  await syncAutoDebtCategories(householdId, userId, monthStart);
  await healLegacyRecurringBillLinks(householdId);
  await syncAutoBillsFromRecurring(householdId, userId);
  await syncAvalanchePaymentCategory(householdId, householdOwnerId, monthStart);
  const [allCats, lines] = await Promise.all([
    db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId)),
    db
      .select()
      .from(budgetLinesTable)
      .where(and(eq(budgetLinesTable.householdId, householdId), eq(budgetLinesTable.monthStart, monthStart))),
  ]);
  await carryForwardLines({
    householdId,
    userId,
    monthStart,
    cats: allCats.filter((c) => !c.excludeFromBudget),
    lines,
    persist: true,
  });
}

router.post(
  "/budget/seed-defaults",
  requireAuth,
  async (req, res): Promise<void> => {
    // The web calls this when the category list has no budget row. Same rule
    // as the lazy seed: only a never-seeded, empty household is seeded.
    const result = await seedDefaultsOnce(
      req.householdId!,
      req.householdOwnerId!,
      req.userId!,
    );
    ENSURE_SEEDED_DEFAULTS_DONE.add(req.householdId!);
    res.json(result);
  },
);

// POST /budget/seed-bills is gone (2026-09-15, owner decision). It topped up
// the seed bills by name, so it re-added bills the household had deleted.
// Starter bills now come only from seedDefaultsOnce, once per household.

router.get(
  "/budget/months/:monthStart",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = GetBudgetMonthParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    res.json(
      await buildBudgetMonthView(
        { householdId: req.householdId!, householdOwnerId: req.householdOwnerId!, userId: req.userId!, log: req.log },
        params.data.monthStart,
      ),
    );
  },
);

/** (Q2) Who asks for a Budget month: the household, its owner, the signed-in user, and the request's log. */
export interface BudgetMonthViewContext {
  householdId: string;
  householdOwnerId: string;
  userId: string;
  log?: { warn?: (obj: unknown, msg?: string) => void } | undefined;
}

/**
 * ⭐ `GET /budget/months/:monthStart`'s whole answer — the handler's body,
 * moved here unchanged (Q2) so a proposed fix's dry run reads the Budget month
 * through the very same code. `opts.overlay` (a dry run only) reads the month's
 * rows as the fix would leave them (`patchRows` / `patchSupersede`); without it
 * nothing differs from the route. Writes nothing.
 */
export async function buildBudgetMonthView(
  ctx: BudgetMonthViewContext,
  monthStart: string,
  opts: { overlay?: CorrectionOverlay | null } = {},
) {
    // Hard floor: data starts April 2026. A bookmarked URL or stale client
    // requesting an earlier month gets an empty payload rather than a
    // computed (and meaningless) view. Skipped before any work below.
    if (monthStart < "2026-04-01") {
      return {
        monthStart,
        note: null,
        lines: [],
        groups: [],
        summary: {
          income: { budget: "0.00", actual: "0.00" },
          expenses: { budget: "0.00", actual: "0.00" },
          net: { budget: "0.00", actual: "0.00" },
          percentSpent: { budget: "0.0", actual: "0.0" },
        },
        // Below the floor there is nothing to roll up, but the shape must
        // still be the shape — the page reads these unconditionally.
        planBySource: rollUpPlanBySource([]),
        allowance: buildAllowanceRollup([], { weekly: "0", monthly: "0", unplanned: "0" }, 30),
        replacedPendingIds: [],
        inheritedCategories: [],
        spendingReconciliation: null,
      };
    }

    const householdId = ctx.householdId;
    const householdOwnerId = ctx.householdOwnerId;
    const userId = ctx.userId;

    // (PR-E) A GET WRITES NOTHING. The ensure / migrate / sync passes that used
    // to run here (system categories, the v2 category migration, the auto_debts
    // sync, the auto_bills sync, the Avalanche payment line, the carry-forward
    // lines) now run in `prepareBudgetMonth`: from the budget and debt WRITE
    // routes and from the nightly `metrics.snapshot` job. This read derives
    // every figure from what is stored (planned amounts for auto categories are
    // computed below from Bills and Debts; a carried-forward line is computed in
    // memory) so the response for an already-synced household is unchanged.

    const [month] = await db
      .select()
      .from(budgetMonthsTable)
      .where(
        and(
          eq(budgetMonthsTable.householdId, householdId),
          eq(budgetMonthsTable.monthStart, monthStart),
        ),
      );

    const allCats = await db
      .select()
      .from(budgetCategoriesTable)
      .where(eq(budgetCategoriesTable.householdId, householdId))
      .orderBy(asc(budgetCategoriesTable.sortOrder), asc(budgetCategoriesTable.name));

    // (#474) Filter out `exclude_from_budget` categories (today: just the
    // system-managed "Uncategorized" row) before computing planned/actual
    // roll-ups. Their actuals contribute to nothing — same treatment as
    // transfers. They never appear as a line, in a group, or in the
    // month-summary totals.
    const cats = allCats.filter((c) => !c.excludeFromBudget);

    let lines = await db
      .select()
      .from(budgetLinesTable)
      .where(
        and(
          eq(budgetLinesTable.householdId, householdId),
          eq(budgetLinesTable.monthStart, monthStart),
        ),
      );

    // Carry-forward: a MANUAL category with no line this month shows the most
    // recent prior month's planned amount + note. Computed in memory here
    // (`persist: false`); `prepareBudgetMonth` is what stores it.
    lines = await carryForwardLines({ householdId, userId, monthStart, cats, lines, persist: false });

    // Source-derived planned amounts for auto categories. We compute these
    // on the fly from Bills (recurring_items) and Debts so they always reflect
    // the current source values, regardless of what (if anything) was carried
    // forward into this month's budget_lines.
    const monthEndStr0 = monthEndExclusive(monthStart);
    const monthFromDate = parseISO(monthStart);
    const monthToDate = addDays(parseISO(monthEndStr0), -1);

    const autoDebtCats = cats.filter((c) => c.sourceKind === "auto_debts");

    const autoPlannedByCat = new Map<string, string>();
    const billBackedCatIds = new Set<string>();
    type LinkedBill = {
      id: string;
      name: string;
      amount: string;
      frequency: string;
      eventCount: number;
      // (STAGE 10) How a weekly everyday figure was made, so a screen never recomputes it.
      basis?: "days";
      daysInMonth?: number;
      weeklyAmount?: string;
    };
    const linkedBillsByCat = new Map<string, LinkedBill[]>();

    // Roll every active recurring item (bills + income + one-off) into the
    // category it points at, regardless of that category's source_kind.
    // Manual categories with linked bills become "bill-backed": their
    // planned amount is the sum of expanded events for the viewed month
    // instead of the manually-entered budget_lines value. This is what
    // lets a user assign State Farm + TruStage to "Insurance" and see the
    // sum on the Budget page automatically.
    {
      const catIdSet = new Set(cats.map((c) => c.id));
      const recurring = await db
        .select()
        .from(recurringItemsTable)
        .where(eq(recurringItemsTable.householdId, householdId));
      const sums = new Map<string, number>();
      // ⭐ (WSPLIT) The weekly hook item's occurrences go to the categories of the
      // household's weekly split, when it is a valid split of the item's current
      // amount over categories this month shows (expense, hand-planned). No split,
      // an invalid one, or one naming a category not shown here: as ever.
      const weeklyHook = await readWeeklyHookItem(householdId, ctx.householdOwnerId);
      let weeklySplit = usableWeeklySplit(
        await loadWeeklySplit(householdId, ctx.householdOwnerId),
        cats,
        fmtISO(monthToDate),
      );
      // A pinned month, or a pinned line on the item's own category or on a split
      // category, is a snapshot of what the plan showed without a split: the split
      // steps aside for that month so the answer is what it always was.
      if (
        weeklySplit &&
        (month?.pinned === true ||
          lines.some(
            (l) =>
              l.pinned === true &&
              (l.categoryId === weeklySplit!.itemCategoryId || weeklySplit!.lines.some((x) => x.categoryId === l.categoryId)),
          ))
      ) {
        weeklySplit = null;
      }
      for (const r of recurring) {
        if (r.active === "false" || isPastOneTime(r, householdTodayISO())) continue;
        if (!r.categoryId || !catIdSet.has(r.categoryId)) continue;
        const events = expandItem(r, monthFromDate, monthToDate);
        if (countsByDays(weeklyHook, r)) {
          // ⭐ (STAGE 10) The weekly everyday item counts BY DAYS in the month plan
          // (amount x days / 7, whole cents); every other item counts on its dates.
          // With a usable split the lines share that total by largest remainder.
          const plan = weeklyHookMonthShares({
            weeklyCents: dollarsToCents(Math.abs(Number(r.amount) || 0)),
            monthFromISO: fmtISO(monthFromDate),
            monthToISO: fmtISO(monthToDate),
            split: weeklySplit && r.id === weeklySplit.itemId ? weeklySplit : null,
            ownCategoryId: r.categoryId,
            occurrenceDates: events.map((e) => e.date),
          });
          for (const row of plan.rows) {
            sums.set(row.categoryId, (sums.get(row.categoryId) ?? 0) + row.cents / 100);
            billBackedCatIds.add(row.categoryId);
            const arr = linkedBillsByCat.get(row.categoryId) ?? [];
            arr.push({
              id: r.id,
              name: r.name,
              amount: (row.cents / 100).toFixed(2),
              frequency: r.frequency ?? "monthly",
              eventCount: row.count,
              basis: "days",
              daysInMonth: plan.daysInMonth,
              weeklyAmount: (row.weeklyCents / 100).toFixed(2),
            });
            linkedBillsByCat.set(row.categoryId, arr);
          }
          continue;
        }
        if (weeklySplit && r.id === weeklySplit.itemId) {
          // A hook item that is not weekly (or is income): the split divides its
          // occurrences as it always did.
          const shares = weeklySplitShares(weeklySplit, r.categoryId, events);
          for (const [catId, v] of shares) {
            sums.set(catId, (sums.get(catId) ?? 0) + v.cents / 100);
            billBackedCatIds.add(catId);
            const arr = linkedBillsByCat.get(catId) ?? [];
            arr.push({
              id: r.id,
              name: r.name,
              amount: (v.cents / 100).toFixed(2),
              frequency: r.frequency ?? "monthly",
              eventCount: v.count,
            });
            linkedBillsByCat.set(catId, arr);
          }
          continue;
        }
        let total = 0;
        for (const ev of events) total += Math.abs(ev.amount);
        if (events.length > 0) {
          sums.set(r.categoryId, (sums.get(r.categoryId) ?? 0) + total);
        } else if (!sums.has(r.categoryId)) {
          // Item is linked to this category but produces no events this
          // month (e.g. one-time bill in a different month, biweekly with
          // 0 hits). The category still counts as bill-backed so the line
          // shows $0.00 from bills rather than the carried-forward amount.
          sums.set(r.categoryId, 0);
        }
        billBackedCatIds.add(r.categoryId);
        const arr = linkedBillsByCat.get(r.categoryId) ?? [];
        arr.push({
          id: r.id,
          name: r.name,
          amount: total.toFixed(2),
          frequency: r.frequency ?? "monthly",
          eventCount: events.length,
        });
        linkedBillsByCat.set(r.categoryId, arr);
      }
      for (const [catId, total] of sums) {
        autoPlannedByCat.set(catId, total.toFixed(2));
      }
    }

    if (autoDebtCats.length > 0) {
      const debts = await db
        .select()
        .from(debtsTable)
        .where(eq(debtsTable.householdId, householdId));
      const activeDebts = debts
        .filter((d) => d.status === "active")
        .sort((a, b) => b.name.length - a.name.length);
      for (const cat of autoDebtCats) {
        const match = activeDebts.find((d) => cat.name.includes(d.name));
        if (match) {
          autoPlannedByCat.set(cat.id, parseFloat(match.minPayment).toFixed(2));
        }
      }
    }

    const monthEndStr = monthEndExclusive(monthStart);

    // ⭐ (PR-D, owner decisions 6 and 14) A PENDING PURCHASE COUNTS ONCE, AND A
    // POSTED ROW CARRIES THE FILING OF THE PENDING ROW IT REPLACED — Spending's
    // rule, from the same two helpers.
    //   - "When they post, replace the pending version and adjust for the final
    //     amount": a $40 pending charge that posts at $48 is $48, not $88. A
    //     replaced pending row counts in NO figure below.
    //   - Sync inserts the posted row bare (no category, no allowance flag). It
    //     counts under the pending row's filing wherever it lacks its own
    //     (`effectiveFiling`, review H1); a posted row filed on its own keeps
    //     its own (review M2). Read-time only — nothing is written.
    //   - Pairs come from `findSupersededPendingForRange`: the whole-ledger
    //     answer for rows in this month, read from a window around it, and
    //     skipped when no pending row is in reach (review M3).
    //
    // ⚠️ ONE SNAPSHOT (review NIT6): the pending-row check, the pairing and the
    // month's rows are read in one REPEATABLE READ, read-only transaction, so a
    // sync landing mid-read cannot pair rows the totals never saw.
    //
    // Bank-style sources (Plaid bank, manual, import): NEGATIVE amounts are
    // spend, POSITIVE are inflow. Amex (`source='amex'`, Task #93/#130): the
    // reverse. Transfers are excluded from both. Arithmetic: `budgetActuals.ts`.
    const snapshot = await db.transaction(
      async (tx) => {
        const supersede = await findSupersededPendingForRange(
          householdId,
          monthStart,
          addDaysISO(monthEndStr, -1),
          tx,
        );
        const monthRows = await tx
          .select({
            id: transactionsTable.id,
            description: transactionsTable.description,
            source: transactionsTable.source,
            amount: transactionsTable.amount,
            pending: transactionsTable.pending,
            isTransfer: transactionsTable.isTransfer,
            isExternalCardPayment: transactionsTable.isExternalCardPayment,
            categoryId: transactionsTable.categoryId,
            weeklyAllowance: transactionsTable.weeklyAllowance,
            monthlyAllowance: transactionsTable.monthlyAllowance,
            unplannedAllowance: transactionsTable.unplannedAllowance,
            weeklyBucket: transactionsTable.weeklyBucket,
            reimbursable: transactionsTable.reimbursable,
            debtId: transactionsTable.debtId,
            // (round 4, review H1/H2) THE signal `effectiveFiling` decides
            // hand-vs-automatic and transfer inheritance from.
            isTransferUserOverridden: transactionsTable.isTransferUserOverridden,
            // (WP6) What the one spending rule reads beside the filing, so the
            // month's reconciliation with household spending uses these rows.
            occurredOn: transactionsTable.occurredOn,
            plaidAccountId: transactionsTable.plaidAccountId,
            pfcDetailed: transactionsTable.pfcDetailed,
          })
          .from(transactionsTable)
          .where(
            and(
              eq(transactionsTable.householdId, householdId),
              sql`${transactionsTable.occurredOn} >= ${monthStart}`,
              sql`${transactionsTable.occurredOn} < ${monthEndStr}`,
            ),
          );
        // (Q2) A dry run reads the rows and the pairs' filing as a proposed fix would leave them.
        return { supersede: patchSupersede(supersede, opts.overlay), monthRows: patchRows(monthRows, opts.overlay) };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    // (round 4) A hand filing on a pending row beats an automatic one on its
    // posted row, decided from the stored `isTransferUserOverridden` flag —
    // never by re-reading mapping rules (review H1).
    const uncategorizedIds = uncategorizedCategoryIds(allCats);
    // (PR-A) Category totals of split rows come from their splits.
    const splitParts = expandSplits(
      snapshot.monthRows,
      await loadSplitsByTxn(householdId, { from: monthStart, to: addDaysISO(monthEndStr, -1) }),
    );
    const monthSpend = aggregateBudgetMonth(
      snapshot.monthRows,
      snapshot.supersede,
      { uncategorizedIds },
      splitParts,
    );
    const replacedInMonth = monthSpend.replacedPendingIds;

    type SourceBucket = { source: string; count: number; amount: number };
    const spendByCat = new Map(
      Array.from(monthSpend.byCategory, ([id, a]) => [id, a.spend] as const),
    );
    const inflowByCat = new Map(
      Array.from(monthSpend.byCategory, ([id, a]) => [id, a.inflow] as const),
    );
    // A source's badge describes the source, not its posting state: both halves
    // are merged per (category, source) before the spend-else-inflow pick.
    const breakdownByCat = new Map<string, SourceBucket[]>();
    for (const [categoryId, { sources }] of monthSpend.byCategory) {
      breakdownByCat.set(
        categoryId,
        Array.from(sources.entries()).map(([source, s]) => ({
          source,
          count: s.count,
          amount: (s.spend > 0 ? s.spend : s.inflow) / 100,
        })),
      );
    }
    const linesByCat = new Map(lines.map((l) => [l.categoryId, l]));

    const monthPinned = month?.pinned === true;
    const responseLines = cats.map((c) => {
      const line = linesByCat.get(c.id);
      // (PR-D) posted + still-pending, in cents. A replaced pending row is in
      // neither half: the query above never saw it.
      const actualSplit = (c.kind === "income" ? inflowByCat : spendByCat).get(
        c.id,
      ) ?? { posted: 0, pending: 0 };
      const actualAmount = (
        (actualSplit.posted + actualSplit.pending) /
        100
      ).toFixed(2);
      const derived = autoPlannedByCat.get(c.id);
      // For auto-pulled categories, the user can "pin" a month — or an
      // individual line — so the persisted budget_lines value is preferred
      // over the live Bills/Debts derivation. This lets the user lock in
      // a monthly amount (e.g. one paycheck of $4,499.99) instead of the
      // 2–3 biweekly events that the recurring-item expansion would yield
      // for some months. Manual categories are unaffected. (task #115)
      // A category is "auto-derived" when it's an auto_bills/auto_debts row
      // (paychecks, debt mins) OR it's a manual category that has at least
      // one recurring item linked to it (bill-backed envelope, e.g.
      // Insurance = State Farm + TruStage). Pinning still wins so the user
      // can lock a snapshot value in either case.
      const isAuto = c.sourceKind !== "manual" || billBackedCatIds.has(c.id);
      const linePinned = line?.pinned === true;
      const usePinnedLine =
        isAuto && line !== undefined && (monthPinned || linePinned);
      const plannedAmount = usePinnedLine
        ? line!.plannedAmount
        : isAuto && derived !== undefined
          ? derived
          : line?.plannedAmount ?? "0";
      const buckets = breakdownByCat.get(c.id) ?? [];
      // Collapse "plaid:bank", "plaid:capitalone", etc. into a single "Bank"
      // bucket; Amex stays as Amex; everything else (manual, import) groups
      // under "Other" so the badge row stays compact.
      type Label = "Bank" | "Amex" | "Other";
      const labelFor = (s: string): Label => {
        if (s === "amex") return "Amex";
        if (s.startsWith("plaid:amex")) return "Amex";
        if (s.startsWith("plaid:")) return "Bank";
        return "Other";
      };
      const grouped = new Map<Label, { count: number; amount: number }>();
      for (const b of buckets) {
        const k = labelFor(b.source);
        const cur = grouped.get(k) ?? { count: 0, amount: 0 };
        cur.count += b.count;
        cur.amount += b.amount;
        grouped.set(k, cur);
      }
      const sourceBreakdown = Array.from(grouped.entries()).map(
        ([label, v]) => ({
          source: label,
          count: v.count,
          amount: v.amount.toFixed(2),
        }),
      );
      // Provenance for the Budgeted amount, surfaced in the UI as a
      // "where did this come from?" popover. Order matters: pinned wins
      // over bills which wins over derived (auto_debts) which wins over
      // plain manual.
      const linkedBills = linkedBillsByCat.get(c.id) ?? [];
      const plannedSourceKind: "pinned" | "bills" | "derived" | "manual" =
        usePinnedLine
          ? "pinned"
          : linkedBills.length > 0
            ? "bills"
            : c.sourceKind === "auto_debts" && derived !== undefined
              ? "derived"
              : "manual";
      const plannedSource = {
        kind: plannedSourceKind,
        bills: linkedBills,
      };
      // ⭐ WHERE THIS DOLLAR COMES FROM — the Budget page's whole organizing
      // question. `planSource` is what the page groups by, and what decides
      // whether the line is in `plannedTotal` at all: `unbacked` lines are
      // shown and editable but never summed into the plan. See
      // lib/budgetPlanSource.ts for why bill-backing beats `sourceKind`.
      const planSource = planSourceOf({
        kind: c.kind,
        sourceKind: c.sourceKind,
        linkedBillCount: linkedBills.length,
        isAvalanchePayment: c.name === AVALANCHE_PAYMENT_NAME,
      });
      return {
        id: line?.id ?? null,
        categoryId: c.id,
        categoryName: c.name,
        plannedAmount,
        actualAmount,
        postedAmount: (actualSplit.posted / 100).toFixed(2),
        pendingAmount: (actualSplit.pending / 100).toFixed(2),
        combinedAmount: actualAmount,
        note: line?.note ?? null,
        groupName: c.groupName,
        sourceKind: c.sourceKind,
        sortOrder: c.sortOrder,
        kind: c.kind,
        pinned: usePinnedLine,
        sourceBreakdown,
        plannedSource,
        planSource,
      };
    });

    // Group by groupName, ordering by SEED_GROUP_ORDER first then any extra groups alphabetically.
    const groupMap = new Map<string, typeof responseLines>();
    for (const l of responseLines) {
      const arr = groupMap.get(l.groupName) ?? [];
      arr.push(l);
      groupMap.set(l.groupName, arr);
    }
    const orderIdx = new Map(SEED_GROUP_ORDER.map((g, i) => [g, i]));
    const orderedGroups = Array.from(groupMap.keys()).sort((a, b) => {
      const ai = orderIdx.has(a) ? orderIdx.get(a)! : 1000;
      const bi = orderIdx.has(b) ? orderIdx.get(b)! : 1000;
      if (ai !== bi) return ai - bi;
      return a.localeCompare(b);
    });

    // Always include the canonical groups even if empty, so the UI shows them in order.
    for (const g of SEED_GROUP_ORDER) {
      if (!groupMap.has(g)) {
        groupMap.set(g, []);
        orderedGroups.push(g);
      }
    }
    // Task #690 — "My budget" is a dedicated manual bucket the Budget page
    // renders below the bill-backed groups. Always include it so a user
    // who hasn't added any personal envelopes yet still sees the section
    // and can add their first line.
    if (!groupMap.has(MY_BUDGET_GROUP)) {
      groupMap.set(MY_BUDGET_GROUP, []);
      orderedGroups.push(MY_BUDGET_GROUP);
    }
    // Re-dedupe orderedGroups while preserving order. "My budget" is
    // appended last so it never elbows into the canonical seed groups.
    const seen = new Set<string>();
    const finalGroupOrder = [];
    for (const g of [...SEED_GROUP_ORDER, ...orderedGroups, MY_BUDGET_GROUP]) {
      if (seen.has(g)) continue;
      seen.add(g);
      if (groupMap.has(g)) finalGroupOrder.push(g);
    }

    const groups = finalGroupOrder.map((groupName) => {
      const items = (groupMap.get(groupName) ?? []).slice().sort(
        (a, b) => a.sortOrder - b.sortOrder || a.categoryName.localeCompare(b.categoryName),
      );
      let plannedTotal = 0;
      let actualTotal = 0;
      for (const l of items) {
        plannedTotal += parseFloat(l.plannedAmount) || 0;
        actualTotal += parseFloat(l.actualAmount) || 0;
      }
      return {
        groupName,
        plannedTotal: plannedTotal.toFixed(2),
        actualTotal: actualTotal.toFixed(2),
        lines: items,
      };
    });

    let incomeBudget = 0;
    let incomeActual = 0;
    let expenseBudget = 0;
    let expenseActual = 0;
    for (const l of responseLines) {
      const planned = parseFloat(l.plannedAmount) || 0;
      const actual = parseFloat(l.actualAmount) || 0;
      if (l.kind === "income") {
        incomeBudget += planned;
        incomeActual += actual;
      } else {
        expenseBudget += planned;
        expenseActual += actual;
      }
    }
    const pct = (n: number, d: number) =>
      d > 0 ? ((n / d) * 100).toFixed(1) : "0.0";

    // ⭐ (WP6) Why "this month" here and household spending to date differ —
    // the same rows, the same pairs and filing, the same lines, split into
    // named dollar terms (`reconcileMonthSpend`). Today is the spine's clock.
    // Null before spending is tracked (`TRACKING_START`): household spending
    // has no window there to compare with.
    const todayISO = fmtISO(todayDate());
    let spendingReconciliation: ReturnType<typeof presentReconciliation> | null = null;
    if (monthStart >= TRACKING_START) {
      const recon = reconcileMonthSpend(
        snapshot.monthRows,
        snapshot.supersede,
        { uncategorizedIds },
        {
          categoriesById: new Map(allCats.map((c) => [c.id, { name: c.name, debtId: c.debtId, kind: c.kind }])),
          debtCategoryIds: new Set(allCats.filter((c) => c.debtId).map((c) => c.id)),
        },
        splitParts,
        {
          today: todayISO,
          expenseLineIds: new Set(responseLines.filter((l) => l.kind !== "income").map((l) => l.categoryId)),
          // (S6) A return on any credit card nets, as householdSpend nets it.
          cardAccountIds: await loadCardAccountIds(householdId),
        },
      );
      if (recon.unexplained !== 0) {
        ctx.log?.warn?.(
          { householdId, monthStart, unexplainedCents: recon.unexplained },
          "[budget] the month's spending reconciliation does not close",
        );
      }
      const monthLast = addDaysISO(monthEndStr, -1);
      spendingReconciliation = presentReconciliation(
        recon,
        todayISO < monthStart ? null : todayISO < monthLast ? todayISO : monthLast,
      );
    }

    const summary = {
      income: { budget: incomeBudget.toFixed(2), actual: incomeActual.toFixed(2) },
      expenses: { budget: expenseBudget.toFixed(2), actual: expenseActual.toFixed(2) },
      net: {
        budget: (incomeBudget - expenseBudget).toFixed(2),
        actual: (incomeActual - expenseActual).toFixed(2),
      },
      percentSpent: {
        budget: pct(expenseBudget, incomeBudget),
        actual: pct(expenseActual, incomeActual),
      },
    };

    // ── The allowance, tracked ───────────────────────────────────────────
    // ⚠️ TRACKED, NOT PLANNED, AND NEVER ADDED TO `plannedTotal`. The money is
    // already in the plan as the recurring items that fund it (`Weekly Spend`,
    // `Monthly Spend`). Adding the caps on top is what made the same
    // discretionary dollar appear three times on the old page.
    //
    // The filters mirror `isCountableSpend` + `effectiveBucket` on the client
    // (h2budget/src/lib/bucketSpend.ts, weeklyBuckets.ts), INCLUDING the bucket
    // precedence unplanned > monthly > weekly.
    //
    // ⚠️ (PR-D) EXCEPT A REPLACED PENDING ROW, AND WITH INHERITED FILING. Owner
    // decisions 6 and 14: this card leaves out a pending row a posted row
    // replaced, and a bare posted row counts in the bucket its pending row was
    // filed in (`aggregateBudgetMonth`, same snapshot as the category actuals).
    // The Allowances page and the Banking strip still sum raw `/transactions`
    // rows in the browser, so where a replaced pair is in a bucket they can
    // differ from this card until they adopt the same rule (listed in
    // docs/reviews/2026-09-11-budget-pending-once.md).
    const allowanceRows = monthSpend.allowanceRows;

    const [[allowanceSettings], allowancePlanRows] = await Promise.all([
      db
        .select({
          weekly: settingsTable.weeklyAllowanceAmount,
          monthly: settingsTable.monthlyAllowanceAmount,
          unplanned: settingsTable.unplannedAllowanceAmount,
        })
        .from(settingsTable)
        .where(eq(settingsTable.userId, householdOwnerId)),
      loadAllowancePlans(householdId),
    ]);

    // ⭐ (Task 6, A1) THE CAPS ARE THE PLANS. The weekly and monthly caps are the
    // household's plans (`loadAllowancePlans`, read only) in force for this month — the week
    // that holds today for this month, the month's last week for a past one,
    // its first week for a later one — so a plan set with "Set a weekly plan →"
    // (which never writes `settings`) reaches this card as it reaches the tile,
    // Spending and Allowances. A plan row of $0 is that plan ($0 → "—"). Only
    // where no plan row has started yet does the card keep the classic setting
    // (the history before plans existed; the 0040 backfill and the Settings
    // mirror keep the two equal otherwise). Unplanned has no plan: its setting.
    const monthLastDay = addDaysISO(monthEndStr, -1);
    const capToday = fmtISO(todayDate());
    const capWeek = weekBounds(capToday < monthStart ? monthStart : capToday < monthLastDay ? capToday : monthLastDay).start;
    const planRows = planRowsOf(allowancePlanRows);
    const weeklyPlan = allowancePlanInEffect(capWeek, planRows, "weekly");
    const monthlyPlan = allowancePlanInEffect(capWeek, planRows, "monthly");
    const allowance = buildAllowanceRollup(
      allowanceRows,
      {
        weekly: weeklyPlan ? weeklyPlan.amount : (allowanceSettings?.weekly ?? "0"),
        monthly: monthlyPlan ? monthlyPlan.amount : (allowanceSettings?.monthly ?? "0"),
        unplanned: allowanceSettings?.unplanned ?? "0",
      },
      daysInMonth(monthStart),
    );

    const planBySource = rollUpPlanBySource(responseLines);

    return {
      monthStart,
      note: month?.note ?? null,
      monthPinned,
      lines: responseLines,
      groups,
      summary,
      planBySource,
      allowance,
      replacedPendingIds: replacedInMonth,
      inheritedCategories: monthSpend.inheritedCategories,
      spendingReconciliation,
    };
}

export type BudgetMonthView = Awaited<ReturnType<typeof buildBudgetMonthView>>;

/** (WP6) The reconciliation in dollars (two-decimal strings), as `SpendingReconciliation` serves it. */
function presentReconciliation(r: MonthSpendReconciliation, through: string | null) {
  const d = (cents: number) => (cents / 100).toFixed(2);
  return {
    budgetActual: d(r.budgetActual),
    householdSpendToDate: d(r.householdSpendToDate),
    through,
    difference: d(r.difference),
    terms: {
      futureDated: d(r.terms.futureDated),
      cardPayments: d(r.terms.cardPayments),
      debtPayments: d(r.terms.debtPayments),
      excludedNames: d(r.terms.excludedNames),
      reimbursable: d(r.terms.reimbursable),
      bankNoise: d(r.terms.bankNoise),
      splitsOutsideLines: d(r.terms.splitsOutsideLines),
      uncategorized: d(r.terms.uncategorized),
      parkedUncategorized: d(r.terms.parkedUncategorized),
      refundsNetted: d(r.terms.refundsNetted),
    },
    unexplained: d(r.unexplained),
  };
}

router.post("/budget/lines", requireAuth, async (req, res): Promise<void> => {
  const parsed = UpsertBudgetLineBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const householdId = req.householdId!;
  const householdOwnerId = req.householdOwnerId!;
  const userId = req.userId!;
  await prepareBudgetCategories(householdId, householdOwnerId, userId);
  await prepareBudgetMonth(householdId, householdOwnerId, userId, parsed.data.monthStart);
  await db
    .insert(budgetMonthsTable)
    .values({ userId, householdId, monthStart: parsed.data.monthStart })
    .onConflictDoNothing();

  const existing = await db
    .select()
    .from(budgetLinesTable)
    .where(
      and(
        eq(budgetLinesTable.householdId, householdId),
        eq(budgetLinesTable.monthStart, parsed.data.monthStart),
        eq(budgetLinesTable.categoryId, parsed.data.categoryId),
      ),
    );

  let row;
  if (existing.length > 0) {
    [row] = await db
      .update(budgetLinesTable)
      .set({
        plannedAmount: parsed.data.plannedAmount,
        note: parsed.data.note ?? null,
      })
      .where(eq(budgetLinesTable.id, existing[0]!.id))
      .returning();
  } else {
    [row] = await db
      .insert(budgetLinesTable)
      .values({ ...parsed.data, userId, householdId })
      .returning();
  }

  // If the user just edited the managed "Avalanche payment" line on the
  // Budget page, push the new amount back into avalancheSettings.manualExtra
  // so the Avalanche slider stays in sync.
  if (await isAvalanchePaymentCategory(householdId, parsed.data.categoryId)) {
    await db
      .insert(avalancheSettingsTable)
      .values({ userId: householdOwnerId, householdId, manualExtra: parsed.data.plannedAmount })
      .onConflictDoUpdate({
        target: avalancheSettingsTable.userId,
        set: {
          manualExtra: parsed.data.plannedAmount,
          updatedAt: new Date(),
        },
      });
  }
  res.json(row);
});

// Snapshot every auto-pulled category's currently displayed planned amount
// (live Bills/Debts derivation) into budget_lines for the given month. Used
// by the pin endpoints so that pinning captures whatever is on screen now,
// not whatever happens to already be persisted (which may be stale).
async function snapshotAutoLinesForMonth(
  householdId: string,
  householdOwnerId: string,
  userId: string,
  monthStart: string,
): Promise<void> {
  await syncAutoDebtCategories(householdId, userId, monthStart);
  await syncAvalanchePaymentCategory(householdId, householdOwnerId, monthStart);

  const cats = await db
    .select()
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId));

  const monthEndStr0 = monthEndExclusive(monthStart);
  const monthFromDate = parseISO(monthStart);
  const monthToDate = addDays(parseISO(monthEndStr0), -1);

  const autoDebtCats = cats.filter((c) => c.sourceKind === "auto_debts");
  const autoPlannedByCat = new Map<string, string>();

  // Mirror the GET-handler model: roll every active recurring item into
  // its linked categoryId regardless of the category's source_kind.
  {
    const catIdSet = new Set(cats.map((c) => c.id));
    const recurring = await db
      .select()
      .from(recurringItemsTable)
      .where(eq(recurringItemsTable.householdId, householdId));
    const sums = new Map<string, number>();
    const weeklyHook = await readWeeklyHookItem(householdId, householdOwnerId);
    for (const r of recurring) {
      if (r.active === "false" || isPastOneTime(r, householdTodayISO())) continue;
      if (!r.categoryId || !catIdSet.has(r.categoryId)) continue;
      const events = expandItem(r, monthFromDate, monthToDate);
      let total = 0;
      if (countsByDays(weeklyHook, r)) {
        // ⭐ (STAGE 10) What the page shows without a split: the weekly everyday
        // item by days. The split never reaches a stored line.
        total =
          weeklyMonthTotalCents(
            dollarsToCents(Math.abs(Number(r.amount) || 0)),
            daysInclusive(fmtISO(monthFromDate), fmtISO(monthToDate)),
          ) / 100;
      } else {
        for (const ev of events) total += Math.abs(ev.amount);
      }
      sums.set(r.categoryId, (sums.get(r.categoryId) ?? 0) + total);
    }
    for (const [catId, total] of sums) {
      autoPlannedByCat.set(catId, total.toFixed(2));
    }
  }

  if (autoDebtCats.length > 0) {
    const debts = await db
      .select()
      .from(debtsTable)
      .where(eq(debtsTable.householdId, householdId));
    const activeDebts = debts
      .filter((d) => d.status === "active")
      .sort((a, b) => b.name.length - a.name.length);
    for (const cat of autoDebtCats) {
      const match = activeDebts.find((d) => cat.name.includes(d.name));
      if (match) {
        autoPlannedByCat.set(cat.id, parseFloat(match.minPayment).toFixed(2));
      }
    }
  }

  if (autoPlannedByCat.size === 0) return;

  await db
    .insert(budgetMonthsTable)
    .values({ userId, householdId, monthStart })
    .onConflictDoNothing();

  for (const [categoryId, planned] of autoPlannedByCat) {
    await db
      .insert(budgetLinesTable)
      .values({ userId, householdId, monthStart, categoryId, plannedAmount: planned })
      .onConflictDoNothing({
        target: [
          budgetLinesTable.householdId,
          budgetLinesTable.monthStart,
          budgetLinesTable.categoryId,
        ],
      });
  }
}

router.post(
  "/budget/months/:monthStart/pin",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = PinBudgetMonthParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = PinBudgetMonthBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const householdId = req.householdId!;
    const householdOwnerId = req.householdOwnerId!;
    const userId = req.userId!;
    const { monthStart } = params.data;
    const { pinned } = body.data;

    if (pinned) {
      // Snapshot whatever the live derivation currently shows so the pin
      // captures what the user sees on screen.
      await snapshotAutoLinesForMonth(householdId, householdOwnerId, userId, monthStart);
    }

    await db
      .insert(budgetMonthsTable)
      .values({ userId, householdId, monthStart, pinned })
      .onConflictDoUpdate({
        target: [budgetMonthsTable.householdId, budgetMonthsTable.monthStart],
        set: { pinned },
      });

    const linesPinned = pinned
      ? (
          await db
            .select({ id: budgetLinesTable.id })
            .from(budgetLinesTable)
            .innerJoin(
              budgetCategoriesTable,
              eq(budgetCategoriesTable.id, budgetLinesTable.categoryId),
            )
            .where(
              and(
                eq(budgetLinesTable.householdId, householdId),
                eq(budgetLinesTable.monthStart, monthStart),
                inArray(budgetCategoriesTable.sourceKind, [
                  "auto_bills",
                  "auto_debts",
                ]),
              ),
            )
        ).length
      : 0;

    res.json({ monthStart, monthPinned: pinned, linesPinned });
  },
);

router.post(
  "/budget/lines/pin",
  requireAuth,
  async (req, res): Promise<void> => {
    const body = PinBudgetLineBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const householdId = req.householdId!;
    const householdOwnerId = req.householdOwnerId!;
    const userId = req.userId!;
    const { monthStart, categoryId, pinned } = body.data;

    // Confirm the category is auto-pulled — pinning a manual category is
    // a no-op since manual rows already use their persisted value.
    const [cat] = await db
      .select()
      .from(budgetCategoriesTable)
      .where(
        and(
          eq(budgetCategoriesTable.householdId, householdId),
          eq(budgetCategoriesTable.id, categoryId),
        ),
      );
    if (!cat) {
      res.status(404).json({ error: "Category not found" });
      return;
    }

    if (pinned && cat.sourceKind !== "manual") {
      // Snapshot just this line's currently derived value.
      await snapshotAutoLinesForMonth(householdId, householdOwnerId, userId, monthStart);
    }

    await db
      .insert(budgetMonthsTable)
      .values({ userId, householdId, monthStart })
      .onConflictDoNothing();

    const [existing] = await db
      .select()
      .from(budgetLinesTable)
      .where(
        and(
          eq(budgetLinesTable.householdId, householdId),
          eq(budgetLinesTable.monthStart, monthStart),
          eq(budgetLinesTable.categoryId, categoryId),
        ),
      );
    if (existing) {
      await db
        .update(budgetLinesTable)
        .set({ pinned })
        .where(eq(budgetLinesTable.id, existing.id));
    } else {
      await db
        .insert(budgetLinesTable)
        .values({ userId, householdId, monthStart, categoryId, plannedAmount: "0", pinned })
        .onConflictDoNothing();
    }

    const [month] = await db
      .select()
      .from(budgetMonthsTable)
      .where(
        and(
          eq(budgetMonthsTable.householdId, householdId),
          eq(budgetMonthsTable.monthStart, monthStart),
        ),
      );

    res.json({
      monthStart,
      monthPinned: month?.pinned === true,
      linesPinned: pinned ? 1 : 0,
    });
  },
);

export default router;
