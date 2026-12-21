import { useMemo } from "react";
import {
  getGetBudgetMonthQueryKey,
  getGetWeeklySplitQueryKey,
  getListCategoriesQueryKey,
  getListDebtsQueryKey,
  getListRecurringItemsQueryKey,
  useGetBudgetMonth,
  useGetWeeklySplit,
  useListCategories,
  useListDebts,
  useListRecurringItems,
} from "@workspace/api-client-react";
import type { GroupContext, PickerCategory } from "@/lib/categoryGroups";
import { householdToday } from "@/lib/householdDay";
import type { MonthLineLike } from "@/lib/envelopeOver";

const MIN = 60_000;

/**
 * What the open category list reads besides the caller's own list: each category's kind and group, the weekly split,
 * the debts (card or loan), the planned amounts, and Budget's month lines (its grouping). All five are the app's shared queries (same keys, long staleTime),
 * and only the OPEN list mounts this hook, so a table of closed pickers asks for nothing.
 */
export function useCategoryPickerData() {
  const cats = useListCategories({ query: { queryKey: getListCategoriesQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });
  const split = useGetWeeklySplit({ query: { queryKey: getGetWeeklySplitQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });
  const debts = useListDebts({ query: { queryKey: getListDebtsQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });
  const bills = useListRecurringItems({ query: { queryKey: getListRecurringItemsQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });

  // Budget's own month (the current one): where Budget puts each category. The same query key as the Budget page's.
  const monthStart = `${householdToday(new Date()).slice(0, 7)}-01`;
  const month = useGetBudgetMonth(monthStart, { query: { queryKey: getGetBudgetMonthQueryKey(monthStart), staleTime: 10 * MIN, gcTime: 30 * MIN } });

  const meta = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c as PickerCategory] as const)), [cats.data]);
  const ctx = useMemo<GroupContext>(
    () => ({
      weeklyIds: split.data?.valid ? split.data.lines.map((l) => l.categoryId) : [],
      debts: (debts.data ?? []).map((d) => ({ id: d.id, name: d.name, type: d.type })),
      lines: (month.data?.lines ?? []) as unknown as MonthLineLike[],
      weeklyItemId: split.data?.weeklyItemId ?? null,
    }),
    [split.data, debts.data, month.data],
  );
  /** Each planned amount with the category it files under: a debt's minimum (by its category) and a bill's amount. */
  const candidates = useMemo(() => planCandidates(cats.data ?? [], debts.data ?? [], bills.data ?? []), [cats.data, debts.data, bills.data]);

  return { meta, ctx, candidates };
}

/**
 * Each planned amount with the category it files under: an active debt's minimum (by the line that follows that debt, matched by
 * the debt's id: the line is served under the debt's one name, which is not its saved name) and a bill's amount.
 */
export function planCandidates(
  cats: ReadonlyArray<{ id: string; sourceKind: string; debtId?: string | null }>,
  debts: ReadonlyArray<{ id: string; status: string; minPayment: string }>,
  bills: ReadonlyArray<{ amount: string; categoryId?: string | null }>,
) {
  const byDebt = new Map<string, string>();
  for (const c of cats) if (c.sourceKind === "auto_debts" && c.debtId) byDebt.set(c.debtId, c.id);
  return [
    ...debts.filter((d) => d.status === "active").map((d) => ({ amount: d.minPayment, categoryId: byDebt.get(d.id) })),
    ...bills.map((b) => ({ amount: b.amount, categoryId: b.categoryId })),
  ];
}
