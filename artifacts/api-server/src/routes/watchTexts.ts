import { Router, type IRouter, type Request, type Response } from "express";
import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  db,
  householdMembersTable,
  profilesTable,
  recapDeliveriesTable,
  recapSettingsTable,
  recapVerificationsTable,
  recapsTable,
  type RecapSettings,
} from "@workspace/db";
import {
  ConfirmWatchTextVerificationBody,
  ConfirmWatchTextVerificationResponse,
  GetWatchMorningResponse,
  GetWatchTextsResponse,
  ListWatchTextMembersResponse,
  SendWatchTestTextResponse,
  StartWatchTextVerificationBody,
  StartWatchTextVerificationResponse,
  UpdateWatchTextMemberBody,
  UpdateWatchTextMemberParams,
  UpdateWatchTextMemberResponse,
  UpdateWatchTextsBody,
  UpdateWatchTextsResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { getSmsConfig } from "../lib/sms";
import { last4, normalizeUsPhone } from "../lib/sms/phone";
import { sendSms } from "../lib/sms/send";
import { looksLikeContact, smsFreeText } from "../lib/sms/sanitize";
import { TEXTS_UNAVAILABLE, textsAvailable } from "../lib/watch/gate";
import { logger, scrubbedErr } from "../lib/logger";
import { householdTodayISO } from "../lib/householdClock";
import { loadNames } from "../lib/watch/names";
import { morningFacts, morningText } from "../lib/watch/morning";
import { CONSENT_TEXT, CONSENT_TEXT_VERSION, testBody, verificationBody } from "../recap/messages";
import { toTone, toVolume } from "../lib/watch/words";
import { ensureHouseholdTextSettings, ensureTextSettings, isTextable } from "../lib/watch/settings";

// (Watch W2) The member's own text settings, phone verification, test text and the last texts to them, plus the
// owner's greeting for each member and the latest morning read. Scoped by household AND the caller's own user id:
// a member reads and changes only their own row. No route returns a full phone number: only its last four digits.
// The code never appears in a production response, in a log line, or in a stored body.

const router: IRouter = Router();

export const VERIFY_TTL_MS = 10 * 60_000;
export const VERIFY_STARTS_PER_HOUR = 5;
/** Per number and per household, per day, counted in the database (a restart or a second server forgets nothing). */
export const VERIFY_STARTS_PER_NUMBER_PER_DAY = 3;
export const VERIFY_STARTS_PER_HOUSEHOLD_PER_DAY = 10;
export const VERIFY_MAX_ATTEMPTS = 5;
export const TEST_SENDS_PER_DAY = 3;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const locks = new Map<string, Promise<unknown>>();
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  locks.set(key, tail);
  try {
    return await run;
  } finally {
    if (locks.get(key) === tail) locks.delete(key);
  }
}

function fail(res: Response, status: number, error: string, code?: string): void {
  res.status(status).json({ error, ...(code ? { code } : {}) });
}

function who(req: Request): { userId: string; householdId: string; isOwner: boolean } {
  return { userId: req.actualUserId!, householdId: req.householdId!, isOwner: req.householdOwnerId === req.actualUserId };
}

/** Free text from a text box: one line, trimmed; empty means "none". */
function cleanText(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const one = smsFreeText(v);
  return one === "" ? null : one;
}

/** A greeting or sender name with a link, an email or a phone-like number in it is refused, not quietly changed. */
function refuseContact(res: Response, ...values: Array<string | null | undefined>): boolean {
  if (values.some((v) => typeof v === "string" && looksLikeContact(v))) {
    fail(res, 400, "A greeting or name cannot hold a link, an email address or a phone number.", "no_contact_details");
    return true;
  }
  return false;
}

/** What a client may say about a delivery: anything that did not go through the live texting service was previewed. */
export function shownStatus(provider: string, status: string): string {
  return provider !== "twilio" && status !== "failed" ? "previewed" : status;
}

async function view(s: RecapSettings, isOwner: boolean) {
  const rows = await db
    .select()
    .from(recapDeliveriesTable)
    .where(and(eq(recapDeliveriesTable.householdId, s.householdId), eq(recapDeliveriesTable.userId, s.userId)))
    .orderBy(desc(recapDeliveriesTable.createdAt))
    .limit(20);
  return {
    phoneLast4: last4(s.phoneE164),
    verified: s.verifiedAt !== null && s.phoneE164 !== null,
    stopped: s.optedOutAt !== null,
    alertsOn: s.alertsOn,
    morningOn: s.morningOn,
    quietStart: s.quietStart,
    quietEnd: s.quietEnd,
    morningAt: s.morningAt,
    greeting: s.greeting,
    senderName: s.senderName,
    tone: toTone(s.tone),
    volume: toVolume(s.volume),
    mode: getSmsConfig().mode,
    consentText: CONSENT_TEXT,
    isOwner,
    deliveries: rows.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      kind: r.kind,
      status: shownStatus(r.provider, r.status),
      body: r.body,
    })),
  };
}

async function update(s: RecapSettings, set: Partial<typeof recapSettingsTable.$inferInsert>): Promise<RecapSettings> {
  const [row] = await db
    .update(recapSettingsTable)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(recapSettingsTable.id, s.id))
    .returning();
  return row!;
}

function hashCode(verificationId: string, code: string): string {
  return createHash("sha256").update(`${verificationId}:${code}`).digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

router.get("/watch/texts", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId, isOwner } = who(req);
  res.json(GetWatchTextsResponse.parse(await view(await ensureTextSettings(householdId, userId), isOwner)));
});

router.put("/watch/texts", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId, isOwner } = who(req);
  const parsed = UpdateWatchTextsBody.safeParse(req.body ?? {});
  if (!parsed.success) return fail(res, 400, "Those settings are not valid.", "invalid_body");
  const b = parsed.data;
  // The greeting, the sender name and the tone are the household owner's to set (for each member, and for themselves).
  // A member sets only their own number, alerts, morning text, hours and volume.
  if (!isOwner && (b.greeting !== undefined || b.senderName !== undefined || b.tone !== undefined)) {
    return fail(res, 403, "Only the household owner can set the greeting, the name and the tone.", "owner_only");
  }
  if (refuseContact(res, b.greeting, b.senderName)) return;
  const current = await ensureTextSettings(householdId, userId);
  const row = await update(current, {
    ...(b.alertsOn !== undefined ? { alertsOn: b.alertsOn } : {}),
    ...(b.morningOn !== undefined ? { morningOn: b.morningOn } : {}),
    ...(b.quietStart !== undefined ? { quietStart: b.quietStart } : {}),
    ...(b.quietEnd !== undefined ? { quietEnd: b.quietEnd } : {}),
    ...(b.morningAt !== undefined ? { morningAt: b.morningAt } : {}),
    ...(b.greeting !== undefined ? { greeting: cleanText(b.greeting) } : {}),
    ...(b.senderName !== undefined ? { senderName: cleanText(b.senderName) } : {}),
    ...(b.tone !== undefined ? { tone: b.tone } : {}),
    ...(b.volume !== undefined ? { volume: b.volume } : {}),
  });
  res.json(UpdateWatchTextsResponse.parse(await view(row, isOwner)));
});

router.post("/watch/texts/verify/start", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId } = who(req);
  const parsed = StartWatchTextVerificationBody.safeParse(req.body ?? {});
  const phone = parsed.success ? normalizeUsPhone(parsed.data.phone) : null;
  if (!phone) return fail(res, 400, "Enter a US mobile number.", "bad_phone");
  if (!(await textsAvailable(householdId))) return fail(res, 403, TEXTS_UNAVAILABLE, "texts_unavailable");

  await withLock(`verify-start:${userId}`, async () => {
    const settings = await ensureTextSettings(householdId, userId);
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(recapVerificationsTable)
      .where(and(eq(recapVerificationsTable.userId, userId), gte(recapVerificationsTable.createdAt, new Date(Date.now() - HOUR_MS))));
    if (n >= VERIFY_STARTS_PER_HOUR) return fail(res, 429, "Too many codes this hour. Try again later.", "too_many_starts");
    // Per number and per household, from the table (not memory): asking for codes for other people's numbers is capped.
    const dayAgo = new Date(Date.now() - DAY_MS);
    const [{ perNumber }] = await db
      .select({ perNumber: sql<number>`count(*)::int` })
      .from(recapVerificationsTable)
      .where(and(eq(recapVerificationsTable.phoneE164, phone), gte(recapVerificationsTable.createdAt, dayAgo)));
    const [{ perHousehold }] = await db
      .select({ perHousehold: sql<number>`count(*)::int` })
      .from(recapVerificationsTable)
      .where(and(eq(recapVerificationsTable.householdId, householdId), gte(recapVerificationsTable.createdAt, dayAgo)));
    if (perNumber >= VERIFY_STARTS_PER_NUMBER_PER_DAY || perHousehold >= VERIFY_STARTS_PER_HOUSEHOLD_PER_DAY) {
      return fail(res, 429, "Too many codes today. Try again tomorrow.", "too_many_starts");
    }

    const now = new Date();
    // A different number is a different consent: the old one stops being texted the moment a new one is asked for.
    const changed = settings.phoneE164 !== phone;
    await update(settings, {
      consentTextVersion: CONSENT_TEXT_VERSION,
      consentedAt: now,
      ...(changed ? { phoneE164: null, verifiedAt: null } : {}),
    });
    // Only the newest code is ever live.
    await db
      .update(recapVerificationsTable)
      .set({ consumedAt: now })
      .where(and(eq(recapVerificationsTable.userId, userId), isNull(recapVerificationsTable.consumedAt)));

    const id = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(now.getTime() + VERIFY_TTL_MS);
    await db.insert(recapVerificationsTable).values({
      id,
      householdId,
      userId,
      phoneE164: phone,
      codeHash: hashCode(id, code),
      expiresAt,
    });

    const sent = await sendSms({
      householdId,
      userId,
      kind: "verification",
      to: phone,
      body: verificationBody(code),
      idempotencyKey: `verify:${id}`,
    });
    if (sent.outcome === "blocked") return fail(res, 403, TEXTS_UNAVAILABLE, "texts_unavailable");
    if (sent.outcome !== "sent") return fail(res, 502, "The code could not be sent. Try again in a few minutes.", "send_failed");
    const mode = getSmsConfig().mode;
    res.json(
      StartWatchTextVerificationResponse.parse({
        sent: true,
        mode,
        expiresAt: expiresAt.toISOString(),
        phoneLast4: last4(phone),
        // Only outside production AND while texts are previewed (nothing real can carry the code): a local run or a
        // test must be able to finish the flow. Never in production, never when a live provider is connected.
        ...(process.env.NODE_ENV !== "production" && mode === "preview" ? { devCode: code } : {}),
      }),
    );
  });
});

router.post("/watch/texts/verify/confirm", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId, isOwner } = who(req);
  const parsed = ConfirmWatchTextVerificationBody.safeParse(req.body ?? {});
  const code = parsed.success ? parsed.data.code.trim() : "";
  if (!/^\d{6}$/.test(code)) return fail(res, 400, "Enter the 6-digit code.", "bad_code");

  await withLock(`verify-confirm:${userId}`, async () => {
    const [v] = await db
      .select()
      .from(recapVerificationsTable)
      .where(and(eq(recapVerificationsTable.userId, userId), isNull(recapVerificationsTable.consumedAt)))
      .orderBy(desc(recapVerificationsTable.createdAt))
      .limit(1);
    if (!v || v.expiresAt.getTime() <= Date.now()) return fail(res, 400, "That code has expired. Ask for a new one.", "expired");
    // Count the try first, atomically: a locked code can never be guessed again.
    const [tried] = await db
      .update(recapVerificationsTable)
      .set({ attempts: sql`${recapVerificationsTable.attempts} + 1` })
      .where(
        and(
          eq(recapVerificationsTable.id, v.id),
          isNull(recapVerificationsTable.consumedAt),
          sql`${recapVerificationsTable.attempts} < ${VERIFY_MAX_ATTEMPTS}`,
        ),
      )
      .returning({ attempts: recapVerificationsTable.attempts });
    if (!tried) return fail(res, 429, "Too many wrong codes. Ask for a new one.", "locked");
    if (!sameHash(hashCode(v.id, code), v.codeHash)) {
      return fail(res, 400, `That code is not right. ${VERIFY_MAX_ATTEMPTS - tried.attempts} tries left.`, "wrong_code");
    }
    const [consumed] = await db
      .update(recapVerificationsTable)
      .set({ consumedAt: new Date() })
      .where(and(eq(recapVerificationsTable.id, v.id), isNull(recapVerificationsTable.consumedAt)))
      .returning({ id: recapVerificationsTable.id });
    if (!consumed) return fail(res, 400, "That code was already used. Ask for a new one.", "expired");

    const settings = await ensureTextSettings(householdId, userId);
    // A fresh, confirmed verification is fresh consent: it also lifts an earlier STOP.
    // Newest verification wins: anyone else verified on this number is no longer verified on it.
    await db
      .update(recapSettingsTable)
      .set({ phoneE164: null, verifiedAt: null, updatedAt: new Date() })
      .where(and(eq(recapSettingsTable.phoneE164, v.phoneE164), isNotNull(recapSettingsTable.verifiedAt), ne(recapSettingsTable.userId, userId)));
    const row = await update(settings, { phoneE164: v.phoneE164, verifiedAt: new Date(), optedOutAt: null });
    res.json(ConfirmWatchTextVerificationResponse.parse(await view(row, isOwner)));
  });
});

router.post("/watch/texts/test", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId } = who(req);
  if (!(await textsAvailable(householdId))) return fail(res, 403, TEXTS_UNAVAILABLE, "texts_unavailable");
  await withLock(`test-send:${userId}`, async () => {
    const settings = await ensureTextSettings(householdId, userId);
    if (settings.optedOutAt) return fail(res, 400, "You replied STOP. Verify your number again first.", "opted_out");
    if (!isTextable(settings)) return fail(res, 400, "Verify your phone number first.", "not_verified");
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(recapDeliveriesTable)
      .where(
        and(
          eq(recapDeliveriesTable.userId, userId),
          eq(recapDeliveriesTable.kind, "test"),
          gte(recapDeliveriesTable.createdAt, new Date(Date.now() - DAY_MS)),
        ),
      );
    if (n >= TEST_SENDS_PER_DAY) return fail(res, 429, "That is 3 test texts today. Try again tomorrow.", "test_limit");
    const mode = getSmsConfig().mode;
    const out = await sendSms({
      householdId,
      userId,
      kind: "test",
      to: settings.phoneE164!,
      body: testBody(settings.morningAt),
      idempotencyKey: `test:${userId}:${randomUUID()}`,
    });
    if (out.outcome === "blocked") return fail(res, 403, TEXTS_UNAVAILABLE, "texts_unavailable");
    if (out.outcome !== "sent") return fail(res, 502, "The text could not be sent. Try again in a few minutes.", "send_failed");
    res.json(
      SendWatchTestTextResponse.parse({ mode, status: mode === "live" ? "sent" : "previewed", deliveryId: out.deliveryId }),
    );
  });
});

// ── the owner writes how the bot greets each member ─────────────────────────────────────────────────

/** The first word of the profile name; "You" for the caller with no name on file, "Member" for anyone else. */
function firstNameOf(display: string | null | undefined, isYou = false): string {
  const first = display?.trim().split(/\s+/)[0];
  return first ? first : isYou ? "You" : "Member";
}

async function memberView(householdId: string, userId: string, selfId: string) {
  const [s] = await db
    .select()
    .from(recapSettingsTable)
    .where(and(eq(recapSettingsTable.householdId, householdId), eq(recapSettingsTable.userId, userId)));
  const [p] = await db.select({ displayName: profilesTable.displayName }).from(profilesTable).where(eq(profilesTable.id, userId));
  return {
    userId,
    firstName: firstNameOf(p?.displayName, userId === selfId),
    isYou: userId === selfId,
    verified: !!s && s.verifiedAt !== null && s.phoneE164 !== null,
    alertsOn: s?.alertsOn ?? true,
    greeting: s?.greeting ?? null,
    senderName: s?.senderName ?? null,
    tone: toTone(s?.tone),
  };
}

router.get("/watch/texts/members", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId, isOwner } = who(req);
  if (!isOwner) return fail(res, 403, "Only the household owner can do this.", "owner_only");
  const rows = await ensureHouseholdTextSettings(householdId);
  const ids = rows.map((r) => r.userId);
  const profiles = ids.length
    ? await db.select({ id: profilesTable.id, displayName: profilesTable.displayName }).from(profilesTable).where(inArray(profilesTable.id, ids))
    : [];
  const nameOf = new Map(profiles.map((p) => [p.id, p.displayName]));
  const out = rows
    .map((s) => ({
      userId: s.userId,
      firstName: firstNameOf(nameOf.get(s.userId), s.userId === userId),
      isYou: s.userId === userId,
      verified: s.verifiedAt !== null && s.phoneE164 !== null,
      alertsOn: s.alertsOn,
      greeting: s.greeting,
      senderName: s.senderName,
      tone: toTone(s.tone),
    }))
    .sort((a, b) => Number(b.isYou) - Number(a.isYou) || a.firstName.localeCompare(b.firstName));
  res.json(ListWatchTextMembersResponse.parse(out));
});

router.put("/watch/texts/members/:userId", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId, isOwner } = who(req);
  if (!isOwner) return fail(res, 403, "Only the household owner can do this.", "owner_only");
  const params = UpdateWatchTextMemberParams.safeParse(req.params);
  const body = UpdateWatchTextMemberBody.safeParse(req.body ?? {});
  const extra = Object.keys((req.body ?? {}) as object).filter((k) => k !== "greeting" && k !== "senderName" && k !== "tone");
  if (!params.success || !body.success || extra.length) {
    return fail(res, 400, "Only the greeting, the name and the tone can be set here.", "invalid_body");
  }
  const target = params.data.userId;
  const [member] = await db
    .select({ userId: householdMembersTable.userId })
    .from(householdMembersTable)
    .where(and(eq(householdMembersTable.userId, target), eq(householdMembersTable.householdId, householdId)));
  if (!member) return fail(res, 404, "That person is not a member of this household.", "not_a_member");
  const b = body.data;
  if (refuseContact(res, b.greeting, b.senderName)) return;
  const current = await ensureTextSettings(householdId, target);
  await update(current, {
    ...(b.greeting !== undefined ? { greeting: cleanText(b.greeting) } : {}),
    ...(b.senderName !== undefined ? { senderName: cleanText(b.senderName) } : {}),
    ...(b.tone !== undefined ? { tone: b.tone } : {}),
  });
  res.json(UpdateWatchTextMemberResponse.parse(await memberView(householdId, target, userId)));
});

// ── the latest morning read ─────────────────────────────────────────────────────────────────────────

router.get("/watch/morning", requireAuth, async (req, res): Promise<void> => {
  const { userId, householdId } = who(req);
  const today = householdTodayISO();
  const [row] = await db
    .select()
    .from(recapsTable)
    .where(and(eq(recapsTable.householdId, householdId), eq(recapsTable.userId, userId)))
    .orderBy(desc(recapsTable.forDate))
    .limit(1);
  if (row && row.forDate >= today) {
    const previewed = row.status === "sent" && getSmsConfig().mode !== "live";
    res.json(
      GetWatchMorningResponse.parse({
        morning: {
          forDate: row.forDate,
          text: row.text,
          status: previewed ? "previewed" : row.status,
          generatedAt: row.generatedAt.toISOString(),
        },
      }),
    );
    return;
  }
  // Nothing stored for today yet (the morning job has not reached this member): compute today's read now, from the
  // same functions the job uses. It is shown, not sent, and not stored.
  const s = await ensureTextSettings(householdId, userId);
  const facts = await morningFacts(householdId, today, userId);
  const names = await loadNames(householdId, facts.went);
  res.json(
    GetWatchMorningResponse.parse({
      morning: { forDate: today, text: morningText(facts, s, { names }), status: "drafted", generatedAt: new Date().toISOString() },
    }),
  );
});

// A failed query must not fall through to Express's default handler: it would print the error with its stack (and the
// bound values in it) and answer with a stack. Log it through the one serializer and answer plainly.
router.use((err: unknown, _req: Request, res: Response, next: (e?: unknown) => void): void => {
  if (res.headersSent) return next(err);
  logger.error({ err: scrubbedErr(err) }, "watch texts route failed");
  res.status(500).json({ error: "Something went wrong. Try again in a minute.", code: "server_error" });
});

export default router;
