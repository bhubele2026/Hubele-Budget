// ⭐ (WSPLIT) The household's stored weekly split, read once, with the rule
// applied. The pure rule lives in avalanche-core (`weeklySplit.ts`); this reads
// the hook item, its amount and the stored lines. Only the Budget month and the
// `/budget/weekly-split` routes read it: the forecast, the cash signal and the
// weekly avalanche never do.

import { and, asc, eq } from "drizzle-orm";
import {
  budgetCategoriesTable,
  db,
  recurringItemsTable,
  settingsTable,
  weeklySplitLinesTable,
} from "@workspace/db";
import { dollarsToCents, isValidWeeklySplit, readEverydayHooks, splitOccurrenceCents } from "@workspace/avalanche-core";

export interface StoredWeeklySplitLine {
  categoryId: string;
  categoryName: string;
  cents: number;
}

export interface StoredWeeklySplit {
  /** The weekly hook item, or null when the household has none (or it no longer exists). */
  itemId: string | null;
  /** The item's absolute amount in cents; null with no item. */
  weeklyAmountCents: number | null;
  /** The stored lines, by category name. */
  lines: StoredWeeklySplitLine[];
  /** True only when the lines are a valid split of the item's CURRENT amount. */
  valid: boolean;
}

/** The weekly hook item's id and absolute amount in cents, or null. */
export async function readWeeklyHookItem(
  householdId: string,
  ownerUserId: string,
): Promise<{ id: string; amountCents: number } | null> {
  const [s] = await db
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, ownerUserId));
  const id = readEverydayHooks(s?.preferences ?? null).weekly?.recurringItemId;
  if (!id) return null;
  const [item] = await db
    .select({ id: recurringItemsTable.id, amount: recurringItemsTable.amount })
    .from(recurringItemsTable)
    .where(and(eq(recurringItemsTable.id, id), eq(recurringItemsTable.householdId, householdId)));
  if (!item) return null;
  const cents = dollarsToCents(item.amount);
  if (!Number.isFinite(cents)) return null;
  return { id: item.id, amountCents: Math.abs(cents) };
}

export async function loadWeeklySplit(householdId: string, ownerUserId: string): Promise<StoredWeeklySplit> {
  const [item, rows] = await Promise.all([
    readWeeklyHookItem(householdId, ownerUserId),
    db
      .select({
        categoryId: weeklySplitLinesTable.categoryId,
        categoryName: budgetCategoriesTable.name,
        amount: weeklySplitLinesTable.amount,
      })
      .from(weeklySplitLinesTable)
      .innerJoin(budgetCategoriesTable, eq(budgetCategoriesTable.id, weeklySplitLinesTable.categoryId))
      .where(eq(weeklySplitLinesTable.householdId, householdId))
      .orderBy(asc(budgetCategoriesTable.name), asc(weeklySplitLinesTable.categoryId)),
  ]);
  const lines = rows.map((r) => ({ categoryId: r.categoryId, categoryName: r.categoryName, cents: dollarsToCents(r.amount) }));
  return {
    itemId: item?.id ?? null,
    weeklyAmountCents: item?.amountCents ?? null,
    lines,
    valid: item !== null && isValidWeeklySplit(lines, item.amountCents),
  };
}

/**
 * The split the Budget month may use: valid for the item's current amount, and
 * every line in a category the month shows that is an expense, hand-planned
 * envelope. Anything else is null — the month behaves as if there were no split.
 */
export function usableWeeklySplit(
  split: StoredWeeklySplit,
  shownCats: ReadonlyArray<{ id: string; kind: string; sourceKind: string }>,
): StoredWeeklySplit | null {
  if (!split.valid || split.itemId === null) return null;
  const byId = new Map(shownCats.map((c) => [c.id, c]));
  const ok = split.lines.every((l) => {
    const c = byId.get(l.categoryId);
    return !!c && c.kind === "expense" && c.sourceKind === "manual";
  });
  return ok ? split : null;
}

/**
 * Where one month's occurrences of the weekly item go, in whole cents: each
 * split category's share and the occurrences that gave it. Every split category
 * is present (possibly 0). An occurrence the split does not describe (its amount
 * is not the split's total) goes to the item's own category, which appears only
 * then. `occurrenceAmounts` are the item's expanded amounts, signed or not.
 */
export function weeklySplitShares(
  split: StoredWeeklySplit,
  ownCategoryId: string,
  occurrenceAmounts: readonly number[],
): Map<string, { cents: number; count: number }> {
  const out = new Map<string, { cents: number; count: number }>();
  const bump = (catId: string, cents: number) => {
    const cur = out.get(catId) ?? { cents: 0, count: 0 };
    cur.cents += cents;
    cur.count += 1;
    out.set(catId, cur);
  };
  for (const l of split.lines) out.set(l.categoryId, { cents: 0, count: 0 });
  for (const amt of occurrenceAmounts) {
    const evCents = dollarsToCents(Math.abs(amt));
    const shares = splitOccurrenceCents(split.lines, evCents);
    if (shares) for (const sh of shares) bump(sh.categoryId, sh.cents);
    else bump(ownCategoryId, evCents);
  }
  return out;
}
