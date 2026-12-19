import { plainDay } from "@workspace/avalanche-core";
import type { MonitorFacts } from "../types";
import { shortHash } from "../hash";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";
import type { Finding } from "../types";

// new_subscription: the FIRST charge ever from a merchant, in a category the household treats as subscriptions. The
// marker: a category counts as subscriptions when the household files an active recurring item of kind
// "subscription" under it (no category name is hard-coded). With no such item the check is skipped. A first charge
// stays a finding for 7 days.

export const NEW_SUBSCRIPTION_WINDOW_DAYS = 7;

export function detectNewSubscription(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (w.subscriptionCategoryIds.length === 0) return { skipped: "no recurring item is kept as a subscription" };
  const since = new Date(Date.parse(`${facts.todayISO}T00:00:00Z`) - NEW_SUBSCRIPTION_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const out: Finding[] = [];
  for (const f of w.subscriptionFirstSeen) {
    if (f.firstDate < since) continue;
    // A plan that names it already covers it.
    if (w.plannedSignatures.includes(f.signature) || w.plannedTxnIds.includes(f.txnId)) continue;
    const hash = shortHash(f.signature);
    out.push({
      kind: "new_subscription",
      dedupeKey: `new_subscription:${hash}`,
      severity: "watch",
      confidence: "estimate",
      payload: withSummary(`First charge H2 has seen from this store: ${say(f.spend)} on ${plainDay(f.firstDate)}.`, {
        merchantHash: hash,
        txnIds: [f.txnId],
        amount: f.spend,
        date: f.firstDate,
        categoryId: f.categoryId,
      }),
    });
  }
  return out;
}
