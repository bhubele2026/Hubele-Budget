// ⭐ (click-in 2b) THE ROWS BEHIND A WATCH WEEK FIGURE.
//
// A week line on the Watch ("Groceries $84 of $120") is the spending facts' own category total for the week's window
// (`buildSpendingFacts().byCategory`), stored by the hourly look. This lists the parts of that total: the SHARES
// `buildSpendingFacts` itself made it from (`categoryShares`, the same pass, `withShares`), never a second classification:
// the same window, the same spending rule (`classifyOutflow`), splits and refunds as the total nets them. Parity is tested:
// for each category the shares add up to `byCategory[].total` to the cent.
//
// ⚠️ THE FIGURE CLICKED IS THE STORED ONE. The Watch shows what the look saw, not what the ledger says now. So the
// answer's `total` is the figure that was clicked (passed in as `figure`), and when the rows as they stand now add up to
// something else (a charge arrived, or one was filed differently, since the look) ONE short row says by how much, so the
// list still adds up to the figure and the pop-up never shows a total that disagrees with it. Read-only.

import { withBudgetLineNames } from "../budgetLineNames";
import { and, eq, inArray } from "drizzle-orm";
import { budgetCategoriesTable, db, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import { cleanMerchant } from "../merchantNameExtract";
import { loadAnnotatedRows } from "../bankLedger";
import { buildSpendingFacts } from "../spendingFacts";
import { loadAccountNamer } from "../debtNames";

export const WEEK_ROWS_MAX = 100;

export interface WeekRowsQuery {
  start: string;
  end: string;
  /** The weekly lines' categories (one line, or all of them for the week's total). */
  categoryIds: string[];
  /** The stored figure clicked, dollars. */
  figure: number;
  limit?: number | undefined;
  /** When the look ran: a row created after it "came in since the look". */
  asOf?: Date | undefined;
}

const money = (cents: number): string => (cents / 100).toFixed(2);
const toCents = (n: number): number => Math.round(n * 100);

export async function buildWeekRows(householdId: string, q: WeekRowsQuery, ownerUserId?: string | null) {
  const limit = Math.min(Math.max(Math.trunc(q.limit ?? WEEK_ROWS_MAX), 1), WEEK_ROWS_MAX);
  const facts = await buildSpendingFacts(householdId, q.start, q.end, { withShares: true });
  const wanted = new Set(q.categoryIds);
  const shares = (facts.categoryShares ?? []).filter((s) => wanted.has(s.categoryId));

  // One row per transaction (a split row shows once, with its parts in these categories added), the rest as the shares are.
  const byRow = new Map<string, { id: string; date: string; description: string; cents: number; pending: boolean; categoryId: string }>();
  for (const s of shares) {
    const hit = byRow.get(s.id);
    if (hit) hit.cents += s.cents;
    else byRow.set(s.id, { id: s.id, date: s.date, description: s.description, cents: s.cents, pending: s.pending, categoryId: s.categoryId });
  }
  const list = [...byRow.values()].filter((r) => r.cents !== 0);
  const liveCents = list.reduce((t, r) => t + r.cents, 0);
  const figureCents = toCents(q.figure);
  const gap = figureCents - liveCents;

  list.sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.id.localeCompare(b.id));
  const shown = list.slice(0, limit);

  // Names for what is shown: the transaction as GET /transactions names it, its account, its category.
  const real = shown.filter((r) => !r.id.startsWith("adj:")).map((r) => r.id);
  const [annotated, accounts, categories] = await Promise.all([
    loadAnnotatedRows(householdId, real),
    db
      .select({ accountId: plaidAccountsTable.accountId, name: plaidAccountsTable.name, mask: plaidAccountsTable.mask, institution: plaidItemsTable.institutionName })
      .from(plaidAccountsTable)
      .leftJoin(plaidItemsTable, eq(plaidItemsTable.id, plaidAccountsTable.itemId))
      .where(eq(plaidAccountsTable.householdId, householdId)),
    db
      .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, sourceKind: budgetCategoriesTable.sourceKind, debtId: budgetCategoriesTable.debtId })
      .from(budgetCategoriesTable)
      .where(eq(budgetCategoriesTable.householdId, householdId)),
  ]);
  const accountOf = new Map(accounts.map((a) => [a.accountId, a] as const));
  // A card reads by its current short name (the page adds the mask); a bank account keeps its bank name.
  const nameOf = await loadAccountNamer(householdId);
  // The whole list is read so a debt line's one name is used only when no other line is stored under it.
  const categoryName = new Map((ownerUserId ? await withBudgetLineNames(householdId, ownerUserId, categories) : categories).map((c) => [c.id, c.name]));

  const rows = shown.map((r) => {
    const t = annotated.get(r.id) as { displayName?: unknown; plaidAccountId?: string | null; account?: string | null } | undefined;
    const a = t?.plaidAccountId ? accountOf.get(t.plaidAccountId) : undefined;
    return {
      id: r.id,
      date: r.date,
      name: r.id.startsWith("adj:") ? r.description : String(t?.displayName ?? cleanMerchant(r.description) ?? r.description),
      accountName: (a ? nameOf(a.accountId)?.name : undefined) ?? a?.name ?? a?.institution ?? t?.account ?? "Manual entry",
      mask: a?.mask ?? null,
      categoryName: categoryName.get(r.categoryId) ?? null,
      pending: r.pending,
      amount: money(r.cents),
    };
  });

  // Which of the rows came in after the look: said in one short line, never hidden in the total.
  let arrived = 0;
  const realIds = list.filter((r) => !r.id.startsWith("adj:")).map((r) => r.id);
  if (q.asOf && realIds.length > 0) {
    const made = await db
      .select({ id: transactionsTable.id, createdAt: transactionsTable.createdAt })
      .from(transactionsTable)
      .where(and(eq(transactionsTable.householdId, householdId), inArray(transactionsTable.id, realIds)));
    arrived = made.filter((m) => m.createdAt != null && new Date(m.createdAt).getTime() > q.asOf!.getTime()).length;
  }

  // The one row that says what moved since the look, so the rows add up to the figure clicked.
  let note: string | null = null;
  if (arrived > 0) note = `${arrived} ${arrived === 1 ? "charge" : "charges"} came in since the look.`;
  if (gap !== 0) {
    note ??= gap < 0 ? `${money(-gap)} more since the look.` : `${money(gap)} less since the look.`;
    rows.push({
      id: "adj:look",
      date: q.end,
      name: "Changed since the look",
      accountName: "",
      mask: null,
      categoryName: null,
      pending: false,
      amount: money(gap),
    });
  }
  return {
    period: { from: facts.range.start, to: facts.range.end },
    total: money(figureCents),
    liveTotal: money(liveCents),
    count: list.length, // every row that matches, not the ones sent and not the adj:look line
    capped: list.length > shown.length,
    limit,
    note,
    rows,
  };
}
