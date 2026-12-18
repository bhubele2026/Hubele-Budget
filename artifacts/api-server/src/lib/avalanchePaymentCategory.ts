// ⭐ (F1 item 7) THE AVALANCHE PAYMENT ENVELOPE. The system-managed budget
// category that mirrors the slider on the Avalanche page. Its name, group and
// legacy name lived in `routes/avalanche.ts`; the lookup lives here so the
// weekly "We paid it" (`lib/avalancheWeekPay.ts`) files its payment there, and
// `routes/avalanche.ts` re-exports the constants it always exported.
import { and, asc, eq } from "drizzle-orm";
import { budgetCategoriesTable } from "@workspace/db";
import type { Exec } from "./categorizer/db";

export const AVALANCHE_PAYMENT_NAME = "Avalanche payment";
export const AVALANCHE_PAYMENT_GROUP = "Avalanche — Extra to Highest APR";
export const AVALANCHE_PAYMENT_LEGACY_NAME = "Avalanche extra";

/**
 * The household's Avalanche payment category id, or null when it has none yet
 * (the Budget page creates it on first read, `syncAvalanchePaymentCategory`).
 * A household still on the legacy name ("Avalanche extra") reads that row.
 */
export async function findAvalanchePaymentCategoryId(exec: Exec, householdId: string): Promise<string | null> {
  const rows = await exec
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name })
    .from(budgetCategoriesTable)
    .where(and(eq(budgetCategoriesTable.householdId, householdId), eq(budgetCategoriesTable.kind, "expense")))
    // The lowest id first: with two categories of one name the pick is the migration's (0255: ORDER BY ... id).
    .orderBy(asc(budgetCategoriesTable.id));
  return (
    rows.find((r) => r.name === AVALANCHE_PAYMENT_NAME)?.id ??
    rows.find((r) => r.name === AVALANCHE_PAYMENT_LEGACY_NAME)?.id ??
    null
  );
}
