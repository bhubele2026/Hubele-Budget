// THE AVALANCHE PAYMENT LINE FOLLOWS THE SETTING. The system-managed "Avalanche payment" line mirrors the household's
// `avalanche_settings.manual_extra`. For the household's current month and every later month its planned amount IS the
// setting, wherever it is read (this module is the one place); earlier months keep what is stored. The write side
// (`syncManagedLinesToSetting`) moves the stored rows the same way, in one statement, when the setting changes.
import { and, eq, gte, inArray } from "drizzle-orm";
import { avalancheSettingsTable, budgetCategoriesTable, budgetLinesTable, db } from "@workspace/db";
import { householdTodayISO, monthBounds } from "./householdClock";
import { AVALANCHE_PAYMENT_NAME } from "./avalanchePaymentCategory";

/** First day of the household's current month (never the UTC day). */
export const currentHouseholdMonthStart = (todayISO: string = householdTodayISO()): string => monthBounds(todayISO).start;

/**
 * The setting's monthly extra as the managed line's planned amount for `monthStart`, or null when the line keeps what is
 * stored (a month before the household's current month, or no settings row yet).
 */
export async function managedLinePlanFor(
  ownerUserId: string,
  monthStart: string,
  todayISO: string = householdTodayISO(),
): Promise<string | null> {
  if (monthStart < currentHouseholdMonthStart(todayISO)) return null;
  const [row] = await db
    .select({ manualExtra: avalancheSettingsTable.manualExtra })
    .from(avalancheSettingsTable)
    .where(eq(avalancheSettingsTable.userId, ownerUserId));
  return row ? (row.manualExtra ?? "0") : null;
}

async function managedCategoryIds(householdId: string): Promise<string[]> {
  const rows = await db
    .select({ id: budgetCategoriesTable.id })
    .from(budgetCategoriesTable)
    .where(and(eq(budgetCategoriesTable.householdId, householdId), eq(budgetCategoriesTable.name, AVALANCHE_PAYMENT_NAME)));
  return rows.map((r) => r.id);
}

/**
 * Month rows read as `{ categoryId, planned }` with the managed line's planned amount taken from the setting for a month
 * from the household's current one on (a missing row reads as the setting too, as the month view does). Other rows as given.
 */
export async function withManagedLinePlan<T extends { categoryId: string }>(
  householdId: string,
  ownerUserId: string,
  monthStart: string,
  rows: T[],
  plannedKey: keyof T,
  todayISO: string = householdTodayISO(),
): Promise<T[]> {
  const plan = await managedLinePlanFor(ownerUserId, monthStart, todayISO);
  if (plan === null) return rows;
  const ids = await managedCategoryIds(householdId);
  if (ids.length === 0) return rows;
  const set = new Set(ids);
  const out = rows.map((r) => (set.has(r.categoryId) ? { ...r, [plannedKey]: plan } : r));
  for (const id of ids) {
    if (!out.some((r) => r.categoryId === id)) out.push({ categoryId: id, [plannedKey]: plan } as unknown as T);
  }
  return out;
}

/**
 * The setting changed: the stored managed-line rows of the current month and every later month take it, in ONE
 * statement. Past months are not touched.
 */
export async function syncManagedLinesToSetting(
  householdId: string,
  manualExtra: string,
  todayISO: string = householdTodayISO(),
): Promise<void> {
  const ids = await managedCategoryIds(householdId);
  if (ids.length === 0) return;
  await db
    .update(budgetLinesTable)
    .set({ plannedAmount: manualExtra })
    .where(
      and(
        eq(budgetLinesTable.householdId, householdId),
        inArray(budgetLinesTable.categoryId, ids),
        gte(budgetLinesTable.monthStart, currentHouseholdMonthStart(todayISO)),
      ),
    );
}
