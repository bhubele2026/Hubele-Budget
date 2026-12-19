import type { Finding, MonitorFacts } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// card_creep (fix pass 3, item 2): a bank-fed card whose balance is $25 or more higher than it was a week ago, comparing
// ONLY two readings the bank itself sent: a balance row written on its own day (`debt_balance_history`), one from today
// or yesterday and one from 6 to 8 days back (`weekPair`, watchReadings.ts). A row carried forward from an older
// reading (a debt that went 38 days without an update) is not a reading, so with no bank reading a week back there is no
// finding. One finding per card, updated in place. Skipped until a card has such a pair.

export const CARD_CREEP_DOLLARS = 25;

export function detectCardCreep(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (w.snapshots.cards.length === 0) return { skipped: "no card has two bank readings a week apart yet" };
  const out: Finding[] = [];
  for (const c of w.snapshots.cards) {
    const rose = cents(c.today) - cents(c.weekAgo);
    if (rose < CARD_CREEP_DOLLARS * 100) continue;
    out.push({
      kind: "card_creep",
      dedupeKey: `card_creep:${c.debtId}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`${c.name} is ${say(rose / 100)} higher than a week ago.`, {
        debtId: c.debtId,
        card: c.name,
        today: c.today,
        weekAgo: c.weekAgo,
        rose: rose / 100,
      }),
    });
  }
  return out;
}
