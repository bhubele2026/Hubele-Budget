import { hookPeriodOf } from "@workspace/avalanche-core";
import { isBankTxn, type BankLine, type BucketEntry, type PlanLine, type Resolution } from "@/lib/forecastMatch";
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
  | "earlier"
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
  earlier: "Earlier",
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
  earlier: "bad",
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
  /** 0: open in the month (planned, late, suggested, part paid); 1: answered in the month (matched, moved, missed, skipped); 2: "Earlier", open rows dated before the month. */
  group: 0 | 1 | 2;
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
  // (Fix 2, item 3) Kept for callers that read the register alone; the list itself uses `listedPlanState`.
  const pp = row.probablyPaid;
  if (pp) return pp.needsReview ? "review" : "suggested";
  const owed = hookOwedStatus(hook);
  if (owed === "carried") return "carried";
  if (owed === "still_owed" && row.status === "missed") return "still_owed";
  if (row.status === "partial") return "partial";
  return row.status === "pending_plan" ? "late" : "planned";
}

/** The occurrence key a plan answers on, the one the server's late items carry: `<itemId>|<occurrenceDate>`. */
export const planOccurrenceKey = (p: { itemId: string; date: string; originalDate?: string | null }) => `${p.itemId}|${p.originalDate ?? p.date}`;

/**
 * (Fix 2, item 3) ONE DEFINITION OF LATE: the server's. `lateKeys` are the card's own late items for the month
 * (`plannedMonth.lateItems`, due before today and counted). A row is "Late" only when the card counts it; every other
 * open row that the register would have called late reads "Planned" (due today, or not on the ledger's plan), or
 * "Earlier" when it sits in the Earlier group.
 */
export function listedPlanState(row: PlanLine, hook: HookPayoffLine | undefined, opts: { late: boolean; earlier: boolean }): PlannedState {
  if (opts.late) return "late";
  const s = openPlanState(row, hook);
  if (s === "late" || s === "planned") return opts.earlier ? "earlier" : "planned";
  return s;
}

/**
 * (Fix 2, item 3) A past WEEKLY Weekly Spend row with nothing on the forecast closes itself when its week ends (the
 * Saturday). At read time only: nothing is written. It stays while its week is still running, while the forecast takes
 * anything for it, when a bank row paid it, and when its purchases were carried on: a carried row
 * stays listed. A monthly hook row never closes, and a cadence nothing names is never read as weekly.
 */
export function hookRowClosed(p: PlanLine, hook: HookPayoffLine | undefined, cadence: "weekly" | "monthly" | undefined, today: string): boolean {
  if (!p.hookCurve || p.hookCurve.onCurve) return false;
  if (hook?.paidOnEvidence) return false;
  if (hookOwedStatus(hook) === "carried") return false;
  if ((cadence ?? hook?.cadence) !== "weekly") return false;
  return hookPeriodOf("weekly", p.originalDate ?? p.date).end < today;
}

/**
 * "Match" on an open plan row: the bank rows a person can say paid it. Unanswered rows of the page's account only, in the
 * plan's direction (a bill is money out, income is money in). Order: the rows with the plan's exact amount, then those
 * within 14 days of the plan's date, then the rest; newest first inside each group.
 */
export function matchBankRowsFor(allBank: readonly BankLine[], plan: PlanLine, checkingPlaidAccountIds: Set<string>): BankLine[] {
  const face = plan.plannedAmount ?? plan.amount;
  const out = face < 0;
  const faceCents = Math.round(Math.abs(face) * 100);
  const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
  // The likeliest row first: the exact amount, then a row that shares a word with the plan's name, then rows within two weeks, then the rest.
  // Inside a group the closest amount leads, then the newest.
  const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
  const planWords = words(plan.label ?? "");
  const sharesWord = (b: BankLine) => [...words(b.txn.description ?? "")].some((w) => planWords.has(w));
  const off = (b: BankLine) => Math.abs(Math.round(Math.abs(b.amount) * 100) - faceCents);
  const tier = (b: BankLine) => (off(b) === 0 ? 0 : sharesWord(b) ? 1 : Math.abs(day(b.date) - day(plan.date)) <= 14 ? 2 : 3);
  return allBank
    .filter((b) => b.status === "pending_bank" && isBankTxn(b.txn, checkingPlaidAccountIds) && !b.txn.expiredHold && !b.txn.expiredPair && b.amount !== 0 && b.amount < 0 === out)
    .sort((a, b) => tier(a) - tier(b) || off(a) - off(b) || (a.date < b.date ? 1 : a.date > b.date ? -1 : a.txn.id < b.txn.id ? -1 : 1));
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
  /** The picked month, `YYYY-MM`: open rows dated in it are its own; older ones go to "Earlier"; later ones are not shown. */
  month: string;
  /** The household's today, `YYYY-MM-DD`. */
  today: string;
  /** `<itemId>|<occurrenceDate>` of the occurrences the card counts late in `month` (`plannedMonth.lateItems`). `null`: the review could not be read, so the list's own rule stands: a row due before today and still open, in the picked month, reads Late. */
  lateKeys: ReadonlySet<string> | null;
  /** Each hook item's cadence (`hookCadenceByItem`). */
  hookCadence?: ReadonlyMap<string, "weekly" | "monthly">;
}): PlannedRow[] {
  const out: PlannedRow[] = [];
  const earlier: PlannedRow[] = [];
  for (const p of opts.open) {
    const m = p.date.slice(0, 7);
    if (m > opts.month) continue;
    const hook = hookLineOf(opts.hookPayoffs, p);
    if (hookRowClosed(p, hook, opts.hookCadence?.get(p.itemId), opts.today)) continue;
    const isEarlier = m < opts.month;
    const row: PlannedRow = {
      key: `${p.itemId}-${p.date}`,
      group: isEarlier ? 2 : 0,
      date: p.date,
      label: p.label,
      amount: openPlanAmount(p),
      state: listedPlanState(p, hook, { late: !isEarlier && (opts.lateKeys ? opts.lateKeys.has(planOccurrenceKey(p)) : p.status === "pending_plan" && p.date < opts.today), earlier: isEarlier }),
      plan: p,
      hook,
    };
    (isEarlier ? earlier : out).push(row);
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
  return [...out, ...rest, ...earlier];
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
