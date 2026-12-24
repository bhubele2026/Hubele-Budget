import { and, eq, inArray } from "drizzle-orm";
import { computeGetItBack, type GibItem } from "@workspace/avalanche-core";
import { db, transactionsTable } from "@workspace/db";
import { loadCardPlanFacts } from "../monitor/cardPlan/load";
import { toGibInput } from "../monitor/cardPlan/gib";
import { loadAnnotatedRows } from "./bankLedger";
import { householdTodayISO } from "./householdClock";
import { cleanMerchant } from "./merchantNameExtract";

// (Get it back) Loads the household's card-plan rules, stored rows and marks, and hands them to the pure core
// (`computeGetItBack`). Every figure is computed there; this file only reads rows and names them.

export const GIB_ROWS_MAX = 100;

/** The years that can be asked for: last, this and next. */
export const selectableYears = (today: string): number[] => [-1, 0, 1].map((d) => Number(today.slice(0, 4)) + d);

async function load(householdId: string, year: number, today: string) {
  const facts = (await loadCardPlanFacts(householdId, today, { force: true, page: true }))!;
  const input = toGibInput(facts);
  return { facts, input, ...computeGetItBack(input, year) };
}

export async function getItBack(householdId: string, year: number, today = householdTodayISO()) {
  const { view } = await load(householdId, year, today);
  return { ...view, years: selectableYears(today) };
}

const cents = (list: GibItem[], f: (i: GibItem) => number): number => list.reduce((t, i) => t + f(i), 0) / 100;

/** The rows behind one figure, newest first, at most 100; `total` is the whole figure. Null: the key names nothing. */
export async function getItBackRows(householdId: string, key: string, year: number, today = householdTodayISO()) {
  const { facts, input, itemsFor } = await load(householdId, year, today);
  const items = itemsFor(key);
  if (!items) return null;
  // A line with no day (a year's total) leads, so the cap never drops it.
  const day = (i: GibItem) => i.date || "9999-99-99";
  const sorted = [...items].sort((a, b) => (day(a) < day(b) ? 1 : day(a) > day(b) ? -1 : 0) || a.id.localeCompare(b.id));
  const page = sorted.slice(0, GIB_ROWS_MAX);
  const ids = [...new Set(page.filter((i) => i.kind !== "mark" && i.kind !== "scheduled" && i.kind !== "stated").map((i) => i.id))];
  const [txns, annotated] = await Promise.all([
    ids.length === 0 ? [] : db.select({ id: transactionsTable.id, description: transactionsTable.description }).from(transactionsTable).where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, ids))),
    loadAnnotatedRows(householdId, ids),
  ]);
  const description = new Map(txns.map((t) => [t.id, t.description] as const));
  const planRow = new Map(facts.rows.map((r) => [r.id, r] as const));
  return {
    key,
    year,
    rowsCut: input.rowsCut ?? false,
    total: cents(sorted, (i) => i.cents),
    spendTotal: cents(sorted, (i) => i.spendCents ?? 0),
    count: sorted.length,
    truncated: sorted.length > page.length,
    limit: GIB_ROWS_MAX,
    rows: page.map((i) => {
      const raw = description.get(i.id) ?? "";
      const named = (annotated.get(i.id) as { displayName?: unknown } | undefined)?.displayName;
      const ruleLabel = input.rules.find((r) => r.ref === i.ruleRef)?.label;
      const card = input.accounts.find((a) => a.key === i.accountKey)?.label ?? null;
      const made = i.kind === "mark" || i.kind === "scheduled" || i.kind === "stated";
      return {
        id: i.id,
        date: i.date,
        name: i.kind === "scheduled" ? "Annual fee" : made ? (ruleLabel ?? (i.kind === "mark" ? "Marked" : "Issuer's figure")) : String(named ?? cleanMerchant(raw) ?? raw),
        accountName: made ? card : (planRow.get(i.id)?.accountLabel ?? null),
        cardKey: i.accountKey,
        amount: i.cents / 100,
        spend: i.spendCents === null ? null : i.spendCents / 100,
        kind: i.kind,
      };
    }),
  };
}
