import type { Finding, MonitorFacts } from "../types";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// bill_late: each late item of the current month, as the Banking review counts it (`computePlannedMonth(...).lateItems`
// over the forecast ledger's plan occurrences). One finding per item occurrence (its plan key).

export function detectBillLate(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const out: Finding[] = [];
  for (const l of w.lateItems) {
    // A plan's amount is signed (an expense is negative); the line says how much, not which way.
    const planned = l.planned === null ? null : Math.abs(Number(l.planned));
    out.push({
      kind: "bill_late",
      dedupeKey: `bill_late:${l.key}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(
        planned === null ? `${l.label} was due ${l.dueDate} and has not shown up.` : `${l.label}: ${say(planned)} was due ${l.dueDate} and has not shown up.`,
        { itemId: l.itemId, planKey: l.key, label: l.label, dueDate: l.dueDate, planned },
      ),
    });
  }
  return out;
}
