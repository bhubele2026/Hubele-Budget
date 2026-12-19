import { plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { detectShortfall } from "./shortfall";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// cash_under_cushion: inside the next 14 days the projected checking balance dips under the cushion
// (`lowestProjected < cashBuffer`, the cash signal's own figures, `lowestDate` within the window). When
// shortfall_before_income fires for the same dip (same low day), that one stays and this one is not raised.

export const CUSHION_WINDOW_DAYS = 14;

export function detectCashUnderCushion(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const { lowestProjected, lowestDate, cashBuffer } = w.bank;
  if (!lowestDate) return { skipped: "the forecast has no low day yet" };
  const end = new Date(Date.parse(`${facts.todayISO}T00:00:00Z`) + CUSHION_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (!(lowestProjected < cashBuffer) || lowestDate < facts.todayISO || lowestDate > end) return [];
  const same = detectShortfall(facts).some((f) => f.payload.lowestDate === lowestDate);
  if (same) return [];
  const f: Finding = {
    kind: "cash_under_cushion",
    dedupeKey: "cash_under_cushion:household",
    severity: lowestProjected < 0 ? "high" : "watch",
    confidence: facts.position.confidence === "estimated" || facts.position.degraded ? "estimate" : "confirmed",
    payload: withSummary(`Checking is projected to dip to ${say(lowestProjected)} on ${plainDay(lowestDate)}, under the ${say(cashBuffer)} cushion.`, {
      lowestProjected,
      lowestDate,
      cashBuffer,
      shortBy: Math.round((cashBuffer - lowestProjected) * 100) / 100,
    }),
  };
  return [f];
}
