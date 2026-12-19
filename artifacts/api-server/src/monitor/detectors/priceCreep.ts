import { median } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { shortHash } from "../hash";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import { addDays, needLearned } from "./learnedHelpers";

// price_creep: a repeat merchant (charged in 3 or more separate months) that is NOT a planned bill (planned bills
// are `bill_increase`'s) whose latest charge is 8% and at least $1 above the median of its previous 3 to 6 charges.
// The charges are the merchant's stored baseline plus any newer charge the hourly read already holds (the same
// transaction is counted once). Only a latest charge from the last 45 days is raised; the finding is keyed on the
// latest amount, so it is raised once and clears when the next charge arrives.

export const CREEP_PERCENT = 8;
export const CREEP_MIN_DOLLARS = 1;
export const CREEP_PREVIOUS_MIN = 3;
export const CREEP_PREVIOUS_MAX = 6;
export const CREEP_RECENT_DAYS = 45;

export function detectPriceCreep(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const L = needLearned(facts);
  if ("skipped" in L) return L;
  const repeats = Object.values(L.merchants).filter((m) => m.monthsCharged >= 3);
  if (repeats.length === 0) return { skipped: "no merchant has been charged in 3 separate months yet" };
  const coveredHashes = new Set(w.plannedSignatures.map(shortHash));
  const planned = new Set(w.plannedTxnIds);
  const since = addDays(facts.todayISO, -CREEP_RECENT_DAYS);
  const out: Finding[] = [];
  for (const m of repeats) {
    if (coveredHashes.has(m.hash)) continue;
    const series = new Map<string, { id: string; date: string; amount: number }>();
    for (const c of m.charges) series.set(c.id, c);
    for (const c of w.charges) if (!c.paysDebt && c.signature !== "" && shortHash(c.signature) === m.hash) series.set(c.id, { id: c.id, date: c.date, amount: c.spend });
    const sorted = [...series.values()].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const latest = sorted[0];
    if (!latest || latest.date < since || planned.has(latest.id)) continue;
    const previous = sorted.slice(1, 1 + CREEP_PREVIOUS_MAX).filter((c) => !planned.has(c.id));
    if (previous.length < CREEP_PREVIOUS_MIN) continue;
    const med = median(previous.map((c) => c.amount))!;
    const rise = cents(latest.amount) - cents(med);
    if (cents(latest.amount) * 100 < cents(med) * (100 + CREEP_PERCENT) || rise < CREEP_MIN_DOLLARS * 100) continue;
    out.push({
      kind: "price_creep",
      dedupeKey: `price_creep:${m.hash}:${cents(latest.amount)}`,
      severity: "watch",
      confidence: "estimate",
      payload: withSummary(`A repeat charge came in at ${say(latest.amount)}, up ${say(rise / 100)} on its usual ${say(med)}.`, {
        merchantHash: m.hash,
        txnIds: [latest.id],
        amount: latest.amount,
        usual: med,
        rise: rise / 100,
        previousCharges: previous.length,
        date: latest.date,
        categoryId: m.categoryId,
      }),
    });
  }
  return out;
}
