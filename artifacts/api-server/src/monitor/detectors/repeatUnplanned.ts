import { plainMonths } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts, WatchCharge } from "../types";
import { shortHash } from "../hash";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// repeat_unplanned: a merchant charged ONCE in EACH of the last two calendar months at THE SAME amount (within $1) on a
// STEADY spacing (the same day of the month, give or take 3 days), that no plan covers (no charge of it is matched to a planned item, and no active recurring item is named like it)
// and that nobody has answered before. The merchant is the monitor's own signature (`merchantSignature`, as
// duplicate_charge compares); the finding keys on a short hash of it, never the merchant string.

/** A repeat charge is the SAME amount: the two charges differ by no more than this ($1). Two restaurant visits are not one. */
export const REPEAT_AMOUNT_DOLLARS = 1;
/**
 * A repeat charge keeps a STEADY spacing: its two charges fall on the same day of their months, give or take this many
 * days (Oct 9 then Nov 12 is steady; Oct 4 then Nov 20 is a visit, not a bill). Month-ends count as one another's
 * neighbours (a charge on the 31st and the 1st are a day apart).
 */
export const REPEAT_DAY_SLACK = 3;
/** A $5 charge is a coffee, as in duplicate_charge. */
export const REPEAT_MIN_DOLLARS = 5;
/** A charge within 15% of an active recurring item's amount, in that item's category, IS that item. */
export const PLANNED_ITEM_FRACTION_PERCENT = 15;

const monthOf = (iso: string): string => iso.slice(0, 7);
function monthBefore(month: string, n: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 - n, 1));
  return d.toISOString().slice(0, 7);
}

/** The same amount: within $1, in whole cents. */
export function similarAmount(a: number, b: number): boolean {
  return Math.abs(cents(a) - cents(b)) <= REPEAT_AMOUNT_DOLLARS * 100;
}

/**
 * Steady spacing: a monthly rhythm. The gap in days between the two charges is within `REPEAT_DAY_SLACK` of the length of
 * the earlier charge's month (Oct 9 to Nov 9 is 31 days in a 31-day month; Jan 31 to Feb 28 is 28 against 31). Two charges
 * a day apart across a month end (Oct 31, Nov 1) are neighbours, not a month apart.
 */
export function steadySpacing(earlier: string, later: string): boolean {
  const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  const dim = new Date(Date.UTC(Number(earlier.slice(0, 4)), Number(earlier.slice(5, 7)), 0)).getUTCDate();
  const gap = Math.round((day(later) - day(earlier)) / 86_400_000);
  return Math.abs(gap - dim) <= REPEAT_DAY_SLACK;
}

/** True when an active recurring item sits in the charge's category at about its size. */
export function isItsCategorysPlan(c: Pick<WatchCharge, "categoryId" | "spend">, items: ReadonlyArray<{ categoryId: string; amount: number }>): boolean {
  if (!c.categoryId) return false;
  return items.some((i) => i.categoryId === c.categoryId && Math.abs(cents(c.spend) - cents(i.amount)) * 100 <= cents(i.amount) * PLANNED_ITEM_FRACTION_PERCENT);
}

export function detectRepeatUnplanned(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const thisMonth = monthOf(facts.todayISO);
  const m1 = monthBefore(thisMonth, 1);
  const m2 = monthBefore(thisMonth, 2);
  const planned = new Set(w.plannedTxnIds);
  const covered = new Set(w.plannedSignatures);
  const answered = new Set(w.answeredRepeatHashes);
  const by = new Map<string, WatchCharge[]>();
  for (const c of w.charges) {
    if (c.signature === "" || c.spend < REPEAT_MIN_DOLLARS) continue;
    if (monthOf(c.date) !== m1 && monthOf(c.date) !== m2) continue;
    const list = by.get(c.signature) ?? [];
    list.push(c);
    by.set(c.signature, list);
  }
  const out: Finding[] = [];
  for (const [sig, list] of by) {
    if (covered.has(sig)) continue;
    const hash = shortHash(sig);
    if (answered.has(hash)) continue;
    if (list.some((c) => planned.has(c.id) || isItsCategorysPlan(c, w.plannedItems))) continue;
    // Exactly ONE charge in each month: a merchant the household visits again and again (a grocer) is not a repeat.
    const inM2 = list.filter((c) => monthOf(c.date) === m2);
    const inM1 = list.filter((c) => monthOf(c.date) === m1);
    if (inM2.length !== 1 || inM1.length !== 1) continue;
    const a = inM2[0]!;
    const b = inM1[0]!;
    if (!similarAmount(a.spend, b.spend)) continue;
    if (!steadySpacing(a.date, b.date)) continue;
    out.push({
      kind: "repeat_unplanned",
      dedupeKey: `repeat_unplanned:${hash}`,
      severity: "info",
      confidence: "estimate",
      payload: withSummary(`A charge of about ${say(b.spend)} came in ${plainMonths([m2, m1])} and is on no plan.`, {
        merchantHash: hash,
        txnIds: [a.id, b.id],
        amounts: [a.spend, b.spend],
        dates: [a.date, b.date],
        months: [m2, m1],
      }),
    });
  }
  return out;
}
