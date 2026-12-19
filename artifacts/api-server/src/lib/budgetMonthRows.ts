// ⭐ (click-in 2) THE ROWS BEHIND A BUDGET FIGURE.
//
// "Spent", a group, a line, the income chip: each is a sum of what `readBudgetMonthSpend` (lib/budgetMonthSpend.ts) added
// up. This lists the SAME shares it added (a split row once per part, a replaced pending row not at all, a posted row under
// its pending row's filing), for the categories asked about. `total` equals the line's (or the lines') `actualAmount` to the
// cent, because it is the very same list: an expense line counts spend (a refund on it counts nowhere), an income line counts
// money in. That is the Budget's basis (every row filed on a line); the weekly figure and the calendar use the one spending
// rule instead (lib/budgetDayRows.ts). Read only.
import { eq } from "drizzle-orm";
import { budgetCategoriesTable, db } from "@workspace/db";
import { readBudgetMonthSpend } from "./budgetMonthSpend";
import { answerOf, type ClickInAnswer, type ClickInItem } from "./clickInRows";

export type BudgetRowsScope =
  | { kind: "categories"; categoryIds: readonly string[] }
  /** Every expense line: the headline "Spent" (`summary.expenses.actual`). */
  | { kind: "expenses" }
  /** Every income line: the Income chip (`planBySource.income.actual`). */
  | { kind: "income" };

export async function buildBudgetMonthRows(
  householdId: string,
  monthStart: string,
  scope: BudgetRowsScope,
  limit?: number,
): Promise<ClickInAnswer & { monthStart: string }> {
  const allCats = await db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId));
  // The Budget shows no category that is excluded from it (the system "Uncategorized"); neither do its rows.
  const cats = allCats.filter((c) => !c.excludeFromBudget);
  const kindOf = new Map(cats.map((c) => [c.id, c.kind] as const));
  const wanted = new Set(
    scope.kind === "categories"
      ? scope.categoryIds.filter((id) => kindOf.has(id))
      : cats.filter((c) => (scope.kind === "income" ? c.kind === "income" : c.kind !== "income")).map((c) => c.id),
  );

  const { snapshot, monthSpend, splitParts } = await readBudgetMonthSpend(householdId, monthStart, allCats);
  const rowById = new Map(snapshot.monthRows.map((r) => [r.id, r] as const));
  const nameOf = new Map(cats.map((c) => [c.id, c.name] as const));

  const items: ClickInItem[] = [];
  for (const s of monthSpend.shares) {
    if (!wanted.has(s.categoryId)) continue;
    // A line's actual is its spend (an expense line) or its inflow (an income line), as the month view's `actualAmount`.
    const cents = kindOf.get(s.categoryId) === "income" ? s.inflow : s.spend;
    if (cents <= 0) continue;
    const row = rowById.get(s.rowId)!;
    items.push({
      txId: s.rowId,
      key: `${s.rowId}:${s.categoryId}`,
      date: row.occurredOn,
      description: row.description,
      plaidAccountId: row.plaidAccountId,
      categoryId: s.categoryId,
      ...(splitParts.has(s.rowId) ? { categoryLabel: `${nameOf.get(s.categoryId) ?? "Line"} (part of a split)` } : {}),
      pending: row.pending,
      cents,
    });
  }
  return { monthStart, ...(await answerOf(householdId, items, limit)) };
}
