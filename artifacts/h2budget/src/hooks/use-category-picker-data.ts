import { useMemo } from "react";
import {
  getGetWeeklySplitQueryKey,
  getListCategoriesQueryKey,
  getListDebtsQueryKey,
  getListRecurringItemsQueryKey,
  useGetWeeklySplit,
  useListCategories,
  useListDebts,
  useListRecurringItems,
} from "@workspace/api-client-react";
import type { GroupContext, PickerCategory } from "@/lib/categoryGroups";

const MIN = 60_000;

/**
 * What the open category list reads besides the caller's own list: each category's kind and group, the weekly split,
 * the debts (card or loan), and the planned amounts. All four are the app's shared queries (same keys, long staleTime),
 * and only the OPEN list mounts this hook, so a table of closed pickers asks for nothing.
 */
export function useCategoryPickerData() {
  const cats = useListCategories({ query: { queryKey: getListCategoriesQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });
  const split = useGetWeeklySplit({ query: { queryKey: getGetWeeklySplitQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });
  const debts = useListDebts({ query: { queryKey: getListDebtsQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });
  const bills = useListRecurringItems({ query: { queryKey: getListRecurringItemsQueryKey(), staleTime: 10 * MIN, gcTime: 30 * MIN } });

  const meta = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c as PickerCategory] as const)), [cats.data]);
  const ctx = useMemo<GroupContext>(
    () => ({
      weeklyIds: split.data?.valid ? split.data.lines.map((l) => l.categoryId) : [],
      debts: (debts.data ?? []).map((d) => ({ name: d.name, type: d.type })),
    }),
    [split.data, debts.data],
  );
  /** Each planned amount with the category it files under: a debt's minimum (by its category) and a bill's amount. */
  const candidates = useMemo(() => {
    const byDebtName = new Map<string, string>();
    for (const c of cats.data ?? []) if (c.sourceKind === "auto_debts") byDebtName.set(c.name, c.id);
    return [
      ...(debts.data ?? []).filter((d) => d.status === "active").map((d) => ({ amount: d.minPayment, categoryId: byDebtName.get(d.name) })),
      ...(bills.data ?? []).map((b) => ({ amount: b.amount, categoryId: b.categoryId })),
    ];
  }, [cats.data, debts.data, bills.data]);

  return { meta, ctx, candidates };
}
