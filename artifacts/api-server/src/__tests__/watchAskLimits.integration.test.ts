// (W5) The limits and disclosures: tool calls per question, a cut that says it was cut, the daily cap before EVERY
// model call, the member's typed store words never being a name, and a text with no way off the page.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, aiUsageTable, aiBudgetTable } from "@workspace/db";
import { fakeToolLoops, queueFakeChat, resetFake } from "../ai/fake";
import { invalidateTaskConfigCache } from "../ai/config";
import { recordUsage } from "../ai/usage";
import { answerQuestion, callAllowed, smsUnsafe } from "../watch/ask/answer";
import { answerFixed } from "../watch/ask/fixed";
import { askToolDefs, makeAskTools, MAX_TOOL_CALLS, READ_CAPS, repeatCharges, storeSpend, type AskContext } from "../watch/ask/tools";
import { checkAnswer, knownOf } from "../watch/ask/guard";
import { prepareBudgetCategories } from "../routes/budget";
import { pinEnv } from "./_helpers/aiEnv";
import { seedCedarHollow, wipeSeed, type Seeded } from "./_helpers/watchAskSeed";

pinEnv({ AI_PROVIDER: "fake", AI_ENABLED: "true", AI_PAUSED: undefined, AI_MODEL_CHAT: undefined });

const OWNER = `watch-ask-lim-${process.pid}-${randomUUID().slice(0, 8)}`;
let S: Seeded;
let ctx: AskContext;
const ask = (text: string, channel: "app" | "sms" = "app") => answerQuestion({ householdId: S.householdId, userId: OWNER, text, channel });
const J = (s: string): any => JSON.parse(s);

beforeAll(async () => {
  S = await seedCedarHollow(OWNER);
  await prepareBudgetCategories(S.householdId, OWNER, OWNER);
  ctx = { householdId: S.householdId, ownerUserId: OWNER, userId: OWNER };
});
afterAll(async () => {
  await db.delete(aiUsageTable).where(eq(aiUsageTable.householdId, S.householdId));
  await db.delete(aiBudgetTable).where(eq(aiBudgetTable.householdId, S.householdId));
  await wipeSeed(S);
});
beforeEach(() => {
  resetFake();
  invalidateTaskConfigCache();
});
afterEach(async () => {
  await db.delete(aiUsageTable).where(eq(aiUsageTable.householdId, S.householdId));
});

describe("8. at most 12 tool calls per question", () => {
  it("the 13th call returns a fixed result and runs nothing", async () => {
    const collected: Parameters<typeof makeAskTools>[1] = [];
    const tools = makeAskTools(ctx, collected);
    const cash = tools.find((t) => t.name === "cash")!;
    for (let i = 0; i < MAX_TOOL_CALLS; i++) expect(J(await cash.run({})).error).toBeUndefined();
    expect(collected).toHaveLength(MAX_TOOL_CALLS);
    expect(J(await cash.run({}))).toEqual({ tool: "cash", error: "tool limit reached" });
    expect(collected).toHaveLength(MAX_TOOL_CALLS);
  });
  it("the count is shared across the retry of one question", async () => {
    queueFakeChat(
      { calls: Array.from({ length: 7 }, () => ({ name: "cash", input: {} })), text: "You have $412." },
      { calls: Array.from({ length: 7 }, () => ({ name: "cash", input: {} })), text: (r) => (r.some((x) => x.includes("tool limit reached")) ? "H2 does not have that." : "limit not seen: $412") },
    );
    const r = await ask("what is our cash?");
    expect(fakeToolLoops).toHaveLength(2);
    expect(r).toMatchObject({ mode: "ai", answer: "H2 does not have that." }); // only the retry saw the 13th-call refusal
  });
});

describe("9. a cut says it was cut", () => {
  it("store_spend carries truncated and the row count when the read hits its cap", async () => {
    const before = READ_CAPS.store;
    try {
      READ_CAPS.store = 1;
      const r = await storeSpend(ctx, { store: "Harbor Market", from: "2026-01-01" });
      if (typeof r === "string") throw new Error(r);
      expect(r.raw.truncated).toBe(true);
      expect(r.raw.rows).toBe(1);
      expect(J(JSON.stringify(r.out.data)).truncated).toBe(true);
      expect(r.out.counts).toContain(1);
    } finally {
      READ_CAPS.store = before;
    }
    const ok = await storeSpend(ctx, { store: "Harbor Market" });
    if (typeof ok === "string") throw new Error(ok);
    expect(ok.raw.truncated).toBe(false);
  });
  it("repeat_charges carries truncated and rows", async () => {
    const before = READ_CAPS.repeat;
    try {
      READ_CAPS.repeat = 2;
      const r = await repeatCharges(ctx);
      expect(r.raw.truncated).toBe(true);
      expect(r.raw.rows).toBe(2);
    } finally {
      READ_CAPS.repeat = before;
    }
    expect((await repeatCharges(ctx)).raw.truncated).toBe(false);
  });
  it("the fixed answerer says it too", async () => {
    const before = READ_CAPS.store;
    try {
      READ_CAPS.store = 1;
      const a = await answerFixed(ctx, "what did we spend at Harbor Market this month?");
      expect(a?.answer).toMatch(/Only the most recent 1 charges could be read/);
      const g = checkAnswer(a!.answer, knownOf(a!.outs, a!.userNames ?? []));
      expect(g.ok).toBe(true);
    } finally {
      READ_CAPS.store = before;
    }
  });
  it("the prompt tells the model to say it, and to write digits", async () => {
    const { chatV2 } = await import("../ai/prompts/chat.v2");
    expect(chatV2.system).toMatch(/truncated: true/);
    expect(chatV2.system).toMatch(/most recent N/);
    expect(chatV2.system).toMatch(/Write every number in digits/);
  });
});

describe("10. the daily cap is checked before every model call", () => {
  it("stops a loop whose second model call would pass the cap, and uses nothing it wrote", async () => {
    // 38 of 40 calls used: the first call is allowed, a second (after a tool) is not.
    for (let i = 0; i < 39; i++) await recordUsage({ householdId: S.householdId, task: "chat", model: "fake", costUsd: 0, status: "ok" });
    await new Promise((r) => setTimeout(r, 15));
    queueFakeChat({ calls: [{ name: "week_standing", input: {} }, { name: "cash", input: {} }], text: (r) => `${J(r[0]!).weekly?.left?.display ?? "?"} left.` });
    const r = await ask("how much is left this week?");
    expect(r.capped).toBe(true);
    expect(r.mode).toBe("fixed");
    expect(fakeToolLoops).toHaveLength(1);
  });
  it("callAllowed counts the calls of the running attempt that the table does not hold yet", async () => {
    for (let i = 0; i < 38; i++) await recordUsage({ householdId: S.householdId, task: "chat", model: "fake", costUsd: 0, status: "ok" });
    await new Promise((r) => setTimeout(r, 15));
    expect(await callAllowed(S.householdId, "chat", 1)).toBe(true); // 38 + 1 pending + 1 next = 40
    expect(await callAllowed(S.householdId, "chat", 2)).toBe(false); // 41
  });
});

describe("5. the member's typed store words are never a name", () => {
  it("store_spend echoes them with digit runs hidden and does not register them", async () => {
    const r = await storeSpend(ctx, { store: "about 1450" });
    if (typeof r === "string") throw new Error(r);
    expect(r.raw.store).toBe("about ###");
    expect(r.out.names).not.toContain("about 1450");
    expect(r.out.names).not.toContain("about ###");
    expect(J(JSON.stringify(r.out.data)).store).toBe("about ###");
  });
  it("a model that calls store_spend({store:'about 1450'}) and answers 'about 1450' is refused", async () => {
    queueFakeChat(
      { calls: [{ name: "store_spend", input: { store: "about 1450" } }], text: "You spent about 1450 there." },
      { calls: [{ name: "store_spend", input: { store: "about 1450" } }], text: "You spent about 1450 there." },
    );
    const r = await ask("tell me about that store");
    expect(r.mode).toBe("fixed");
    expect(r.answer).not.toContain("1450");
  });
  it("the tool schema still takes no household or user id", () => {
    for (const t of askToolDefs(ctx)) expect(t.inputSchema.safeParse({ householdId: "x" }).success).toBe(false);
  });
});

describe("11. a text carries no way off the page", () => {
  it("smsUnsafe sees links, addresses and phone-like tokens", () => {
    for (const t of ["See https://example.com/x", "go to www.example.org", "mail me a@b.co", "pay at example.com", "call 555-123-4567", "call +1 (555) 123 4567", "tel:5551234567"]) expect(smsUnsafe(t), t).toBe(true);
    for (const t of ["$79 left this week of $150.", "Due Dec 28. Spent $71.", "25.8% paid off.", "2026-12-28: $48"]) expect(smsUnsafe(t), t).toBe(false);
  });
  it("a text answer with a link falls back to the fixed answer", async () => {
    queueFakeChat({ calls: [{ name: "week_standing", input: {} }], text: (r) => `${J(r[0]!).weekly.left.display} left. See www.example.com` });
    const r = await ask("how much is left this week?", "sms");
    expect(r.mode).toBe("fixed");
    expect(r.answer).not.toContain("example");
    expect(r.answer).toContain("$79 left");
    expect(fakeToolLoops).toHaveLength(1); // no retry: it goes straight to the fixed answer
  });
  it("a cut text ends with three dots, never the ellipsis character", async () => {
    queueFakeChat({ calls: [{ name: "week_standing", input: {} }], text: (r) => `${J(r[0]!).weekly.left.display} left. ${"Plain words about the week. ".repeat(20)}` });
    const r = await ask("how much is left this week?", "sms");
    expect(r.answer.length).toBeLessThanOrEqual(320);
    expect(r.answer).not.toContain("\u2026");
  });
});
