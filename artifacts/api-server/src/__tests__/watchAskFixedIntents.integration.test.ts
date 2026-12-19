// (W5) EVERY FIXED INTENT answers for real on the seeded household (AI off): never the "could not answer" line,
// the figures equal the owning function's figures (read through the tool that wraps it), three phrasings each.
// A third debt is added so the debt count (3) cannot match some other count by luck.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { db, debtsTable } from "@workspace/db";
import { answerQuestion } from "../watch/ask/answer";
import { FIXED_FALLBACK, UNRELIABLE } from "../watch/ask/fixed";
import { bills, budgetMonth, cash, debts, repeatCharges, storeSpend, weekStanding, type AskContext } from "../watch/ask/tools";
import { householdTodayISO } from "../lib/householdClock";
import { pinEnv } from "./_helpers/aiEnv";
import { seedCedarHollow, wipeSeed, type Seeded } from "./_helpers/watchAskSeed";
import { prepareBudgetCategories } from "../routes/budget";

pinEnv({ AI_PROVIDER: "fake", AI_ENABLED: undefined, AI_PAUSED: undefined });

const OWNER = `watch-ask-fix-${process.pid}-${randomUUID().slice(0, 8)}`;
let S: Seeded;
let ctx: AskContext;
const ask = (text: string) => answerQuestion({ householdId: S.householdId, userId: OWNER, text, channel: "app" });

beforeAll(async () => {
  S = await seedCedarHollow(OWNER);
  await prepareBudgetCategories(S.householdId, OWNER, OWNER);
  await db.insert(debtsTable).values({ userId: OWNER, householdId: S.householdId, name: "Cedar Store Card", balance: "700.00", originalBalance: "900.00", apr: "0.2", minPayment: "35.00", status: "active", dueDay: 9 });
  ctx = { householdId: S.householdId, ownerUserId: OWNER, userId: OWNER };
});
afterAll(async () => {
  await wipeSeed(S);
});
beforeEach(() => {
  delete process.env.AI_ENABLED;
});

async function real(q: string) {
  const r = await ask(q);
  expect(r.answer).not.toBe(UNRELIABLE);
  expect(r.answer).not.toBe(FIXED_FALLBACK);
  expect(r).toMatchObject({ mode: "fixed", capped: false });
  expect(r.toolsUsed.length).toBeGreaterThan(0);
  return r;
}

describe("every fixed intent returns a real answer with the owning function's figures", () => {
  it("debt_total", async () => {
    const d = (await debts(ctx)).raw;
    expect(d.debtCount).toBe(3);
    for (const q of ["how much debt do we have", "how much do we owe", "what's our total debt"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(d.total.display);
      expect(a).toContain("across 3 debts");
      for (const x of d.debts.slice(0, 3)) expect(a).toContain(`${x.name}: ${x.balance.display}`);
    }
  });
  it("debt_free", async () => {
    const d = (await debts(ctx)).raw;
    for (const q of ["when are we debt free?", "when will we pay off our debt", "how long until we're out of debt"]) {
      const a = (await real(q)).answer;
      expect(a).toMatch(/^Debt-free (in|between|as early as) [A-Z][a-z]{2} \d{4}/);
      expect(a).toContain(`Paid this month: ${d.paidThisMonth.display}`);
      expect(a).toContain(`${d.plannedRestOfMonth.display} more by month end`);
    }
  });
  it("week", async () => {
    const w = (await weekStanding(ctx)).raw.weekly!;
    for (const q of ["how much is left this week?", "how are we doing this week", "what do we have left for the week"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(`${w.left.display} left this week of ${w.amount.display}`);
      expect(a).toContain(`Spent ${w.spent.display}`);
    }
  });
  it("line", async () => {
    const w = (await weekStanding(ctx)).raw.weekly!;
    const dining = w.lines.find((l) => l.name === "Dining")!;
    for (const q of ["how are we doing on dining?", "how is dining doing", "how much is left for dining"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(`Dining this week: ${dining.left.display} left of ${dining.amount.display}`);
    }
  });
  it("over", async () => {
    const m = (await budgetMonth(ctx, {})).raw;
    for (const q of ["what is over?", "are we over budget", "which lines are over this month"]) {
      const a = (await real(q)).answer;
      expect(a).toMatch(m.overCount === 0 ? /Nothing is over this month\./ : new RegExp(m.overTotal.display.replace("$", "\\$")));
    }
  });
  it("bills", async () => {
    const b = (await bills(ctx)).raw;
    for (const q of ["what's our next bill?", "which bills are due", "are any bills late?"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(`Next bill: ${b.nextBill!.name} ${b.nextBill!.amount.display}`);
    }
  });
  it("subscriptions", async () => {
    const r = (await repeatCharges(ctx)).raw;
    for (const q of ["what subscriptions do we pay", "what recurring charges do we have", "list our subscriptions"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(`Planned bills run ${r.plannedMonthly.display} a month`);
      for (const x of r.repeats.slice(0, 4)) expect(a).toContain(`${x.merchant} ${x.amount.display}`);
    }
  });
  it("cash", async () => {
    const c = (await cash(ctx)).raw;
    for (const q of ["what is our cash low point", "how is our cash", "will we run low on money"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(`Lowest point ${c.lowPoint.display}`);
      expect(a).toContain(c.buffer.display);
    }
  });
  it("store", async () => {
    const today = householdTodayISO();
    const s = (await storeSpend(ctx, { store: "Harbor Market", from: `${today.slice(0, 7)}-01`, to: today })).raw as Awaited<ReturnType<typeof storeSpend>> extends infer R ? (R extends { raw: infer T } ? T : never) : never;
    for (const q of ["What did we spend at Harbor Market this month?", "how much did we spend at Harbor Market this month", "what have we spent on Harbor Market this month"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(`${s.total.display} at Harbor Market this month`);
    }
  });
});
