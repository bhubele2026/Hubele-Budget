import { and, eq, inArray } from "drizzle-orm";
import { db, recurringItemsTable } from "@workspace/db";

/**
 * (G1 item 2) A bank row is asked about a match only when a planned item has its amount to the cent and its direction.
 * Tests that count "rows waiting for a match" give each such row a plan: one monthly item per amount, first due on
 * `firstDue` (a day still ahead of the test's clock, so it is open). Returns the item ids for `removeOpenPlans`.
 * Invented names only.
 */
export async function addOpenPlans(opts: {
  userId: string;
  householdId: string;
  /** Unsigned amounts, as the plan states them. */
  amounts: readonly string[];
  firstDue: string;
  kind?: "bill" | "income";
}): Promise<string[]> {
  const day = Number(opts.firstDue.slice(8, 10));
  const ids: string[] = [];
  for (const amount of opts.amounts) {
    const [r] = await db
      .insert(recurringItemsTable)
      .values({
        userId: opts.userId,
        householdId: opts.householdId,
        name: `Test plan ${amount}`,
        kind: opts.kind ?? "bill",
        amount,
        frequency: "monthly",
        dayOfMonth: day,
        anchorDate: opts.firstDue,
        active: "true",
        categoryId: null,
      })
      .returning({ id: recurringItemsTable.id });
    ids.push(r!.id);
  }
  return ids;
}

export async function removeOpenPlans(householdId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.delete(recurringItemsTable).where(and(eq(recurringItemsTable.householdId, householdId), inArray(recurringItemsTable.id, [...ids])));
}
