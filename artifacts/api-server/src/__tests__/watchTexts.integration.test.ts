import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";
import { db, recapDeliveriesTable, recapSettingsTable, recapVerificationsTable, recapsTable } from "@workspace/db";
import { pinEnv } from "./_helpers/aiEnv";
import { dropWatchHouseholds, makeWatchHousehold, verifyMember, type WatchHousehold } from "./_helpers/watchTextsFixtures";

// (Watch W2) /watch/texts*: my settings, the phone verification (code, expiry, wrong-try cap, start cap, a changed
// number un-verifies, no code in a production response), the test text, the owner's greetings, household scoping.

pinEnv({ SMS_PROVIDER: "fake", SMS_DAILY_SEND_CAP: "10000", SMS_WEBHOOK_BASE_URL: undefined, NODE_ENV: "test" });

let current: { userId: string; householdId: string; ownerId: string };
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = current.userId;
    req.actualUserId = current.userId;
    req.householdId = current.householdId;
    req.householdOwnerId = current.ownerId;
    next();
  },
}));

import watchTextsRouter from "../routes/watchTexts";
import { sentSms, _resetFakeSmsForTests } from "../lib/sms/fake";
import { _resetSmsProviderForTests } from "../lib/sms";

let server: Server;
let base = "";
let H1: WatchHousehold;
let H2: WatchHousehold;
const PHONE_A = "+15555550101";
const PHONE_B = "+15555550102";

const asOwner = (h: WatchHousehold) => ({ userId: h.owner, householdId: h.householdId, ownerId: h.owner });
const asSpouse = (h: WatchHousehold) => ({ userId: h.spouse, householdId: h.householdId, ownerId: h.owner });

async function call(as: typeof current, method: string, path: string, body?: unknown) {
  current = as;
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

beforeAll(async () => {
  H1 = await makeWatchHousehold();
  H2 = await makeWatchHousehold("w2b");
  const app = express();
  app.use(express.json());
  app.use(watchTextsRouter);
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await dropWatchHouseholds([H1, H2]);
});
beforeEach(async () => {
  _resetFakeSmsForTests();
  _resetSmsProviderForTests();
  for (const h of [H1, H2]) {
    for (const u of [h.owner, h.spouse]) {
      await db.delete(recapVerificationsTable).where(eq(recapVerificationsTable.userId, u));
      await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.userId, u));
      await db.delete(recapSettingsTable).where(eq(recapSettingsTable.userId, u));
    }
  }
});

const codeFromLastText = () => /\b(\d{6})\b/.exec(sentSms.at(-1)!.body)![1]!;

async function verify(as: typeof current, phone: string) {
  const start = await call(as, "POST", "/watch/texts/verify/start", { phone });
  expect(start.status).toBe(200);
  const done = await call(as, "POST", "/watch/texts/verify/confirm", { code: codeFromLastText() });
  expect(done.status).toBe(200);
  return done.json;
}

describe("my settings", () => {
  it("reads defaults (alerts on, morning on, 22:00 to 07:00, 07:00), the mode, and never the full number", async () => {
    const r = await call(asOwner(H1), "GET", "/watch/texts");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      phoneLast4: null,
      verified: false,
      stopped: false,
      alertsOn: true,
      morningOn: true,
      quietStart: "22:00",
      quietEnd: "07:00",
      morningAt: "07:00",
      greeting: null,
      senderName: null,
      tone: "blunt",
      volume: "all",
      mode: "preview",
      isOwner: true,
      deliveries: [],
    });
    expect(typeof r.json.consentText).toBe("string");
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json.isOwner).toBe(false);
  });

  it("saves toggles, hours, greeting and sender name; validates them", async () => {
    const put = await call(asOwner(H1), "PUT", "/watch/texts", {
      alertsOn: false,
      morningOn: false,
      quietStart: "21:30",
      quietEnd: "06:15",
      morningAt: "08:00",
      greeting: "  Morning, Sam.  ",
      senderName: "Alex",
    });
    expect(put.status).toBe(200);
    expect(put.json).toMatchObject({
      alertsOn: false,
      morningOn: false,
      quietStart: "21:30",
      quietEnd: "06:15",
      morningAt: "08:00",
      greeting: "Morning, Sam.",
      senderName: "Alex",
    });
    expect((await call(asOwner(H1), "PUT", "/watch/texts", { quietStart: "25:00" })).status).toBe(400);
    expect((await call(asOwner(H1), "PUT", "/watch/texts", { morningAt: "7am" })).status).toBe(400);
    expect((await call(asOwner(H1), "PUT", "/watch/texts", { greeting: "x".repeat(81) })).status).toBe(400);
    expect((await call(asOwner(H1), "PUT", "/watch/texts", { senderName: "y".repeat(41) })).status).toBe(400);
    const cleared = await call(asOwner(H1), "PUT", "/watch/texts", { greeting: "   ", senderName: null });
    expect(cleared.json).toMatchObject({ greeting: null, senderName: null });
    // The 80 and 40 character limits are accepted.
    expect((await call(asOwner(H1), "PUT", "/watch/texts", { greeting: "g".repeat(80), senderName: "s".repeat(40) })).status).toBe(200);
  });

  it("the owner changes their own tone; an unknown tone is refused", async () => {
    expect((await call(asOwner(H1), "PUT", "/watch/texts", { tone: "snarky" })).json.tone).toBe("snarky");
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.tone).toBe("snarky");
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json.tone).toBe("blunt");
    for (const tone of ["mean", "", 3]) expect((await call(asOwner(H1), "PUT", "/watch/texts", { tone })).status).toBe(400);
    expect((await call(asOwner(H1), "PUT", "/watch/texts", { tone: "plain" })).json.tone).toBe("plain");
    await call(asOwner(H1), "PUT", "/watch/texts", { tone: "blunt" });
  });

  it("a member cannot set a greeting, a sender name or a tone (403); their own switches and hours still save", async () => {
    for (const body of [{ greeting: "Hi." }, { senderName: "Sam" }, { tone: "snarky" }, { alertsOn: true, greeting: "Hi." }]) {
      const r = await call(asSpouse(H1), "PUT", "/watch/texts", body);
      expect(r.status).toBe(403);
      expect(r.json).toMatchObject({ code: "owner_only" });
    }
    const before = (await call(asSpouse(H1), "GET", "/watch/texts")).json;
    const after = before;
    expect(after).toMatchObject({ greeting: null, senderName: null, tone: "blunt" });
    const ok = await call(asSpouse(H1), "PUT", "/watch/texts", { alertsOn: true, morningOn: true, quietStart: "21:00", quietEnd: "06:30", morningAt: "07:30", volume: "morning" });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ alertsOn: true, morningOn: true, quietStart: "21:00", quietEnd: "06:30", morningAt: "07:30", volume: "morning" });
    await call(asSpouse(H1), "PUT", "/watch/texts", { alertsOn: before.alertsOn, morningOn: before.morningOn, quietStart: before.quietStart, quietEnd: before.quietEnd, morningAt: before.morningAt, volume: before.volume });
  });


  it("household scoping: one member's change never shows on another member or household", async () => {
    await call(asOwner(H1), "PUT", "/watch/texts", { greeting: "Hello from H1" });
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json.greeting).toBeNull();
    expect((await call(asOwner(H2), "GET", "/watch/texts")).json.greeting).toBeNull();
  });
});

describe("phone verification", () => {
  it("start sends a 6-digit code with the consent wording; confirm verifies; the response shows only the last four", async () => {
    const start = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: "(555) 555-0101" });
    expect(start.status).toBe(200);
    expect(start.json).toMatchObject({ sent: true, mode: "preview", phoneLast4: "0101" });
    expect(start.json.devCode).toMatch(/^\d{6}$/);
    expect(sentSms).toHaveLength(1);
    expect(sentSms[0]!.to).toBe(PHONE_A);
    expect(sentSms[0]!.body).toContain("Reply STOP to opt out");
    expect(sentSms[0]!.body).toContain("Msg&data rates may apply");
    expect(codeFromLastText()).toBe(start.json.devCode);
    // Stored as a hash only.
    const [v] = await db.select().from(recapVerificationsTable).where(eq(recapVerificationsTable.userId, H1.owner));
    expect(v!.codeHash).not.toContain(start.json.devCode);

    const done = await call(asOwner(H1), "POST", "/watch/texts/verify/confirm", { code: start.json.devCode });
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ verified: true, phoneLast4: "0101", stopped: false });
    expect(JSON.stringify(done.json)).not.toContain(PHONE_A);
    // The verification text's code is not kept in the delivery list.
    const list = (await call(asOwner(H1), "GET", "/watch/texts")).json.deliveries;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "verification", body: null });
  });

  it("refuses a number that is not a US mobile number", async () => {
    for (const phone of ["12345", "+442079460123", "(055) 555-0101", ""]) {
      expect((await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone })).status).toBe(400);
    }
    expect(sentSms).toHaveLength(0);
  });

  it("a wrong code counts a try; 5 wrong tries lock the code even for the right one", async () => {
    const start = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    const right = start.json.devCode as string;
    const wrong = right === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const r = await call(asOwner(H1), "POST", "/watch/texts/verify/confirm", { code: wrong });
      expect(r.status).toBe(400);
      expect(r.json.code).toBe("wrong_code");
    }
    const locked = await call(asOwner(H1), "POST", "/watch/texts/verify/confirm", { code: right });
    expect(locked.status).toBe(429);
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.verified).toBe(false);
  });

  it("a code expires after 10 minutes", async () => {
    const start = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    await db
      .update(recapVerificationsTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(recapVerificationsTable.userId, H1.owner));
    const r = await call(asOwner(H1), "POST", "/watch/texts/verify/confirm", { code: start.json.devCode });
    expect(r.status).toBe(400);
    expect(r.json.code).toBe("expired");
  });

  it("the ttl is 10 minutes and only the newest code is live", async () => {
    const first = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    const second = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    const ttl = new Date(second.json.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(9 * 60_000);
    expect(ttl).toBeLessThanOrEqual(10 * 60_000);
    if (first.json.devCode !== second.json.devCode) {
      const old = await call(asOwner(H1), "POST", "/watch/texts/verify/confirm", { code: first.json.devCode });
      expect(old.status).toBe(400);
    }
  });

  it("allows 5 starts an hour; the 6th is refused", async () => {
    const numbers = ["+15555550131", "+15555550132", "+15555550133", "+15555550134", "+15555550135", "+15555550136"];
    for (let i = 0; i < 5; i++) {
      expect((await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: numbers[i] })).status).toBe(200);
    }
    const sixth = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: numbers[5] });
    expect(sixth.status).toBe(429);
    expect(sentSms).toHaveLength(5);
    // Another member is not held back.
    expect((await call(asSpouse(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_B })).status).toBe(200);
  });

  it("a changed number un-verifies at once and must be verified again; the same number stays verified", async () => {
    await verify(asOwner(H1), PHONE_A);
    expect((await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A })).status).toBe(200);
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.verified).toBe(true);

    const change = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_B });
    expect(change.status).toBe(200);
    const mid = await call(asOwner(H1), "GET", "/watch/texts");
    expect(mid.json).toMatchObject({ verified: false, phoneLast4: null });
    const done = await call(asOwner(H1), "POST", "/watch/texts/verify/confirm", { code: change.json.devCode });
    expect(done.json).toMatchObject({ verified: true, phoneLast4: "0102" });
  });

  it("a confirmed verification lifts an earlier STOP (fresh consent)", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A, { optedOutAt: new Date() });
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.stopped).toBe(true);
    const done = await verify(asOwner(H1), PHONE_A);
    expect(done.stopped).toBe(false);
  });

  it("never puts the code in a production response", async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const start = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
      expect(start.status).toBe(200);
      expect(start.json.devCode).toBeUndefined();
      expect(JSON.stringify(start.json)).not.toMatch(/\d{6}/);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it("in preview mode the start response says so", async () => {
    // fake and console are both previews; only a fully configured Twilio is live.
    const start = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    expect(start.json.mode).toBe("preview");
  });
});

describe("the test text", () => {
  it("is refused until verified, then sends one to my number, at most 3 a day", async () => {
    expect((await call(asOwner(H1), "POST", "/watch/texts/test")).status).toBe(400);
    await verify(asOwner(H1), PHONE_A);
    _resetFakeSmsForTests();
    for (let i = 0; i < 3; i++) {
      const r = await call(asOwner(H1), "POST", "/watch/texts/test");
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ mode: "preview", status: "previewed" });
    }
    expect((await call(asOwner(H1), "POST", "/watch/texts/test")).status).toBe(429);
    expect(sentSms).toHaveLength(3);
    expect(sentSms.every((s) => s.to === PHONE_A)).toBe(true);
    const list = (await call(asOwner(H1), "GET", "/watch/texts")).json.deliveries;
    expect(list.filter((d: any) => d.kind === "test")).toHaveLength(3);
    expect(list.find((d: any) => d.kind === "test").body).toContain("H2 test");
    expect(list.find((d: any) => d.kind === "test").status).toBe("previewed");
  });

  it("is refused after a STOP", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A, { optedOutAt: new Date() });
    const r = await call(asOwner(H1), "POST", "/watch/texts/test");
    expect(r.status).toBe(400);
    expect(r.json.code).toBe("opted_out");
  });
});

describe("the owner writes how the bot greets each member", () => {
  it("lists each member, and lets the owner set the greeting and name for the other member only", async () => {
    await verifyMember(H1.householdId, H1.spouse, PHONE_B, { alertsOn: false });
    const list = await call(asOwner(H1), "GET", "/watch/texts/members");
    expect(list.status).toBe(200);
    expect(list.json).toHaveLength(2);
    const sam = list.json.find((m: any) => m.userId === H1.spouse);
    expect(sam).toMatchObject({ firstName: "Sam", isYou: false, verified: true, alertsOn: false, greeting: null });
    expect(list.json.find((m: any) => m.userId === H1.owner)).toMatchObject({ firstName: "Alex", isYou: true });
    expect(JSON.stringify(list.json)).not.toContain("5555550");

    const put = await call(asOwner(H1), "PUT", `/watch/texts/members/${H1.spouse}`, { greeting: "Morning, baby.", senderName: "Alex" });
    expect(put.status).toBe(200);
    expect(put.json).toMatchObject({ greeting: "Morning, baby.", senderName: "Alex", verified: true, alertsOn: false });
    // It is the spouse's own row that changed; the spouse sees it.
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json).toMatchObject({ greeting: "Morning, baby.", senderName: "Alex" });
    // Their phone and toggles are untouched.
    const [row] = await db.select().from(recapSettingsTable).where(eq(recapSettingsTable.userId, H1.spouse));
    expect(row).toMatchObject({ phoneE164: PHONE_B, alertsOn: false });
  });

  it("volume is the member's own: the owner cannot set or see it on the members routes", async () => {
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json.volume).toBe("all");
    expect((await call(asSpouse(H1), "PUT", "/watch/texts", { volume: "morning" })).json.volume).toBe("morning");
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json.volume).toBe("morning");
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.volume).toBe("all");
    for (const volume of ["few", "", 1]) expect((await call(asSpouse(H1), "PUT", "/watch/texts", { volume })).status).toBe(400);
    expect((await call(asOwner(H1), "PUT", `/watch/texts/members/${H1.spouse}`, { volume: "all" })).status).toBe(400);
    for (const m of (await call(asOwner(H1), "GET", "/watch/texts/members")).json) expect(m).not.toHaveProperty("volume");
    expect((await call(asOwner(H1), "PUT", `/watch/texts/members/${H1.spouse}`, { tone: "plain" })).json).not.toHaveProperty("volume");
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json.volume).toBe("morning");
    expect((await call(asSpouse(H1), "PUT", `/watch/texts/members/${H1.owner}`, { volume: "morning" })).status).toBe(403);
  });

  it("the owner sets another member's tone, a non-owner cannot", async () => {
    const put = await call(asOwner(H1), "PUT", `/watch/texts/members/${H1.spouse}`, { tone: "snarky" });
    expect(put.status).toBe(200);
    expect(put.json.tone).toBe("snarky");
    expect((await call(asOwner(H1), "GET", "/watch/texts/members")).json.find((m: any) => m.userId === H1.spouse).tone).toBe("snarky");
    expect((await call(asSpouse(H1), "GET", "/watch/texts")).json.tone).toBe("snarky");
    expect((await call(asOwner(H1), "PUT", `/watch/texts/members/${H1.spouse}`, { tone: "mean" })).status).toBe(400);
    expect((await call(asSpouse(H1), "PUT", `/watch/texts/members/${H1.owner}`, { tone: "snarky" })).status).toBe(403);
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.tone).toBe("blunt");
    expect((await call(asOwner(H1), "PUT", `/watch/texts/members/${H2.owner}`, { tone: "plain" })).status).toBe(404);
  });

  it("never takes a phone or a toggle for another member", async () => {
    for (const body of [{ phoneE164: PHONE_A }, { alertsOn: false, greeting: "x" }, { morningOn: false }]) {
      expect((await call(asOwner(H1), "PUT", `/watch/texts/members/${H1.spouse}`, body)).status).toBe(400);
    }
    const [row] = await db.select().from(recapSettingsTable).where(and(eq(recapSettingsTable.userId, H1.spouse)));
    expect(row?.greeting ?? null).toBeNull();
  });

  it("refuses a non-owner on both routes", async () => {
    expect((await call(asSpouse(H1), "GET", "/watch/texts/members")).status).toBe(403);
    expect((await call(asSpouse(H1), "PUT", `/watch/texts/members/${H1.owner}`, { greeting: "hi" })).status).toBe(403);
  });

  it("refuses a user of another household (404) and never changes it", async () => {
    const r = await call(asOwner(H1), "PUT", `/watch/texts/members/${H2.owner}`, { greeting: "hello" });
    expect(r.status).toBe(404);
    const rows = await db.select().from(recapSettingsTable).where(eq(recapSettingsTable.userId, H2.owner));
    expect(rows[0]?.greeting ?? null).toBeNull();
    // And the other household's owner sees only their own members.
    const list = await call(asOwner(H2), "GET", "/watch/texts/members");
    expect(list.json.map((m: any) => m.userId).sort()).toEqual([H2.owner, H2.spouse].sort());
  });
});

describe("the morning read", () => {
  it("is computed on demand when none is stored for today", async () => {
    // Nothing stored: today's read is computed when asked for. It is shown, not sent and not stored.
    const out = (await call(asOwner(H1), "GET", "/watch/morning")).json;
    expect(out.morning).toMatchObject({ status: "drafted" });
    expect(out.morning.text.split("\n").at(-1)).toBe("H2");
    expect(await db.select().from(recapsTable).where(eq(recapsTable.householdId, H1.householdId))).toEqual([]);
  });
});
