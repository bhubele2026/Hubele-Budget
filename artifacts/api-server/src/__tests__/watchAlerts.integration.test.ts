import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, agentFindingsTable, recapDeliveriesTable, recapSettingsTable, smsInboundTable, watchTextQueueTable } from "@workspace/db";
import { pinEnv } from "./_helpers/aiEnv";
import { dropFindings, dropWatchHouseholds, makeFinding, makeWatchHousehold, verifyMember, type WatchHousehold } from "./_helpers/watchTextsFixtures";
import { calmFacts, calmPosition } from "./_helpers/monitorFacts";

// (Watch W2) Alert texts: bundling (most severe first), quiet hours hold, 6 a day, never twice for one finding,
// only verified / not-stopped / alerts-on members, the monitor hook and the sweep. Then the OK replies.

pinEnv({ SMS_PROVIDER: "fake", SMS_DAILY_SEND_CAP: "10000", SMS_WEBHOOK_BASE_URL: undefined, NODE_ENV: "test" });

import { ALERT_TEXTS_PER_DAY, deliverNewFindings, sweepNewFindings } from "../lib/watch/deliver";
import { runMonitor } from "../monitor/run";
import { processInbound } from "../lib/sms/inbound";
import { sentSms, _resetFakeSmsForTests, _failNextFakeSms } from "../lib/sms/fake";
import { _resetSmsProviderForTests } from "../lib/sms";

let H: WatchHousehold;
let X: WatchHousehold;
const PHONE_A = "+15555550121";
const PHONE_B = "+15555550122";
const NOON = new Date("2026-12-18T18:00:00Z"); // 12:00 CST, a Friday
const LATE = new Date("2026-12-19T05:00:00Z"); // 23:00 CST, quiet hours
const EARLY = new Date("2026-12-18T11:00:00Z"); // 05:00 CST, quiet hours

beforeAll(async () => {
  H = await makeWatchHousehold("a");
  X = await makeWatchHousehold("ax");
});
afterAll(async () => {
  await dropWatchHouseholds([H, X]);
});
beforeEach(async () => {
  _resetFakeSmsForTests();
  _resetSmsProviderForTests();
  for (const h of [H, X]) {
    await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, h.householdId));
    await db.delete(recapSettingsTable).where(eq(recapSettingsTable.householdId, h.householdId));
    await db.delete(smsInboundTable).where(eq(smsInboundTable.fromE164, PHONE_A));
    await dropFindings(h.householdId);
  }
});

const queueOf = (user: string) => db.select().from(watchTextQueueTable).where(eq(watchTextQueueTable.userId, user));
const dup = (over: Record<string, unknown> = {}) => ({ kind: "duplicate_charge", severity: "high", payload: { amount: 42, dates: ["2026-12-17", "2026-12-17"] }, ...over });

describe("alert texts", () => {
  it("bundles one run's new findings into ONE text, most severe first, signed", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { senderName: "Alex" });
    const info = await makeFinding(H.householdId, { severity: "info", kind: "bank_stale", payload: { quietHours: 72 } });
    const high = await makeFinding(H.householdId, dup());
    const watch = await makeFinding(H.householdId, { severity: "watch", kind: "bank_stale", payload: { quietHours: 30 } });
    const out = await deliverNewFindings(H.householdId, [info.id, high.id, watch.id], NOON);
    expect(out.sent).toBe(1);
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0]!.to).toBe(PHONE_A);
    expect(sentSms[0]!.body).toBe(
      [
        "Possible double charge: $42 twice on Dec 17.",
        "Bank has not updated in 30 hours. Numbers may be old.",
        "Bank has not updated in 3 days. Numbers may be old.",
        "H2, for Alex",
      ].join("\n"),
    );
    const [row] = await db.select().from(recapDeliveriesTable).where(eq(recapDeliveriesTable.userId, H.owner));
    expect(row).toMatchObject({ kind: "alert", status: "sent", provider: "fake" });
    expect(row!.body).toBe(sentSms[0]!.body);
    const q = await queueOf(H.owner);
    expect(q).toHaveLength(3);
    expect(q.every((r) => r.status === "sent" && r.sentDeliveryId === row!.id)).toBe(true);
  });

  it("each member gets their own text with their own greeting", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { greeting: "Heads up." });
    await verifyMember(H.householdId, H.spouse, PHONE_B, { greeting: "Hey Sam." });
    const f = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [f.id], NOON);
    expect(sentSms.map((m) => [m.to, m.body.split("\n")[0]])).toEqual(
      expect.arrayContaining([
        [PHONE_A, "Heads up."],
        [PHONE_B, "Hey Sam."],
      ]),
    );
    expect(sentSms).toHaveLength(2);
  });

  it("never texts a finding twice to the same member, however often it is offered", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const f = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [f.id], NOON);
    await deliverNewFindings(H.householdId, [f.id], NOON);
    await Promise.all([deliverNewFindings(H.householdId, [f.id], NOON), deliverNewFindings(H.householdId, [f.id], NOON)]);
    await sweepNewFindings(H.householdId, NOON);
    expect(sentSms).toHaveLength(1);
    expect(await queueOf(H.owner)).toHaveLength(1);
  });

  it("concurrent runs with the same finding send one text", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const f = await makeFinding(H.householdId, dup());
    await Promise.all(Array.from({ length: 6 }, () => deliverNewFindings(H.householdId, [f.id], NOON)));
    expect(sentSms).toHaveLength(1);
  });

  it("holds findings that arrive in quiet hours (night and early morning) for the morning text", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const a = await makeFinding(H.householdId, dup());
    const b = await makeFinding(H.householdId, dup());
    const r1 = await deliverNewFindings(H.householdId, [a.id], LATE);
    const r2 = await deliverNewFindings(H.householdId, [b.id], EARLY);
    expect(sentSms).toHaveLength(0);
    expect(r1.held).toBe(1);
    expect(r2.held).toBe(1);
    expect((await queueOf(H.owner)).map((q) => q.status)).toEqual(["held", "held"]);
    // And they are not texted later as alerts: the morning text carries them.
    await deliverNewFindings(H.householdId, [a.id, b.id], NOON);
    expect(sentSms).toHaveLength(0);
  });

  it("quiet hours are the member's own", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { quietStart: "13:00", quietEnd: "14:00" });
    const f = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [f.id], new Date("2026-12-18T19:30:00Z")); // 13:30 CST
    expect(sentSms).toHaveLength(0);
    const g = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [g.id], new Date("2026-12-18T20:30:00Z")); // 14:30 CST
    expect(sentSms).toHaveLength(1);
  });

  it(`sends at most ${ALERT_TEXTS_PER_DAY} alert texts a household day per member; the rest wait for the morning`, async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    for (let i = 0; i < ALERT_TEXTS_PER_DAY + 2; i++) {
      const f = await makeFinding(H.householdId, dup());
      await deliverNewFindings(H.householdId, [f.id], new Date(NOON.getTime() + i * 60_000));
    }
    expect(sentSms).toHaveLength(ALERT_TEXTS_PER_DAY);
    const q = await queueOf(H.owner);
    expect(q.filter((r) => r.status === "sent")).toHaveLength(ALERT_TEXTS_PER_DAY);
    expect(q.filter((r) => r.status === "held")).toHaveLength(2);
    // A new calendar day on the household clock starts the count again.
    const g = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [g.id], new Date("2026-12-19T18:00:00Z"));
    expect(sentSms).toHaveLength(ALERT_TEXTS_PER_DAY + 1);
  });

  it("the limit is per member", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await verifyMember(H.householdId, H.spouse, PHONE_B, { alertsOn: true });
    for (let i = 0; i < ALERT_TEXTS_PER_DAY; i++) {
      const f = await makeFinding(H.householdId, dup());
      await deliverNewFindings(H.householdId, [f.id], new Date(NOON.getTime() + i * 60_000));
    }
    expect(sentSms.filter((m) => m.to === PHONE_B)).toHaveLength(ALERT_TEXTS_PER_DAY);
    await db.update(recapSettingsTable).set({ alertsOn: false }).where(eq(recapSettingsTable.userId, H.spouse));
    const f = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [f.id], new Date(NOON.getTime() + 10 * 60_000));
    expect(sentSms.filter((m) => m.to === PHONE_B)).toHaveLength(ALERT_TEXTS_PER_DAY);
  });

  it("texts nobody who is unverified, stopped, or has alerts off", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { optedOutAt: new Date() }); // stopped
    await db.insert(recapSettingsTable).values({ householdId: H.householdId, userId: H.spouse, alertsOn: true }).onConflictDoNothing(); // no number
    const f = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [f.id], NOON);
    expect(sentSms).toHaveLength(0);

    await verifyMember(H.householdId, H.spouse, PHONE_B, { alertsOn: false });
    const g = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [g.id], NOON);
    expect(sentSms).toHaveLength(0);
    // Alerts off is a "skipped": turning alerts on later does not text the old finding.
    expect((await queueOf(H.spouse)).map((q) => q.status)).toEqual(["skipped"]);
    await db.update(recapSettingsTable).set({ alertsOn: true }).where(eq(recapSettingsTable.userId, H.spouse));
    await deliverNewFindings(H.householdId, [g.id], NOON);
    expect(sentSms).toHaveLength(0);
  });

  it("does not text a finding that is already resolved or dismissed, or one from another household", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const done = await makeFinding(H.householdId, { ...dup(), resolvedAt: new Date() });
    const gone = await makeFinding(H.householdId, { ...dup(), dismissedAt: new Date() });
    const other = await makeFinding(X.householdId, dup());
    await deliverNewFindings(H.householdId, [done.id, gone.id, other.id], NOON);
    expect(sentSms).toHaveLength(0);
    await dropFindings(X.householdId);
  });

  it("a refused or failed send leaves the finding held for the morning (and does not throw)", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const f = await makeFinding(H.householdId, dup());
    _failNextFakeSms(1);
    const out = await deliverNewFindings(H.householdId, [f.id], NOON);
    expect(out).toMatchObject({ sent: 0, held: 1 });
    expect((await queueOf(H.owner)).map((q) => q.status)).toEqual(["held"]);
  });

  it("the monitor run texts what is NEW (and only that), once", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const facts = calmFacts({
      householdId: H.householdId,
      freshness: { stale: true, staleReason: "old", quietHours: 100 },
      position: calmPosition(),
    });
    const r1 = await runMonitor(H.householdId, { ownerUserId: H.owner, facts, now: NOON });
    expect(r1.created).toBeGreaterThan(0);
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0]!.body).toContain("Bank has not updated in 4 days.");
    await runMonitor(H.householdId, { ownerUserId: H.owner, facts, now: new Date(NOON.getTime() + 3600_000) });
    expect(sentSms).toHaveLength(1);
  });

  it("the sweep texts open findings the hook never saw, and only recent ones", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await makeFinding(H.householdId, { ...dup(), firstSeen: new Date(NOON.getTime() - 3600_000) });
    await makeFinding(H.householdId, { ...dup(), firstSeen: new Date(NOON.getTime() - 24 * 3600_000) });
    const out = await sweepNewFindings(H.householdId, NOON);
    expect(out.sent).toBe(1);
    expect(sentSms).toHaveLength(1);
  });

  it("names come from the household's own tables: a category id turns into its name", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const { budgetCategoriesTable } = await import("@workspace/db");
    const [cat] = await db
      .insert(budgetCategoriesTable)
      .values({ userId: H.owner, householdId: H.householdId, name: "Dining", kind: "expense" } as never)
      .returning();
    const f = await makeFinding(H.householdId, {
      kind: "category_acceleration",
      payload: { categoryId: cat!.id, spentMtd: 210, planned: 500, projected: 620, overBy: 120 },
    });
    await deliverNewFindings(H.householdId, [f.id], NOON);
    expect(sentSms[0]!.body).toContain("Dining: $210 so far, on pace for $620 of $500 this month. $120 over.");
    await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.id, cat!.id));
  });
});

describe("replies", () => {
  async function alertFor(user: string, phone: string, n = 2) {
    const fs = [];
    for (let i = 0; i < n; i++) fs.push(await makeFinding(H.householdId, dup()));
    await deliverNewFindings(H.householdId, fs.map((f) => f.id), NOON);
    return fs;
  }
  const reply = (body: string, from = PHONE_A, id = `SM${Math.random().toString(16).slice(2)}`) =>
    processInbound({ providerMessageId: id, fromE164: from, body });
  const open = (id: string) => db.select().from(agentFindingsTable).where(eq(agentFindingsTable.id, id)).then((r) => r[0]!);

  it("OK, K, EXPECTED and FINE (any case) mark the LAST alert text's findings expected, and answer once", async () => {
    for (const word of ["OK", "ok", "K", "Expected", "fine.", "  FINE "]) {
      await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, H.householdId));
      await dropFindings(H.householdId);
      _resetFakeSmsForTests();
      await db.delete(watchTextQueueTable).where(eq(watchTextQueueTable.householdId, H.householdId));
      await verifyMember(H.householdId, H.owner, PHONE_A);
      const fs = await alertFor(H.owner, PHONE_A);
      expect(sentSms).toHaveLength(1);
      expect(await reply(word)).toBe("expected");
      for (const f of fs) {
        const row = await open(f.id);
        expect(row.answer).toBe("expected");
        expect(row.resolvedAt).not.toBeNull();
        expect(row.dismissedAt).toBeNull();
      }
      expect(sentSms).toHaveLength(2);
      expect(sentSms[1]!.body).toBe("H2: marked as expected. It will not be texted again.");
      expect(sentSms[1]!.to).toBe(PHONE_A);
      const [rep] = await db.select().from(recapDeliveriesTable).where(and(eq(recapDeliveriesTable.userId, H.owner), eq(recapDeliveriesTable.kind, "reply")));
      expect(rep).toBeTruthy();
    }
  });

  it("answers only the last alert text, not earlier ones", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const first = await alertFor(H.owner, PHONE_A, 1);
    // Move the first alert back in time so the next one is clearly the last.
    await db.update(recapDeliveriesTable).set({ createdAt: new Date(Date.now() - 3600_000) }).where(eq(recapDeliveriesTable.userId, H.owner));
    const second = await alertFor(H.owner, PHONE_A, 1);
    await reply("ok");
    expect((await open(second[0]!.id)).answer).toBe("expected");
    expect((await open(first[0]!.id)).answer).toBeNull();
  });

  it("with nothing to answer it says so and changes nothing", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const f = await makeFinding(H.householdId, dup());
    await reply("ok");
    expect((await open(f.id)).answer).toBeNull();
    expect(sentSms.at(-1)!.body).toBe("H2: nothing waiting to answer. Open H2 to see what it found.");
  });

  it("one member's OK does not answer the other member's alert", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await verifyMember(H.householdId, H.spouse, PHONE_B, { alertsOn: false });
    const fs = await alertFor(H.owner, PHONE_A, 1);
    await reply("ok", PHONE_B);
    expect((await open(fs[0]!.id)).answer).toBeNull();
  });

  it("a number that is not a verified member is dropped, whatever it says", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const fs = await alertFor(H.owner, PHONE_A, 1);
    expect(await reply("ok", "+15555550199")).toBe("unknown_sender");
    expect((await open(fs[0]!.id)).answer).toBeNull();
  });

  it("any other message stays unhandled", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await alertFor(H.owner, PHONE_A, 1);
    const before = sentSms.length;
    expect(await reply("okay but why is dining so high")).toBe("unhandled");
    expect(await reply("ok then")).toBe("unhandled");
    expect(sentSms).toHaveLength(before);
  });

  it("STOP still opts out, and a stopped member gets nothing afterwards (alerts or morning)", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    expect(await reply("STOP")).toBe("stop");
    expect(sentSms.at(-1)!.body).toContain("unsubscribed");
    const [s] = await db.select().from(recapSettingsTable).where(eq(recapSettingsTable.userId, H.owner));
    expect(s!.optedOutAt).not.toBeNull();
    const before = sentSms.length;
    const f = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [f.id], NOON);
    const { runMorning } = await import("../lib/watch/morning");
    await runMorning(H.householdId, new Date("2026-12-18T13:00:00Z"));
    expect(sentSms).toHaveLength(before);
    // And an OK from a stopped member answers nothing.
    expect(await reply("ok")).not.toBe("expected");
    expect(sentSms).toHaveLength(before);
    // START turns them back on for texts (they were verified before).
    expect(await reply("START")).toBe("start");
    const g = await makeFinding(H.householdId, dup());
    await deliverNewFindings(H.householdId, [g.id], NOON);
    expect(sentSms.filter((m) => m.body.includes("Possible double charge")).length).toBe(1);
  });
});
