// (Watch: on its way) Through the real Watch look and the existing findings store, on an invented household: 7 days no
// finding, 8 days one, two looks one finding, closes by itself when the debit pairs or the payment is marked, never drops the hold.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";

const OWNER = `watch-onway-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
const plaidCalls: string[] = [];
vi.mock("../lib/plaid", async (orig) => {
  const actual = await orig<typeof import("../lib/plaid")>();
  return { ...actual, plaid: () => { plaidCalls.push("plaid()"); throw new Error("the Watch must never call Plaid"); } };
});

import { agentFindingsTable, db, forecastSettingsTable, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import { runWatch } from "../monitor/watchRun";
import { onItsWayFor } from "../lib/onItsWay";
import { createTestHousehold } from "./_helpers/testHousehold";

const NOW = new Date("2026-12-20T18:00:00Z");
const sfx = randomUUID().slice(0, 6);
const BANK = `bk-${sfx}`;
const CARD = `c1-${sfx}`;
let ticks = 0;
const tick = (): Date => new Date(NOW.getTime() + ++ticks * 60_000);
let n = 0;
const row = async (acct: string, amount: string, on: string, description: string) =>
  (await db.insert(transactionsTable).values({ userId: OWNER, householdId: HH, occurredOn: on, description, amount, source: "plaid:test", plaidAccountId: acct, plaidTransactionId: `pt-${sfx}-${n++}`, pending: false, forecastFlag: true }).returning())[0]!;
const findings = () => db.select().from(agentFindingsTable).where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.kind, "on_its_way")));
const look = () => runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });

async function clean() {
  await db.delete(agentFindingsTable).where(eq(agentFindingsTable.householdId, HH));
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  HH = (await createTestHousehold(OWNER)).householdId;
  await db.insert(forecastSettingsTable).values({ userId: OWNER, householdId: HH, daysAhead: 90, cashBuffer: "500", bankSnapshotBalance: "3000", bankSnapshotAt: new Date("2026-12-19T15:00:00Z"), bankSnapshotSource: "manual" });
  const [item] = await db.insert(plaidItemsTable).values({ userId: OWNER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "synthetic-no-access", institutionName: "Cedar Hollow Bank", lastSyncedAt: new Date("2026-12-20T17:00:00Z") }).returning();
  await db.insert(plaidAccountsTable).values([
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: BANK, name: "Cedar Checking", mask: "9001", type: "depository", subtype: "checking" },
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: CARD, name: "Harbor Sample", mask: "1111", type: "credit", subtype: "credit card" },
  ]);
});
afterAll(async () => {
  vi.useRealTimers();
  await clean();
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, OWNER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.householdId, HH));
});
beforeEach(async () => {
  await clean();
  await row(BANK, "-12.00", "2026-12-01", "Coffee Shop");
});

describe("the Watch's on-its-way check", () => {
  it("a finding raised at day 8 is still open at day 60, the hold intact, and closes only when paired (or returned, or marked)", async () => {
    const pay = await row(CARD, "400.00", "2026-12-12", "Online Payment - Thank You");
    await look();
    const [raised] = await findings();
    expect(raised).toMatchObject({ dedupeKey: `on_its_way:${pay.id}`, resolvedAt: null });
    for (const dayN of [30, 60]) {
      vi.setSystemTime(new Date(NOW.getTime() + dayN * 86_400_000));
      await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: new Date(NOW.getTime() + dayN * 86_400_000 + ++ticks * 60_000) });
      const open = await findings();
      expect(open, `day ${dayN}`).toHaveLength(1);
      expect(open[0]!.id).toBe(raised!.id);
      expect(open[0]!.resolvedAt, `day ${dayN}`).toBeNull();
      expect((await onItsWayFor(HH, OWNER)).cents, `day ${dayN}`).toBe(40000);
    }
    // Returned by the card: the hold ends and the finding closes.
    await row(CARD, "-400.00", "2027-02-10", "PAYMENT RETURNED");
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: new Date(NOW.getTime() + 61 * 86_400_000 + ++ticks * 60_000) });
    expect((await findings())[0]!.resolvedAt).not.toBeNull();
    vi.setSystemTime(NOW);
  });

  it("a hold of 7 days is no finding; at 8 days it is one; two looks leave one finding, still open, and the hold stays", async () => {
    const seven = await row(CARD, "400.00", "2026-12-13", "Online Payment - Thank You");
    await look();
    expect(await findings()).toEqual([]);
    await db.update(transactionsTable).set({ occurredOn: "2026-12-12" }).where(eq(transactionsTable.id, seven.id));
    const first = await look();
    expect((first.detail.on_its_way as { status: string }).status).toBe("ran");
    const rows = await findings();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ dedupeKey: `on_its_way:${seven.id}`, resolvedAt: null, severity: "watch" });
    expect((rows[0]!.payload as any).facts.txnIds).toEqual([seven.id]);
    expect((rows[0]!.payload as any).summary).toBe("$400 paid to Harbor Sample ••1111 on Dec 12: no bank debit after 8 days.");
    await look();
    const again = await findings();
    expect(again).toHaveLength(1);
    expect(again[0]!.id).toBe(rows[0]!.id);
    expect(again[0]!.resolvedAt).toBeNull();
    // Not dropped by itself: the hold is still there.
    expect((await onItsWayFor(HH, OWNER)).cents).toBe(40000);
    expect(plaidCalls).toEqual([]);
  });

  it("closes by itself when the debit pairs (the hold ends)", async () => {
    await row(CARD, "400.00", "2026-12-12", "Online Payment - Thank You");
    await look();
    expect((await findings()).filter((f) => f.resolvedAt === null)).toHaveLength(1);
    await row(BANK, "-400.00", "2026-12-14", "Online Transfer");
    expect((await onItsWayFor(HH, OWNER)).cents).toBe(0);
    await look();
    const rows = await findings();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.resolvedAt).not.toBeNull();
  });

  it("closes by itself when the payment is marked 'Not from checking'", async () => {
    const r = await row(CARD, "250.00", "2026-12-10", "Online Payment - Thank You");
    await look();
    expect((await findings()).filter((f) => f.resolvedAt === null)).toHaveLength(1);
    await db.update(transactionsTable).set({ notFromChecking: true }).where(eq(transactionsTable.id, r.id));
    await look();
    expect((await findings()).filter((f) => f.resolvedAt === null)).toHaveLength(0);
  });
});
