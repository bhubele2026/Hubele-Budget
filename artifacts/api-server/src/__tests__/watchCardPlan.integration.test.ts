// (Watch: card plan) The card-plan stage against the real test Postgres, on an invented household: the rules API (read,
// replace, upsert, validation, household scoping), the loader, the Watch look (findings through the existing store, the
// once-per-household-day gate, de-duplication), the live report and the rows behind a line, and the migration's twin.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `cardplan-${process.pid}-${randomUUID().slice(0, 8)}`;
const STRANGER = `${OWNER}-stranger`;
const S = `cp${process.pid}`;
let HH: string;
let STRANGER_HH: string;
let CURRENT_HH = "";

const plaidCalls: string[] = [];
vi.mock("../lib/plaid", async (orig) => {
  const actual = await orig<typeof import("../lib/plaid")>();
  return { ...actual, plaid: () => { plaidCalls.push("plaid()"); throw new Error("the card plan must never call Plaid"); } };
});
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = CURRENT_HH === STRANGER_HH ? STRANGER : OWNER;
    req.actualUserId = req.userId;
    req.householdId = CURRENT_HH;
    req.householdOwnerId = req.userId;
    next();
  },
}));

import { agentFindingsTable, budgetCategoriesTable, db, plaidAccountsTable, plaidItemsTable, transactionsTable, watchRunsTable } from "@workspace/db";
import { runWatch } from "../monitor/watchRun";
import { loadCardPlanFacts } from "../monitor/cardPlan/load";
import { writeRules } from "../monitor/cardPlan/rulesIo";
import watchCardPlanRouter from "../routes/watchCardPlan";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(watchCardPlanRouter);
let server: Server;
let baseUrl: string;

const NOW = new Date("2026-12-20T18:00:00Z"); // Sunday noon in Chicago
const TODAY = "2026-12-20";
let ticks = 0;
const tick = (at: Date = NOW): Date => new Date(at.getTime() + ++ticks * 60_000);

const call = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(`${baseUrl}${p}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};

// An invented rule set: made-up bank, cards and merchants.
const RULES = {
  accounts: [
    { key: "everyday", label: "Harbor Bank Everyday ··1234", mask: "1234" },
    { key: "rewards", label: "Lakeside Rewards Card ··5678", mask: "5678" },
    { key: "oldcard", label: "Pine Old Card ··9012", mask: "9012", retiringAfter: "2026-11-30" },
    { key: "ghost", label: "Ghost Card ··0000", mask: "0000" },
  ],
  rules: [
    { ref: "groceries", kind: "merchant_account", label: "Corner Grocer", accountKey: "rewards", terms: ["Corner Grocer"] },
    { ref: "dining-credit", kind: "credit", label: "Dining credit", accountKey: "rewards", amount: 10, period: "monthly", terms: ["Bistro"] },
    { ref: "grocery-cap", kind: "cap", label: "Grocery rewards cap", accountKey: "rewards", amount: 1000, terms: ["Corner Grocer"] },
    { ref: "plan-music", kind: "plan_recurring", label: "Music Hub", terms: ["Music Hub"] },
    { ref: "payoff", kind: "expected_posting", label: "Payoff to the old card", accountKey: "oldcard", amount: 500, dueDate: "2026-12-22" },
    { ref: "ghost-credit", kind: "credit", label: "Ghost credit", accountKey: "ghost", amount: 5, period: "yearly", terms: ["bistro"] },
  ],
};

let groceryTx: string;
let interestTx: string;

async function tx(description: string, amount: number, occurredOn: string, plaidAccountId: string, extra: Record<string, unknown> = {}) {
  const [row] = await db
    .insert(transactionsTable)
    .values({ userId: OWNER, householdId: HH, occurredOn, description, amount: amount.toFixed(2), plaidAccountId, source: "plaid", pending: false, ...extra })
    .returning({ id: transactionsTable.id });
  return row!.id;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  HH = (await createTestHousehold(OWNER)).householdId;
  STRANGER_HH = (await createTestHousehold(STRANGER)).householdId;
  CURRENT_HH = HH;
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const a = server.address();
      baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
      resolve();
    });
  });
  const [item] = await db
    .insert(plaidItemsTable)
    .values({ userId: OWNER, householdId: HH, itemId: `cp-item-${randomUUID().slice(0, 6)}`, accessToken: "synthetic-no-access", institutionName: "Harbor Bank", lastSyncedAt: new Date("2026-12-20T17:00:00Z") })
    .returning({ id: plaidItemsTable.id });
  await db.insert(plaidAccountsTable).values([
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: `${S}-everyday`, name: "Harbor Bank Everyday", mask: "1234", type: "depository", subtype: "checking" },
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: `${S}-rewards`, name: "Lakeside Rewards Card", mask: "5678", type: "credit", subtype: "credit card" },
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: `${S}-old`, name: "Pine Old Card", mask: "9012", type: "credit", subtype: "credit card" },
  ]);
  const [dining] = await db.insert(budgetCategoriesTable).values({ userId: OWNER, householdId: HH, name: "Dining", kind: "expense", sourceKind: "manual", groupName: "Everyday" }).returning({ id: budgetCategoriesTable.id });
  groceryTx = await tx("CORNER GROCER #12", -42.5, "2026-12-17", `${S}-everyday`); // on the wrong account
  interestTx = await tx("PURCHASE INTEREST CHARGE", -18.4, "2026-12-18", `${S}-rewards`);
  await tx("Bistro 22", -31, "2026-12-05", `${S}-rewards`, { categoryId: dining!.id }); // uses the dining credit: it is already used
  await tx("CORNER GROCER #12", -300, "2026-03-04", `${S}-rewards`); // the cap's running tally
});

afterAll(async () => {
  vi.useRealTimers();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const openCardPlan = () =>
  db
    .select()
    .from(agentFindingsTable)
    .where(and(eq(agentFindingsTable.householdId, HH), eq(agentFindingsTable.kind, "card_plan")));

describe("the rules API", () => {
  it("is empty at first, and the report says there are no rules", async () => {
    expect((await call("GET", "/watch/card-plan/rules")).body).toEqual({ accounts: [], rules: [] });
    expect((await call("GET", "/watch/card-plan")).body.hasRules).toBe(false);
  });

  it("rejects a bad body with one plain line and writes nothing", async () => {
    const bad = [
      [{ rules: [{ ref: "x", kind: "nope", label: "X" }] }, "kind"],
      [{ rules: [{ ref: "X Y", kind: "plan_recurring", label: "X", terms: ["a"] }] }, "ref"],
      [{ rules: [{ ref: "x", kind: "merchant_account", label: "X", terms: ["a"], accountKey: "missing" }] }, "names no account"],
      [{ accounts: [{ key: "a", label: "A", retiringAfter: "2026-13-40" }] }, "retiringAfter"],
      [{ accounts: [{ key: "a", label: "A" }], rules: [{ ref: "c", kind: "credit", label: "C", accountKey: "a" }] }, "positive amount"],
      [{ rules: [{ ref: "p", kind: "plan_recurring", label: "P" }] }, "needs terms"],
    ] as const;
    for (const [body, word] of bad) {
      const r = await call("PUT", "/watch/card-plan/rules", body);
      expect(r.status).toBe(400);
      expect(r.body.error).toContain(word);
    }
    expect((await call("GET", "/watch/card-plan/rules")).body).toEqual({ accounts: [], rules: [] });
  });

  it("replaces the whole set, upserts by key / ref without touching the rest, and keeps another household's apart", async () => {
    const put = await call("PUT", "/watch/card-plan/rules", RULES);
    expect(put.status).toBe(200);
    expect(put.body.accounts).toHaveLength(4);
    expect(put.body.rules).toHaveLength(6);
    const one = await call("POST", "/watch/card-plan/rules", { rules: [{ ref: "groceries", kind: "merchant_account", label: "Corner Grocer (rewards)", accountKey: "rewards", terms: ["Corner Grocer"] }] });
    expect(one.status).toBe(200);
    const read = (await call("GET", "/watch/card-plan/rules")).body;
    expect(read.rules).toHaveLength(6);
    expect(read.rules.find((r: any) => r.ref === "groceries").label).toBe("Corner Grocer (rewards)");
    expect(read.rules.find((r: any) => r.ref === "dining-credit").amount).toBe(10);
    // another household sees nothing, and its write does not touch ours
    CURRENT_HH = STRANGER_HH;
    expect((await call("GET", "/watch/card-plan/rules")).body).toEqual({ accounts: [], rules: [] });
    await call("PUT", "/watch/card-plan/rules", { accounts: [{ key: "solo", label: "Solo" }] });
    CURRENT_HH = HH;
    expect((await call("GET", "/watch/card-plan/rules")).body.rules).toHaveLength(6);
    // a replace with fewer rows removes the others
    await call("PUT", "/watch/card-plan/rules", { accounts: RULES.accounts, rules: RULES.rules.slice(0, 2) });
    expect((await call("GET", "/watch/card-plan/rules")).body.rules.map((r: any) => r.ref)).toEqual(["dining-credit", "groceries"]);
    await call("PUT", "/watch/card-plan/rules", RULES);
  });
});

describe("the loader", () => {
  it("links accounts by last digits, marks the missing one not linked, and reads only stored rows", async () => {
    const f = (await loadCardPlanFacts(HH, TODAY, { force: true }))!;
    expect(f.accounts.map((a) => [a.key, a.linked])).toEqual(expect.arrayContaining([["everyday", true], ["rewards", true], ["oldcard", true], ["ghost", false]]));
    expect(f.cardAccountIds.sort()).toEqual([`${S}-old`, `${S}-rewards`]);
    expect(f.rows.find((r) => r.id === groceryTx)?.accountKey).toBe("everyday");
    expect(f.rules.find((r) => r.ref === "groceries")?.terms).toEqual(["corner grocer"]);
  });
});

describe("the report", () => {
  it("lists the broken, coming-up, followed and cannot-see lines, each broken line with its rows", async () => {
    const { body } = await call("GET", "/watch/card-plan");
    expect(body.hasRules).toBe(true);
    const broken = body.report.broken as Array<{ check: string; txnIds: string[] }>;
    expect(broken.find((l) => l.check === "wrong_account")?.txnIds).toEqual([groceryTx]);
    expect(broken.find((l) => l.check === "interest")?.txnIds).toEqual([interestTx]);
    expect(broken.find((l) => l.check === "posting")).toBeUndefined(); // due Dec 22, today Dec 20
    expect(body.report.comingUp.map((l: any) => l.check)).toContain("posting");
    expect(body.report.followed.map((l: any) => l.check)).toContain("credit");
    expect(body.report.cannotSee.map((l: any) => l.text)).toEqual(["Ghost credit: Ghost Card ··0000 is not linked: cannot see."]);
    expect(body.text).toContain("Broken");
    for (const l of broken) expect(l.txnIds.length).toBeGreaterThan(0);
  });

  it("opens the rows behind a line, signed so spend is positive; foreign and bad ids are refused or empty", async () => {
    const ok = await call("GET", `/watch/card-plan/rows?ids=${groceryTx},${interestTx}`);
    expect(ok.status).toBe(200);
    expect(ok.body.count).toBe(2);
    expect(ok.body.total).toBe("60.90");
    expect(ok.body.rows.map((r: any) => r.amount).sort()).toEqual(["18.40", "42.50"]);
    expect((await call("GET", "/watch/card-plan/rows?ids=nope")).status).toBe(400);
    expect((await call("GET", "/watch/card-plan/rows")).status).toBe(400);
    CURRENT_HH = STRANGER_HH;
    expect((await call("GET", `/watch/card-plan/rows?ids=${groceryTx}`)).body.count).toBe(0);
    CURRENT_HH = HH;
  });
});

describe("the Watch look", () => {
  it("files the flagged lines as findings through the existing store, once per household day, never twice", async () => {
    const first = await runWatch(HH, { trigger: "sync", ownerUserId: OWNER, now: tick() });
    expect((first.detail.card_plan as any).status).toBe("ran");
    const rows = await openCardPlan();
    const keys = rows.map((r) => r.dedupeKey).sort();
    expect(keys).toEqual(expect.arrayContaining([`card_plan:wrong:groceries`, `card_plan:interest:${interestTx}`]));
    expect(new Set(keys).size).toBe(keys.length);
    expect(rows.every((r) => r.resolvedAt === null)).toBe(true);
    const wrong = rows.find((r) => r.dedupeKey === "card_plan:wrong:groceries")!;
    expect((wrong.payload as any).facts.txnIds).toEqual([groceryTx]);
    expect(typeof (wrong.payload as any).summary).toBe("string");
    expect((first.detail.cardPlan as any).day).toBe(TODAY);

    // a second look the same day does not run the card plan again, and what it found stays open
    const second = await runWatch(HH, { trigger: "sync", ownerUserId: OWNER, now: tick() });
    expect((second.detail.card_plan as any).status).toBe("skipped");
    expect((await openCardPlan()).filter((r) => r.resolvedAt === null)).toHaveLength(rows.length);

    // a manual look runs it again: the same rows are touched, none added
    const manual = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect((manual.detail.card_plan as any).status).toBe("ran");
    expect(manual.events.filter((e) => e.kind === "card_plan" && e.event !== "bump")).toHaveLength(0);
    expect(await openCardPlan()).toHaveLength(rows.length);
  });

  it("closes a finding by itself when the cause clears (the charge moves to the planned account)", async () => {
    await db.update(transactionsTable).set({ plaidAccountId: `${S}-rewards` }).where(eq(transactionsTable.id, groceryTx));
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    const wrong = (await openCardPlan()).find((r) => r.dedupeKey === "card_plan:wrong:groceries")!;
    expect(wrong.resolvedAt).not.toBeNull();
    // the interest finding is still open
    expect((await openCardPlan()).find((r) => r.dedupeKey === `card_plan:interest:${interestTx}`)!.resolvedAt).toBeNull();
  });

  it("uses the household day: 9:30 pm Dec 31 Central (Jan 1 in UTC) is still Dec 31, and the next household day runs the check again", async () => {
    const lateNight = new Date("2027-01-01T03:30:00Z");
    const f = await loadCardPlanFacts(HH, "2026-12-31", { force: true });
    expect(f!.today).toBe("2026-12-31");
    vi.setSystemTime(lateNight);
    const r = await runWatch(HH, { trigger: "sync", ownerUserId: OWNER, now: lateNight });
    expect((r.detail.cardPlan as any).day).toBe("2026-12-31");
    const sameDay = await runWatch(HH, { trigger: "sync", ownerUserId: OWNER, now: new Date(lateNight.getTime() + 30 * 60_000) });
    expect((sameDay.detail.card_plan as any).status).toBe("skipped");
    vi.setSystemTime(new Date("2027-01-01T18:00:00Z"));
    const nextDay = await runWatch(HH, { trigger: "sync", ownerUserId: OWNER, now: new Date("2027-01-01T18:00:00Z") });
    vi.setSystemTime(NOW);
    expect((nextDay.detail.card_plan as any).status).toBe("ran");
    expect((nextDay.detail.cardPlan as any).day).toBe("2027-01-01");
  });

  it("with no rules the check is skipped and the look still succeeds", async () => {
    CURRENT_HH = STRANGER_HH;
    const r = await runWatch(STRANGER_HH, { trigger: "manual", ownerUserId: STRANGER, now: tick() });
    expect((r.detail.card_plan as any).status).toBe("skipped");
    CURRENT_HH = HH;
    const runs = await db.select().from(watchRunsTable).where(eq(watchRunsTable.householdId, STRANGER_HH));
    expect(runs.some((x) => (x.detail as any)?.error)).toBe(false);
  });

  it("never touched the bank", () => {
    expect(plaidCalls).toEqual([]);
  });
});

describe("the migration", () => {
  it("only adds: no drop, truncate or delete, and the kind CHECK only widens", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const sql = readFileSync(path.resolve(here, "../../../../lib/db/migrations/0272_card_plan.sql"), "utf8").replace(/--.*$/gm, "");
    expect(sql).not.toMatch(/drop\s+table|drop\s+column|truncate|delete\s+from/i);
    expect(sql).toContain("'card_plan'");
    expect(sql).toContain("'fees_interest'");
  });
});

describe("review fixes (stored)", () => {
  it("10 and 2. validation: mask is digits only, active is a boolean, a shared mask needs a name on each; a credit rule needs a matcher", async () => {
    const bad = [
      [{ accounts: [{ key: "a", label: "A", mask: "12ab" }] }, "mask"],
      [{ accounts: [{ key: "a", label: "A", mask: "123456789" }] }, "mask"],
      [{ accounts: [{ key: "a", label: "A" }], rules: [{ ref: "r", kind: "plan_recurring", label: "R", terms: ["x"], active: "yes" }] }, "active"],
      [{ accounts: [{ key: "a", label: "A", mask: "4321" }, { key: "b", label: "B", mask: "4321", nameContains: "beta" }] }, "share the last digits"],
      [{ accounts: [{ key: "a", label: "A", mask: "4321", nameContains: " " }, { key: "b", label: "B", mask: "4321", nameContains: "beta" }] }, "nameContains"],
      [{ accounts: [{ key: "a", label: "A" }], rules: [{ ref: "c", kind: "credit", label: "C", accountKey: "a", amount: 5, period: "monthly" }] }, "terms or categoryName"],
    ] as const;
    CURRENT_HH = STRANGER_HH;
    for (const [body, word] of bad) {
      const r = await call("PUT", "/watch/card-plan/rules", body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error).toContain(word);
    }
    const ok = await call("PUT", "/watch/card-plan/rules", { accounts: [{ key: "a", label: "A", mask: "4321", nameContains: "alpha" }, { key: "b", label: "B", mask: "4321", nameContains: "beta" }] });
    expect(ok.status).toBe(200);
    await call("PUT", "/watch/card-plan/rules", { accounts: [], rules: [] });
    CURRENT_HH = HH;
  });

  it("2. an account two plan accounts both claim is claimed by neither (both read not linked), whatever order they were stored in", async () => {
    const twinOwner = `${OWNER}-twin`;
    const twinHH = (await createTestHousehold(twinOwner)).householdId;
    const [item] = await db.insert(plaidItemsTable).values({ userId: twinOwner, householdId: twinHH, itemId: `cp-twin-${randomUUID().slice(0, 6)}`, accessToken: "synthetic-no-access", institutionName: "Harbor Bank", lastSyncedAt: new Date("2026-12-20T17:00:00Z") }).returning({ id: plaidItemsTable.id });
    await db.insert(plaidAccountsTable).values([
      { userId: twinOwner, householdId: twinHH, itemId: item!.id, accountId: `${S}-twin-a`, name: "Harbor Alpha", mask: "4321", type: "credit", subtype: "credit card" },
      { userId: twinOwner, householdId: twinHH, itemId: item!.id, accountId: `${S}-twin-b`, name: "Harbor Beta", mask: "4321", type: "credit", subtype: "credit card" },
      { userId: twinOwner, householdId: twinHH, itemId: item!.id, accountId: `${S}-solo`, name: "Harbor Solo", mask: "8765", type: "credit", subtype: "credit card" },
    ]);
    const rules = { rules: [{ ref: "r", kind: "plan_recurring", label: "R", terms: ["x"] }] };
    // stored out of key order, both claiming the same two cards (one with no name, one naming Harbor)
    await writeRules(twinHH, { accounts: [{ key: "zz", label: "Zed", mask: "4321", nameContains: "harbor" }, { key: "aa", label: "Ay", mask: "4321" }, { key: "mm", label: "Em", mask: "8765" }], ...rules } as never, true);
    const f = (await loadCardPlanFacts(twinHH, TODAY, { force: true }))!;
    expect(f.accounts.map((a) => a.key)).toEqual(["aa", "mm", "zz"]);
    expect(f.accounts.map((a) => [a.key, a.linked])).toEqual([["aa", false], ["mm", true], ["zz", false]]);
    expect(f.accounts.find((a) => a.key === "zz")!.plaidAccountIds).toEqual([]);
    // told apart by name, each is its own
    await writeRules(twinHH, { accounts: [{ key: "zz", label: "Zed", mask: "4321", nameContains: "beta" }, { key: "aa", label: "Ay", mask: "4321", nameContains: "alpha" }], ...rules } as never, true);
    const g = (await loadCardPlanFacts(twinHH, TODAY, { force: true }))!;
    expect(g.accounts.map((a) => [a.key, a.plaidAccountIds])).toEqual([["aa", [`${S}-twin-a`]], ["zz", [`${S}-twin-b`]]]);
  });

  it("9. removing every rule closes the open card-plan findings on the next look; a household that never had rules stays skipped", async () => {
    await call("PUT", "/watch/card-plan/rules", RULES);
    await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect((await openCardPlan()).some((r) => r.resolvedAt === null)).toBe(true);
    await call("PUT", "/watch/card-plan/rules", { accounts: [], rules: [] });
    const r = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect((r.detail.card_plan as any).status).toBe("ran");
    expect((await openCardPlan()).filter((x) => x.resolvedAt === null)).toHaveLength(0);
    // nothing open and no rules: skipped, exactly as before
    const again = await runWatch(HH, { trigger: "manual", ownerUserId: OWNER, now: tick() });
    expect((again.detail.card_plan as any).status).toBe("skipped");
  });
});
