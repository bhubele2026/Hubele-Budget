import { describe, it, expect } from "vitest";
import { computePlannedMonth } from "../lib/plannedMonth";
import type { LedgerPlanFate, LedgerPlanOccurrence } from "../lib/forecastLedger";

const occ = (i: number, dueDate: string, fate: LedgerPlanFate, amount: number | null = -10): LedgerPlanOccurrence =>
  ({ planKey: `item${i}|${dueDate}`, itemId: `item${i}`, label: `Plan ${i}`, eventKind: "expense", occurrenceDate: dueDate, dueDate, amount, fate, txnId: null, txnAmount: null, remainder: null, evidence: null, onCurve: false, hookCadence: null }) as LedgerPlanOccurrence;

describe("computePlannedMonth", () => {
  const today = "2026-12-17";
  const list: LedgerPlanOccurrence[] = [
    occ(1, "2026-12-02", "matched"),
    occ(2, "2026-12-03", "paid_on_evidence"),
    occ(3, "2026-12-04", "skipped"),
    occ(4, "2026-12-05", "missed"),
    occ(5, "2026-12-06", "on_curve", -95),
    occ(6, "2026-12-07", "suggested", 88),
    occ(7, "2026-12-08", "partial"),
    occ(8, "2026-12-17", "on_curve"),
    occ(9, "2026-12-24", "on_curve"),
    occ(10, "2026-12-29", "carried"),
    occ(11, "2026-12-09", "not_due"),
    occ(12, "2026-12-10", "outside_window"),
    occ(13, "2026-11-30", "on_curve"),
    occ(14, "2027-01-02", "on_curve"),
  ];
  it("counts only the month's real plans, by fate", () => {
    const r = computePlannedMonth(list, today, "2026-12-17");
    expect(r).toMatchObject({ month: "2026-12", done: 2, skipped: 1, notIn: 1, late: 3, upcoming: 3, total: 8 });
    expect(r.total).toBe(r.done + r.late + r.upcoming);
  });
  it("lists the late ones, oldest first, with the key a skip needs", () => {
    const r = computePlannedMonth(list, today, "2026-12-01");
    expect(r.lateItems.map((l) => [l.key, l.planned])).toEqual([
      ["item5|2026-12-06", "-95.00"],
      ["item6|2026-12-07", "88.00"],
      ["item7|2026-12-08", "-10.00"],
    ]);
  });
  it("nothing due that month is all zeros", () => {
    expect(computePlannedMonth(list, today, "2027-03-05")).toMatchObject({ total: 0, done: 0, late: 0, lateItems: [] });
  });
});
