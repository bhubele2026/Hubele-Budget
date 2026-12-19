import type { LedgerPlanFate, LedgerPlanOccurrence } from "./forecastLedger";

/**
 * ⭐ (Stage 3) "PLANNED THIS MONTH" — done, skipped, not in, late.
 *
 * One figure for Banking › Reconcile, counted from the forecast ledger's own
 * plan occurrences (the same ones `GET /banking/review` lists as `planned`) over
 * the whole calendar month. Nothing here decides a fate; it only counts the
 * ledger's:
 *
 *   done       matched or paid_on_evidence — the plan happened
 *   skipped    the household skipped it
 *   notIn      the household marked it missed ("not in")
 *   late       due before today and still open (on the curve, a suggested row
 *              nobody confirmed, a partial, overdue outside the forecast, income
 *              that has not arrived)
 *   upcoming   everything else listed: due today or later, or carried
 *   total      done + late + upcoming — what is left on the plan once a skipped or
 *              not-in item is taken off it ("22 of 26 done")
 *
 * A phantom or not-sized occurrence (not_due, outside_window) is not a plan and
 * is not counted, as in the review's own `planned` list.
 */
export type PlannedMonthLate = {
  key: string;
  itemId: string;
  occurrenceDate: string;
  label: string;
  dueDate: string;
  planned: string | null;
  /** (Watch W1) The ledger's own fate for it: why it is late. Added for the Watch's wording; no figure uses it. */
  fate: LedgerPlanFate;
  /** (Watch W1) The plan's kind (income, bill, debt minimum, ...), as the ledger names it. */
  eventKind: LedgerPlanOccurrence["eventKind"];
};

export type PlannedMonth = {
  month: string;
  total: number;
  done: number;
  skipped: number;
  notIn: number;
  late: number;
  upcoming: number;
  lateItems: PlannedMonthLate[];
};

const DONE: ReadonlySet<LedgerPlanFate> = new Set(["matched", "paid_on_evidence"]);
const LATE: ReadonlySet<LedgerPlanFate> = new Set(["on_curve", "suggested", "partial", "overdue_outside", "income_not_arrived"]);
const COUNTED: ReadonlySet<LedgerPlanFate> = new Set([
  "matched",
  "paid_on_evidence",
  "skipped",
  "missed",
  "partial",
  "suggested",
  "on_curve",
  "overdue_outside",
  "income_not_arrived",
  "carried",
]);

/** Where a month's planned item counts: one of the figures on the Planned card (`upcoming` is the rest of what is left). */
export type PlannedBucket = "done" | "skipped" | "notIn" | "late" | "upcoming";

/**
 * ⭐ (click-in 2) THE ONE PLACING of a month's planned items: each counted occurrence, in due order, with the bucket it counts
 * in. `computePlannedMonth` tallies this list and `GET /banking/planned-rows` lists it, so a chip and its items cannot differ.
 */
export function classifyPlannedMonth(
  occurrences: readonly LedgerPlanOccurrence[],
  today: string,
  /** Any day of the month to count (the review's `period.to`). */
  day: string,
): Array<{ bucket: PlannedBucket; occurrence: LedgerPlanOccurrence }> {
  const month = day.slice(0, 7);
  const sorted = [...occurrences]
    .filter((o) => o.dueDate.slice(0, 7) === month && COUNTED.has(o.fate))
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.planKey < b.planKey ? -1 : a.planKey > b.planKey ? 1 : 0));
  return sorted.map((o) => {
    let bucket: PlannedBucket;
    if (DONE.has(o.fate)) bucket = "done";
    else if (o.fate === "skipped") bucket = "skipped";
    else if (o.fate === "missed") bucket = "notIn";
    else if (LATE.has(o.fate) && o.dueDate < today) bucket = "late";
    else bucket = "upcoming";
    return { bucket, occurrence: o };
  });
}

export function computePlannedMonth(
  occurrences: readonly LedgerPlanOccurrence[],
  today: string,
  /** Any day of the month to count (the review's `period.to`). */
  day: string,
): PlannedMonth {
  const month = day.slice(0, 7);
  const out: PlannedMonth = { month, total: 0, done: 0, skipped: 0, notIn: 0, late: 0, upcoming: 0, lateItems: [] };
  for (const { bucket, occurrence: o } of classifyPlannedMonth(occurrences, today, day)) {
    if (bucket === "done") out.done += 1;
    else if (bucket === "skipped") out.skipped += 1;
    else if (bucket === "notIn") out.notIn += 1;
    else if (bucket === "late") {
      out.late += 1;
      out.lateItems.push({
        key: o.planKey,
        itemId: o.itemId,
        occurrenceDate: o.occurrenceDate,
        label: o.label,
        dueDate: o.dueDate,
        planned: o.amount == null ? null : o.amount.toFixed(2),
        fate: o.fate,
        eventKind: o.eventKind,
      });
    } else out.upcoming += 1;
  }
  out.total = out.done + out.late + out.upcoming;
  return out;
}
