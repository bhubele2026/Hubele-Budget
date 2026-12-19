// ⭐ THE CATEGORY LIST'S GROUPS. One pure function that sorts the household's categories into the picker's groups
// from DATA, never from a category's own name:
//   · excludeFromBudget      → "Not spending" (Uncategorized, Transfer, Ignore: the three system rows carry it)
//   · the weekly split       → "Weekly spending" (the split's own lines, in its own order)
//   · kind === "income"      → "Income"
//   · sourceKind auto_debts  → "Cards and loans" (a card when the debt of that name is a credit card, else a loan);
//     the Avalanche payment line is marked by its system group and leads
//   · groupName "Savings & Debt Payoff" → "Savings"
//   · sourceKind auto_bills, or the Housing / Insurance groups → "Bills"
//   · anything else, and any kind it cannot place → "Everyday spending"
// No money figure is computed here and no filing rule: it only orders what the app already holds.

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

export type GroupKey = "suggested" | "weekly" | "everyday" | "bills" | "cards" | "savings" | "income" | "system";

export type PickerGroup = { key: GroupKey; label: string; items: PickerCategory[] };
/** One entry of the open list: a group, or a closed row that opens a set of groups on click. */
export type PickerEntry = { type: "group"; group: PickerGroup } | { type: "fold"; id: string; label: string; groups: PickerGroup[] };

export const GROUP_LABEL: Record<GroupKey, string> = {
  suggested: "Suggested",
  weekly: "Weekly spending",
  everyday: "Everyday spending",
  bills: "Bills",
  cards: "Cards and loans",
  savings: "Savings",
  income: "Income",
  system: "Not spending",
};

/** The system groups the server writes (budgetSeed / avalanchePaymentCategory / budgetDebtSync). */
export const AVALANCHE_GROUP_NAME = "Avalanche — Extra to Highest APR";
export const SAVINGS_GROUP_NAME = "Savings & Debt Payoff";
export const BILL_GROUP_NAMES: ReadonlySet<string> = new Set(["Housing & Utilities", "Insurance & Health"]);

export type GroupContext = {
  /** The weekly split's category ids, in the split's own order (empty when there is no valid split). */
  weeklyIds?: readonly string[];
  /** Debt-linked categories carry their debt's name; a credit-card debt makes the category a card. */
  debts?: ReadonlyArray<{ name: string; type?: string | null }>;
};

const byName = (a: PickerCategory, b: PickerCategory) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

export function classifyCategory(c: PickerCategory, weekly: ReadonlySet<string>): Exclude<GroupKey, "suggested"> {
  if (c.excludeFromBudget === true) return "system";
  if (weekly.has(c.id)) return "weekly";
  if (c.kind === "income") return "income";
  if (c.sourceKind === "auto_debts" || c.groupName === AVALANCHE_GROUP_NAME) return "cards";
  if (c.groupName === SAVINGS_GROUP_NAME) return "savings";
  if (c.sourceKind === "auto_bills" || (c.groupName != null && BILL_GROUP_NAMES.has(c.groupName))) return "bills";
  return "everyday";
}

/** The categories sorted into their groups, each A to Z (weekly in the split's order; cards: Avalanche, cards, loans). */
export function groupCategories(categories: readonly PickerCategory[], ctx: GroupContext = {}): Record<Exclude<GroupKey, "suggested">, PickerCategory[]> {
  const weeklyIds = ctx.weeklyIds ?? [];
  const weekly = new Set(weeklyIds);
  const cardNames = new Set((ctx.debts ?? []).filter((d) => d.type === "credit_card").map((d) => d.name));
  const out: Record<Exclude<GroupKey, "suggested">, PickerCategory[]> = {
    weekly: [], everyday: [], bills: [], cards: [], savings: [], income: [], system: [],
  };
  for (const c of categories) out[classifyCategory(c, weekly)].push(c);
  out.weekly.sort((a, b) => weeklyIds.indexOf(a.id) - weeklyIds.indexOf(b.id));
  for (const k of ["everyday", "bills", "savings", "income", "system"] as const) out[k].sort(byName);
  const rank = (c: PickerCategory) => (c.groupName === AVALANCHE_GROUP_NAME ? 0 : c.sourceKind === "auto_debts" && cardNames.has(c.name) ? 1 : 2);
  out.cards.sort((a, b) => rank(a) - rank(b) || byName(a, b));
  return out;
}

const ORDER: ReadonlyArray<Exclude<GroupKey, "suggested">> = ["weekly", "everyday", "bills", "cards", "savings", "income", "system"];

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
    const spend = pick("weekly", "everyday", "bills", "cards", "savings");
    return [
      ...asEntries([...suggested, ...pick("income", "system")]),
      ...(spend.length ? [{ type: "fold", id: "fold-spending", label: "Spending and other", groups: spend } as PickerEntry] : []),
    ];
  }
  if (opts.direction === "out") {
    const inc = pick("income");
    return [
      ...asEntries([...suggested, ...pick("weekly", "everyday", "bills", "cards", "savings", "system")]),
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
