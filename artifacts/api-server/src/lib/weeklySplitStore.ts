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
import { dollarsToCents, isValidWeeklySplit, readEverydayHooks, splitOccurrenceCents, weeklyMonthPlan } from "@workspace/avalanche-core";

/** `db` or a transaction on it. */
export type WeeklySplitExec = Pick<typeof db, "select">;

/** The managed Avalanche payment envelope (routes/avalanche.ts `AVALANCHE_PAYMENT_NAME`). */
const AVALANCHE_PAYMENT_CATEGORY = "Avalanche payment";

export interface StoredWeeklySplitLine {
  categoryId: string;
  categoryName: string;
  cents: number;
}

export interface StoredWeeklySplit {
  /** The weekly hook item, or null when the household has none (or it no longer exists). */
  itemId: string | null;
  /** The item's own budget category, and its kind ("bill" / "income" / …). */
  itemCategoryId: string | null;
  itemKind: string | null;
  /** The item's absolute amount in cents; null with no item. */
  weeklyAmountCents: number | null;
  /** The stored lines, by category name. */
  lines: StoredWeeklySplitLine[];
  /** The first day (YYYY-MM-DD) the split plans from; null with no lines. */
  effectiveFrom: string | null;
  /** True only when the lines are a valid split of the item's CURRENT amount. */
  valid: boolean;
}

export interface WeeklyHookItem {
  id: string;
  amountCents: number;
  categoryId: string | null;
  kind: string;
  frequency: string;
}

/** A category a split may name: an expense, hand-planned envelope the budget shows, and not the Avalanche payment line. */
export function splittableCategory(c: {
  kind: string;
  sourceKind: string;
  excludeFromBudget: boolean;
  name: string;
}): boolean {
  return c.kind === "expense" && c.sourceKind === "manual" && !c.excludeFromBudget && c.name !== AVALANCHE_PAYMENT_CATEGORY;
}

/**
 * A category the weekly item itself may be filed under for a split to apply: an
 * expense category the budget shows that is not debt-sourced and not the managed
 * Avalanche payment line.
 */
export function ownCategoryUsable(c: { kind: string; sourceKind: string; excludeFromBudget: boolean; name: string }): boolean {
  return c.kind === "expense" && c.sourceKind !== "auto_debts" && !c.excludeFromBudget && c.name !== AVALANCHE_PAYMENT_CATEGORY;
}

/** The weekly hook item (its amount absolute, in cents), or null. Pass a transaction to read inside it. */
export async function readWeeklyHookItem(
  householdId: string,
  ownerUserId: string,
  exec: WeeklySplitExec = db,
): Promise<WeeklyHookItem | null> {
  const [s] = await exec
    .select({ preferences: settingsTable.preferences })
    .from(settingsTable)
    .where(eq(settingsTable.userId, ownerUserId));
  const id = readEverydayHooks(s?.preferences ?? null).weekly?.recurringItemId;
  if (!id) return null;
  const [item] = await exec
    .select({
      id: recurringItemsTable.id,
      amount: recurringItemsTable.amount,
      categoryId: recurringItemsTable.categoryId,
      kind: recurringItemsTable.kind,
      frequency: recurringItemsTable.frequency,
    })
    .from(recurringItemsTable)
    .where(and(eq(recurringItemsTable.id, id), eq(recurringItemsTable.householdId, householdId)));
  if (!item) return null;
  const cents = dollarsToCents(item.amount);
  if (!Number.isFinite(cents)) return null;
  return { id: item.id, amountCents: Math.abs(cents), categoryId: item.categoryId, kind: item.kind, frequency: item.frequency };
}

export async function loadWeeklySplit(householdId: string, ownerUserId: string): Promise<StoredWeeklySplit> {
  const [item, rows] = await Promise.all([
    readWeeklyHookItem(householdId, ownerUserId),
    db
      .select({
        categoryId: weeklySplitLinesTable.categoryId,
        categoryName: budgetCategoriesTable.name,
        amount: weeklySplitLinesTable.amount,
        effectiveFrom: weeklySplitLinesTable.effectiveFrom,
      })
      .from(weeklySplitLinesTable)
      .innerJoin(
        budgetCategoriesTable,
        and(
          eq(budgetCategoriesTable.id, weeklySplitLinesTable.categoryId),
          eq(budgetCategoriesTable.householdId, householdId),
        ),
      )
      .where(eq(weeklySplitLinesTable.householdId, householdId))
      .orderBy(asc(budgetCategoriesTable.name), asc(weeklySplitLinesTable.categoryId)),
  ]);
  const lines = rows.map((r) => ({ categoryId: r.categoryId, categoryName: r.categoryName, cents: dollarsToCents(r.amount) }));
  // One value for the whole split; the earliest, should rows ever disagree.
  const effectiveFrom = rows.map((r) => r.effectiveFrom).sort()[0] ?? null;
  return {
    itemId: item?.id ?? null,
    itemCategoryId: item?.categoryId ?? null,
    itemKind: item?.kind ?? null,
    weeklyAmountCents: item?.amountCents ?? null,
    lines,
    effectiveFrom,
    valid: item !== null && isValidWeeklySplit(lines, item.amountCents),
  };
}

/**
 * The split the Budget month may use for the month ending `monthEndISO`: valid
 * for the item's current amount, in force by then, the item an expense (not
 * income) filed under a shown, non-debt expense category, and every line in a
 * splittable category the month shows. Anything else is null — the month
 * behaves as if there were no split.
 */
export function usableWeeklySplit(
  split: StoredWeeklySplit,
  shownCats: ReadonlyArray<{ id: string; kind: string; sourceKind: string; excludeFromBudget: boolean; name: string }>,
  monthEndISO: string,
): StoredWeeklySplit | null {
  if (!split.valid || split.itemId === null || split.effectiveFrom === null) return null;
  if (split.effectiveFrom > monthEndISO) return null;
  if (split.itemKind === "income") return null;
  const byId = new Map(shownCats.map((c) => [c.id, c]));
  const own = split.itemCategoryId ? byId.get(split.itemCategoryId) : undefined;
  if (!own || !ownCategoryUsable(own)) return null;
  const ok = split.lines.every((l) => {
    const c = byId.get(l.categoryId);
    return !!c && splittableCategory(c);
  });
  return ok ? split : null;
}

/**
 * Where one month's occurrences of the weekly item go, in whole cents: each
 * split category's share and the occurrences that gave it. Every split category
 * is present (possibly 0), and so is the item's own category (possibly 0: it
 * stays bill-backed by the item, as for any linked item with no events). An
 * occurrence before the split took effect, or one the split does not describe
 * (its amount is not the split's total), goes to the item's own category.
 */
export function weeklySplitShares(
  split: StoredWeeklySplit,
  ownCategoryId: string,
  occurrences: ReadonlyArray<{ date: string; amount: number }>,
): Map<string, { cents: number; count: number }> {
  const out = new Map<string, { cents: number; count: number }>();
  const bump = (catId: string, cents: number) => {
    const cur = out.get(catId) ?? { cents: 0, count: 0 };
    cur.cents += cents;
    cur.count += 1;
    out.set(catId, cur);
  };
  out.set(ownCategoryId, { cents: 0, count: 0 });
  for (const l of split.lines) out.set(l.categoryId, { cents: 0, count: 0 });
  for (const occ of occurrences) {
    const evCents = dollarsToCents(Math.abs(occ.amount));
    const shares = split.effectiveFrom !== null && occ.date >= split.effectiveFrom ? splitOccurrenceCents(split.lines, evCents) : null;
    if (shares) for (const sh of shares) bump(sh.categoryId, sh.cents);
    else bump(ownCategoryId, evCents);
  }
  return out;
}

/**
 * ⭐ (STAGE 10) Whether the Budget month counts this recurring item BY DAYS
 * (amount x days in the month / 7) instead of by its dates: only the household's
 * weekly everyday hook item, only while it is weekly and an expense. Every other
 * item, weekly or not, counts on its real dates.
 */
export function countsByDays(hook: WeeklyHookItem | null, item: { id: string; frequency: string | null; kind: string }): boolean {
  return hook !== null && item.id === hook.id && item.frequency === "weekly" && item.kind !== "income";
}

/** Whole days from `fromISO` to `toISO`, both included (YYYY-MM-DD). */
export function daysInclusive(fromISO: string, toISO: string): number {
  const t = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((t(toISO) - t(fromISO)) / 86_400_000) + 1;
}

/**
 * Where the weekly hook item's month goes, by days, in whole cents: the item's
 * own category and each split category (only when `split` is usable for this
 * month), with how many REAL occurrences each period holds.
 */
export function weeklyHookMonthShares(input: {
  weeklyCents: number;
  monthFromISO: string;
  monthToISO: string;
  split: StoredWeeklySplit | null;
  ownCategoryId: string;
  occurrenceDates: ReadonlyArray<string>;
}): {
  daysInMonth: number;
  totalCents: number;
  rows: Array<{ categoryId: string; cents: number; weeklyCents: number; count: number }>;
} {
  const daysInMonth = daysInclusive(input.monthFromISO, input.monthToISO);
  const from = input.split?.effectiveFrom ?? null;
  const daysBeforeSplit = !input.split || from === null ? daysInMonth : from <= input.monthFromISO ? 0 : Math.min(daysInclusive(input.monthFromISO, from) - 1, daysInMonth);
  const lines = input.split && from !== null ? input.split.lines : [];
  const plan = weeklyMonthPlan({ weeklyCents: input.weeklyCents, daysInMonth, daysBeforeSplit, lines });
  const inSplit = (d: string) => from !== null && lines.length > 0 && d >= from;
  const rows = [
    {
      categoryId: input.ownCategoryId,
      cents: plan.ownCents,
      weeklyCents: input.weeklyCents,
      count: input.occurrenceDates.filter((d) => !inSplit(d)).length,
    },
    ...lines.map((l, i) => ({
      categoryId: l.categoryId,
      cents: plan.lines[i]!.cents,
      weeklyCents: l.cents,
      count: input.occurrenceDates.filter(inSplit).length,
    })),
  ];
  return { daysInMonth, totalCents: plan.totalCents, rows };
}
