import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";
import { db, recapDeliveriesTable, recapSettingsTable, recapsTable, watchRunsTable } from "@workspace/db";
import { pinEnv } from "./_helpers/aiEnv";
import { dropFindings, dropWatchHouseholds, makeFinding, makeWatchHousehold, verifyMember, type WatchHousehold } from "./_helpers/watchTextsFixtures";

// ⭐ (F2 item 5) "This morning" is written ONCE a day, at the member's morning time (household clock), kept, and shown
// with the moment it was written. Before today's is written the page shows yesterday's under its own date. Invented data.

pinEnv({ SMS_PROVIDER: "fake", SMS_DAILY_SEND_CAP: "10000", SMS_WEBHOOK_BASE_URL: undefined, NODE_ENV: "test" });

const mocks = vi.hoisted(() => ({ spent: 138 }));
vi.mock("../lib/watch/weekLines", async (orig) => {
  const actual = await orig<typeof import("../lib/watch/weekLines")>();
  return {
    ...actual,
    latestLookWeek: async () => ({ start: "2026-12-13", end: "2026-12-19", lines: [{ categoryId: "everyday", name: "Everyday", amount: 350, spent: mocks.spent, over: 0 }] }),
  };
});

let current: { userId: string; householdId: string; ownerId: string };
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = current.userId;
    req.actualUserId = current.userId;
    req.householdId = current.householdId;
    req.householdOwnerId = current.ownerId;
    next();
  },
}));

import { runMorning } from "../lib/watch/morning";
import watchTextsRouter from "../routes/watchTexts";
import { _resetFakeSmsForTests } from "../lib/sms/fake";
import { _resetSmsProviderForTests } from "../lib/sms";

let H: WatchHousehold;
let server: Server;
let base = "";
const T = (iso: string) => new Date(iso);
// Fri 2026-12-18 in America/Chicago (CST, UTC-6): 06:30 = 12:30Z, 07:00 = 13:00Z, 07:45 = 13:45Z, 18:37 = 00:37Z the 19th.
const THU_0700 = T("2026-12-17T13:00:00Z");
const FRI_0630 = T("2026-12-18T12:30:00Z");
const FRI_0700 = T("2026-12-18T13:00:00Z");
const FRI_0745 = T("2026-12-18T13:45:00Z");
const FRI_1837 = T("2026-12-19T00:37:00Z");
const SAT_0100_UTC = T("2026-12-19T01:00:00Z"); // still Friday 19:00 in Chicago

const rows = () => db.select().from(recapsTable).where(eq(recapsTable.householdId, H.householdId));
const morning = async (_h: WatchHousehold, userId: string = H.owner) => {
  current = { userId, householdId: H.householdId, ownerId: H.owner };
  return (await (await fetch(`${base}/watch/morning`)).json()) as { morning: null | { forDate: string; text: string; generatedAt: string; status: string } };
};

beforeAll(async () => {
  H = await makeWatchHousehold("once");
  const app = express();
  app.use(express.json());
  app.use(watchTextsRouter);
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await dropWatchHouseholds([H]);
});
beforeEach(async () => {
  _resetFakeSmsForTests();
  _resetSmsProviderForTests();
  mocks.spent = 138;
  await db.delete(recapsTable).where(eq(recapsTable.householdId, H.householdId));
  await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, H.householdId));
  await db.delete(recapSettingsTable).where(eq(recapSettingsTable.householdId, H.householdId));
  await dropFindings(H.householdId);
  await db.delete(watchRunsTable).where(eq(watchRunsTable.householdId, H.householdId));
});

describe("the morning read is written once a day", () => {
  it("two looks after the morning time leave the stored text and time unchanged, even when the figures moved", async () => {
    await runMorning(H.householdId, FRI_0700);
    const first = await rows();
    expect(first).toHaveLength(2); // every member, texts connected or not
    const before = await morning(H);
    expect(before.morning).toMatchObject({ forDate: "2026-12-18", status: "drafted" });
    expect(before.morning!.generatedAt).toBe(FRI_0700.toISOString());

    // The day moves on: more spent, a new finding. Two more looks, and the evening.
    mocks.spent = 300;
    await makeFinding(H.householdId, { kind: "weekly_line" });
    await runMorning(H.householdId, FRI_0745);
    await runMorning(H.householdId, FRI_1837);
    const after = await morning(H);
    expect(after.morning).toEqual(before.morning);
    const second = await rows();
    expect(second.map((r) => [r.id, r.text, r.generatedAt.toISOString()]).sort()).toEqual(first.map((r) => [r.id, r.text, r.generatedAt.toISOString()]).sort());
  });

  it("opening the page writes nothing and never stamps the moment of the open", async () => {
    expect((await morning(H)).morning).toBeNull();
    expect(await rows()).toEqual([]);
    await runMorning(H.householdId, FRI_0700);
    const a = await morning(H);
    const b = await morning(H);
    expect(b).toEqual(a);
  });

  it("before the morning time nothing is written: yesterday's read shows, under yesterday's date", async () => {
    await runMorning(H.householdId, THU_0700);
    const thursday = await morning(H);
    expect(thursday.morning).toMatchObject({ forDate: "2026-12-17" });
    await runMorning(H.householdId, FRI_0630);
    expect((await rows()).filter((r) => r.forDate === "2026-12-18")).toEqual([]);
    const fri = await morning(H);
    expect(fri.morning).toEqual(thursday.morning);
    expect(fri.morning!.forDate).toBe("2026-12-17");
    // At the morning time today's replaces it, and yesterday's row is still stored.
    await runMorning(H.householdId, FRI_0700);
    expect((await morning(H)).morning).toMatchObject({ forDate: "2026-12-18", generatedAt: FRI_0700.toISOString() });
    expect(await rows()).toHaveLength(4);
  });

  it("a member's own morning time from Settings decides when theirs is written", async () => {
    await verifyMember(H.householdId, H.owner, "+15555550177", { morningAt: "08:30" });
    await runMorning(H.householdId, FRI_0745); // 07:45: owner's 08:30 is not here yet, the spouse's 07:00 is
    expect((await rows()).map((r) => r.userId)).toEqual([H.spouse]);
    await runMorning(H.householdId, T("2026-12-18T14:30:00Z")); // 08:30
    expect((await rows()).map((r) => r.userId).sort()).toEqual([H.owner, H.spouse].sort());
  });

  it("day rollover is the household's: 19:00 Friday in Chicago is already Saturday in UTC, and writes nothing new", async () => {
    await runMorning(H.householdId, FRI_0700);
    await runMorning(H.householdId, SAT_0100_UTC);
    expect((await rows()).every((r) => r.forDate === "2026-12-18")).toBe(true);
    expect(await rows()).toHaveLength(2);
    // The first pass after Chicago midnight and the morning time is a new day's read.
    await runMorning(H.householdId, T("2026-12-19T13:00:00Z"));
    expect((await rows()).filter((r) => r.forDate === "2026-12-19")).toHaveLength(2);
    expect((await morning(H)).morning).toMatchObject({ forDate: "2026-12-19" });
  });

  it("a missed morning (the server was down at 07:00) is written by the next look and stamped with the real time", async () => {
    await runMorning(H.householdId, T("2026-12-18T17:12:00Z")); // 11:12, first pass of the day
    const m = await morning(H);
    expect(m.morning).toMatchObject({ forDate: "2026-12-18", generatedAt: "2026-12-18T17:12:00.000Z" });
    await runMorning(H.householdId, T("2026-12-18T17:27:00Z"));
    expect((await morning(H)).morning!.generatedAt).toBe("2026-12-18T17:12:00.000Z");
  });

  it("a member who cannot be texted still gets the read written; nothing is sent to them", async () => {
    await runMorning(H.householdId, FRI_0700);
    const stored = await rows();
    expect(stored.every((r) => r.status === "drafted")).toBe(true);
    expect(await db.select().from(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, H.householdId))).toEqual([]);
  });
});
