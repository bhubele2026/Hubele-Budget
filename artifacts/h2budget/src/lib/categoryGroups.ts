// ⭐ THE CATEGORY LIST'S GROUPS. One pure function that sorts the household's categories into the picker's groups
// from DATA, never from a category's own name. (Fix pass 3, item 7) THE PICKER READS BUDGET'S GROUPING: a category
// sits in the picker under the group Budget puts its month line in, by the very same function
// (`envelopesFromLines`: Bills = a bill backs the line, Everyday = no bill behind it or fed by the weekly amount,
// Debt payments = a debt's line), so Car Payments, Gas and Subscriptions are Bills in both places and Health and Home
// Maintenance are Everyday in both:
//   · excludeFromBudget      → "Not spending" (Uncategorized, Transfer, Ignore: the three system rows carry it)
//   · the weekly split       → "Weekly spending" (the split's own lines, in its own order; Budget shows them under Everyday)
//   · kind === "income"      → "Income"
//   · Budget's group         → Bills · Everyday spending · Cards and loans (Budget's "Debt payments")
//   · no month line yet      → what the category is: a debt's category is Cards and loans, a bill's is Bills, else Everyday
// A category's own group name ("Housing & Utilities", "Savings & Debt Payoff") decides nothing any more.
// No money figure is computed here and no filing rule: it only orders what the app already holds.

import { envelopesFromLines, weeklyCategoryIdsOf, type EnvelopeGroup, type MonthLineLike } from "@/lib/envelopeOver";

export type PickerCategory = {
  id: string;
  name: string;
  kind?: string | null;
  groupName?: string | null;
  sourceKind?: string | null;
  excludeFromBudget?: boolean | null;
  disabled?: boolean;
  title?: string;
};

export type GroupKey = "suggested" | "weekly" | "everyday" | "bills" | "cards" | "income" | "system";

export type PickerGroup = { key: GroupKey; label: string; items: PickerCategory[] };
/** One entry of the open list: a group, or a closed row that opens a set of groups on click. */
export type PickerEntry = { type: "group"; group: PickerGroup } | { type: "fold"; id: string; label: string; groups: PickerGroup[] };

export const GROUP_LABEL: Record<GroupKey, string> = {
  suggested: "Suggested",
  weekly: "Weekly spending",
  everyday: "Everyday spending",
  bills: "Bills",
  cards: "Cards and loans",
  income: "Income",
  system: "Not spending",
};

/** The system group the server writes for the Avalanche payment line (avalanchePaymentCategory / budgetDebtSync). */
export const AVALANCHE_GROUP_NAME = "Avalanche — Extra to Highest APR";

export type GroupContext = {
  /** The weekly split's category ids, in the split's own order (empty when there is no valid split). */
  weeklyIds?: readonly string[];
  /** Debt-linked categories carry their debt's name; a credit-card debt makes the category a card. */
  debts?: ReadonlyArray<{ name: string; type?: string | null }>;
  /** The Budget month's lines (`GET /budget/months/:m`), and the weekly split's item: where Budget puts each category. */
  lines?: readonly MonthLineLike[];
  weeklyItemId?: string | null;
};

/**
 * ⭐ WHERE BUDGET PUTS EACH CATEGORY: the group `envelopesFromLines` gives its month line (the call the Budget page
 * makes, with the weekly set the Budget page uses). Income lines are not envelopes: they read "income".
 */
export function budgetGroupsOf(lines: readonly MonthLineLike[] | undefined, weeklyItemId?: string | null): ReadonlyMap<string, EnvelopeGroup | "income"> {
  const out = new Map<string, EnvelopeGroup | "income">();
  if (!lines || lines.length === 0) return out;
  for (const l of lines) if (l.kind === "income" || l.planSource === "income") out.set(l.categoryId, "income");
  for (const e of envelopesFromLines(lines, weeklyCategoryIdsOf(lines, weeklyItemId))) out.set(e.id, e.group);
  return out;
}

/** A Budget group as the picker names it. */
const PICKER_GROUP_OF_BUDGET: Record<EnvelopeGroup, Exclude<GroupKey, "suggested">> = { bills: "bills", everyday: "everyday", debt: "cards" };

const byName = (a: PickerCategory, b: PickerCategory) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

export function classifyCategory(c: PickerCategory, weekly: ReadonlySet<string>, budget: ReadonlyMap<string, EnvelopeGroup | "income"> = new Map()): Exclude<GroupKey, "suggested"> {
  if (c.excludeFromBudget === true) return "system";
  if (weekly.has(c.id)) return "weekly";
  if (c.kind === "income") return "income";
  const g = budget.get(c.id);
  if (g) return g === "income" ? "income" : PICKER_GROUP_OF_BUDGET[g];
  // No line in this month yet: say what the category is.
  if (c.sourceKind === "auto_debts" || c.groupName === AVALANCHE_GROUP_NAME) return "cards";
  if (c.sourceKind === "auto_bills") return "bills";
  return "everyday";
}

/** The categories sorted into their groups, each A to Z (weekly in the split's order; cards: Avalanche, cards, loans). */
export function groupCategories(categories: readonly PickerCategory[], ctx: GroupContext = {}): Record<Exclude<GroupKey, "suggested">, PickerCategory[]> {
  const weeklyIds = ctx.weeklyIds ?? [];
  const weekly = new Set(weeklyIds);
  const cardNames = new Set((ctx.debts ?? []).filter((d) => d.type === "credit_card").map((d) => d.name));
  const out: Record<Exclude<GroupKey, "suggested">, PickerCategory[]> = {
    weekly: [], everyday: [], bills: [], cards: [], income: [], system: [],
  };
  const budget = budgetGroupsOf(ctx.lines, ctx.weeklyItemId);
  for (const c of categories) out[classifyCategory(c, weekly, budget)].push(c);
  out.weekly.sort((a, b) => weeklyIds.indexOf(a.id) - weeklyIds.indexOf(b.id));
  for (const k of ["everyday", "bills", "income", "system"] as const) out[k].sort(byName);
  const rank = (c: PickerCategory) => (c.groupName === AVALANCHE_GROUP_NAME ? 0 : c.sourceKind === "auto_debts" && cardNames.has(c.name) ? 1 : 2);
  out.cards.sort((a, b) => rank(a) - rank(b) || byName(a, b));
  return out;
}

const ORDER: ReadonlyArray<Exclude<GroupKey, "suggested">> = ["weekly", "everyday", "bills", "cards", "income", "system"];

export type Direction = "in" | "out";

function words(q: string): string[] {
  return q.toLowerCase().split(/\s+/).filter(Boolean);
}
export function matchesQuery(name: string, query: string): boolean {
  const n = name.toLowerCase();
  return words(query).every((w) => n.includes(w));
}

/**
 * The open list: groups in order, empty ones left out. `direction` folds what does not fit the row: money IN opens on
 * Income and Not spending with the spending groups under one closed row; money OUT folds Income at the bottom. No
 * direction folds nothing. A search always unfolds: it finds every category, each shown once under its own group.
 */
export function buildEntries(
  categories: readonly PickerCategory[],
  opts: { ctx?: GroupContext; suggestedIds?: readonly string[]; direction?: Direction; query?: string } = {},
): PickerEntry[] {
  const q = (opts.query ?? "").trim();
  const grouped = groupCategories(categories, opts.ctx);
  const g = (k: Exclude<GroupKey, "suggested">): PickerGroup => ({
    key: k,
    label: GROUP_LABEL[k],
    items: q ? grouped[k].filter((c) => matchesQuery(c.name, q)) : grouped[k],
  });
  const all = ORDER.map(g).filter((x) => x.items.length > 0);
  const asEntries = (gs: PickerGroup[]): PickerEntry[] => gs.map((group) => ({ type: "group", group }));
  if (q) return asEntries(all);

  const byId = new Map(categories.map((c) => [c.id, c] as const));
  const sug = [...new Set(opts.suggestedIds ?? [])].map((id) => byId.get(id)).filter((c): c is PickerCategory => !!c && !c.disabled).slice(0, 3);
  const suggested: PickerGroup[] = sug.length ? [{ key: "suggested", label: GROUP_LABEL.suggested, items: sug }] : [];
  const pick = (...keys: Array<Exclude<GroupKey, "suggested">>) => all.filter((x) => keys.includes(x.key as never));

  if (opts.direction === "in") {
    const spend = pick("weekly", "everyday", "bills", "cards");
    return [
      ...asEntries([...suggested, ...pick("income", "system")]),
      ...(spend.length ? [{ type: "fold", id: "fold-spending", label: "Spending and other", groups: spend } as PickerEntry] : []),
    ];
  }
  if (opts.direction === "out") {
    const inc = pick("income");
    return [
      ...asEntries([...suggested, ...pick("weekly", "everyday", "bills", "cards", "system")]),
      ...(inc.length ? [{ type: "fold", id: "fold-income", label: "Income", groups: inc } as PickerEntry] : []),
    ];
  }
  return asEntries([...suggested, ...all]);
}

/**
 * A payment that equals exactly one debt's minimum or one bill's planned amount, to the cent, names that one category.
 * Two or more equal amounts, or none, name nothing. `candidates`: each planned amount with the category it belongs to.
 */
export function suggestByAmount(
  amount: number | string | null | undefined,
  candidates: ReadonlyArray<{ amount: number | string | null | undefined; categoryId: string | null | undefined }>,
): string[] {
  const cents = (v: number | string | null | undefined) => {
    const n = typeof v === "string" ? Number.parseFloat(v) : v;
    return n == null || !Number.isFinite(n) ? null : Math.round(Math.abs(n) * 100);
  };
  const want = cents(amount);
  if (want == null || want === 0) return [];
  const hits = candidates.filter((c) => c.categoryId && cents(c.amount) === want);
  return hits.length === 1 ? [hits[0]!.categoryId as string] : [];
}

/** Money in (positive, as the screen shows it) or out (negative); no direction for zero or a non-number. */
export function directionOfAmount(shown: number | string | null | undefined): Direction | undefined {
  const n = typeof shown === "string" ? Number.parseFloat(shown) : shown;
  if (n == null || !Number.isFinite(n) || n === 0) return undefined;
  return n > 0 ? "in" : "out";
}
