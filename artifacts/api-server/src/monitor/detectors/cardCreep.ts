import type { Finding, MonitorFacts } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// card_creep: a card (`isCardDebt`) whose live balance (`effectiveDebtBalance` over `withPendingPayments`, what the Debt
// page shows) is $25 or more higher than the stored daily balance (`debt_progress_snapshots`) 7 days ago. One finding
// per card, updated in place. Skipped until a snapshot reaches back 7 days.

export const CARD_CREEP_DOLLARS = 25;

export function detectCardCreep(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (w.snapshots.cards.length === 0) return { skipped: "no card has a balance snapshot from 7 days ago yet" };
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
