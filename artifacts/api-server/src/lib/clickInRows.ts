// ⭐ (click-in 2) THE SHAPE EVERY "ROWS BEHIND A FIGURE" ANSWER SHARES.
//
// Stage 1 (Cards) and stage 2 (Budget, Banking, Cards' needs-you) each list the rows a figure is made of. What differs is
// WHICH rows (each page's own function decides, from its own classification pass); what is the same is here: the answer
// `{ total, count, capped, limit, rows }`, the largest-first order, the cap, and the names a row wears (a person's merchant
// rename, the account and its last digits, the category). `total` and `count` are for ALL the rows, `rows` the largest
// `limit` of them. Nothing here decides what counts. Reads only; no Plaid call.
import { withBudgetLineNames } from "./budgetLineNames";
import { and, eq, inArray } from "drizzle-orm";
import { budgetCategoriesTable, db, merchantAliasesTable, plaidAccountsTable, transactionsTable } from "@workspace/db";
import { loadAccountNamer } from "./debtNames";
import { loadPaymentRowNamer } from "./paymentRowName";
import { cleanMerchant, merchantSignature } from "./merchantNameExtract";

/** The most rows one answer carries. */
export const CLICK_IN_ROWS_MAX = 100;

/** One row to list: what the owning function decided, in whole cents (signed as that figure counts it). */
export interface ClickInItem {
  txId: string;
  /** Unique within the answer (a split row appears once per part). Defaults to the transaction id. */
  key?: string;
  date: string;
  description: string;
  plaidAccountId: string | null;
  categoryId: string | null;
  /** Shown instead of the stored category's name ("Split part", "Not filed"). */
  categoryLabel?: string;
  pending: boolean;
  cents: number;
}

export interface ClickInRow {
  /** Absent for a transaction; "adjustment" for a labelled line that makes the rows add up (not a transaction: it has no editor). */
  kind?: "adjustment";
  id: string;
  key: string;
  date: string;
  name: string;
  description: string;
  accountName: string;
  mask: string | null;
  categoryId: string | null;
  categoryName: string | null;
  pending: boolean;
  amount: string;
}

export interface ClickInAnswer {
  total: string;
  count: number;
  capped: boolean;
  limit: number;
  rows: ClickInRow[];
}

export const money = (cents: number): string => (cents / 100).toFixed(2);

export const clampLimit = (limit: number | undefined): number => Math.min(Math.max(Math.trunc(limit ?? CLICK_IN_ROWS_MAX), 1), CLICK_IN_ROWS_MAX);

/** Largest first by size; a tie goes to the newer row, then to the key, so the order never wobbles. */
export function largestFirst(a: ClickInItem, b: ClickInItem): number {
  return (
    Math.abs(b.cents) - Math.abs(a.cents) ||
    (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) ||
    (a.key ?? a.txId).localeCompare(b.key ?? b.txId)
  );
}

/** `ownerUserId` (when the caller has it) lets a debt's line read under the debt's one name; without it the saved name is shown. */
export async function answerOf(householdId: string, items: readonly ClickInItem[], limitIn?: number, ownerUserId?: string | null): Promise<ClickInAnswer> {
  const limit = clampLimit(limitIn);
  const total = items.reduce((s, i) => s + i.cents, 0);
  const shown = [...items].sort(largestFirst).slice(0, limit);

  const accountIds = [...new Set(shown.map((i) => i.plaidAccountId).filter((x): x is string => !!x))];
  const categoryIds = [...new Set(shown.map((i) => i.categoryId).filter((x): x is string => !!x))];
  const [accounts, categories, aliases] = await Promise.all([
    accountIds.length > 0
      ? db
          .select({ accountId: plaidAccountsTable.accountId, name: plaidAccountsTable.name, mask: plaidAccountsTable.mask })
          .from(plaidAccountsTable)
          .where(and(eq(plaidAccountsTable.householdId, householdId), inArray(plaidAccountsTable.accountId, accountIds)))
      : Promise.resolve([] as Array<{ accountId: string; name: string; mask: string | null }>),
    categoryIds.length > 0
      ? db
          // The household's whole list (a few dozen rows): a debt line's one name is only used when no other line is stored under it.
          .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, sourceKind: budgetCategoriesTable.sourceKind, debtId: budgetCategoriesTable.debtId })
          .from(budgetCategoriesTable)
          .where(eq(budgetCategoriesTable.householdId, householdId))
      : Promise.resolve([] as Array<{ id: string; name: string; sourceKind: string; debtId: string | null }>),
    shown.length > 0
      ? db
          .select({ signature: merchantAliasesTable.signature, alias: merchantAliasesTable.alias })
          .from(merchantAliasesTable)
          .where(eq(merchantAliasesTable.householdId, householdId))
      : Promise.resolve([] as Array<{ signature: string; alias: string }>),
  ]);
  // A hand-entered payment names its card through its debt link, not the words saved on the row. Nothing is read unless a
  // listed row is worded like one.
  const maybePay = shown.filter((i) => i.description.startsWith("Payment — ") && /^[0-9a-f-]{36}$/i.test(i.txId));
  const debtOfTx = maybePay.length > 0
    ? new Map((await db.select({ id: transactionsTable.id, debtId: transactionsTable.debtId }).from(transactionsTable).where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, maybePay.map((i) => i.txId))))).map((r) => [r.id, r.debtId] as const))
    : new Map<string, string | null>();
  const paymentName = await loadPaymentRowNamer(householdId, null, shown.map((i) => ({ description: i.description, debtId: debtOfTx.get(i.txId) })));
  const accountOf = new Map(accounts.map((a) => [a.accountId, a] as const));
  // A card reads by its current short name (the page adds the mask); a bank account keeps its bank name.
  const nameOf = accounts.length > 0 ? await loadAccountNamer(householdId) : null;
  const categoryName = new Map((ownerUserId ? await withBudgetLineNames(householdId, ownerUserId, categories) : categories).map((c) => [c.id, c.name] as const));
  const aliasBySignature = new Map(aliases.map((a) => [a.signature, a.alias] as const));

  return {
    total: money(total),
    count: items.length,
    capped: items.length > shown.length,
    limit,
    rows: shown.map((i) => {
      const sig = merchantSignature(i.description);
      const a = i.plaidAccountId ? accountOf.get(i.plaidAccountId) : undefined;
      return {
        id: i.txId,
        key: i.key ?? i.txId,
        date: i.date,
        // The same precedence as the transactions list: a person's rename, else the cleaned bank text.
        name: paymentName({ description: i.description, debtId: debtOfTx.get(i.txId) }) ?? (sig ? aliasBySignature.get(sig) : undefined) ?? cleanMerchant(i.description),
        description: i.description,
        accountName: (a ? nameOf?.(a.accountId)?.name : undefined) ?? a?.name ?? "Entered by hand",
        mask: a?.mask ?? null,
        categoryId: i.categoryId,
        categoryName: i.categoryLabel ?? (i.categoryId ? (categoryName.get(i.categoryId) ?? null) : null),
        pending: i.pending,
        amount: money(i.cents),
      };
    }),
  };
}
