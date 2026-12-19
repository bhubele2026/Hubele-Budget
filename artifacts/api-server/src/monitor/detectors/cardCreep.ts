import type { Finding, MonitorFacts } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// card_creep (fix pass 3, item 2): a bank-fed card whose balance is $25 or more higher than it was a week ago, comparing
// ONLY two readings the bank itself sent. Each look notes every bank-fed card's balance with the stamp of the bank's own
// last update (`watch_runs.detail.cardReadings`); a reading counts when that stamp is from the day of the look or the day
// before, so a balance a page view re-wrote or a hand edit is never a reading (`weekPair`, watchReadings.ts). The pair
// is today's reading and one from a look 6 to 8 days back. With no such pair there is no finding, and the check still
// RAN (so an older open finding closes on the next look). One finding per card, updated in place.

export const CARD_CREEP_DOLLARS = 25;

export function detectCardCreep(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  // The check always RAN. With no bank-fed card, or no two real bank readings a week apart (the first week after this
  // shipped, or a card the bank has not updated), it found nothing, so an older open finding closes on this look.
  const out: Finding[] = [];
  for (const c of w.snapshots.cards) {
    const rose = cents(c.today) - cents(c.weekAgo);
    if (rose < CARD_CREEP_DOLLARS * 100) continue;
    out.push({
      kind: "card_creep",
      dedupeKey: `card_creep:${c.debtId}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`${c.name} is ${say(rose / 100)} higher than ${c.days === undefined || c.days === 7 ? "a week" : `${c.days} days`} ago.`, {
        debtId: c.debtId,
        card: c.name,
        today: c.today,
        weekAgo: c.weekAgo,
        rose: rose / 100,
        // the two readings are 6, 7 or 8 days apart: the words say which
        days: c.days ?? 7,
      }),
    });
  }
  return out;
}
