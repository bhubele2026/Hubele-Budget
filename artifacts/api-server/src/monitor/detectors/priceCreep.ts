import { median } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { shortHash } from "../hash";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import { addDays, needLearned } from "./learnedHelpers";

// price_creep: a FIXED price that rose (a subscription from $15 to $18, an annual fee). A basket is not a price: a
// grocer, a restaurant or a gas station never fires this (an unusually large one-off at a variable store is
// `big_charge`'s job). It fires only when ALL of these hold for a store that is not a planned bill (planned bills are
// `bill_increase`'s):
//   * the store's previous 3 or more charges (up to 6) were ONE price: every one within max($1, 3%) of their median;
//   * they were REGULARLY spaced: every gap between consecutive charges, the latest included, is weekly (5 to 9 days),
//     every two weeks (12 to 16), monthly (26 to 35) or yearly (350 to 380), all in the same class;
//   * the latest charge is 8% and at least $1 above that median.
// The charges are the store's stored baseline plus any newer charge the hourly read already holds (the same transaction
// counted once). Only a latest charge from the last 45 days is raised; the finding is keyed on the latest amount, so
// it is raised once and clears when the next charge arrives.

export const CREEP_PERCENT = 8;
export const CREEP_MIN_DOLLARS = 1;
export const CREEP_PREVIOUS_MIN = 3;
export const CREEP_PREVIOUS_MAX = 6;
export const CREEP_RECENT_DAYS = 45;
/** "The same price": within this many percent of the median, and never tighter than $1. */
export const CREEP_STABLE_PERCENT = 3;
export const CREEP_STABLE_DOLLARS = 1;
/** Gap classes in days (low, high): weekly, every two weeks, monthly, yearly. */
export const CREEP_GAP_CLASSES: ReadonlyArray<readonly [number, number]> = [
  [5, 9],
  [12, 16],
  [26, 35],
  [350, 380],
];

const dayNum = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/** True when every gap between these dates (any order) falls in the SAME weekly, fortnightly, monthly or yearly class. */
export function regularlySpaced(dates: readonly string[]): boolean {
  const s = [...new Set(dates)].sort();
  if (s.length < 3) return false;
  const gaps: number[] = [];
  for (let i = 1; i < s.length; i++) gaps.push(dayNum(s[i]!) - dayNum(s[i - 1]!));
  return CREEP_GAP_CLASSES.some(([lo, hi]) => gaps.every((g) => g >= lo && g <= hi));
}

/** True when every amount is within max($1, 3%) of their median. */
export function steadyPrice(amounts: readonly number[]): boolean {
  if (amounts.length === 0) return false;
  const med = median([...amounts])!;
  const tol = Math.max(CREEP_STABLE_DOLLARS * 100, Math.round((cents(med) * CREEP_STABLE_PERCENT) / 100));
  return amounts.every((a) => Math.abs(cents(a) - cents(med)) <= tol);
}

export function detectPriceCreep(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const L = needLearned(facts);
  if ("skipped" in L) return L;
  const candidates = Object.values(L.merchants).filter((m) => m.charges.length >= CREEP_PREVIOUS_MIN + 1);
  if (candidates.length === 0) return { skipped: "no store has enough charges to judge a steady price yet" };
  const coveredHashes = new Set(w.plannedSignatures.map(shortHash));
  const planned = new Set(w.plannedTxnIds);
  const since = addDays(facts.todayISO, -CREEP_RECENT_DAYS);
  const out: Finding[] = [];
  for (const m of candidates) {
    if (coveredHashes.has(m.hash)) continue;
    const series = new Map<string, { id: string; date: string; amount: number }>();
    for (const c of m.charges) series.set(c.id, c);
    for (const c of w.charges) if (c.signature !== "" && shortHash(c.signature) === m.hash) series.set(c.id, { id: c.id, date: c.date, amount: c.spend });
    const sorted = [...series.values()].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const latest = sorted[0];
    if (!latest || latest.date < since || planned.has(latest.id)) continue;
    const previous = sorted.slice(1, 1 + CREEP_PREVIOUS_MAX).filter((c) => !planned.has(c.id));
    if (previous.length < CREEP_PREVIOUS_MIN) continue;
    const amounts = previous.map((c) => c.amount);
    if (!steadyPrice(amounts) || !regularlySpaced([latest.date, ...previous.map((c) => c.date)])) continue;
    const med = median(amounts)!;
    const rise = cents(latest.amount) - cents(med);
    if (cents(latest.amount) * 100 < cents(med) * (100 + CREEP_PERCENT) || rise < CREEP_MIN_DOLLARS * 100) continue;
    out.push({
      kind: "price_creep",
      dedupeKey: `price_creep:${m.hash}:${cents(latest.amount)}`,
      severity: "watch",
      confidence: "estimate",
      payload: withSummary(`A steady charge came in at ${say(latest.amount)}, up ${say(rise / 100)} on its usual ${say(med)}.`, {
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
