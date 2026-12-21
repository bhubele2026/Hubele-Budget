import { and, eq, inArray } from "drizzle-orm";
import { budgetCategoriesTable, db, debtsTable } from "@workspace/db";
import { loadDebtNamer, type DebtNamer } from "./debtNames";

// ⭐ THE BUDGET LINE OF A DEBT CARRIES THE DEBT'S ONE NAME. A debt that is a linked card is "<product> ••<mask>" on every page
// (`debtDisplayName`); its Budget line (a `budget_categories` row of source "auto_debts") is stored under the debt's SAVED name,
// and that stays: the month view matches a line to its debt by that name (`cat.name.includes(d.name)`), the payment backfill and
// the card-plan rules read it, and a bill of the same name links to it. So the line is RESPELLED when it is served, never rewritten.
// Display only; no figure passes through here.

export interface LineNameRow {
  id: string;
  name: string;
  sourceKind: string;
  debtId: string | null;
}

/**
 * The shown name of each debt line whose one-name differs from its stored name: categoryId -> shown name. A line is respelled only
 * when the new words are its own (no other category is stored under them and no other debt line takes them); otherwise it keeps its
 * stored name, so two lines never read alike through this. Pure.
 */
export function respellDebtLines(
  cats: readonly LineNameRow[],
  debts: ReadonlyMap<string, { name: string; type?: string | null; plaidAccountId?: string | null }>,
  namer: DebtNamer,
): Map<string, string> {
  const key = (s: string) => s.trim().toLowerCase();
  const wanted = new Map<string, string>();
  for (const c of cats) {
    if (c.sourceKind !== "auto_debts" || !c.debtId) continue;
    const d = debts.get(c.debtId);
    if (!d) continue;
    const shown = namer(d).trim();
    if (shown && shown !== c.name) wanted.set(c.id, shown);
  }
  const stored = new Map<string, string>(); // stored name (lowercase) -> the one category stored under it
  for (const c of cats) stored.set(key(c.name), c.id);
  const uses = new Map<string, number>();
  for (const s of wanted.values()) uses.set(key(s), (uses.get(key(s)) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const [id, shown] of wanted) {
    const owner = stored.get(key(shown));
    if (owner !== undefined && owner !== id) continue;
    if ((uses.get(key(shown)) ?? 0) > 1) continue;
    out.set(id, shown);
  }
  return out;
}

/** Reads the household's debts once and returns the respelling for `cats` (empty when no line is a linked card). */
export async function loadBudgetLineNames(
  householdId: string,
  ownerUserId: string | null | undefined,
  cats: readonly LineNameRow[],
): Promise<Map<string, string>> {
  const debtIds = [...new Set(cats.filter((c) => c.sourceKind === "auto_debts" && c.debtId).map((c) => c.debtId!))];
  if (debtIds.length === 0) return new Map();
  const rows = await db
    .select({ id: debtsTable.id, name: debtsTable.name, type: debtsTable.type, plaidAccountId: debtsTable.plaidAccountId })
    .from(debtsTable)
    .where(and(eq(debtsTable.householdId, householdId), inArray(debtsTable.id, debtIds)));
  if (!rows.some((r) => r.type === "credit_card" && r.plaidAccountId)) return new Map();
  const namer = await loadDebtNamer(householdId, ownerUserId);
  return respellDebtLines(cats, new Map(rows.map((r) => [r.id, r] as const)), namer);
}

/** `rows` with each respelled line's `name` replaced (copies; the stored rows are untouched). */
export async function withBudgetLineNames<T extends LineNameRow>(householdId: string, ownerUserId: string | null | undefined, rows: readonly T[]): Promise<T[]> {
  const shown = await loadBudgetLineNames(householdId, ownerUserId, rows);
  return shown.size === 0 ? [...rows] : rows.map((r) => (shown.has(r.id) ? { ...r, name: shown.get(r.id)! } : r));
}

/** The respelling for the whole household's categories: categoryId -> shown name, for the lines that differ. One short read. */
export async function loadHouseholdLineNames(householdId: string, ownerUserId: string | null | undefined): Promise<Map<string, string>> {
  const cats = await db
    .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, sourceKind: budgetCategoriesTable.sourceKind, debtId: budgetCategoriesTable.debtId })
    .from(budgetCategoriesTable)
    .where(eq(budgetCategoriesTable.householdId, householdId));
  return loadBudgetLineNames(householdId, ownerUserId, cats);
}

/** The ids of the debt lines whose shown (one-name) words contain `search`, for a search by the name the page shows. */
export async function lineIdsMatchingShownName(householdId: string, ownerUserId: string | null | undefined, search: string): Promise<string[]> {
  const needle = search.trim().toLowerCase();
  if (!needle) return [];
  const shown = await loadHouseholdLineNames(householdId, ownerUserId);
  return [...shown].filter(([, name]) => name.toLowerCase().includes(needle)).map(([id]) => id);
}
