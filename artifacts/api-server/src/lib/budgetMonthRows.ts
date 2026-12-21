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
import { loadCardSidePayments } from "./budgetCardPaid";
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
  /** (card paid) List the card payments Rule B left out of the lines (the rows behind a line's "Paid" figure), not the counted ones. */
  cardPaid = false,
  /** (card paid) The household's owner: the Cards page's reads are the owner's. Required to list a card's own payments. */
  ownerUserId: string | null = null,
): Promise<ClickInAnswer & { monthStart: string }> {
  // Below the Budget's floor (data starts April 2026) the month view is empty, so its rows are too.
  if (monthStart < "2026-04-01") return { monthStart, ...(await answerOf(householdId, [], limit, ownerUserId)) };
  const allCats = await db.select().from(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, householdId));
  // The Budget shows no category that is excluded from it (the system "Uncategorized"); neither do its rows.
  const cats = allCats.filter((c) => !c.excludeFromBudget);
  const kindOf = new Map(cats.map((c) => [c.id, c.kind] as const));
  const wanted = new Set(
    scope.kind === "categories"
      ? scope.categoryIds.filter((id) => kindOf.has(id))
      : cats.filter((c) => (scope.kind === "income" ? c.kind === "income" : c.kind !== "income")).map((c) => c.id),
  );

  const { snapshot, monthSpend, splitParts, exclusions } = await readBudgetMonthSpend(householdId, monthStart, allCats);
  const rowById = new Map(snapshot.monthRows.map((r) => [r.id, r] as const));
  const nameOf = new Map(cats.map((c) => [c.id, c.name] as const));

  const items: ClickInItem[] = [];
  // ⭐ (card paid) A linked card's chip is what the card itself shows as paid that month, so its rows are those payments
  // (`lib/budgetCardPaid.ts`); a line whose card the Cards page does not read keeps the bank-side rows.
  const cardSide = cardPaid && ownerUserId ? await loadCardSidePayments(householdId, ownerUserId, monthStart, exclusions.values()).catch(() => new Map<string, never[]>()) : new Map<string, never[]>();
  const cardSideCats = new Set<string>();
  if (cardPaid) {
    for (const [categoryId, accountId] of exclusions) {
      const payments = cardSide.get(accountId);
      if (!payments || !wanted.has(categoryId)) continue;
      cardSideCats.add(categoryId);
      for (const p of payments) {
        items.push({
          txId: p.txn.id,
          key: `${p.txn.id}:${categoryId}:${items.length}`,
          date: p.txn.occurredOn,
          description: p.txn.description,
          plaidAccountId: p.txn.plaidAccountId,
          categoryId,
          pending: p.txn.pending,
          cents: p.cents,
        });
      }
    }
  }
  for (const s of cardPaid ? monthSpend.cardPaidShares : monthSpend.shares) {
    if (!wanted.has(s.categoryId)) continue;
    if (cardSideCats.has(s.categoryId)) continue;
    // A line's actual is its spend (an expense line) or its inflow (an income line), as the month view's `actualAmount`.
    const cents = kindOf.get(s.categoryId) === "income" ? s.inflow : s.spend;
    if (cents <= 0) continue;
    const row = rowById.get(s.rowId)!;
    items.push({
      txId: s.rowId,
      // An index keeps the key unique when one row has two split parts on the same line.
      key: `${s.rowId}:${s.categoryId}:${items.length}`,
      date: row.occurredOn,
      description: row.description,
      plaidAccountId: row.plaidAccountId,
      categoryId: s.categoryId,
      ...(splitParts.has(s.rowId) ? { categoryLabel: `${nameOf.get(s.categoryId) ?? "Line"} (part of a split)` } : {}),
      pending: row.pending,
      cents,
    });
  }
  return { monthStart, ...(await answerOf(householdId, items, limit, ownerUserId)) };
}
