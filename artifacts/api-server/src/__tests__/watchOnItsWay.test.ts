// (Watch: on its way) The check, pure: a hold older than 7 days with no bank debit is ONE finding. Invented card and figures.
import { describe, it, expect } from "vitest";
import { detectOnItsWay, ON_ITS_WAY_WATCH_DAYS } from "../monitor/detectors/onItsWay";
import { isSkip } from "../monitor/detectors/watchHelpers";
import { onItsWayFactsOf } from "../monitor/onItsWayFacts";
import type { Finding, MonitorFacts } from "../monitor/types";

const TODAY = "2026-12-20";
const facts = (rows: Array<{ id: string; date: string; cents: number }> | null): MonitorFacts =>
  ({ onItsWay: rows ? { today: TODAY, rows: rows.map((r) => ({ ...r, card: "Harbor Sample", mask: "1111" })) } : null }) as unknown as MonitorFacts;
const run = (rows: Array<{ id: string; date: string; cents: number }> | null): Finding[] => {
  const r = detectOnItsWay(facts(rows));
  if (isSkip(r)) throw new Error(r.skipped);
  return r;
};

describe("on_its_way", () => {
  it(`${ON_ITS_WAY_WATCH_DAYS} days: no finding; 8 days: one`, () => {
    expect(ON_ITS_WAY_WATCH_DAYS).toBe(7);
    expect(run([{ id: "t1", date: "2026-12-13", cents: 40000 }])).toEqual([]); // 7 days
    const eight = run([{ id: "t1", date: "2026-12-12", cents: 40000 }]);
    expect(eight).toHaveLength(1);
    expect(eight[0]).toMatchObject({ kind: "on_its_way", dedupeKey: "on_its_way:t1", severity: "watch", confidence: "confirmed" });
    expect(eight[0]!.payload).toEqual({
      summary: "$400 paid to Harbor Sample ••1111 on Dec 12: no bank debit after 8 days.",
      facts: { txnIds: ["t1"], amount: 400, date: "2026-12-12", days: 8 },
    });
  });
  it("one finding per held payment, two looks give the same key, a recent hold is none", () => {
    const rows = [
      { id: "a", date: "2026-12-05", cents: 12000 },
      { id: "b", date: "2026-12-10", cents: 25000 },
      { id: "c", date: "2026-12-19", cents: 9900 },
    ];
    expect(run(rows).map((f) => f.dedupeKey)).toEqual(["on_its_way:a", "on_its_way:b"]);
    expect(run(rows)).toEqual(run(rows));
  });
  it("nothing held: nothing found (so an open finding closes); a read that failed is a skip, never a close", () => {
    expect(run([])).toEqual([]);
    expect(detectOnItsWay(facts(null))).toEqual({ skipped: "the payments on their way were not read" });
  });

  it("the facts carry the look's own day and the ledger's own holds", () => {
    const f = onItsWayFactsOf({ rows: [{ id: "t1", date: "2026-12-12", cents: 40000, accountId: "A", accountName: "Harbor Sample", mask: "1111", description: "x", pending: false }], cents: 40000 }, "2027-01-20");
    expect(f).toEqual({ today: "2027-01-20", rows: [{ id: "t1", date: "2026-12-12", cents: 40000, card: "Harbor Sample", mask: "1111" }] });
  });
});
