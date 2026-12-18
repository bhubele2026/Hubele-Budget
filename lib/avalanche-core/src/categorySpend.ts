// ⭐ (Stage 9) CATEGORY MEMBERSHIP — which spending belongs to an everyday hook.
//
// Before Stage 9 a charge belonged to the weekly or the monthly money because a
// person had TAGGED it (Weekly / Monthly). The tag is retired: a charge belongs
// to a hook when its CATEGORY is one of the hook's categories —
//
//   monthly item  the item's own category.
//   weekly item   NOTHING. The weekly hook reads no category spend and no weekly
//                 split: its open week holds stored − the in-full cards' own
//                 charges (the pre-Stage-9 no-plan path), so the split can never
//                 move the forecast or a payoff.
//
// What counts as spending is what the app already counts everywhere else (the
// movement classifier: transfers, card payments, debt payments, income and rows
// a confirmed bill match covers are not spending), and a refund takes its
// credit off, per account, never below zero — exactly `allowanceTotals`' netting,
// minus the tag pools. Pure.

import type { HookCadence } from "./everydayHooks";

/**
 * Coverages `classifyMovement` gives a row that is SPENDING (a purchase, or the
 * purchase a refund nets). The names are the classifier's filing slots; Stage 9
 * reads none of them as a tag: every one of them is "a household purchase".
 */
const SPEND_COVERAGES: ReadonlySet<string> = new Set([
  "allowance_weekly",
  "allowance_monthly",
  "unplanned",
  "reimbursable",
  "needs_classification",
]);

/** Is this classified row a household purchase (or the refund of one)? */
export function isSpendCoverage(coverage: string): boolean {
  return SPEND_COVERAGES.has(coverage);
}

/** One classified row as the category rule reads it (`allowanceRowOf`'s shape + the row's category). */
export interface CategorySpendRow {
  /** `allowanceRowOf(row, m).coverage`: a refund carries the coverage it nets. */
  coverage: string;
  /** Signed dollars: + a purchase, − a refund. */
  spend: number | string;
  /** The account the row nets on (`netAccountOf`). */
  account: string;
  /** The row's category (`transactions.category_id`), or null. */
  categoryId: string | null;
  /** The row sits in a tier-2 bill pair (counted by the bill, not as spending). */
  tier2Paired?: boolean;
}

const cents = (v: number | string): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/**
 * ⭐ WHAT A PERIOD HAS SPENT IN A SET OF CATEGORIES, in cents: the sum of the
 * spending rows filed under one of them, refunds netted per account and never
 * below zero (each account is one pool, as `allowanceTotals` nets).
 */
export function categorySpentCents(rows: readonly CategorySpendRow[], categoryIds: ReadonlySet<string>): number {
  if (categoryIds.size === 0) return 0;
  const byAccount = new Map<string, number>();
  for (const r of rows) {
    if (r.tier2Paired || !isSpendCoverage(r.coverage) || r.categoryId == null || !categoryIds.has(r.categoryId)) continue;
    byAccount.set(r.account, (byAccount.get(r.account) ?? 0) + cents(r.spend));
  }
  let total = 0;
  for (const v of byAccount.values()) total += Math.max(0, v);
  return total;
}

/**
 * The categories one hook occurrence's spending is measured in. Only the MONTHLY
 * hook measures category spend (its own item category); the weekly hook reads no
 * category spend and no weekly split (its reserve is stored − the in-full cards'
 * own charges), so `cadence: "weekly"` measures nothing.
 */
export function hookCategoryIds(args: { cadence: HookCadence; itemCategoryId: string | null }): Set<string> {
  if (args.cadence !== "monthly") return new Set();
  return args.itemCategoryId ? new Set([args.itemCategoryId]) : new Set();
}
