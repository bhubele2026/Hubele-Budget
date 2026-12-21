// ⭐ (click-in 1) THE ROWS BEHIND A FIGURE ON `GET /amex/summary`.
//
// "Click into everything": the Cards page's "Charged this week", a weekday bar,
// "Paid" and "Refunds" each open the rows they are made of. Nothing is
// classified here. `readClassifiedCardRows` (lib/amexSummary.ts) is the one pass
// the summary tallies; this module takes its list, keeps one bucket (and one
// day), sums ALL of the matches (`total`, `count`), and names the largest
// `limit` of them. So a figure and its rows cannot disagree: parity is tested
// (amexSummaryRows.integration.test.ts), to the cent, for the week and each day.
//
// ⚠️ READ-ONLY. No write, no Plaid call, no AI.

import { and, eq, inArray } from "drizzle-orm";
import { amexCardLabel } from "@workspace/avalanche-core";
import { budgetCategoriesTable, db, merchantAliasesTable, transactionSplitsTable } from "@workspace/db";
import { isCalendarDay } from "./bankLedger";
import { AmexSummaryError, readClassifiedCardRows, resolveCardScope, type CardBucket, type ClassifiedCardRow } from "./amexSummary";
import { cleanMerchant, merchantSignature } from "./merchantNameExtract";
import { withBudgetLineNames } from "./budgetLineNames";

export type AmexRowsBucket = "purchases" | "payments" | "refunds";

/** The summary's figure a bucket word names, as the classification pass names its rows. */
const PASS_BUCKET: Record<AmexRowsBucket, CardBucket> = { purchases: "purchase", payments: "payment", refunds: "refund" };

/** The most rows one answer carries. */
export const AMEX_ROWS_MAX = 100;

export interface AmexRowsQuery {
  accountId: string;
  from: string;
  to: string;
  bucket: AmexRowsBucket;
  /** One day inside [from, to]. */
  day?: string | undefined;
  /** Default and ceiling: AMEX_ROWS_MAX. */
  limit?: number | undefined;
}

const money = (cents: number): string => (cents / 100).toFixed(2);

/** Largest first; a tie goes to the newer row, then to the id, so the order never wobbles. */
export function largestFirst(a: ClassifiedCardRow, b: ClassifiedCardRow): number {
  return b.cents - a.cents || (a.txn.occurredOn < b.txn.occurredOn ? 1 : a.txn.occurredOn > b.txn.occurredOn ? -1 : 0) || a.txn.id.localeCompare(b.txn.id);
}

export async function buildAmexRows(householdId: string, ownerUserId: string, q: AmexRowsQuery) {
  const scope = await resolveCardScope(householdId, ownerUserId, q);
  if (q.day != null && (!isCalendarDay(q.day) || q.day < scope.from || q.day > scope.to)) throw new AmexSummaryError(400, "invalid_day");
  const limit = Math.min(Math.max(Math.trunc(q.limit ?? AMEX_ROWS_MAX), 1), AMEX_ROWS_MAX);

  const { classified } = await readClassifiedCardRows(householdId, ownerUserId, scope);
  const want = PASS_BUCKET[q.bucket];
  const matches = classified.filter((r) => r.bucket === want && (q.day == null || r.txn.occurredOn === q.day));
  // The figure: ALL matching rows, whatever is returned below.
  const totalCents = matches.reduce((s, r) => s + r.cents, 0);
  const shown = [...matches].sort(largestFirst).slice(0, limit);

  // ── Names for the rows we return: card, category, merchant. Bounded by `limit`.
  const brands = (scope.prefs.amexCardBrands as Record<string, string> | undefined) ?? null;
  const cardOf = new Map(
    scope.scopeRows.map((c) => [
      c.accountId,
      {
        name: amexCardLabel({
          accountId: c.accountId,
          serverBrand: scope.roster.brandByAccountId.get(c.accountId) ?? "silver",
          plaidName: c.name,
          names: scope.roster.nameMap,
          brands,
        }),
        mask: c.mask ?? null,
      },
    ]),
  );
  const categoryIds = [...new Set(shown.map((r) => r.txn.categoryId).filter((id): id is string => !!id))];
  const ids = shown.map((r) => r.txn.id);
  const [categories, splitParents, aliases] = await Promise.all([
    categoryIds.length > 0
      ? db
          // The whole list (a few dozen rows): a debt line's one name is used only when no other line is stored under it.
          .select({ id: budgetCategoriesTable.id, name: budgetCategoriesTable.name, sourceKind: budgetCategoriesTable.sourceKind, debtId: budgetCategoriesTable.debtId })
          .from(budgetCategoriesTable)
          .where(eq(budgetCategoriesTable.householdId, householdId))
      : Promise.resolve([] as Array<{ id: string; name: string; sourceKind: string; debtId: string | null }>),
    ids.length > 0
      ? db
          .select({ transactionId: transactionSplitsTable.transactionId })
          .from(transactionSplitsTable)
          .where(and(eq(transactionSplitsTable.householdId, householdId), inArray(transactionSplitsTable.transactionId, ids)))
      : Promise.resolve([] as Array<{ transactionId: string }>),
    shown.length > 0
      ? db
          .select({ signature: merchantAliasesTable.signature, alias: merchantAliasesTable.alias })
          .from(merchantAliasesTable)
          .where(eq(merchantAliasesTable.householdId, householdId))
      : Promise.resolve([] as Array<{ signature: string; alias: string }>),
  ]);
  const categoryName = new Map((await withBudgetLineNames(householdId, ownerUserId, categories)).map((c) => [c.id, c.name]));
  const isSplit = new Set(splitParents.map((r) => r.transactionId));
  const aliasBySignature = new Map(aliases.map((a) => [a.signature, a.alias]));

  return {
    bucket: q.bucket,
    period: { from: scope.from, to: scope.to, day: q.day ?? null },
    total: money(totalCents),
    count: matches.length,
    capped: matches.length > shown.length,
    limit,
    rows: shown.map(({ txn: t, cents }) => {
      const sig = merchantSignature(t.description);
      const card = cardOf.get(t.plaidAccountId!)!;
      return {
        id: t.id,
        date: t.occurredOn,
        // The same precedence as the transactions list: a person's rename, else the cleaned bank text.
        name: (sig ? aliasBySignature.get(sig) : undefined) ?? cleanMerchant(t.description),
        description: t.description,
        accountId: t.plaidAccountId!,
        accountName: card.name,
        mask: card.mask,
        categoryId: t.categoryId,
        categoryName: isSplit.has(t.id) ? "Split" : t.categoryId ? (categoryName.get(t.categoryId) ?? null) : null,
        pending: t.pending,
        amount: money(cents),
      };
    }),
  };
}
