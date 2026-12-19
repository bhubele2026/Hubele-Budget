// (Watch final) D1 + D2: "can we afford" with the forecast already under the buffer is a real answer (No, with figures),
// never "cannot read checking"; and the sentence quotes the SAME low and day the verdict was decided on.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { answerQuestion } from "../watch/ask/answer";
import { dollars } from "../watch/ask/figures";
import { pinEnv } from "./_helpers/aiEnv";
import { seedCedarHollow, wipeSeed, type Seeded } from "./_helpers/watchAskSeed";
import { prepareBudgetCategories } from "../routes/budget";
import type { AffordBaseline, AffordResult } from "@workspace/avalanche-core";

pinEnv({ AI_PROVIDER: "fake", AI_ENABLED: undefined, AI_PAUSED: undefined });

const hooks = vi.hoisted(() => ({
  base: null as null | ((b: AffordBaseline) => AffordBaseline),
  result: null as null | ((r: AffordResult) => AffordResult),
}));
vi.mock("../lib/afford", async (orig) => {
  const actual = await orig<typeof import("../lib/afford")>();
  return { ...actual, buildAffordBaseline: async (...a: Parameters<typeof actual.buildAffordBaseline>) => { const b = await actual.buildAffordBaseline(...a); return hooks.base ? hooks.base(b) : b; } };
});
vi.mock("@workspace/avalanche-core", async (orig) => {
  const actual = await orig<typeof import("@workspace/avalanche-core")>();
  return { ...actual, evaluateAfford: (...a: Parameters<typeof actual.evaluateAfford>) => { const r = actual.evaluateAfford(...a); return hooks.result ? hooks.result(r) : r; } };
});

const OWNER = `watch-afford-${process.pid}-${randomUUID().slice(0, 8)}`;
let S: Seeded;
const ask = (text: string) => answerQuestion({ householdId: S.householdId, userId: OWNER, text, channel: "app" });
const cents = (s: string) => Math.round(Number(s) * 100);

beforeAll(async () => {
  S = await seedCedarHollow(OWNER);
  await prepareBudgetCategories(S.householdId, OWNER, OWNER);
});
afterAll(async () => {
  await wipeSeed(S);
});
beforeEach(() => {
  hooks.base = null;
  hooks.result = null;
});

describe("D1: a forecast already under the buffer answers No, with figures", () => {
  it("checking forecast $200 under a $500 buffer: 'can we afford $300' is No, not 'cannot read checking'", async () => {
    const { buildAffordBaseline } = await import("../lib/afford");
    const { evaluateAfford } = await import("@workspace/avalanche-core");
    const base0 = await buildAffordBaseline(S.householdId, OWNER);
    const low0 = cents(evaluateAfford(base0, { amount: 0.01 }).decidedLow.amount);
    // Put the buffer $200 above where the forecast bottoms out, and call the position "not_yet" like the signal does.
    const buffer = low0 + 20_000;
    hooks.base = (b) => ({ ...b, positionInputs: { ...b.positionInputs, status: "not_yet", cashBuffer: (buffer / 100).toFixed(2) } });
    const a = (await ask("can we afford $300?")).answer;
    expect(a).not.toContain("cannot read checking");
    expect(a).toMatch(/^No\./);
    const res = evaluateAfford((await buildAffordBaseline(S.householdId, OWNER)), { amount: 300 });
    expect(a).toContain(`checking's lowest point goes to ${dollars(cents(res.decidedLow.amount))}`);
    expect(a).toContain(`under the ${dollars(buffer)} buffer`);
  });

  it("no checking reading at all still says it cannot say", async () => {
    hooks.base = (b) => ({ ...b, positionInputs: { ...b.positionInputs, status: "no_data" } });
    expect((await ask("can we afford $300?")).answer).toContain("cannot read checking");
  });
});

describe("D2: the sentence quotes the low and day the verdict was decided on", () => {
  const BUFFER_OF = (b: AffordBaseline) => Math.round(Number(b.positionInputs.cashBuffer) * 100);
  it("decided on the until-payday low: that figure and that day print, and a No never prints a figure above the buffer", async () => {
    const { buildAffordBaseline } = await import("../lib/afford");
    const buffer = BUFFER_OF(await buildAffordBaseline(S.householdId, OWNER));
    hooks.result = (r) => ({
      ...r,
      verdict: "breaks_buffer",
      proposed: { ...r.proposed, lowest: ((buffer + 90_000) / 100).toFixed(2), lowestDate: "2027-02-20" },
      decidedLow: { amount: ((buffer - 12_000) / 100).toFixed(2), dateISO: "2027-01-08" },
    });
    const a = (await ask("can we afford $300?")).answer;
    expect(a).toMatch(/^No\./);
    expect(a).toContain(`goes to ${dollars(buffer - 12_000)} on Jan 8, ${dollars(12_000)} under the ${dollars(buffer)} buffer`);
    expect(a).not.toContain(dollars(buffer + 90_000));
    expect(a).not.toContain("Feb 20");
  });

  it("decided on the curve's own low: that figure and its day print", async () => {
    const { buildAffordBaseline } = await import("../lib/afford");
    const buffer = BUFFER_OF(await buildAffordBaseline(S.householdId, OWNER));
    hooks.result = (r) => ({
      ...r,
      verdict: "breaks_buffer",
      proposed: { ...r.proposed, lowest: ((buffer - 5_000) / 100).toFixed(2), lowestDate: "2027-02-20" },
      decidedLow: { amount: ((buffer - 5_000) / 100).toFixed(2), dateISO: "2027-02-20" },
    });
    const a = (await ask("can we afford $300?")).answer;
    expect(a).toContain(`goes to ${dollars(buffer - 5_000)} on Feb 20, ${dollars(5_000)} under the ${dollars(buffer)} buffer`);
  });
});
