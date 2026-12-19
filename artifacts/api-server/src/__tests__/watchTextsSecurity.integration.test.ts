import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import express from "express";
import pino from "pino";
import { Writable } from "node:stream";
import { and, eq, inArray } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";
import {
  db,
  householdMembersTable,
  recapDeliveriesTable,
  recapSettingsTable,
  recapVerificationsTable,
  smsInboundTable,
  watchTextQueueTable,
} from "@workspace/db";
import { pinEnv } from "./_helpers/aiEnv";
import { dropFindings, dropWatchHouseholds, makeFinding, makeWatchHousehold, verifyMember, type WatchHousehold } from "./_helpers/watchTextsFixtures";

// (Watch, security review) Logs carry no bound values; an inbound message acts once; a reply acts only for a live,
// unambiguous member; consent is versioned; verification and test texts are limited in the database and by the owner
// gate; free text is refused or cleaned; retention. Made-up data, fictional phone numbers only.

pinEnv({ SMS_PROVIDER: "fake", SMS_DAILY_SEND_CAP: "10000", SMS_WEBHOOK_BASE_URL: undefined, NODE_ENV: "test", OWNER_EMAIL: undefined });
const ownerEmailAtStart = process.env.OWNER_EMAIL;

let current: { userId: string; householdId: string; ownerId: string };
let ownerClerkId: string | null = null;
let smsMode: "preview" | "live" = "preview";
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
  resolveOwnerUserId: async () => ownerClerkId,
}));
vi.mock("../lib/sms", async (orig) => {
  const real = await orig<typeof import("../lib/sms")>();
  return { ...real, getSmsConfig: () => ({ ...real.getSmsConfig(), mode: smsMode }) };
});

import watchTextsRouter from "../routes/watchTexts";
import { logger, scrubbedErr } from "../lib/logger";
import { processInbound } from "../lib/sms/inbound";
import { sendSms, SETUP_TEXTS_PER_DAY } from "../lib/sms/send";
import { pruneTextRecords } from "../lib/sms/retention";
import { phoneRef } from "../lib/sms/phone";
import { isTextable } from "../lib/watch/settings";
import { deliverNewFindings } from "../lib/watch/deliver";
import { HELP_REPLY, CONSENT_TEXT_VERSION } from "../recap/messages";
import { sentSms, _resetFakeSmsForTests } from "../lib/sms/fake";
import { _resetSmsProviderForTests } from "../lib/sms";

let server: Server;
let base = "";
let H1: WatchHousehold;
let H2: WatchHousehold;
const PHONE_A = "+15555550141";
const PHONE_B = "+15555550142";
const NOON = new Date("2026-12-18T18:00:00Z");

const asOwner = (h: WatchHousehold) => ({ userId: h.owner, householdId: h.householdId, ownerId: h.owner });
const asSpouse = (h: WatchHousehold) => ({ userId: h.spouse, householdId: h.householdId, ownerId: h.owner });

async function call(as: typeof current, method: string, route: string, body?: unknown) {
  current = as;
  const res = await fetch(`${base}${route}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json: any = null;
  let text = "";
  try {
    text = await res.text();
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

beforeAll(async () => {
  H1 = await makeWatchHousehold("sec1");
  H2 = await makeWatchHousehold("sec2");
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
  ownerClerkId = null;
  smsMode = "preview";
  delete process.env.OWNER_EMAIL;
  for (const h of [H1, H2]) {
    await db.delete(recapVerificationsTable).where(eq(recapVerificationsTable.householdId, h.householdId));
    await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, h.householdId));
    await db.delete(recapSettingsTable).where(eq(recapSettingsTable.householdId, h.householdId));
    await dropFindings(h.householdId);
  }
  await db.delete(smsInboundTable).where(inArray(smsInboundTable.fromE164, [PHONE_A, PHONE_B]));
  await db.delete(householdMembersTable).where(eq(householdMembersTable.userId, "ghost-member"));
});
afterEach(() => {
  vi.restoreAllMocks();
  // Put OWNER_EMAIL back to what it was when this file started, not to "unset": a test here sets it, none may leak it.
  if (ownerEmailAtStart === undefined) delete process.env.OWNER_EMAIL;
  else process.env.OWNER_EMAIL = ownerEmailAtStart;
});

const send = (body: string, from = PHONE_A, id = `SM${Math.random().toString(16).slice(2)}`) =>
  processInbound({ providerMessageId: id, fromE164: from, body });
const volumeOf = (u: string) => db.select().from(recapSettingsTable).where(eq(recapSettingsTable.userId, u)).then((r) => r[0]!.volume);

// ── 1. logs ─────────────────────────────────────────────────────────────────────────────────────────

describe("logs carry no bound values", () => {
  const SECRETS = ["+15555550177", "SECRET greeting words", "SECRET question words"];

  it("the API logger has the one err serializer", () => {
    const syms = (pino as any).symbols;
    expect((logger as any)[syms.serializersSym].err).toBe(scrubbedErr);
  });

  it("a real failing query (check constraint) logs no bound value, down the cause chain", async () => {
    let caught: unknown;
    try {
      await db.insert(recapSettingsTable).values({
        householdId: H1.householdId,
        userId: H1.owner,
        phoneE164: SECRETS[0]!,
        greeting: `${"g".repeat(81)} ${SECRETS[1]}`,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DrizzleQueryError);
    // The raw error DOES carry them: that is the leak the serializer closes.
    expect(String((caught as Error).message)).toContain("params:");
    const lines: string[] = [];
    const sink = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
    const capture = pino({ serializers: { err: scrubbedErr } }, sink);
    capture.error({ err: caught }, "a query failed");
    const out = lines.join("");
    for (const s of SECRETS) expect(out).not.toContain(s);
    expect(out).not.toContain("params");
    expect(out).toContain("Failed query");
  });

  it("a route that throws logs through it and answers plainly: no stack, no default handler", async () => {
    const boom = new DrizzleQueryError("select 1", [SECRETS[0]!, SECRETS[1]!], Object.assign(new Error("duplicate key value violates unique constraint"), { detail: `Key (x)=(${SECRETS[2]}) already exists.` }));
    const logged: unknown[] = [];
    vi.spyOn(logger, "error").mockImplementation(((o: unknown) => void logged.push(o)) as never);
    const spy = vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw boom;
    });
    const r = await call(asOwner(H1), "GET", "/watch/texts");
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(r.json).toEqual({ error: "Something went wrong. Try again in a minute.", code: "server_error" });
    expect(r.text).not.toMatch(/at .*\.ts|stack|params/);
    expect(logged).toHaveLength(1);
    const printed = JSON.stringify(scrubbedErr((logged[0] as { err: unknown }).err));
    for (const s of SECRETS) expect(printed).not.toContain(s);
  });

  it("scrubbedErr cuts the message and the stack at params and drops params, detail and where", () => {
    const e: any = new DrizzleQueryError("insert into t (a) values ($1)", ["+15555550177"], Object.assign(new Error("boom"), { detail: "Failing row contains (+15555550177)", where: "x" }));
    const out: any = scrubbedErr(e);
    expect(JSON.stringify(out)).not.toContain("+15555550177");
    expect(out.message).toBe("Failed query: insert into t (a) values ($1)");
    expect(out.cause).toBeTruthy();
    expect(out.cause.detail).toBeUndefined();
    expect(String(out.stack)).toContain("Failed query");
  });
});

// ── 2. replay ───────────────────────────────────────────────────────────────────────────────────────

describe("an inbound message acts once", () => {
  it("the same provider message id twice: LESS acts once and answers once", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A);
    expect(await send("LESS", PHONE_A, "SMreplay1")).toBe("volume");
    await db.update(recapSettingsTable).set({ volume: "all" }).where(eq(recapSettingsTable.userId, H1.owner));
    expect(await send("LESS", PHONE_A, "SMreplay1")).toBe("duplicate");
    expect(await volumeOf(H1.owner)).toBe("all"); // the replay did not act
    expect(sentSms).toHaveLength(1);
    const rows = await db.select().from(smsInboundTable).where(eq(smsInboundTable.providerMessageId, "SMreplay1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.action).toBe("volume");
  });

  it("OK and STOP replayed are not answered or applied again", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A);
    const f = await makeFinding(H1.householdId, { kind: "duplicate_charge", severity: "high", payload: { amount: 42, dates: ["2026-12-17", "2026-12-17"] } });
    await deliverNewFindings(H1.householdId, [f.id], NOON);
    expect(await send("ok", PHONE_A, "SMreplay2")).toBe("expected");
    expect(await send("ok", PHONE_A, "SMreplay2")).toBe("duplicate");
    expect(await send("STOP", PHONE_A, "SMreplay3")).toBe("stop");
    expect(await send("STOP", PHONE_A, "SMreplay3")).toBe("duplicate");
    // alert + expected reply + stop reply, and nothing for the replays
    expect(sentSms).toHaveLength(3);
  });
});

// ── 3. who a reply acts for ─────────────────────────────────────────────────────────────────────────

describe("who a reply acts for", () => {
  it("a verified row whose person is no longer a member is not a sender", async () => {
    await db.insert(recapSettingsTable).values({
      householdId: H1.householdId,
      userId: "ghost-member",
      phoneE164: PHONE_A,
      verifiedAt: new Date(),
      consentTextVersion: CONSENT_TEXT_VERSION,
    });
    expect(await send("LESS")).toBe("unknown_sender");
    expect(sentSms).toHaveLength(0);
    await db.delete(recapSettingsTable).where(eq(recapSettingsTable.userId, "ghost-member"));
  });

  it("OK, LESS and MORE are refused (no action, no reply) when two live members share the number; STOP applies to both", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A);
    await verifyMember(H2.householdId, H2.owner, PHONE_A);
    for (const word of ["LESS", "MORE", "ok"]) expect(await send(word)).toBe("ambiguous");
    expect(sentSms).toHaveLength(0);
    expect(await volumeOf(H1.owner)).toBe("all");
    expect(await volumeOf(H2.owner)).toBe("all");
    expect(await send("STOP")).toBe("stop");
    const rows = await db.select().from(recapSettingsTable).where(inArray(recapSettingsTable.userId, [H1.owner, H2.owner]));
    expect(rows.every((r) => r.optedOutAt !== null)).toBe(true);
  });

  it("the newest verification wins: confirming a number un-verifies the older row for it", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A);
    const start = await call(asOwner(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    expect(start.status).toBe(200);
    expect((await call(asOwner(H2), "POST", "/watch/texts/verify/confirm", { code: start.json.devCode })).status).toBe(200);
    const [older] = await db.select().from(recapSettingsTable).where(eq(recapSettingsTable.userId, H1.owner));
    expect(older!.verifiedAt).toBeNull();
    expect(older!.phoneE164).toBeNull();
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.verified).toBe(false);
    expect(await send("LESS")).toBe("volume");
    expect(await volumeOf(H2.owner)).toBe("morning");
  });

  it("starting a verification does not reveal whether the number is in use", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A);
    const used = await call(asOwner(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    const free = await call(asSpouse(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_B });
    expect(used.status).toBe(200);
    expect({ ...used.json, expiresAt: 0, devCode: 0, phoneLast4: 0 }).toEqual({ ...free.json, expiresAt: 0, devCode: 0, phoneLast4: 0 });
  });
});

// ── 4. consent ──────────────────────────────────────────────────────────────────────────────────────

describe("consent is versioned", () => {
  it("a number confirmed under an older consent text is not textable", async () => {
    const base = { phoneE164: PHONE_A, verifiedAt: new Date(), optedOutAt: null };
    expect(isTextable({ ...base, consentTextVersion: CONSENT_TEXT_VERSION })).toBe(true);
    expect(isTextable({ ...base, consentTextVersion: "2026-11-v0" })).toBe(false);
    expect(isTextable({ ...base, consentTextVersion: null })).toBe(false);
  });

  it("an older-version member gets no alert text", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A, { consentTextVersion: "2026-11-v0" });
    const f = await makeFinding(H1.householdId, { kind: "duplicate_charge", severity: "high", payload: { amount: 42, dates: ["2026-12-17", "2026-12-17"] } });
    await deliverNewFindings(H1.householdId, [f.id], NOON);
    expect(sentSms).toHaveLength(0);
  });

  it("migration 0258 turns the switches off for an older version, once, and leaves current ones alone", async () => {
    const sqlText = readFileSync(path.join(__dirname, "../../../../lib/db/migrations/0258_watch_texts.sql"), "utf8");
    expect(sqlText).toContain(`'${CONSENT_TEXT_VERSION}'`);
    const stmt = sqlText.slice(sqlText.indexOf("UPDATE recap_settings"));
    await verifyMember(H1.householdId, H1.owner, PHONE_A, { consentTextVersion: "2026-11-v0", alertsOn: true, morningOn: true });
    await verifyMember(H1.householdId, H1.spouse, PHONE_B, { alertsOn: true, morningOn: true });
    const { pool } = await import("@workspace/db");
    const ids = [H1.owner, H1.spouse];
    await pool.query(stmt);
    await pool.query(stmt);
    const rows = await db.select().from(recapSettingsTable).where(inArray(recapSettingsTable.userId, ids));
    const by = new Map(rows.map((r) => [r.userId, r]));
    expect([by.get(H1.owner)!.alertsOn, by.get(H1.owner)!.morningOn]).toEqual([false, false]);
    expect([by.get(H1.spouse)!.alertsOn, by.get(H1.spouse)!.morningOn]).toEqual([true, true]);
  });
});

// ── 5. limits ───────────────────────────────────────────────────────────────────────────────────────

describe("verification limits and the owner gate", () => {
  it("3 starts a day per number, counted in the database: the 4th (even from another household) is refused", async () => {
    for (let i = 0; i < 3; i++) {
      const as = i === 2 ? asOwner(H2) : asOwner(H1);
      // each start is a different member's, so the hourly per-member cap is not what stops it
      expect((await call(i === 1 ? asSpouse(H1) : as, "POST", "/watch/texts/verify/start", { phone: PHONE_A })).status).toBe(200);
    }
    const fourth = await call(asSpouse(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    expect(fourth.status).toBe(429);
    expect(fourth.json.code).toBe("too_many_starts");
    expect(sentSms).toHaveLength(3);
    // a different number is fine
    expect((await call(asSpouse(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_B })).status).toBe(200);
  });

  it("10 starts a day per household", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      id: crypto.randomUUID(),
      householdId: H1.householdId,
      userId: `someone-${i}`,
      phoneE164: `+155555502${String(i).padStart(2, "0")}`,
      codeHash: "00",
      expiresAt: new Date(Date.now() + 1000),
    }));
    await db.insert(recapVerificationsTable).values(rows);
    const r = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_B });
    expect(r.status).toBe(429);
    expect((await call(asOwner(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_B })).status).toBe(200);
  });

  it("verification and test texts together use at most 20 of the daily cap; alerts keep the rest", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A);
    expect(SETUP_TEXTS_PER_DAY).toBe(20);
    const now = new Date();
    await db.insert(recapDeliveriesTable).values(
      Array.from({ length: SETUP_TEXTS_PER_DAY }, (_, i) => ({
        householdId: H1.householdId, userId: H1.owner, kind: i % 2 ? "test" : "verification", toE164: PHONE_A, provider: "fake", status: "sent", idempotencyKey: `fill:${i}:${now.getTime()}`,
      })),
    );
    const v = await sendSms({ householdId: H1.householdId, userId: H1.owner, kind: "verification", to: PHONE_A, body: "H2 code 111111", idempotencyKey: "v-over" });
    const t = await sendSms({ householdId: H1.householdId, userId: H1.owner, kind: "test", to: PHONE_A, body: "test", idempotencyKey: "t-over" });
    expect([v.outcome, t.outcome]).toEqual(["capped", "capped"]);
    const a = await sendSms({ householdId: H1.householdId, userId: H1.owner, kind: "alert", to: PHONE_A, body: "alert", idempotencyKey: "a-ok" });
    expect(a.outcome).toBe("sent");
    expect((await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A })).status).toBe(502);
  });

  it("with OWNER_EMAIL configured only the owner's household may start a verification or send any text", async () => {
    process.env.OWNER_EMAIL = "owner@example.com";
    ownerClerkId = H1.owner;
    const ok = await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A });
    expect(ok.status).toBe(200);
    const denied = await call(asOwner(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_B });
    expect(denied.status).toBe(403);
    expect(denied.json.error).toBe("Texts are not available for this household.");
    await verifyMember(H2.householdId, H2.owner, PHONE_B);
    const test = await call(asOwner(H2), "POST", "/watch/texts/test");
    expect(test.status).toBe(403);
    expect(test.json.error).toBe("Texts are not available for this household.");
    const blocked = await sendSms({ householdId: H2.householdId, userId: H2.owner, kind: "alert", to: PHONE_B, body: "x", idempotencyKey: "gate-1" });
    expect(blocked.outcome).toBe("blocked");
    const f = await makeFinding(H2.householdId, { kind: "duplicate_charge", severity: "high", payload: { amount: 42, dates: ["2026-12-17", "2026-12-17"] } });
    await deliverNewFindings(H2.householdId, [f.id], NOON);
    expect(sentSms.filter((m) => m.to === PHONE_B)).toHaveLength(0);
    // a compliance reply to a stopped number still goes
    const reply = await sendSms({ householdId: H2.householdId, userId: H2.owner, kind: "reply", to: PHONE_B, body: "stopped", idempotencyKey: "gate-2" });
    expect(reply.outcome).toBe("sent");
  });

  it("with OWNER_EMAIL configured but the owner not resolvable, no household may send", async () => {
    process.env.OWNER_EMAIL = "owner@example.com";
    ownerClerkId = null;
    expect((await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A })).status).toBe(403);
  });

  it("without OWNER_EMAIL nothing changes", async () => {
    expect((await call(asOwner(H2), "POST", "/watch/texts/verify/start", { phone: PHONE_B })).status).toBe(200);
  });
});

// ── 6. free text ────────────────────────────────────────────────────────────────────────────────────

describe("greeting and sender name", () => {
  it("are refused with 400 when they hold a link, an email or a phone-like token", async () => {
    for (const bad of ["see https://x.example", "me@example.com", "call 555-555-0100", "www.example.com"]) {
      expect((await call(asOwner(H1), "PUT", "/watch/texts", { greeting: bad })).status, bad).toBe(400);
      expect((await call(asOwner(H1), "PUT", "/watch/texts", { senderName: bad })).status, bad).toBe(400);
      expect((await call(asOwner(H1), "PUT", `/watch/texts/members/${H1.spouse}`, { greeting: bad })).status, bad).toBe(400);
    }
    expect((await call(asOwner(H1), "GET", "/watch/texts")).json.greeting).toBeNull();
  });

  it("keep letters and emoji, lose control and bidi characters when saved", async () => {
    const r = await call(asOwner(H1), "PUT", "/watch/texts", { greeting: "Morning, team \u{1F4AA}\u202E\u200B\u0007", senderName: "Al\u2066ex" });
    expect(r.status).toBe(200);
    expect(r.json.greeting).toBe("Morning, team \u{1F4AA}");
    expect(r.json.senderName).toBe("Alex");
  });

  it("a greeting that holds a link anyway (written before this rule) is stripped again at send", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A, { greeting: "Hi https://x.example team" });
    const f = await makeFinding(H1.householdId, { kind: "duplicate_charge", severity: "high", payload: { amount: 42, dates: ["2026-12-17", "2026-12-17"] } });
    await deliverNewFindings(H1.householdId, [f.id], NOON);
    expect(sentSms[0]!.body.split("\n")[0]).toBe("Hi team");
  });
});

// ── 7. smaller things ───────────────────────────────────────────────────────────────────────────────

describe("the smaller fixes", () => {
  it("devCode comes back only outside production AND in preview mode", async () => {
    smsMode = "preview";
    expect((await call(asOwner(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_A })).json.devCode).toMatch(/^\d{6}$/);
    smsMode = "live";
    const live = await call(asSpouse(H1), "POST", "/watch/texts/verify/start", { phone: PHONE_B });
    expect(live.status).toBe(200);
    expect(live.json).not.toHaveProperty("devCode");
    smsMode = "preview";
    process.env.NODE_ENV = "production";
    try {
      const prod = await call(asOwner(H2), "POST", "/watch/texts/verify/start", { phone: "+15555550143" });
      expect(prod.status).toBe(200);
      expect(prod.json).not.toHaveProperty("devCode");
    } finally {
      process.env.NODE_ENV = "test";
    }
  });

  it("the HELP reply is 160 characters or fewer and still names STOP, LESS, MORE and OK", () => {
    expect(HELP_REPLY.length).toBeLessThanOrEqual(160);
    for (const w of ["STOP", "LESS", "MORE", "OK"]) expect(HELP_REPLY).toContain(w);
  });

  it("phoneRef is the salted ref: stable, short, and different under another salt", () => {
    const keep = process.env.AI_REF_SALT;
    try {
      process.env.AI_REF_SALT = "salt-one";
      const a = phoneRef(PHONE_A);
      expect(a).toMatch(/^phone:[0-9a-f]{10}$/);
      expect(phoneRef(PHONE_A)).toBe(a);
      expect(a).not.toContain("5550141");
      process.env.AI_REF_SALT = "salt-two";
      expect(phoneRef(PHONE_A)).not.toBe(a);
    } finally {
      if (keep === undefined) delete process.env.AI_REF_SALT;
      else process.env.AI_REF_SALT = keep;
    }
  });

  it("the mark-sent update includes the step: a held row of another step stays held", async () => {
    await verifyMember(H1.householdId, H1.owner, PHONE_A);
    const f = await makeFinding(H1.householdId, { kind: "duplicate_charge", severity: "high", payload: { amount: 42, dates: ["2026-12-17", "2026-12-17"], step: 1 } });
    await db.insert(watchTextQueueTable).values({ householdId: H1.householdId, findingId: f.id, userId: H1.owner, step: 0, status: "held" });
    await deliverNewFindings(H1.householdId, [f.id], NOON);
    const q = await db.select().from(watchTextQueueTable).where(and(eq(watchTextQueueTable.findingId, f.id)));
    expect(q.map((r) => `${r.step}:${r.status}`).sort()).toEqual(["0:held", "1:sent"]);
  });
});

describe("retention", () => {
  it("clears text bodies and deletes inbound audit rows after 90 days, and nothing newer", async () => {
    const day = 24 * 3600 * 1000;
    const mk = (n: number, age: number) => ({
      householdId: H1.householdId, userId: H1.owner, kind: "alert", toE164: PHONE_A, provider: "fake", status: "sent", body: `body ${n}`,
      idempotencyKey: `ret:${n}:${Date.now()}`, createdAt: new Date(Date.now() - age * day),
    });
    await db.insert(recapDeliveriesTable).values([mk(1, 91), mk(2, 89)]);
    await db.insert(smsInboundTable).values([
      { providerMessageId: "SMold", fromE164: PHONE_A, bodyHash: "h", action: "unhandled", createdAt: new Date(Date.now() - 91 * day) },
      { providerMessageId: "SMnew", fromE164: PHONE_A, bodyHash: "h", action: "unhandled", createdAt: new Date(Date.now() - 89 * day) },
    ]);
    const out = await pruneTextRecords();
    expect(out.bodiesCleared).toBeGreaterThanOrEqual(1);
    expect(out.inboundDeleted).toBeGreaterThanOrEqual(1);
    const rows = await db.select().from(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, H1.householdId));
    expect(rows.find((r) => r.idempotencyKey.startsWith("ret:1:"))!.body).toBeNull();
    expect(rows.find((r) => r.idempotencyKey.startsWith("ret:2:"))!.body).toBe("body 2");
    const inbound = await db.select().from(smsInboundTable).where(inArray(smsInboundTable.providerMessageId, ["SMold", "SMnew"]));
    expect(inbound.map((r) => r.providerMessageId)).toEqual(["SMnew"]);
    await db.delete(smsInboundTable).where(eq(smsInboundTable.providerMessageId, "SMnew"));
  });
});
