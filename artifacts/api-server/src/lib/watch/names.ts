import { and, eq, inArray } from "drizzle-orm";
import { budgetCategoriesTable, db, debtsTable, goalsTable, recurringItemsTable } from "@workspace/db";
import type { LineFinding, LineNames } from "./words";
import { loadDebtNamer } from "../debtNames";

// (Watch W2) A finding keeps ids, not names. These read the NAMES of the categories, bills, goals and cards a set of
// findings points at, from the household's own tables, so a line can say "Dining" and not "a category". Names only:
// no figure comes from here.

function factsOf(payload: unknown): Record<string, unknown> {
  if (typeof payload !== "object" || payload === null) return {};
  const p = payload as Record<string, unknown>;
  return typeof p.facts === "object" && p.facts !== null ? (p.facts as Record<string, unknown>) : p;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function idsOf(findings: readonly LineFinding[], key: string): string[] {
  const out = new Set<string>();
  for (const f of findings) {
    const v = factsOf(f.payload)[key];
    if (typeof v === "string" && UUID_RE.test(v)) out.add(v);
  }
  return [...out];
}

export async function loadNames(householdId: string, findings: readonly LineFinding[]): Promise<LineNames> {
  const cat = idsOf(findings, "categoryId");
  const item = idsOf(findings, "itemId");
  const goal = idsOf(findings, "goalId");
  const debt = idsOf(findings, "debtId");
  const [c, i, g, d] = await Promise.all([
    cat.length
      ? db
          .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name })
          .from(budgetCategoriesTable)
          .where(and(eq(budgetCategoriesTable.householdId, householdId), inArray(budgetCategoriesTable.id, cat)))
      : [],
    item.length
      ? db
          .select({ id: recurringItemsTable.id, name: recurringItemsTable.name })
          .from(recurringItemsTable)
          .where(and(eq(recurringItemsTable.householdId, householdId), inArray(recurringItemsTable.id, item)))
      : [],
    goal.length
      ? db
          .select({ id: goalsTable.id, name: goalsTable.name })
          .from(goalsTable)
          .where(and(eq(goalsTable.householdId, householdId), inArray(goalsTable.id, goal)))
      : [],
    debt.length
      ? db
          .select({ id: debtsTable.id, name: debtsTable.name, type: debtsTable.type, plaidAccountId: debtsTable.plaidAccountId })
          .from(debtsTable)
          .where(and(eq(debtsTable.householdId, householdId), inArray(debtsTable.id, debt)))
      : [],
  ]);
  const map = (rows: Array<{ id: string; name: string }>) => new Map(rows.map((r) => [r.id, r.name]));
  // A card is named the way the pages name it (`debtDisplayName`, via `loadDebtNamer`): "Platinum ••4410", never the saved name.
  const namer = d.length ? await loadDebtNamer(householdId) : null;
  return { categories: map(c), items: map(i), goals: map(g), debts: map(d.map((r) => ({ id: r.id, name: namer ? namer(r) : r.name }))) };
}
