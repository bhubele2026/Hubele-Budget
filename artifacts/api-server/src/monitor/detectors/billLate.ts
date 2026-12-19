import { plainDay } from "@workspace/avalanche-core";
import type { Finding, MonitorFacts } from "../types";
import { AVALANCHE_EXTRA_EVENT_ITEM_ID } from "../../lib/debtMinSchedule";
import { needWatch, say, withSummary, type CheckResult } from "./watchHelpers";

// bill_late: each late item of the current month, as the Banking review counts it (`computePlannedMonth(...).lateItems`
// over the forecast ledger's plan occurrences). One finding per item occurrence (its plan key). The wording follows the
// ledger's own fate for it:
//   suggested   a bank row probably paid it and Reconcile is already asking: no finding.
//   partial     "came in short".
//   income      "has not arrived" (it is money due in, not a bill).
//   otherwise   "has not shown up".
// The avalanche's own extra payment is judged by debt_pace, so a missed one is reported once, never here.

export function detectBillLate(facts: MonitorFacts): CheckResult {
  const w = needWatch(facts);
  if ("skipped" in w) return w;
  const out: Finding[] = [];
  for (const l of w.lateItems) {
    if (l.fate === "suggested" || l.itemId === AVALANCHE_EXTRA_EVENT_ITEM_ID) continue;
    // A plan's amount is signed (an expense is negative); the line says how much, not which way.
    const planned = l.planned === null ? null : Math.abs(Number(l.planned));
    const due = plainDay(l.dueDate);
    const money = planned === null ? l.label : `${l.label}: ${say(planned)}`;
    const summary =
      l.fate === "partial"
        ? `${money} due ${due} came in short.`
        : l.eventKind === "income"
          ? `${money} due ${due} has not arrived.`
          : `${money} was due ${due} and has not shown up.`;
    out.push({
      kind: "bill_late",
      dedupeKey: `bill_late:${l.key}`,
      severity: "watch",
      confidence: "confirmed",
      payload: withSummary(summary, { itemId: l.itemId, planKey: l.key, label: l.label, dueDate: l.dueDate, planned, fate: l.fate }),
    });
  }
  return out;
}
