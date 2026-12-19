import { median, percentile, plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { shortHash } from "../hash";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// big_charge: one purchase in the last 3 days that no plan covers. The charge list is the pages' purchases
// (`buildSpendingFacts`' counted rows), so transfers, card payments, debt payments, Ignore and reimbursements never
// reach it. ONE finding per charge, judged on ONE basis, the first that applies (Watch W3):
//   1. learned, the store: 3 or more OTHER charges at this store, this one above the store's p90 and at least $40 over
//      its median -> "well above this store's usual $X". Fires even inside a budgeted line (the line check speaks about
//      the week; this speaks about the one charge);
//   2. learned, the category: fewer than 3 at the store, this one above the category's weekly p90 and at least $40;
//   3. no baseline at all: $100 or more in a category that is neither a weekly line nor a budgeted monthly line ->
//      "is not in any budget line".

export const BIG_CHARGE_DOLLARS = 100;
export const BIG_CHARGE_DAYS = 3;
/** How much above the usual (merchant median) a learned big charge must be, and the least a category-based one is. */
export const BIG_CHARGE_MIN_OVER_DOLLARS = 40;
export const BIG_CHARGE_MERCHANT_MIN_CHARGES = 3;

type Basis =
  | { basis: "flat" }
  | { basis: "merchant"; usual: number; p90: number; sample: number }
  | { basis: "category"; p90: number; weeks: number };

/** The verdict for one charge: the basis it was judged on and whether it is big. */
export function judgeCharge(
  facts: MonitorFacts,
  c: { id: string; spend: number; signature: string; categoryId: string | null },
): { big: boolean; basis: Basis } {
  const L = facts.learned;
  const w = facts.watch;
  const spendC = cents(c.spend);
  if (L?.hasBaselines) {
    const m = c.signature !== "" ? L.merchants[shortHash(c.signature)] : undefined;
    if (m) {
      const selfIn = m.charges.some((x) => x.id === c.id);
      const sampleN = m.count - (selfIn ? 1 : 0);
      if (sampleN >= BIG_CHARGE_MERCHANT_MIN_CHARGES) {
        let usual = m.median;
        let p90 = m.p90;
        // The stored list holds every charge unless the merchant is very frequent; leave this charge out of it.
        if (selfIn && m.charges.length >= m.count) {
          const others = m.charges.filter((x) => x.id !== c.id).map((x) => x.amount);
          usual = median(others)!;
          p90 = percentile(others, 90)!;
        }
        return {
          big: spendC > cents(p90) && spendC - cents(usual) >= BIG_CHARGE_MIN_OVER_DOLLARS * 100,
          basis: { basis: "merchant", usual, p90, sample: sampleN },
        };
      }
    }
    const cat = c.categoryId ? L.categories[c.categoryId]?.weekly : null;
    if (cat) {
      return { big: spendC > cents(cat.p90) && spendC >= BIG_CHARGE_MIN_OVER_DOLLARS * 100, basis: { basis: "category", p90: cat.p90, weeks: cat.weeks } };
    }
  }
  const budgeted = new Set(w?.budgetedCategoryIds ?? []);
  const inALine = c.categoryId !== null && budgeted.has(c.categoryId);
  return { big: spendC >= BIG_CHARGE_DOLLARS * 100 && !inALine, basis: { basis: "flat" } };
}

export function detectBigCharge(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const since = new Date(Date.parse(`${facts.todayISO}T00:00:00Z`) - BIG_CHARGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const planned = new Set(w.plannedTxnIds);
  const out: Finding[] = [];
  for (const c of w.charges) {
    if (c.date < since || planned.has(c.id)) continue;
    const v = judgeCharge(facts, c);
    if (!v.big) continue;
    const common = { txnIds: [c.id], amount: c.spend, date: c.date, categoryId: c.categoryId, ...(c.signature !== "" ? { merchantHash: shortHash(c.signature) } : {}) };
    const summary =
      v.basis.basis === "merchant"
        ? `A charge of ${say(c.spend)} on ${plainDay(c.date)} is well above this store's usual ${say(v.basis.usual)}.`
        : v.basis.basis === "category"
          ? `A charge of ${say(c.spend)} on ${plainDay(c.date)} is above this category's biggest weeks (${say(v.basis.p90)}).`
          : `A charge of ${say(c.spend)} on ${plainDay(c.date)} is not in any budget line.`;
    out.push({
      kind: "big_charge",
      dedupeKey: `big_charge:${c.id}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(summary, { ...common, ...v.basis }),
    });
  }
  return out;
}
