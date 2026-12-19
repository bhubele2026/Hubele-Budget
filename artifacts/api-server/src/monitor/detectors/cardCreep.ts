import type { Finding, MonitorFacts } from "../types";
import { cents, needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// card_creep: a card whose effective balance today is $25 or more higher than 7 days ago (the stored daily
// `debt_progress_snapshots`): the plain difference, net of nothing. Skipped until the snapshots reach back 7 days.

export const CARD_CREEP_DOLLARS = 25;

export function detectCardCreep(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  if (w.snapshots.cards.length === 0) return { skipped: "fewer than 7 days of debt snapshots" };
  const out: Finding[] = [];
  for (const c of w.snapshots.cards) {
    const rose = cents(c.today) - cents(c.weekAgo);
    if (rose < CARD_CREEP_DOLLARS * 100) continue;
    out.push({
      kind: "card_creep",
      dedupeKey: `card_creep:${c.debtId}:${w.week.start}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(`${c.name}: balance up ${say(rose / 100)} in 7 days, to ${say(c.today)}.`, {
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
