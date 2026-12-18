import type { BucketEntry, PlanLine, Resolution } from "@/lib/forecastMatch";
import { hookLineOf, hookOwedStatus, type HookPayoffLine } from "@/lib/forecastHooks";
import type { ResolvedBankRow } from "@/lib/forecastRegister";

/**
 * Reconcile's "Planned items": the rows of the plain list, built from what the old forecast embed read (the register's
 * open plans, the month's Missed and Moved buckets, the month's answered bank rows). Nothing here adds or rounds a
 * figure: a row's amount is the register's or the bucket's own number.
 */
export type PlannedState =
  | "planned"
  | "late"
  | "suggested"
  | "review"
  | "partial"
  | "carried"
  | "still_owed"
  | "matched"
  | "moved"
  | "missed"
  | "skipped"
  | "not_planned";

/** The word on the chip. */
export const STATE_WORD: Record<PlannedState, string> = {
  planned: "Planned",
  late: "Late",
  suggested: "Suggested",
  review: "Check",
  partial: "Part paid",
  carried: "Carried",
  still_owed: "Still owed",
  matched: "Matched",
  moved: "Moved",
  missed: "Missed",
  skipped: "Skipped",
  not_planned: "Not planned",
};

export const STATE_TONE: Record<PlannedState, "ok" | "warn" | "bad" | "info" | "gray"> = {
  planned: "gray",
  late: "bad",
  suggested: "info",
  review: "warn",
  partial: "warn",
  carried: "info",
  still_owed: "warn",
  matched: "ok",
  moved: "info",
  missed: "bad",
  skipped: "gray",
  not_planned: "gray",
};

export type PlannedRow = {
  /** Unique, and the testid suffix. Open plans use `<itemId>-<date>` (the old rows' own key). */
  key: string;
  /** 0: still open (planned, late, suggested, part paid); 1: answered in the month (matched, moved, missed, skipped). */
  group: 0 | 1;
  date: string;
  /** Moved rows: the day it was moved to. */
  movedTo?: string;
  label: string;
  /** Signed, the register's or bucket's own figure. `null`: the forecast takes nothing for it (an everyday hook occurrence off the curve). */
  amount: number | null;
  state: PlannedState;
  /** Open plans: the register line the Move / Mark missed / Skip / answers act on. */
  plan?: PlanLine;
  /** A bucket entry (missed, moved): Set new date / Skip / Undo act on it. */
  entry?: BucketEntry;
  /** The answer a person can take back (`DELETE /forecast/resolutions/:id`). */
  undoId?: string;
  hook?: HookPayoffLine;
};

/** An open plan's state word: the same decisions `PlanDropRow` made for its chip. */
export function openPlanState(row: PlanLine, hook: HookPayoffLine | undefined): PlannedState {
  const pp = row.probablyPaid;
  if (pp) return pp.needsReview ? "review" : "suggested";
  const owed = hookOwedStatus(hook);
  if (owed === "carried") return "carried";
  if (owed === "still_owed" && row.status === "missed") return "still_owed";
  if (row.status === "partial") return "partial";
  return row.status === "pending_plan" ? "late" : "planned";
}

/** What a plan's chip would say for amount: the unpaid remainder when the server counts the plan paid in part. */
export function openPlanAmount(row: PlanLine): number | null {
  if (!!row.hookCurve && !row.hookCurve.onCurve) return null;
  const pp = row.probablyPaid;
  return pp && pp.remainderAmount !== undefined ? pp.remainderAmount : row.amount;
}

export function buildPlannedRows(opts: {
  /** `register.rows` plan lines (open plans), in the register's order. */
  open: PlanLine[];
  /** The month's bucket (missed + moved entries; the rest are answered bank rows, listed from `resolved`). */
  bucket: BucketEntry[];
  /** The month's answered bank rows (matched, part paid, not planned). */
  resolved: ResolvedBankRow[];
  /** `skipped` answers in the month, each with the item's name and signed amount. */
  skipped: Array<{ id: string; date: string; label: string; amount: number }>;
  hookPayoffs: ReadonlyMap<string, HookPayoffLine> | null | undefined;
}): PlannedRow[] {
  const out: PlannedRow[] = [];
  for (const p of opts.open) {
    const hook = hookLineOf(opts.hookPayoffs, p);
    out.push({
      key: `${p.itemId}-${p.date}`,
      group: 0,
      date: p.date,
      label: p.label,
      amount: openPlanAmount(p),
      state: openPlanState(p, hook),
      plan: p,
      hook,
    });
  }
  const rest: PlannedRow[] = [];
  for (const b of opts.bucket) {
    if (b.status === "missed") {
      const hook = b.recurringItemId && b.occurrenceDate ? hookLineOf(opts.hookPayoffs, { itemId: b.recurringItemId, date: b.occurrenceDate }) : undefined;
      const owed = hookOwedStatus(hook);
      rest.push({ key: b.id, group: 1, date: b.date, label: b.label || "—", amount: b.amount, state: owed ?? "missed", entry: b, undoId: b.id, hook });
    } else if (b.status === "rescheduled") {
      rest.push({ key: b.id, group: 1, date: b.date, movedTo: b.rescheduledTo ?? undefined, label: b.label || "—", amount: b.amount, state: "moved", entry: b, undoId: b.id });
    }
  }
  for (const r of opts.resolved) {
    rest.push({
      key: r.resolutionId,
      group: 1,
      date: r.bank.date,
      label: r.bank.txn.description || "—",
      amount: r.bank.amount,
      state: r.kind === "matched" ? "matched" : r.kind === "partial" ? "partial" : "not_planned",
      undoId: r.resolutionId,
    });
  }
  for (const s of opts.skipped) {
    rest.push({ key: s.id, group: 1, date: s.date, label: s.label || "—", amount: s.amount, state: "skipped", undoId: s.id });
  }
  rest.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1));
  return [...out, ...rest];
}

/** The month's skipped answers: the item's name and its signed amount (a bill is money out). */
export function skippedInMonth(
  resolutions: ReadonlyArray<Resolution>,
  month: string,
  items: ReadonlyArray<{ id: string; name: string; amount: string | number; kind: string }>,
): Array<{ id: string; date: string; label: string; amount: number }> {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: Array<{ id: string; date: string; label: string; amount: number }> = [];
  for (const r of resolutions) {
    if (r.status !== "skipped" || !r.recurringItemId || !r.occurrenceDate) continue;
    if (r.occurrenceDate.slice(0, 7) !== month) continue;
    const item = byId.get(r.recurringItemId);
    if (!item) continue;
    const n = Math.abs(Number(item.amount)) || 0;
    out.push({ id: r.id, date: r.occurrenceDate, label: item.name, amount: item.kind === "income" ? n : -n });
  }
  return out;
}
