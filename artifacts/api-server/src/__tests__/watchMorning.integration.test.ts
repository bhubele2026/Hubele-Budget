import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, agentFindingsTable, recapDeliveriesTable, recapSettingsTable, recapsTable, watchTextQueueTable } from "@workspace/db";
import { pinEnv } from "./_helpers/aiEnv";
import { dropFindings, dropWatchHouseholds, makeFinding, makeWatchHousehold, verifyMember, type WatchHousehold } from "./_helpers/watchTextsFixtures";

// (Watch W2) The morning text: exactly one a day per member, sent on a clean day, folds what was held overnight,
// respects morning off / unverified / stopped, and the "is it due" rule across the day boundary and the clock change.

pinEnv({ SMS_PROVIDER: "fake", SMS_DAILY_SEND_CAP: "10000", SMS_WEBHOOK_BASE_URL: undefined, NODE_ENV: "test" });

const mocks = vi.hoisted(() => ({ spend: { total: 138 }, cap: { amountCents: 35000 } as { amountCents: number } | null, calls: [] as unknown[][] }));
vi.mock("../lib/spendingFacts", () => ({
  buildSpendingFacts: vi.fn(async (...args: unknown[]) => {
    mocks.calls.push(args);
    return { householdSpend: { total: mocks.spend.total, transactionCount: 3 } };
  }),
}));
vi.mock("../lib/weeklySplitStore", () => ({
  readWeeklyHookItem: vi.fn(async () => (mocks.cap ? { id: "x", ...mocks.cap, categoryId: null, kind: "expense", frequency: "weekly" } : null)),
}));

import { isMorningDue, morningFacts, morningText, runMorning } from "../lib/watch/morning";
import { handleWatchMorning } from "../jobs/handlers/watchMorning";
import { sentSms, _resetFakeSmsForTests, _failNextFakeSms } from "../lib/sms/fake";
import { _resetSmsProviderForTests } from "../lib/sms";

let H: WatchHousehold;
let X: WatchHousehold;
const PHONE_A = "+15555550111";
const PHONE_B = "+15555550112";

// 2026-12-18 is a Friday. 13:00Z = 07:00 CST. Sunday of that week is Dec 13, Saturday Dec 19.
const AT_0700 = new Date("2026-12-18T13:00:00Z");
const AT_0630 = new Date("2026-12-18T12:30:00Z");
const AT_NOON = new Date("2026-12-18T18:00:00Z");
const AT_2300 = new Date("2026-12-19T05:00:00Z"); // 23:00 on Dec 18

beforeAll(async () => {
  H = await makeWatchHousehold("m");
  X = await makeWatchHousehold("mx");
});
afterAll(async () => {
  await dropWatchHouseholds([H, X]);
});
beforeEach(async () => {
  _resetFakeSmsForTests();
  _resetSmsProviderForTests();
  mocks.spend.total = 138;
  mocks.cap = { amountCents: 35000 };
  mocks.calls.length = 0;
  for (const h of [H, X]) {
    await db.delete(recapsTable).where(eq(recapsTable.householdId, h.householdId));
    await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, h.householdId));
    await db.delete(recapSettingsTable).where(eq(recapSettingsTable.householdId, h.householdId));
    await dropFindings(h.householdId);
  }
});

describe("isMorningDue: household time, across the day boundary and the clock change", () => {
  const s = { morningOn: true, morningAt: "07:00", quietStart: "22:00", quietEnd: "07:00" };
  it("is not due before the morning time and is due from it on (CST)", () => {
    expect(isMorningDue(AT_0630, s)).toBe(false);
    expect(isMorningDue(AT_0700, s)).toBe(true);
    expect(isMorningDue(AT_NOON, s)).toBe(true);
  });
  it("is not due inside quiet hours, even past the morning time", () => {
    expect(isMorningDue(AT_2300, s)).toBe(false);
    expect(isMorningDue(AT_2300, { ...s, quietStart: "23:30" })).toBe(true);
  });
  it("is off when morning is off", () => {
    expect(isMorningDue(AT_NOON, { ...s, morningOn: false })).toBe(false);
  });
  it("the day boundary: 05:59Z and 06:01Z straddle midnight CST; just after midnight nothing is due", () => {
    expect(isMorningDue(new Date("2026-12-18T05:59:00Z"), s)).toBe(false);
    expect(isMorningDue(new Date("2026-12-18T06:01:00Z"), s)).toBe(false);
  });
  it("daylight saving starts 2027-03-14: 07:00 is 12:00Z that morning (not 13:00Z)", () => {
    expect(isMorningDue(new Date("2027-03-14T11:45:00Z"), s)).toBe(false); // 06:45 CDT
    expect(isMorningDue(new Date("2027-03-14T12:15:00Z"), s)).toBe(true); // 07:15 CDT
    // The day before (CST) the same instants are 05:45 and 06:15: neither is due.
    expect(isMorningDue(new Date("2027-03-13T11:45:00Z"), s)).toBe(false);
    expect(isMorningDue(new Date("2027-03-13T12:15:00Z"), s)).toBe(false);
  });
  it("daylight saving ends 2027-11-07: 07:00 is 13:00Z that morning (not 12:00Z)", () => {
    expect(isMorningDue(new Date("2027-11-07T12:15:00Z"), s)).toBe(false); // 06:15 CST
    expect(isMorningDue(new Date("2027-11-07T13:15:00Z"), s)).toBe(true); // 07:15 CST
    expect(isMorningDue(new Date("2027-11-06T12:15:00Z"), s)).toBe(true); // the day before (CDT) it is 07:15
  });
  it("a custom morning time is honoured", () => {
    expect(isMorningDue(AT_0700, { ...s, morningAt: "08:00", quietEnd: "06:00" })).toBe(false);
    expect(isMorningDue(AT_NOON, { ...s, morningAt: "08:00", quietEnd: "06:00" })).toBe(true);
  });
});

describe("morningFacts and morningText", () => {
  it("asks for the week with the spine's own bounds and says what is left", async () => {
    const f = await morningFacts(H.householdId, "2026-12-18");
    expect(mocks.calls[0]!.slice(0, 3)).toEqual([H.householdId, "2026-12-13", "2026-12-19"]);
    expect(f.week).toEqual({ start: "2026-12-13", end: "2026-12-19", spent: 138, cap: 350, left: 212, over: 0 });
    expect(f.went).toEqual([]);
  });

  it("a clean day still says so, with the figures computed", async () => {
    mocks.spend.total = 138;
    const f = await morningFacts(H.householdId, "2026-12-18");
    expect(morningText(f, { greeting: null, senderName: null })).toBe("Clean day yesterday. $212 of $350 left this week.\nH2");
    expect(morningText(f, { greeting: "Morning.", senderName: "Alex" })).toBe(
      "Morning.\nClean day yesterday. $212 of $350 left this week.\nH2, for Alex",
    );
  });

  it("a clean day over the week's amount says how far over", async () => {
    mocks.spend.total = 390;
    const f = await morningFacts(H.householdId, "2026-12-18");
    expect(morningText(f, { greeting: null, senderName: null })).toBe("Clean day yesterday. Week: $390 of $350. $40 over.\nH2");
  });

  it("with no weekly amount set the week line is left out", async () => {
    mocks.cap = null;
    const f = await morningFacts(H.householdId, "2026-12-18");
    expect(f.week.cap).toBeNull();
    expect(morningText(f, { greeting: null, senderName: null })).toBe("Clean day yesterday.\nH2");
  });

  it("a bad day lists what went wrong (most severe first), the week, and what is still open", async () => {
    // first seen yesterday (Dec 17 noon CST = 18:00Z)
    const yesterday = new Date("2026-12-17T18:00:00Z");
    await makeFinding(H.householdId, { kind: "bank_stale", severity: "watch", firstSeen: yesterday, payload: { quietHours: 120 } });
    await makeFinding(H.householdId, {
      kind: "duplicate_charge",
      severity: "high",
      firstSeen: yesterday,
      payload: { amount: 42, dates: ["2026-12-17", "2026-12-17"] },
    });
    // first seen long before: still open from earlier (one of them), and one from today (not yesterday's news)
    await makeFinding(H.householdId, { firstSeen: new Date("2026-12-10T18:00:00Z") });
    await makeFinding(H.householdId, { firstSeen: new Date("2026-12-18T12:00:00Z") });
    const f = await morningFacts(H.householdId, "2026-12-18");
    expect(f.went.map((w) => w.kind)).toEqual(["duplicate_charge", "bank_stale"]);
    expect(f.stillOpen).toBe(2);
    expect(morningText(f, { greeting: null, senderName: "Alex" })).toBe(
      [
        "Yesterday: Possible double charge: $42 twice on Dec 17.",
        "Bank has not updated in 5 days. Numbers may be old.",
        "Week: $138 of $350. $212 left.",
        "2 still open from earlier.",
        "H2, for Alex",
      ].join("\n"),
    );
  });

  it("findings that are resolved or dismissed are not news", async () => {
    const yesterday = new Date("2026-12-17T18:00:00Z");
    await makeFinding(H.householdId, { firstSeen: yesterday, resolvedAt: new Date() });
    await makeFinding(H.householdId, { firstSeen: yesterday, dismissedAt: new Date() });
    const f = await morningFacts(H.householdId, "2026-12-18");
    expect(f.went).toEqual([]);
    expect(f.stillOpen).toBe(0);
  });

  it("stays inside 480 characters, keeping the week line and the sign-off", async () => {
    const yesterday = new Date("2026-12-17T18:00:00Z");
    for (let i = 0; i < 25; i++) await makeFinding(H.householdId, { firstSeen: yesterday, payload: { quietHours: 100 + i } });
    const f = await morningFacts(H.householdId, "2026-12-18");
    const text = morningText(f, { greeting: "Hey.", senderName: "Alex" });
    expect(text.length).toBeLessThanOrEqual(480);
    expect(text).toMatch(/\+\d+ more in H2/);
    expect(text).toContain("Week: $138 of $350. $212 left.");
    expect(text.endsWith("H2, for Alex")).toBe(true);
  });
});

describe("runMorning", () => {
  it("sends exactly one text a day per member, however often it runs, and stores the day's text", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { senderName: "Alex" });
    await verifyMember(H.householdId, H.spouse, PHONE_B, { greeting: "Morning, Sam." });
    for (let i = 0; i < 4; i++) await runMorning(H.householdId, new Date(AT_0700.getTime() + i * 15 * 60_000));
    expect(sentSms).toHaveLength(2);
    const byTo = new Map(sentSms.map((m) => [m.to, m.body]));
    expect(byTo.get(PHONE_A)).toBe("Clean day yesterday. $212 of $350 left this week.\nH2, for Alex");
    expect(byTo.get(PHONE_B)).toBe("Morning, Sam.\nClean day yesterday. $212 of $350 left this week.\nH2");
    const rows = await db.select().from(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, H.householdId));
    expect(rows.filter((r) => r.kind === "scheduled")).toHaveLength(2);
    expect(rows.every((r) => r.forDate === "2026-12-18")).toBe(true);
    const stored = await db.select().from(recapsTable).where(eq(recapsTable.householdId, H.householdId));
    expect(stored).toHaveLength(2);
    expect(stored.every((r) => r.status === "sent" && r.source === "template" && r.forDate === "2026-12-18")).toBe(true);
    // The next day is a new text.
    await runMorning(H.householdId, new Date(AT_0700.getTime() + 24 * 3600_000));
    expect(sentSms).toHaveLength(4);
  });

  it("sends nothing before the morning time or inside quiet hours", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await runMorning(H.householdId, AT_0630);
    await runMorning(H.householdId, AT_2300);
    expect(sentSms).toHaveLength(0);
  });

  it("morning off, unverified or stopped: no text (an unverified member still gets the day's read stored)", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { morningOn: false });
    await verifyMember(H.householdId, H.spouse, PHONE_B, { optedOutAt: new Date() });
    await runMorning(H.householdId, AT_0700);
    expect(sentSms).toHaveLength(0);
    // The spouse is stopped: the read is stored for the app, never texted.
    const stored = await db.select().from(recapsTable).where(eq(recapsTable.householdId, H.householdId));
    expect(stored.map((r) => r.userId)).toEqual([H.spouse]);
    expect(stored[0]!.status).toBe("drafted");

    await db.update(recapSettingsTable).set({ phoneE164: null, verifiedAt: null, optedOutAt: null }).where(eq(recapSettingsTable.userId, H.spouse));
    await runMorning(H.householdId, AT_NOON);
    expect(sentSms).toHaveLength(0);
  });

  it("folds what was held overnight into the morning text and does not text it again", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const f = await makeFinding(H.householdId, { kind: "bank_stale", payload: { quietHours: 72 }, firstSeen: new Date("2026-12-12T10:00:00Z") });
    await db.insert(watchTextQueueTable).values({ householdId: H.householdId, findingId: f.id, userId: H.owner, status: "held" });
    await runMorning(H.householdId, AT_0700);
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0]!.body).toContain("Bank has not updated in 3 days.");
    const [q] = await db.select().from(watchTextQueueTable).where(eq(watchTextQueueTable.findingId, f.id));
    expect(q!.status).toBe("folded");
    // Tomorrow it is not news again (it is only "still open").
    const next = await morningFacts(H.householdId, "2026-12-19", H.owner);
    expect(next.went).toEqual([]);
    expect(next.stillOpen).toBe(1);
  });

  it("a finding already alert-texted to the member is not in their morning text, but counts as still open", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const f = await makeFinding(H.householdId, { firstSeen: new Date("2026-12-17T18:00:00Z") });
    await db.insert(watchTextQueueTable).values({ householdId: H.householdId, findingId: f.id, userId: H.owner, status: "sent" });
    await runMorning(H.householdId, AT_0700);
    expect(sentSms[0]!.body).toBe("Clean day yesterday. $212 of $350 left this week.\n1 still open from earlier.\nH2");
  });

  it("a failed send is tried again on the next run, and counts once when it works", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    _failNextFakeSms(1);
    await runMorning(H.householdId, AT_0700);
    expect(sentSms).toHaveLength(0);
    const [r1] = await db.select().from(recapsTable).where(eq(recapsTable.userId, H.owner));
    expect(r1!.status).toBe("failed");
    await runMorning(H.householdId, new Date(AT_0700.getTime() + 15 * 60_000));
    expect(sentSms).toHaveLength(1);
    const [r2] = await db.select().from(recapsTable).where(eq(recapsTable.userId, H.owner));
    expect(r2!.status).toBe("sent");
    await runMorning(H.householdId, new Date(AT_0700.getTime() + 30 * 60_000));
    expect(sentSms).toHaveLength(1);
  });

  it("household scoping: another household's members are never texted from this run", async () => {
    await verifyMember(X.householdId, X.owner, "+15555550113");
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await runMorning(H.householdId, AT_0700);
    expect(sentSms.map((m) => m.to)).toEqual([PHONE_A]);
  });
});

describe("the job", () => {
  it("fans out one job per household and the per-household job runs the morning pass", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const out = await handleWatchMorning([{ id: "j1", data: { householdId: H.householdId } } as never]);
    expect(out.households).toBe(1);
    const fan = await handleWatchMorning([{ id: "j2", data: { fanout: true } } as never]);
    expect(fan.fannedOut).toBeGreaterThanOrEqual(2);
  });
});
