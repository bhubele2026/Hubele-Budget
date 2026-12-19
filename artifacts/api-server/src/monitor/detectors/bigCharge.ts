import { plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// big_charge: one purchase of $100 or more in the last 3 days that no plan covers AND whose category is neither a
// weekly split line nor a budgeted monthly line (those have their own checks). The charge list is the pages' purchases
// (`buildSpendingFacts`' counted rows), so transfers, card payments, debt payments, Ignore and reimbursements never
// reach it. One finding per charge.

export const BIG_CHARGE_DOLLARS = 100;
export const BIG_CHARGE_DAYS = 3;

export function detectBigCharge(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const since = new Date(Date.parse(`${facts.todayISO}T00:00:00Z`) - BIG_CHARGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const planned = new Set(w.plannedTxnIds);
  const budgeted = new Set(w.budgetedCategoryIds);
  const out: Finding[] = [];
  for (const c of w.charges) {
    if (c.date < since || planned.has(c.id) || (c.categoryId && budgeted.has(c.categoryId))) continue;
    if (Math.round(c.spend * 100) < BIG_CHARGE_DOLLARS * 100) continue;
    out.push({
      kind: "big_charge",
      dedupeKey: `big_charge:${c.id}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`A charge of ${say(c.spend)} on ${plainDay(c.date)} is not in any budget line.`, { txnIds: [c.id], amount: c.spend, date: c.date, categoryId: c.categoryId }),
    });
  }
  return out;
}
