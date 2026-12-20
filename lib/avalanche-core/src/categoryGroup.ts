// ⭐ THE ONE GROUPING OF A CATEGORY (fix pass 3, item 7). The Budget page and the category picker read
// a category's group from here (the Budget Picture reads `budgetGroupsOf` below), so a category sits in the same group.
//   · excludeFromBudget → "system" (Not spending)
//   · the weekly split's categories → "weekly" (Budget shows them under Everyday; the category picker puts them in a
//     group of its own on top. The Budget Picture does NOT: it reads `budgetGroupsOf`, so weekly lines are Everyday there)
//   · income → "income"
//   · Budget's group for the category's month line (`envelopesFromLines`): bills, everyday, debt (shown "cards")
//   · no month line yet: what the category is (a debt's category is cards, a bill's is bills, else everyday)
// A category's own group name ("Housing & Utilities", "Savings & Debt Payoff") decides nothing. Pure: no money figure.

import { envelopesFromLines, weeklyCategoryIdsOf, type EnvelopeGroup, type MonthLineLike } from "./envelopeOver";

export type CategoryGroupKey = "weekly" | "everyday" | "bills" | "cards" | "income" | "system";

/** The system group the server writes for the Avalanche payment line (avalanchePaymentCategory / budgetDebtSync). */
export const AVALANCHE_GROUP_NAME = "Avalanche — Extra to Highest APR";

/** Where Budget puts each category: the group `envelopesFromLines` gives its month line; income lines read "income". */
export function budgetGroupsOf(lines: readonly MonthLineLike[] | undefined, weeklyItemId?: string | null): ReadonlyMap<string, EnvelopeGroup | "income"> {
  const out = new Map<string, EnvelopeGroup | "income">();
  if (!lines || lines.length === 0) return out;
  for (const l of lines) if (l.kind === "income" || l.planSource === "income") out.set(l.categoryId, "income");
  for (const e of envelopesFromLines(lines, weeklyCategoryIdsOf(lines, weeklyItemId))) out.set(e.id, e.group);
  return out;
}

const OF_BUDGET: Record<EnvelopeGroup, Exclude<CategoryGroupKey, "weekly" | "income" | "system">> = { bills: "bills", everyday: "everyday", debt: "cards" };

export function categoryGroupOf(
  c: { id: string; kind?: string | null; groupName?: string | null; sourceKind?: string | null; excludeFromBudget?: boolean | null },
  weekly: ReadonlySet<string>,
  budget: ReadonlyMap<string, EnvelopeGroup | "income"> = new Map(),
): CategoryGroupKey {
  if (c.excludeFromBudget === true) return "system";
  if (weekly.has(c.id)) return "weekly";
  if (c.kind === "income") return "income";
  const g = budget.get(c.id);
  if (g) return g === "income" ? "income" : OF_BUDGET[g];
  if (c.sourceKind === "auto_debts" || c.groupName === AVALANCHE_GROUP_NAME) return "cards";
  if (c.sourceKind === "auto_bills") return "bills";
  return "everyday";
}
