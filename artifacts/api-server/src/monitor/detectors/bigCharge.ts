import type { Finding, MonitorFacts } from "../types";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// big_charge: one charge of $100 or more in the last 3 days that no plan covers. Transfers, card payments and debt
// payments never reach the Watch's charge list. One finding per charge.

export const BIG_CHARGE_DOLLARS = 100;
export const BIG_CHARGE_DAYS = 3;

export function detectBigCharge(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const since = new Date(Date.parse(`${facts.todayISO}T00:00:00Z`) - BIG_CHARGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const planned = new Set(w.plannedTxnIds);
  const out: Finding[] = [];
  for (const c of w.charges) {
    if (c.date < since || c.paysDebt || planned.has(c.id)) continue;
    if (Math.round(c.spend * 100) < BIG_CHARGE_DOLLARS * 100) continue;
    out.push({
      kind: "big_charge",
      dedupeKey: `big_charge:${c.id}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`A charge of ${say(c.spend)} on ${c.date} is on no plan.`, { txnIds: [c.id], amount: c.spend, date: c.date, categoryId: c.categoryId }),
    });
  }
  return out;
}
