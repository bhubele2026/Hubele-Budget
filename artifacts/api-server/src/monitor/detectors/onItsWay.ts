import { accountNameWithMask as nameWithMask, plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { say, withSummary, type CheckResult } from "./watchHelpers";

// on_its_way: a card payment held against checking (`lib/onItsWay.ts`) for more than 7 days with no bank debit. ONE finding
// per held payment, keyed `on_its_way:<the card's payment row>` (stable: two looks in a day touch the same row). The finding
// closes by itself when the hold ends (the debit paired, or the owner marked the payment "Not from checking"): the check
// then runs without that key. It never drops the hold; the hold stays until it is paired or marked.

/** A hold older than this many days (today minus the card's date) is a finding: 7 days is none, 8 days is one. */
export const ON_ITS_WAY_WATCH_DAYS = 7;

const gap = (a: string, b: string): number => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

export function detectOnItsWay(facts: MonitorFacts): CheckResult {
  const o = facts.onItsWay;
  if (!o) return { skipped: "the payments on their way were not read" };
  const out: Finding[] = [];
  for (const r of o.rows) {
    const days = gap(o.today, r.date);
    if (days <= ON_ITS_WAY_WATCH_DAYS) continue;
    const card = nameWithMask(r.card, r.mask);
    out.push({
      kind: "on_its_way",
      dedupeKey: `on_its_way:${r.id}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`${say(r.cents / 100)} paid to ${card} on ${plainDay(r.date)}: no bank debit after ${days} days.`, { txnIds: [r.id], amount: r.cents / 100, date: r.date, days }),
    });
  }
  return out;
}
