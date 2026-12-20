// (On its way, S6) A card linked to a debt (its minimum is planned) and a card paid in full by an everyday hook (its payoff is
// planned), each paid on the card side with no bank debit: the planned payment is not subtracted on top of the hold. The money
// counts once, before the debit arrives (held) and after (paired). Uses the F5 fixture household (invented); its dates are before
// the rule's start day, so the start is moved for this file.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, transactionsTable } from "@workspace/db";
import { computeCashSignalDetailed, type CashSignal } from "../lib/cashSignal";
import { cleanupMissedHouseholds, MISSED_NOW, seedMissedHousehold, type MissedHousehold } from "./_fixtures/missedAnswersScenario";

const owners: string[] = [];
const households: string[] = [];
async function household(rows: (r: { key: string }) => boolean): Promise<MissedHousehold> {
  const owner = `onway-planned-${process.pid}-${randomUUID().slice(0, 8)}`;
  const h = await seedMissedHousehold(owner, { answered: true, rows: rows as never });
  owners.push(owner);
  households.push(h.householdId);
  return h;
}
const read = async (h: MissedHousehold) => (await computeCashSignalDetailed(h.householdId, h.ownerUserId, { horizonDays: 30 })).signal;
const events = (s: CashSignal) => (s.events ?? []).map((e) => `${e.date} ${e.label} ${e.amount}`).sort();
const days = (s: CashSignal) => (s.daily ?? []).map((d) => [d.date, Number(d.balance)] as const);

beforeAll(() => {
  process.env.ON_ITS_WAY_START = "2026-01-01";
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  vi.setSystemTime(MISSED_NOW);
});
afterAll(async () => {
  delete process.env.ON_ITS_WAY_START;
  vi.useRealTimers();
  await cleanupMissedHouseholds(owners, households);
});

describe("the planned payment is not subtracted on top of the hold", () => {
  for (const [name, credit, debit, amount] of [
    ["a card paid in full by an everyday hook (Platinum, 10/08 +150)", "kP4", "c3", 150],
    ["a card linked to a debt with a planned minimum (Blue, 9/23 +300)", "kB", "cBlue", 300],
  ] as const) {
    it(`${name}: before the debit, the curve is the paired curve less ${amount} flat, with the same planned events`, async () => {
      const paired = await household(() => true);
      const unpaired = await household((r) => r.key !== debit);
      const a = await read(paired);
      const b = await read(unpaired);
      expect(events(b)).toEqual(events(a));
      const da = days(a);
      const db_ = days(b);
      expect(db_.map((d) => d[0])).toEqual(da.map((d) => d[0]));
      db_.forEach(([date, bal], i) => expect([date, Math.round((da[i]![1] - bal) * 100)]).toEqual([date, amount * 100]));
      // The same payment marked as made from somewhere else: no hold, the planned events are still the same.
      await db.update(transactionsTable).set({ notFromChecking: true }).where(eq(transactionsTable.id, unpaired.txn[credit]!));
      const c = await read(unpaired);
      expect(events(c)).toEqual(events(a));
      expect(days(c)).toEqual(da);
    });
  }
});
