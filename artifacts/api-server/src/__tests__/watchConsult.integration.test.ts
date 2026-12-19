// (Watch W7) THE CONSULTANT, on the seeded household "Cedar Hollow" with AI off (and on: a consult question never
// reaches the model). Every figure in an answer is the owning function's figure:
//   afford   -> evaluateAfford on buildAffordBaseline (and week_standing for a named weekly line)
//   what-if  -> debtFreeRange (the call the Best cut list runs), read at its base run
//   pay first-> the plan's own order (simulate / sortDebts)
// and every answer passes the figure guard (a failed guard answers "could not answer reliably").
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, debtsTable, avalancheSettingsTable } from "@workspace/db";
import { debtFreeRange, evaluateAfford, sortDebts } from "@workspace/avalanche-core";
import { answerQuestion } from "../watch/ask/answer";
import { FIXED_FALLBACK, UNRELIABLE } from "../watch/ask/fixed";
import { weekStanding, type AskContext } from "../watch/ask/tools";
import { dollars } from "../watch/ask/figures";
import { buildAffordBaseline } from "../lib/afford";
import { loadPlanDebts, loadPlanSettings } from "../lib/debtPlan";
import { householdTodayISO } from "../lib/householdClock";
import { REFUSAL_LINE } from "../watch/consult/detect";
import { pinEnv } from "./_helpers/aiEnv";
import { seedCedarHollow, wipeSeed, type Seeded } from "./_helpers/watchAskSeed";
import { prepareBudgetCategories } from "../routes/budget";

pinEnv({ AI_PROVIDER: "fake", AI_ENABLED: undefined, AI_PAUSED: undefined });

const plaidCalls: string[] = [];
vi.mock("../lib/plaid", async (orig) => {
  const actual = await orig<typeof import("../lib/plaid")>();
  return {
    ...actual,
    plaid: () => {
      plaidCalls.push("plaid()");
      throw new Error("the consultant must never call Plaid");
    },
  };
});

const OWNER = `watch-consult-${process.pid}-${randomUUID().slice(0, 8)}`;
let S: Seeded;
let ctx: AskContext;
const ask = (text: string, channel: "app" | "sms" = "app") => answerQuestion({ householdId: S.householdId, userId: OWNER, text, channel });

beforeAll(async () => {
  S = await seedCedarHollow(OWNER);
  await prepareBudgetCategories(S.householdId, OWNER, OWNER);
  await db.insert(debtsTable).values({ userId: OWNER, householdId: S.householdId, name: "Cedar Store Card", balance: "700.00", originalBalance: "900.00", apr: "0.2", minPayment: "35.00", status: "active", dueDay: 9 });
  await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: S.householdId, manualExtra: "150.00" }).onConflictDoNothing();
  ctx = { householdId: S.householdId, ownerUserId: OWNER, userId: OWNER };
});
afterAll(async () => {
  await wipeSeed(S);
});
beforeEach(() => {
  delete process.env.AI_ENABLED;
  plaidCalls.length = 0;
});

async function real(q: string, channel: "app" | "sms" = "app") {
  const r = await ask(q, channel);
  expect(r.answer).not.toBe(UNRELIABLE);
  expect(r.answer).not.toBe(FIXED_FALLBACK);
  expect(r).toMatchObject({ mode: "fixed", capped: false });
  return r;
}

describe("can we afford", () => {
  it("yes: ties to evaluateAfford's lowest point and the buffer, and says which is the limit", async () => {
    const base = await buildAffordBaseline(S.householdId, OWNER);
    const res = evaluateAfford(base, { amount: 50 });
    expect(res.verdict).toBe("fits");
    const lowest = Math.round(Number(res.proposed.lowest) * 100);
    const buffer = Math.round(Number(base.positionInputs.cashBuffer) * 100);
    for (const q of ["can we afford $50?", "can I spend $50", "can we afford $50 today"]) {
      const a = (await real(q)).answer;
      expect(a).toMatch(/^Yes\./);
      expect(a).toContain(`checking's lowest point goes to ${dollars(lowest)}`);
      expect(a).toContain(`${dollars(Math.abs(lowest - buffer))} above the ${dollars(buffer)} buffer`);
      expect(a).toContain("The nearer limit is checking.");
    }
    expect(plaidCalls).toEqual([]);
  });

  it("no: an amount that breaks the buffer says No, with the shortfall, and that checking is the limit", async () => {
    const base = await buildAffordBaseline(S.householdId, OWNER);
    const res = evaluateAfford(base, { amount: 9000 });
    expect(["breaks_buffer", "breaks_zero"]).toContain(res.verdict);
    const lowest = Math.round(Number(res.proposed.lowest) * 100);
    const buffer = Math.round(Number(base.positionInputs.cashBuffer) * 100);
    const a = (await real("can we afford $9,000?")).answer;
    expect(a).toMatch(/^No\./);
    expect(a).toContain(`checking's lowest point goes to ${dollars(lowest)}`);
    expect(a).toContain(`${dollars(buffer - lowest)} under the ${dollars(buffer)} buffer`);
    expect(a).toContain("The limit is checking.");
  });

  it("a named weekly line: what that line has left this week, and whether the line or checking is the limit", async () => {
    const dining = (await weekStanding(ctx)).raw.weekly!.lines.find((l) => l.name === "Dining")!;
    // More than the line has left, little enough for checking: the LINE is the limit.
    const over = Math.ceil(dining.left.cents / 100) + 40;
    const a = (await real(`can I spend $${over} on dining`)).answer;
    expect(a).toMatch(/^No\./);
    expect(a).toContain(`Dining has ${dining.left.display} left this week. This is ${dollars(over * 100 - dining.left.cents)} over.`);
    expect(a).toContain("The limit is the Dining line.");
    // Within the line: yes, and it says what the line is left with.
    const small = 10;
    const b = (await real(`can I spend $${small} on dining`)).answer;
    expect(b).toMatch(/^Yes\./);
    expect(b).toContain(`Dining has ${dining.left.display} left this week. This leaves ${dollars(dining.left.cents - small * 100)}.`);
  });

  it("an amount that leaves a line almost empty is tight", async () => {
    const dining = (await weekStanding(ctx)).raw.weekly!.lines.find((l) => l.name === "Dining")!;
    const amount = Math.floor((dining.left.cents * 0.95) / 100);
    const left = dining.left.cents - amount * 100;
    expect(left * 100).toBeLessThan(dining.left.cents * 15);
    const a = (await real(`can we spend $${amount} on dining`)).answer;
    expect(a).toMatch(/^Tight\./);
  });

  it("a day: counted on that day", async () => {
    const a = (await real("can we afford $50 tomorrow")).answer;
    expect(a).toMatch(/^Yes\. \$50 on [A-Z][a-z]{2} \d{1,2}:/);
  });

  it("no amount: asks for it, no figure", async () => {
    expect((await real("can we afford it")).answer).toBe("Say the dollar amount in the question, with a dollar sign.");
  });

  it("never suggests raising a budget, in any answer", async () => {
    for (const q of ["can we afford $9,000?", "can I spend $400 on dining", "can we afford $50"]) {
      expect((await real(q)).answer).not.toMatch(/\b(rais|increas|bump|bigger budget|more budget)/i);
    }
  });
});

describe("what if", () => {
  it("pay more a month: whole months sooner and interest saved tie to debtFreeRange's base run", async () => {
    const [debts, plan] = await Promise.all([loadPlanDebts(S.householdId), loadPlanSettings(OWNER)]);
    const startISO = householdTodayISO().slice(0, 7);
    const base = debtFreeRange(debts.sim, plan.extraMonthly, 0, { startISO }).runs[0]!;
    const more = debtFreeRange(debts.sim, plan.extraMonthly + 100, 0, { startISO }).runs[0]!;
    const num = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
    const days = num(base.debtFreeMonth!) - num(more.debtFreeMonth!);
    const saved = Math.round((base.totalInterest! - more.totalInterest!) * 100);
    expect(days).toBeGreaterThan(0);
    for (const q of ["what if we pay $100 more a month", "what if we paid an extra $100 a month"]) {
      const a = (await real(q)).answer;
      expect(a).toContain(`Paying $100 a month more: debt-free ${days} ${days === 1 ? "month" : "months"} sooner`);
      expect(a).toContain(`Interest saved: ${dollars(saved)}.`);
    }
  });

  it("cut from a line: same engine, names the line, counts the cut as a month's extra", async () => {
    const [debts, plan] = await Promise.all([loadPlanDebts(S.householdId), loadPlanSettings(OWNER)]);
    const startISO = householdTodayISO().slice(0, 7);
    const base = debtFreeRange(debts.sim, plan.extraMonthly, 0, { startISO }).runs[0]!;
    const more = debtFreeRange(debts.sim, plan.extraMonthly + 40, 0, { startISO }).runs[0]!;
    const num = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
    const days = num(base.debtFreeMonth!) - num(more.debtFreeMonth!);
    const a = (await real("what if we cut $40 from dining")).answer;
    expect(a).toContain("Cutting $40 a month from Dining");
    if (days > 0) expect(a).toContain(`${days} ${days === 1 ? "month" : "months"} sooner`);
    else expect(a).toContain("does not move the debt-free month");
  });

  it("a weekly amount is counted the way the Best cut list counts a week (4.33 a month)", async () => {
    const a = (await real("what if we cut $20 a week from gas")).answer;
    expect(a).toContain("Cutting $20 a week");
    expect(a).toContain("about $87 a month");
  });
});

describe("which debt first", () => {
  it("is the plan's order: the highest rate, its rate, and the debt after it", async () => {
    const debts = await loadPlanDebts(S.householdId);
    const order = sortDebts(debts.sim);
    expect(order[0]!.name).toBe("Harbor Card");
    for (const q of ["which card do we pay first", "which debt next?", "which debt should we pay next"]) {
      const a = (await real(q)).answer;
      expect(a).toContain("Pay Harbor Card first: the highest rate, 23.99%.");
      expect(a).toContain("It has $3,200 owed.");
      expect(a).toContain(`Then ${order[1]!.name}, ${Math.round(order[1]!.apr * 10000) / 100}%.`);
    }
  });
});

describe("the refusal", () => {
  it("answers one fixed line, with AI off and with AI on", async () => {
    for (const q of ["should I open a 0% card", "is a balance transfer worth it", "what stock should we buy", "which card should we spend on for points"]) {
      const a = await real(q);
      expect(a.answer).toBe(REFUSAL_LINE);
      expect(a.toolsUsed).toEqual([]);
    }
    process.env.AI_ENABLED = "true";
    const r = await ask("should we invest in crypto");
    expect(r).toMatchObject({ mode: "fixed", answer: REFUSAL_LINE });
  });
});

describe("(Final review) D10d, D11, D12", () => {
  it("D10d: an amount said as recurring is checked once, and the answer says so", async () => {
    const a = (await real("can we afford a $400 car payment?")).answer;
    expect(a).toContain("Checked as one payment, not every month.");
    expect((await real("can we afford $50?")).answer).not.toContain("Checked as one payment");
  });

  it("D10b: a what-if about savings gets the one scope line", async () => {
    const r = await ask("What if we put $200 a month into savings?");
    expect(r.answer).toBe("H2's what-if only covers the debt plan.");
  });

  it("D10c: ordinary things are answered, not refused", async () => {
    for (const q of ["Can we afford the mortgage payment of $1,800", "Can we afford a $120 insurance policy renewal?", "Can we afford a new credit card bill of $200?", "Can I afford cash back at Walmart, $40?", "Can we put $50 on the new card for school shoes?"]) {
      const a = (await real(q)).answer;
      expect(a, q).toMatch(/^(Yes|Tight|No)\./);
    }
  });

  it("D11: a cut is capped at the line's amount, and says so", async () => {
    const dining = (await weekStanding(ctx)).raw.weekly!.lines.find((l) => l.name === "Dining")!;
    const amount = dining.amount.cents;
    const a = (await real("What if we cut $5,000 a week from dining")).answer;
    expect(a).toContain(`Cutting ${dollars(amount)} a week from Dining`);
    expect(a).toContain(`Dining is ${dollars(amount)} a week, so H2 counted ${dollars(amount)}.`);
    // Under the line's amount nothing is capped.
    const b = (await real("What if we cut $5 a week from dining")).answer;
    expect(b).not.toContain("so H2 counted");
  });

  it("D12: 'this month's debt extra' names the month when the cut falls in a later one", async () => {
    const { cutMonthWords } = await import("../watch/consult/answer");
    expect(cutMonthWords("2027-01", "2026-12-19")).toBe("January's");
    expect(cutMonthWords("2026-12", "2026-12-19")).toBe("this month's");
    expect(cutMonthWords(null, "2026-12-19")).toBe("this month's");
  });
});

describe("how did the week go", () => {
  it("answers the last full week from the review's own figures", async () => {
    const a = (await real("how did the week go")).answer;
    expect(a).toMatch(/^Last week, [A-Z][a-z]{2} \d{1,2} to [A-Z][a-z]{2} \d{1,2}:/);
    expect(a).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
  it("where are we", async () => {
    expect((await real("where are we")).answer).toMatch(/^Last week,/);
  });
  it("D8: when a stored review exists for the last full week, Ask reads IT (never a second live calculation)", async () => {
    const { lastFullWeek } = await import("../lib/watch/weekReview");
    const { watchWeekReviewsTable } = await import("@workspace/db");
    const { weekStart, weekEnd } = lastFullWeek(householdTodayISO());
    const stored = {
      version: 1, weekStart, weekEnd,
      lines: [{ categoryId: "x", name: "Dining", amountCents: 6000, spentCents: 9100 }],
      total: { spentCents: 9100, amountCents: 6000 }, transactionCount: 4,
      debt: { endCents: null, startCents: null, changeCents: null, paidCents: null }, wins: [], plan: null,
    };
    await db.insert(watchWeekReviewsTable).values({ householdId: S.householdId, weekStart, weekEnd, facts: stored });
    try {
      const a = (await real("how did the week go")).answer;
      // $91 of $60, $31 over: the stored figures, not whatever the ledger would give now.
      expect(a).toContain("$91 of $60, $31 over");
      expect(a).toContain("Over: Dining $31.");
    } finally {
      await db.delete(watchWeekReviewsTable).where(eq(watchWeekReviewsTable.householdId, S.householdId));
    }
  });
});

describe("channels", () => {
  it("a text answer is at most 3 lines and 320 characters and passes the guard", async () => {
    for (const q of ["can I spend $400 on dining", "what if we pay $100 more a month", "which card do we pay first", "how did the week go"]) {
      const r = await real(q, "sms");
      expect(r.answer.split("\n").length).toBeLessThanOrEqual(3);
      expect(r.answer.length).toBeLessThanOrEqual(320);
    }
  });
  it("no consult question makes a Plaid call", async () => {
    for (const q of ["can we afford $90", "what if we cut $30 from dining", "which debt next", "where are we", "is crypto worth it"]) await real(q);
    expect(plaidCalls).toEqual([]);
  });
});
