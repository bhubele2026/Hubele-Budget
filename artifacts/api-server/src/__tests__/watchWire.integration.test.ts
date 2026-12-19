// (Watch wiring) The server pieces that were not connected: the hourly look texts, the morning text names each weekly
// line that is over, inbound "remember ..." and questions, the bot never says "I", and a failed inbound is retried once.
// Invented household "Cedar Hollow"; every number is in +1 555 555 01xx; every figure is made up. Fake SMS provider.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, inArray } from "drizzle-orm";
import { db, agentConversationsTable, householdFactsTable, recapDeliveriesTable, recapSettingsTable, smsInboundTable, watchRunsTable, watchTextQueueTable, agentFindingsTable } from "@workspace/db";
import { pinEnv } from "./_helpers/aiEnv";
import { dropFindings, dropWatchHouseholds, makeFinding, makeWatchHousehold, verifyMember, type WatchHousehold } from "./_helpers/watchTextsFixtures";
import { calmFacts } from "./_helpers/monitorFacts";

pinEnv({ SMS_PROVIDER: "fake", SMS_DAILY_SEND_CAP: "10000", SMS_WEBHOOK_BASE_URL: undefined, NODE_ENV: "test", OWNER_EMAIL: undefined });

// The queue door: a switch makes the free-text hand-off throw once, to prove a failed inbound is released and retried.
const emitState = { failNext: false, calls: 0 };
vi.mock("../jobs/emit", () => ({
  emit: async () => {
    emitState.calls += 1;
    if (emitState.failNext) {
      emitState.failNext = false;
      throw new Error("queue unreachable");
    }
    return null;
  },
  _emittedForTests: [],
}));

// The SMS door: a switch makes it throw once with a database-style error that carries the bound values (a phone number and
// a message body), to prove the failed delivery's log line carries neither.
const boom = vi.hoisted(() => ({ on: false }));
vi.mock("../lib/sms/send", async (orig) => {
  const actual = await orig<typeof import("../lib/sms/send")>();
  return {
    ...actual,
    sendSms: async (...a: Parameters<typeof actual.sendSms>) => {
      if (boom.on) {
        const e = new Error(`Failed query: insert into "recap_deliveries" values ($1, $2)\nparams: ${a[0].to},${a[0].body}`);
        (e as Error & { params?: unknown; detail?: string }).params = [a[0].to, a[0].body];
        (e as Error & { detail?: string }).detail = `Key (to_e164)=(${a[0].to})`;
        throw e;
      }
      return actual.sendSms(...a);
    },
  };
});

// Ask H2: real by default (AI is off in tests, so the fixed answerer runs); a test can hand in its own answer.
const askState: { override: string | null; calls: number } = { override: null, calls: 0 };
vi.mock("../watch/ask/answer", async (orig) => {
  const actual = await orig<typeof import("../watch/ask/answer")>();
  return {
    ...actual,
    answerQuestion: async (args: Parameters<typeof actual.answerQuestion>[0]) => {
      askState.calls += 1;
      if (askState.override !== null) return { answer: askState.override, mode: "fixed" as const, figuresUsed: [], toolsUsed: [], capped: false };
      return actual.answerQuestion(args);
    },
  };
});

import { runWatch } from "../monitor/watchRun";
import { logger } from "../lib/logger";
import { sentSms, _resetFakeSmsForTests } from "../lib/sms/fake";
import { _resetSmsProviderForTests } from "../lib/sms";
import { processInbound } from "../lib/sms/inbound";
import { handleSmsInbound } from "../jobs/handlers/smsInbound";
import { FIXED_FALLBACK, UNRELIABLE } from "../watch/ask/fixed";
import { recordAsk } from "../watch/ask/history";
import { morningFacts, morningText, MORNING_MAX_LINES, type MorningFacts, type MorningFinding } from "../lib/watch/morning";
import { SMS_QUESTIONS_PER_DAY, SMS_REMEMBERS_PER_DAY, QUESTION_CAP_REPLY, REMEMBER_CAP_REPLY, TAUGHT_REPLY, safeSmsAnswer } from "../lib/watch/replies";
import type { WatchFacts } from "../monitor/types";

const PHONE_A = "+15555550131";
const PHONE_B = "+15555550132";
const PHONE_GHOST = "+15555550139";
const CAT = randomUUID();
const CAT2 = randomUUID();

let H: WatchHousehold;
beforeAll(async () => {
  H = await makeWatchHousehold("wire");
});
afterAll(async () => {
  await dropWatchHouseholds([H]);
});

async function reset() {
  _resetFakeSmsForTests();
  _resetSmsProviderForTests();
  askState.override = null;
  askState.calls = 0;
  emitState.failNext = false;
  emitState.calls = 0;
  await db.delete(recapDeliveriesTable).where(eq(recapDeliveriesTable.householdId, H.householdId));
  await db.delete(recapSettingsTable).where(eq(recapSettingsTable.householdId, H.householdId));
  await db.delete(watchTextQueueTable).where(eq(watchTextQueueTable.householdId, H.householdId));
  await db.delete(watchRunsTable).where(eq(watchRunsTable.householdId, H.householdId));
  await db.delete(householdFactsTable).where(eq(householdFactsTable.householdId, H.householdId));
  await db.delete(smsInboundTable).where(inArray(smsInboundTable.fromE164, [PHONE_A, PHONE_B, PHONE_GHOST]));
  await db.delete(agentConversationsTable).where(eq(agentConversationsTable.householdId, H.householdId));
  await dropFindings(H.householdId);
}
beforeEach(reset);

// ── 1. the hourly look sends texts ───────────────────────────────────────────────────────────────────

const TODAY = "2026-12-18"; // a Friday; its week runs 12-13 to 12-19
const at = (hhmm: string) => new Date(`2026-12-18T${hhmm}:00Z`); // 17:05Z = 11:05 CST
const line = (id: string, name: string, amount: number, spent: number) => ({ categoryId: id, name, amount, spent });

function lookFacts(lines: ReturnType<typeof line>[]) {
  const w: WatchFacts = {
    bank: { bankToday: 2400, dataAsOf: "2026-12-18T15:00:00.000Z", lowestProjected: 1800, lowestDate: "2026-12-20", cashBuffer: 500 },
    week: { start: "2026-12-13", end: "2026-12-19", lines, weeklyAmount: null },
    monthLines: [],
    weeklyCategoryIds: [],
    lateItems: [],
    charges: [],
    avalanche: null,
    debtTotal: null,
    budgetedCategoryIds: [],
    plannedItems: [],
    plannedTxnIds: [],
    plannedSignatures: [],
    subscriptionCategoryIds: [],
    answeredRepeatHashes: [],
    subscriptionFirstSeen: [],
    debt: { weekly: false, nextWeek: null, missedWeek: null },
    snapshots: { days: 0, cards: [] },
  };
  return calmFacts({ householdId: H.householdId, todayISO: TODAY, nowMs: at("17:05").getTime(), month: { start: "2026-12-01", end: "2026-12-31", daysInMonth: 31, dayOfMonth: 18, daysLeft: 13 }, weekStart: "2026-12-13", watch: w });
}

const weeklyEvents = (r: { events: Array<{ kind: string; event: string }> }) => r.events.filter((e) => e.kind === "weekly_line").map((e) => e.event);
const look = (when: string, lines: ReturnType<typeof line>[]) =>
  runWatch(H.householdId, { trigger: "hourly", ownerUserId: H.owner, now: at(when), todayISO: TODAY, facts: lookFacts(lines) });
/** A household's first look is catch-up (quiet); this one finds nothing, so the next look is a real one. */
const firstLook = () => look("16:05", [line(CAT, "Groceries", 100, 20)]);

describe("the hourly look sends texts", () => {
  beforeEach(async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { senderName: "Alex" });
    await verifyMember(H.householdId, H.spouse, PHONE_B);
    await firstLook();
  });

  it("a new weekly_line finding queues exactly one text per verified member, and the run row records it", async () => {
    const r = await look("17:05", [line(CAT, "Groceries", 100, 110)]);
    expect(weeklyEvents(r)).toEqual(["insert"]);
    expect(sentSms).toHaveLength(2);
    expect(sentSms.map((m) => m.to).sort()).toEqual([PHONE_A, PHONE_B]);
    for (const m of sentSms) expect(m.body).toContain("Groceries: $110 of $100. $10 over.");
    expect(r.detail.sent).toBe(2);
    const [row] = await db.select().from(watchRunsTable).where(eq(watchRunsTable.id, r.runId!));
    expect((row!.detail as { sent: number }).sent).toBe(2);
    const q = await db.select().from(watchTextQueueTable).where(eq(watchTextQueueTable.householdId, H.householdId));
    expect(q).toHaveLength(4); // two findings (the line and the week's total) for each of two members
  });

  it("a second look in the same hour sends nothing, and a later look with the same spend sends nothing", async () => {
    await look("17:05", [line(CAT, "Groceries", 100, 110)]);
    expect(sentSms).toHaveLength(2);
    const again = await look("17:40", [line(CAT, "Groceries", 100, 110)]);
    expect(again.alreadyDone).toBe(true);
    expect(sentSms).toHaveLength(2);
    const next = await look("18:05", [line(CAT, "Groceries", 100, 112)]);
    expect(weeklyEvents(next)).toEqual(["bump"]);
    expect(sentSms).toHaveLength(2);
  });

  it("a step-up (a further $20 over) sends one more text per member", async () => {
    await look("17:05", [line(CAT, "Groceries", 100, 110)]);
    const up = await look("18:05", [line(CAT, "Groceries", 100, 160)]);
    expect(weeklyEvents(up)).toEqual(["step"]);
    expect(sentSms).toHaveLength(4);
    expect(sentSms[2]!.body).toContain("$60 over");
  });

  it("a member on LESS (morning text only) gets none from the look; the other member still does", async () => {
    await db.update(recapSettingsTable).set({ volume: "morning" }).where(and(eq(recapSettingsTable.householdId, H.householdId), eq(recapSettingsTable.userId, H.owner)));
    await look("17:05", [line(CAT, "Groceries", 100, 110)]);
    expect(sentSms.map((m) => m.to)).toEqual([PHONE_B]);
  });

  it("no phone number appears in any log line the look writes", async () => {
    const lines: string[] = [];
    const spies = (["info", "warn", "error", "debug"] as const).map((lvl) =>
      vi.spyOn(logger, lvl).mockImplementation(((...a: unknown[]) => void lines.push(JSON.stringify(a))) as never),
    );
    try {
      await look("17:05", [line(CAT, "Groceries", 100, 110)]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    const all = lines.join("\n");
    expect(all).not.toContain("5555550131");
    expect(all).not.toContain("5555550132");
    expect(sentSms).toHaveLength(2);
  });
});

describe("a failed alert delivery logs no phone number and no message body", () => {
  it("the error line is scrubbed of the bound values", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A, { senderName: "Alex" });
    await verifyMember(H.householdId, H.spouse, PHONE_B);
    await firstLook();
    const lines: string[] = [];
    const spies = (["info", "warn", "error", "debug"] as const).map((lvl) =>
      vi.spyOn(logger, lvl).mockImplementation(((...a: unknown[]) => void lines.push(JSON.stringify(a))) as never),
    );
    boom.on = true;
    try {
      await look("17:05", [line(CAT, "Groceries", 100, 110)]);
    } finally {
      boom.on = false;
      for (const s of spies) s.mockRestore();
    }
    const all = lines.join("\n");
    expect(all).toContain("watch alert delivery failed for a member");
    expect(all).not.toContain("5555550131");
    expect(all).not.toContain("5555550132");
    expect(all).not.toMatch(/params:|to_e164/);
    expect(all).not.toContain("Groceries");
  });
});

describe("the hourly look: quiet first look", () => {
  it("findings made by a household's first look are quiet and send nothing", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    const r = await look("17:05", [line(CAT, "Groceries", 100, 110)]);
    expect(weeklyEvents(r)).toEqual(["insert"]);
    expect(sentSms).toHaveLength(0);
    expect(r.detail.sent).toBe(0);
    const [f] = await db.select().from(agentFindingsTable).where(eq(agentFindingsTable.householdId, H.householdId));
    expect((f!.payload as { facts: { quiet?: boolean } }).facts.quiet).toBe(true);
  });
});

// ── 2. the morning text ──────────────────────────────────────────────────────────────────────────────

const GROCERIES = { categoryId: CAT, name: "Groceries", amount: 120, spent: 205, over: 85 };
const DINING = { categoryId: CAT2, name: "Dining out", amount: 60, spent: 95, over: 35 };
const FUEL = { categoryId: randomUUID(), name: "Fuel", amount: 80, spent: 40, over: 0 };

function facts(over: Partial<MorningFacts> = {}): MorningFacts {
  return {
    date: "2026-12-18",
    yesterday: "2026-12-17",
    went: [],
    stillOpen: 0,
    week: { start: "2026-12-13", end: "2026-12-19", spent: 300, cap: 400, left: 100, over: 0 },
    weekLines: { start: "2026-12-13", end: "2026-12-19", lines: [GROCERIES, DINING, FUEL] },
    ...over,
  };
}
const finding = (kind: string, severity: string, payloadFacts: Record<string, unknown>): MorningFinding => ({
  id: randomUUID(),
  kind,
  severity,
  payload: { summary: "x", facts: payloadFacts },
  firstSeen: "2026-12-17T20:00:00.000Z",
});
const lateBill = () => finding("bill_late", "high", { dueDate: "2026-12-14", label: "Water" });

describe("the morning text names each weekly line that is over", () => {
  it("lists each over line with its dollars, worst first, and the one thing to do", () => {
    const t = morningText(facts({ week: { start: "2026-12-13", end: "2026-12-19", spent: 340, cap: 260, left: 0, over: 80 } }), { greeting: null, senderName: null });
    const lines = t.split("\n");
    expect(lines[0]).toBe("Groceries: $205 of $120. $85 over.");
    expect(lines[1]).toBe("Dining out: $95 of $60. $35 over.");
    expect(lines.filter((l) => l.startsWith("Do first:"))).toEqual(["Do first: Hold those lines until Sunday."]);
    expect(t).not.toContain("Fuel");
  });

  it("opens with the member's greeting when one is set, and signs 'H2, for <name>'", () => {
    const t = morningText(facts(), { greeting: "Morning, Alex.", senderName: "Alex" });
    const lines = t.split("\n");
    expect(lines[0]).toBe("Morning, Alex.");
    expect(lines.at(-1)).toBe("H2, for Alex");
    expect(morningText(facts(), { greeting: null, senderName: null }).split("\n").at(-1)).toBe("H2");
  });

  it("a real win comes first: the week that ended yesterday finished under", () => {
    const ended = { start: "2026-12-06", end: "2026-12-12", lines: [{ ...GROCERIES, spent: 90, over: 0 }, { ...DINING, spent: 20, over: 0 }] };
    const t = morningText(facts({ date: "2026-12-13", yesterday: "2026-12-12", weekLines: ended, week: { start: "2026-12-13", end: "2026-12-19", spent: 0, cap: 400, left: 400, over: 0 }, went: [lateBill()] }), { greeting: "Hi.", senderName: null });
    const lines = t.split("\n");
    expect(lines[0]).toBe("Hi.");
    expect(lines[1]).toBe("Last week finished $70 under.");
    expect(lines[2]).toContain("Water");
  });

  it("a win is never made up: a week with a line over, or a first morning of a week, carries no win", () => {
    const overWeek = morningText(facts({ week: { start: "2026-12-13", end: "2026-12-19", spent: 460, cap: 400, left: 0, over: 60 } }), { greeting: null, senderName: null });
    expect(overWeek).not.toMatch(/finished|left\./);
    const sunday = morningText(facts({ date: "2026-12-13", yesterday: "2026-12-12", weekLines: { start: "2026-12-13", end: "2026-12-19", lines: [{ ...GROCERIES, spent: 0, over: 0 }] }, week: { start: "2026-12-13", end: "2026-12-19", spent: 0, cap: 400, left: 400, over: 0 }, went: [lateBill()] }), { greeting: null, senderName: null });
    expect(sunday).not.toMatch(/finished|Week:/);
  });

  it("the week total under its amount is the win mid-week", () => {
    const t = morningText(facts({ weekLines: { start: "2026-12-13", end: "2026-12-19", lines: [{ ...FUEL }] }, went: [lateBill()] }), { greeting: null, senderName: null });
    expect(t.split("\n")[0]).toBe("Week: $300 of $400. $100 left.");
  });

  it("at most 3 problems, worst first by dollars over, the rest as '+N more in H2'", () => {
    const four = [
      { categoryId: randomUUID(), name: "Alpha", amount: 10, spent: 20, over: 10 },
      { categoryId: randomUUID(), name: "Bravo", amount: 10, spent: 50, over: 40 },
      { categoryId: randomUUID(), name: "Charlie", amount: 10, spent: 30, over: 20 },
      { categoryId: randomUUID(), name: "Delta", amount: 10, spent: 15, over: 5 },
    ];
    const t = morningText(facts({ weekLines: { start: "2026-12-13", end: "2026-12-19", lines: four }, week: { start: "2026-12-13", end: "2026-12-19", spent: 200, cap: 400, left: 200, over: 0 } }), { greeting: null, senderName: null });
    const problemLines = t.split("\n").filter((l) => /\$\d+ over\./.test(l));
    expect(problemLines).toHaveLength(MORNING_MAX_LINES);
    expect(problemLines.map((l) => l.split(":")[0])).toEqual(["Bravo", "Charlie", "Alpha"]);
    expect(t).toContain("+1 more in H2");
    expect(t).not.toContain("Delta");
  });

  it("a weekly_line finding for an over line is not told twice", () => {
    const f = finding("weekly_line", "high", { categoryId: CAT, line: "Groceries", spent: 205, amount: 120, over: 85, step: 3 });
    const t = morningText(facts({ went: [f] }), { greeting: null, senderName: null });
    expect(t.match(/Groceries/g)).toHaveLength(1);
  });

  it("snarky teases the spending, never the person; serious alerts keep the plain wording", () => {
    const blunt = morningText(facts({ went: [lateBill()] }), { greeting: null, senderName: null, tone: "blunt" });
    const snarky = morningText(facts({ went: [lateBill()] }), { greeting: null, senderName: null, tone: "snarky" });
    expect(snarky).toContain("That line is quite loud.");
    expect(snarky).not.toMatch(/\byou\b|\byour\b/i);
    // the serious line is the same words in both tones, and carries no jab
    const serious = (t: string) => t.split("\n").find((l) => l.includes("Water"));
    expect(serious(snarky)).toBe(serious(blunt));
    expect(serious(snarky)).not.toMatch(/suggestion|sprinting|ideas/);
    const onlyServious = morningText(facts({ weekLines: null, went: [lateBill()] }), { greeting: null, senderName: null, tone: "snarky" });
    expect(onlyServious).toBe(morningText(facts({ weekLines: null, went: [lateBill()] }), { greeting: null, senderName: null, tone: "blunt" }));
  });

  it("serious alerts come first, and the one thing to do follows the first problem", () => {
    const t = morningText(facts({ went: [lateBill()] }), { greeting: null, senderName: null });
    const lines = t.split("\n");
    expect(lines.find((l) => l.startsWith("Yesterday:"))).toContain("Water is 4 days late.");
    expect(lines.filter((l) => /^(Do first|Next step):/.test(l))).toEqual(["Do first: Pay the late bill first."]);
  });

  it("the bot is H2, never I, me or my, in every tone", () => {
    const withData = facts({ went: [lateBill()], stillOpen: 2 });
    for (const tone of ["blunt", "snarky", "plain"]) {
      for (const f of [withData, facts(), facts({ weekLines: null, week: { start: "2026-12-13", end: "2026-12-19", spent: 460, cap: 400, left: 0, over: 60 } })]) {
        const t = morningText(f, { greeting: null, senderName: "Alex", tone });
        expect(t, tone).not.toMatch(/\b(I|I'm|I've|I'll|me|my|mine|myself)\b/);
        expect(t.split("\n").at(-1)).toBe("H2, for Alex");
      }
    }
  });
});

describe("morningFacts reads the Watch page's own weekly lines", () => {
  it("takes this week's lines from the latest successful look, and ignores a look from an older week", async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await firstLook();
    await look("17:05", [line(CAT, "Groceries", 100, 150), line(CAT2, "Fuel", 80, 40)]);
    const f = await morningFacts(H.householdId, TODAY, H.owner);
    expect(f.weekLines?.lines.map((l) => [l.name, l.over])).toEqual([["Groceries", 50], ["Fuel", 0]]);
    const old = await morningFacts(H.householdId, "2026-12-30", H.owner);
    expect(old.weekLines).toBeNull();
  });
});

// ── 3. inbound texts ─────────────────────────────────────────────────────────────────────────────────

const inbound = (body: string, from = PHONE_A, id = `SM${randomUUID().slice(0, 12)}`) => ({ providerMessageId: id, fromE164: from, body });
const queue = (job: ReturnType<typeof inbound>) => handleSmsInbound([{ data: job } as never]);
const bodies = () => sentSms.map((m) => m.body);

describe("inbound texts", () => {
  beforeEach(async () => {
    await verifyMember(H.householdId, H.owner, PHONE_A);
  });

  it("'remember ...' from a member stores one fact and sends the short fixed confirmation", async () => {
    await queue(inbound("Remember the furnace filter is the 16x25 size"));
    const rows = await db.select().from(householdFactsTable).where(eq(householdFactsTable.householdId, H.householdId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.statement).toBe("the furnace filter is the 16x25 size");
    expect(rows[0]!.authorUserId).toBe(H.owner);
    expect(bodies()).toEqual([TAUGHT_REPLY]);
  });

  it("D9: teaching is idempotent per inbound message id: a job retry stores the fact once", async () => {
    const msg = inbound("remember the gutter guy comes in spring", PHONE_A, "SMretry0001");
    await queue(msg);
    await queue(msg);
    const rows = await db.select().from(householdFactsTable).where(eq(householdFactsTable.householdId, H.householdId));
    expect(rows).toHaveLength(1);
    expect(sentSms).toHaveLength(1);
  });

  it("D9: at most 20 'remember' texts a member a household day, then ONE fixed cap line, then silence", async () => {
    for (let i = 0; i < SMS_REMEMBERS_PER_DAY; i++) await queue(inbound(`remember fact number ${i} about the house`, PHONE_A, `SMrem${i}`));
    expect(bodies()).toHaveLength(SMS_REMEMBERS_PER_DAY);
    await queue(inbound("remember one more thing", PHONE_A, "SMrem-over-1"));
    expect(bodies().at(-1)).toBe(REMEMBER_CAP_REPLY);
    const n = bodies().length;
    await queue(inbound("remember and another", PHONE_A, "SMrem-over-2"));
    await queue(inbound("remember and yet another", PHONE_A, "SMrem-over-3"));
    expect(bodies()).toHaveLength(n);
    expect(await db.select().from(householdFactsTable).where(eq(householdFactsTable.householdId, H.householdId))).toHaveLength(SMS_REMEMBERS_PER_DAY);
  });

  it("D9: answers and confirmations are counted against the daily cap (and the owner gate); only keyword replies are exempt", async () => {
    const { sendSms } = await import("../lib/sms/send");
    const { _resetSmsProviderForTests: reset } = await import("../lib/sms");
    reset();
    const prev = process.env.SMS_DAILY_SEND_CAP;
    process.env.SMS_DAILY_SEND_CAP = "1";
    try {
      const base = { householdId: H.householdId, userId: H.owner, kind: "reply" as const, to: PHONE_A };
      const kw = await sendSms({ ...base, body: "H2: STOP ok", idempotencyKey: "kw-1" });
      const ans1 = await sendSms({ ...base, body: "an answer", answer: true, idempotencyKey: "ans-1" });
      const kw2 = await sendSms({ ...base, body: "H2: another keyword reply", idempotencyKey: "kw-2" });
      const ans2 = await sendSms({ ...base, body: "an answer", answer: true, idempotencyKey: "ans-2" });
      expect(kw.outcome).toBe("sent");
      // The cap is 1 and earlier rows exist today: every ANSWER is capped, every keyword reply still goes.
      expect(ans1.outcome).toBe("capped");
      expect(kw2.outcome).toBe("sent");
      expect(ans2.outcome).toBe("capped");
    } finally {
      if (prev === undefined) delete process.env.SMS_DAILY_SEND_CAP;
      else process.env.SMS_DAILY_SEND_CAP = prev;
    }
  });

  it("'remember' from a number that is not a current member stores nothing and sends nothing", async () => {
    await verifyMember(H.householdId, "ghost-wire-member", PHONE_GHOST);
    await queue(inbound("remember the garage code is a secret", PHONE_GHOST));
    expect(await db.select().from(householdFactsTable).where(eq(householdFactsTable.householdId, H.householdId))).toHaveLength(0);
    expect(sentSms).toHaveLength(0);
    // an unknown number is dropped before it reaches the queue
    expect(await processInbound(inbound("remember x", "+15555550199"))).toBe("unknown_sender");
    expect(sentSms).toHaveLength(0);
  });

  it("'remember' with a link or phone number stores nothing", async () => {
    await queue(inbound("remember call 555 555 0140 or see www.example.com"));
    expect(await db.select().from(householdFactsTable).where(eq(householdFactsTable.householdId, H.householdId))).toHaveLength(0);
    expect(bodies()).toEqual(["H2: could not save that."]);
  });

  it("a question is answered by the fixed answerer when AI is off, and the answer is texted back", async () => {
    await queue(inbound("what is the weather like?"));
    expect(bodies()).toEqual([FIXED_FALLBACK]);
    expect(askState.calls).toBe(1);
  });

  it("an answer carrying a link or a phone-like number is replaced by the fixed could-not-answer line", async () => {
    for (const bad of ["Open https://example.com/pay now", "Call 555 555 0123 about it", "Write to me@example.com"]) {
      _resetFakeSmsForTests();
      askState.override = bad;
      await queue(inbound("what is left?"));
      expect(bodies(), bad).toEqual([UNRELIABLE]);
    }
    // dates and dollar figures are not contact details
    expect(safeSmsAnswer("Groceries has $1,240 left until 2026-12-19.")).toBe("Groceries has $1,240 left until 2026-12-19.");
  });

  it("over the daily cap gets the fixed cap line once, then silence", async () => {
    for (let i = 0; i < SMS_QUESTIONS_PER_DAY; i++) {
      await recordAsk({ householdId: H.householdId, userId: H.owner, runId: null, question: `q${i}`, answer: "a", mode: "fixed", capped: false, channel: "sms", toolsUsed: [] });
    }
    await queue(inbound("one more question"));
    expect(bodies()).toEqual([QUESTION_CAP_REPLY]);
    await queue(inbound("and another"));
    await queue(inbound("and another again"));
    expect(bodies()).toEqual([QUESTION_CAP_REPLY]);
    expect(askState.calls).toBe(0);
  });

  it("a stopped member, or a number shared by two members, gets no answer", async () => {
    await db.update(recapSettingsTable).set({ optedOutAt: new Date() }).where(eq(recapSettingsTable.userId, H.owner));
    await queue(inbound("what is left?"));
    expect(sentSms).toHaveLength(0);
    await verifyMember(H.householdId, H.owner, PHONE_A);
    await verifyMember(H.householdId, H.spouse, PHONE_A);
    await queue(inbound("what is left?"));
    expect(sentSms).toHaveLength(0);
  });

  it("the keywords still win over free text (OK, LESS)", async () => {
    expect(await processInbound(inbound("LESS"))).toBe("volume");
    expect(askState.calls).toBe(0);
  });

  it("a handler that throws after the claim releases it, so a retry processes the message exactly once", async () => {
    const msg = inbound("what is left this week?");
    emitState.failNext = true;
    await expect(processInbound(msg)).rejects.toThrow("queue unreachable");
    expect(await db.select().from(smsInboundTable).where(eq(smsInboundTable.providerMessageId, msg.providerMessageId))).toHaveLength(0);
    expect(await processInbound(msg)).toBe("unhandled");
    expect(await processInbound(msg)).toBe("duplicate");
    const rows = await db.select().from(smsInboundTable).where(eq(smsInboundTable.providerMessageId, msg.providerMessageId));
    expect(rows).toHaveLength(1);
    expect(emitState.calls).toBe(2); // one failed hand-off, one that worked; the duplicate never reached it
    // the queue handler answers once, and a redelivery of the queued job answers nothing more
    await queue(msg);
    await queue(msg);
    expect(sentSms).toHaveLength(1);
    expect(askState.calls).toBe(1);
  });
});

// ── 4. the bot never says "I" ────────────────────────────────────────────────────────────────────────

describe("the bot never speaks as I, me or my", () => {
  it("no text template in lib/watch contains those as whole words", () => {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../lib/watch");
    const BAD = /\b(I|I'm|I've|I'll|I'd|me|my|mine|myself)\b/;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const src = readFileSync(path.join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const m of src.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
        const text = m[1] ?? m[2] ?? "";
        expect(BAD.test(text), `${file}: ${text}`).toBe(false);
      }
    }
  });
});

// ── 5. OWNER_EMAIL does not leak between tests ───────────────────────────────────────────────────────

describe("OWNER_EMAIL", () => {
  const before = process.env.OWNER_EMAIL;
  afterEach(() => {
    if (before === undefined) delete process.env.OWNER_EMAIL;
    else process.env.OWNER_EMAIL = before;
  });
  it("a test may set it (the gate turns on)...", async () => {
    process.env.OWNER_EMAIL = "owner@example.com";
    const { ownerGateOn } = await import("../lib/watch/gate");
    expect(ownerGateOn()).toBe(true);
  });
  it("...and the next test sees it as it was", () => {
    expect(process.env.OWNER_EMAIL).toBe(before);
  });
});

void makeFinding;
