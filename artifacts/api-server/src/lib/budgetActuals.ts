// (PR-D, owner decisions 6 and 14) The Budget month's spend side: category
// actuals, from ONE pass over the month's ledger rows.
//
// It replaced two SQL SUMs because a posted row that replaced a filed pending
// row counts under the pending row's filing (review H1, `effectiveFiling`), and
// that filing lives on another row — SQL grouped by the stored columns cannot
// see it. The arithmetic is the SQL's, unchanged:
//   - spend:  `amex` source and amount > 0 → amount; any other source and
//             amount < 0 → −amount; else 0;
//   - inflow: the mirror;
//   - category actuals skip transfers only (a row with no category has no line).
// ⭐ (Stage 12) The allowance card is retired: no row is bucketed Weekly / Monthly /
// Unplanned. The transfer flag and debt tag read are the EFFECTIVE ones: a
// posted row inherits them from its pending row (round 3 L2). Whole cents.
//
// Pure: the route reads the rows and the pairs (one snapshot), this arranges.

import { effectiveFiling, type Filing, type FilingContext } from "./pendingFiling";
import type { SupersededPending } from "./supersededPending";

/** One ledger row, as the Budget month reads it. */
export interface BudgetMonthRow extends Filing {
  id: string;
  description: string;
  source: string;
  amount: string;
  pending: boolean;
  isExternalCardPayment: boolean;
}

/** Whole cents, split by posting state. */
export type PostingSplit = { posted: number; pending: number };

export interface CategoryActual {
  spend: PostingSplit;
  inflow: PostingSplit;
  /** Per source: rows, spend cents, inflow cents (both halves merged). */
  sources: Map<string, { count: number; spend: number; inflow: number }>;
}

/**
 * ⭐ (click-in 2) ONE ROW'S SHARE of ONE category's actual, in cents, exactly as it was added in `byCategory`. A row filed whole has
 * one share; a split row has one per part. The rows behind a Budget figure are these, so a figure and its rows cannot differ.
 */
export interface BudgetShare {
  rowId: string;
  categoryId: string;
  spend: number;
  inflow: number;
  pending: boolean;
}

export interface BudgetMonthSpend {
  byCategory: Map<string, CategoryActual>;
  /** Every share that went into `byCategory`, in the order the rows were read. */
  shares: BudgetShare[];
  /** Pending rows in the month a posted row replaced: counted nowhere. Sorted. */
  replacedPendingIds: string[];
  /** Posted rows counted under a category they do not store. Sorted by id. */
  inheritedCategories: { transactionId: string; categoryId: string }[];
}

const centsOf = (amount: string): number => Math.round((parseFloat(amount) || 0) * 100);

export function spendCents(source: string, cents: number): number {
  if (source === "amex") return cents > 0 ? cents : 0;
  return cents < 0 ? -cents : 0;
}

export function inflowCents(source: string, cents: number): number {
  if (source === "amex") return cents < 0 ? -cents : 0;
  return cents > 0 ? cents : 0;
}

/**
 * ⭐ THE ONE PREDICATE for "a payment to a card H2 already reads is not spending". A row filed on the debt line of a
 * credit card that is LINKED to a Plaid account (its purchases are already ledger rows on their own lines) counts on no
 * budget line: the payment only moves money between the household's own accounts. A loan, or a card that is not
 * linked, keeps counting (the payment is the only record H2 has). Exported; every reader of the month gets this set
 * from `readBudgetMonthSpend` and passes it on, so the rule is never written twice.
 */
export function budgetExcludedCategoryIds(
  cats: ReadonlyArray<{ id: string; debtId: string | null; sourceKind?: string | null }>,
  debts: ReadonlyArray<{ id: string; type: string | null; plaidAccountId: string | null }>,
): Set<string> {
  const linkedCards = new Set(debts.filter((d) => d.type === "credit_card" && d.plaidAccountId != null).map((d) => d.id));
  return new Set(
    cats.filter((c) => c.debtId != null && c.sourceKind === "auto_debts" && linkedCards.has(c.debtId)).map((c) => c.id),
  );
}

export function aggregateBudgetMonth(
  rows: readonly BudgetMonthRow[],
  supersede: Pick<SupersededPending, "replacedIds" | "replacedBy" | "expiredIds">,
  ctx: FilingContext,
  /**
   * (PR-A) `expandSplits` output: a row listed here files its category totals
   * from its splits (they add up to the row, to the cent). Nothing else moves.
   */
  splitParts: ReadonlyMap<string, readonly { categoryId: string; amount: string }[]> = new Map(),
  /** `budgetExcludedCategoryIds`: shares filed on these lines count nowhere (no line, no total, no row behind a figure). */
  excludedCategoryIds: ReadonlySet<string> = new Set(),
): BudgetMonthSpend {
  const byCategory = new Map<string, CategoryActual>();
  const shareList: BudgetShare[] = [];
  const replacedPendingIds: string[] = [];
  const inheritedCategories: { transactionId: string; categoryId: string }[] = [];

  for (const row of rows) {
    // A pending row its posted row replaced counts nowhere: the posted row
    // carries the charge at its final amount.
    if (supersede.replacedIds.has(row.id)) {
      replacedPendingIds.push(row.id);
      continue;
    }
    // ⭐ (F6 round 3) An expired hold (or its reversal) counts nowhere either:
    // not a category actual. The page's drill leaves it out
    // by the row's own `expiredHold` (GET /transactions), the same rule.
    if (supersede.expiredIds.has(row.id)) continue;
    const t = effectiveFiling(row, supersede.replacedBy.get(row.id), ctx);
    if (t.categoryId && t.categoryId !== row.categoryId) {
      inheritedCategories.push({ transactionId: row.id, categoryId: t.categoryId });
    }

    const cents = centsOf(row.amount);
    const spend = spendCents(row.source, cents);
    const inflow = inflowCents(row.source, cents);

    const shares = splitParts.get(row.id)?.map((p) => {
      const c = centsOf(p.amount);
      return { categoryId: p.categoryId, spend: spendCents(row.source, c), inflow: inflowCents(row.source, c) };
    }) ?? (t.categoryId ? [{ categoryId: t.categoryId, spend, inflow }] : []);
    if (!t.isTransfer) for (const { categoryId, spend, inflow } of shares) {
      if (excludedCategoryIds.has(categoryId)) continue;
      const a = byCategory.get(categoryId) ?? {
        spend: { posted: 0, pending: 0 },
        inflow: { posted: 0, pending: 0 },
        sources: new Map(),
      };
      if (row.pending) {
        a.spend.pending += spend;
        a.inflow.pending += inflow;
      } else {
        a.spend.posted += spend;
        a.inflow.posted += inflow;
      }
      const s = a.sources.get(row.source) ?? { count: 0, spend: 0, inflow: 0 };
      s.count += 1;
      s.spend += spend;
      s.inflow += inflow;
      a.sources.set(row.source, s);
      byCategory.set(categoryId, a);
      shareList.push({ rowId: row.id, categoryId, spend, inflow, pending: row.pending });
    }
  }

  replacedPendingIds.sort();
  inheritedCategories.sort((a, b) => a.transactionId.localeCompare(b.transactionId));
  return { byCategory, shares: shareList, replacedPendingIds, inheritedCategories };
}
