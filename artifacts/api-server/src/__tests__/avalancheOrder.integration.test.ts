// ⭐ (STAGE 11) THE PAYOFF ORDER IS HIGHEST INTEREST FIRST, ALWAYS.
//
// `avalancheOrder.integration.before.json` holds a digest of what the app served BEFORE the smallest-balance
// option was removed (stored order = highest interest first): the weekly plan (`GET /avalanche/weekly`), every
// avalanche and debt payment on the forecast, and the debt plan's range, next payments and milestones, for a
// weekly household and a monthly one. After the change every digest must be the same. Also asserted:
//   - a household whose stored order says smallest balance gets exactly the highest-interest schedule;
//   - no API request can set an order, and the settings no longer carry one.
// Invented figures only.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `aval-order-${process.pid}-${randomUUID().slice(0, 8)}`;
const MEMBER = `${OWNER}-member`;
let HH = "";
let ACTOR = OWNER;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = ACTOR;
    req.actualUserId = ACTOR;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import {
  db,
  avalancheSettingsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  debtsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  recurringItemsTable,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
} from "@workspace/db";
import avalancheRouter from "../routes/avalanche";
import debtPlanRouter from "../routes/debtPlan";
import forecastRouter from "../routes/forecast";
import { computeCashSignal } from "../lib/cashSignal";
import { AVALANCHE_EXTRA_EVENT_ITEM_ID, AVALANCHE_EXTRA_LABEL } from "../lib/debtMinSchedule";
import { createTestHousehold } from "./_helpers/testHousehold";
import { readFileSync } from "node:fs";
import { dump, sha } from "./_fixtures/orderDigest";


// Tuesday 2026-11-10, midday in Chicago.
const NOW = new Date("2026-11-10T18:00:00Z");
const BUFFER = 500;

// Invented figures: four cards tied on the top APR, one with no minimum, one
// due on the 31st, a store loan and a large low-APR loan last.
const DEBTS = [
  { key: "a", name: "Card A", balance: "2000.00", apr: "0.2500", minPayment: "100", dueDay: 10 },
  { key: "b", name: "Card B", balance: "3000.00", apr: "0.2500", minPayment: "200", dueDay: 5 },
  { key: "c", name: "Card C", balance: "4000.00", apr: "0.2500", minPayment: "150", dueDay: 12 },
  { key: "d", name: "Card D", balance: "6000.00", apr: "0.2500", minPayment: "300", dueDay: 31 },
  { key: "e", name: "Card E", balance: "2500.00", apr: "0.2000", minPayment: "0", dueDay: 20 },
  { key: "store", name: "Store loan", balance: "2400.00", apr: "0.1500", minPayment: "120", dueDay: 8 },
  { key: "personal", name: "Personal loan", balance: "20000.00", apr: "0.1000", minPayment: "800", dueDay: 3 },
] as const;
const debtId: Record<string, string> = {};

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(avalancheRouter);
app.use(forecastRouter);
app.use(debtPlanRouter);
let server: Server;
let baseUrl = "";

async function call<T = any>(method: string, p: string, body?: unknown): Promise<{ status: number; body: T }> {
  const r = await fetch(`${baseUrl}${p}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: (await r.json()) as T };
}

async function cleanup(): Promise<void> {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.householdId, HH));
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, HH));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await db.delete(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, OWNER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, OWNER));
  await db.delete(budgetLinesTable).where(eq(budgetLinesTable.householdId, HH));
  await db.delete(budgetMonthsTable).where(eq(budgetMonthsTable.householdId, HH));
  await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, HH));
}

async function seed(cadence: "weekly" | "monthly", stored: string = "avalanche"): Promise<void> {
  await db.insert(forecastSettingsTable).values({
    userId: OWNER,
    householdId: HH,
    daysAhead: 90,
    cashBuffer: String(BUFFER),
    bankSnapshotBalance: "2500",
    bankSnapshotAt: new Date("2026-11-10T15:00:00Z"),
    bankSnapshotSource: "manual",
  });
  const item = (over: Partial<typeof recurringItemsTable.$inferInsert>) => ({
    userId: OWNER,
    householdId: HH,
    kind: "expense",
    frequency: "monthly",
    active: "true",
    createdAt: new Date("2026-01-01T18:00:00Z"),
    ...over,
  });
  await db.insert(recurringItemsTable).values([
    // Every other Friday from 11/13: 4/2, 4/16 and 4/30 make April 2027 a three-payday month.
    item({ name: "Paycheck", kind: "income", amount: "4000", frequency: "biweekly", anchorDate: "2026-11-13" }),
    // Set up this month: nothing before today is owed.
    item({ name: "Rent", amount: "2600", dayOfMonth: 1, anchorDate: "2026-12-01" }),
    item({ name: "Mid-month bills", amount: "1450", dayOfMonth: 15, anchorDate: "2026-11-15" }),
  ] as Array<typeof recurringItemsTable.$inferInsert>);
  for (const d of DEBTS) {
    const [row] = await db
      .insert(debtsTable)
      .values({
        userId: OWNER,
        householdId: HH,
        name: d.name,
        type: "credit_card",
        balance: d.balance,
        apr: d.apr,
        minPayment: d.minPayment,
        dueDay: d.dueDay,
        status: "active",
        // Entered today: no minimum before today is owed.
        createdAt: new Date("2026-11-10T15:00:00Z"),
      })
      .returning();
    debtId[d.key] = row!.id;
  }
  await db.insert(avalancheSettingsTable).values({
    userId: OWNER,
    householdId: HH,
    strategy: stored,
    manualExtra: "2600",
    extraCadence: cadence,
    extraWeekday: 5,
    updatedAt: new Date("2026-11-01T18:00:00Z"),
  });
}

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await cleanup();
  await new Promise<void>((res) => server.close(() => res()));
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  ACTOR = OWNER;
  await cleanup();
});
afterEach(() => {
  vi.useRealTimers();
});


function normalise(v: unknown): unknown {
  let s = JSON.stringify(v);
  for (const [k, id] of Object.entries(debtId)) s = s.split(id).join(`<${k}>`);
  return JSON.parse(s);
}

/** Everything the payoff order can move, read through the real routes and the real ledger. */
async function capture(): Promise<Record<string, unknown>> {
  const weekly = (await call("GET", "/avalanche/weekly")).body;
  const sig = await computeCashSignal(HH, OWNER, { horizonDays: 400 });
  const payments = (sig.events ?? [])
    .filter((e) => e.itemId === AVALANCHE_EXTRA_EVENT_ITEM_ID || e.itemId.startsWith("debt:"))
    .map((e) => ({ date: e.date, itemId: e.itemId, label: e.label, amount: e.amount }));
  const plan = (await call("GET", "/debt-plan")).body as Record<string, unknown>;
  const debtPlan = {
    extraMonthly: plan.extraMonthly,
    // `assumptions` lists the minimums in database row order, which is not stable between runs: left out.
    range: { ...(plan.range as Record<string, unknown>), assumptions: undefined },
    planned60d: plan.planned60d,
    milestones: plan.milestones,
  };
  return normalise({ weekly, payments, debtPlan }) as Record<string, unknown>;
}

const BEFORE = JSON.parse(readFileSync(new URL("./_fixtures/avalancheOrder.integration.before.json", import.meta.url), "utf8")) as Record<
  string,
  { sha: Record<string, string>; summary: Record<string, unknown> }
>;

function digestsOf(out: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, sha(v)]));
}

for (const cadence of ["weekly", "monthly"] as const) {
  describe(`STAGE 11 — payoff order, ${cadence} household`, () => {
    it("serves the schedule it served before the option was removed", async () => {
      await seed(cadence);
      const out = await capture();
      for (const [k, v] of Object.entries(out)) dump(`integration-${cadence}-${k}`, v);
      expect(digestsOf(out)).toEqual(BEFORE[cadence]!.sha);
    });

    it("a stored smallest-balance order is ignored: the same schedule as highest interest", async () => {
      await seed(cadence);
      const normal = await capture();
      await cleanup();
      await seed(cadence, "snowball");
      const stored = await capture();
      expect(stored).toEqual(normal);
      await cleanup();
      await seed(cadence, "anything-else");
      expect(await capture()).toEqual(normal);
    });

    it("the schedule changes with the debts, not with a stored order (the fixture can tell the orders apart)", async () => {
      await seed(cadence);
      const first = await capture();
      // Making the smallest balance the highest APR moves the first payment's target; the order is by interest.
      await db.update(debtsTable).set({ apr: "0.3500" }).where(eq(debtsTable.id, debtId.store!));
      const moved = await capture();
      expect(sha(moved)).not.toBe(sha(first));
    });
  });
}

describe("STAGE 11 — no API request can set an order", () => {
  it("PUT /avalanche/settings ignores a strategy in the body and the settings carry none", async () => {
    await seed("weekly");
    const before = await call("GET", "/avalanche/settings");
    expect(before.body).not.toHaveProperty("strategy");
    const put = await call("PUT", "/avalanche/settings", { strategy: "snowball", manualExtra: "2600.00" });
    expect(put.status).toBe(200);
    expect(put.body).not.toHaveProperty("strategy");
    const [row] = await db.select().from(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, OWNER));
    expect(row!.strategy).toBe("avalanche");
    // …and the schedule is untouched: the one it served before the option was removed.
    expect(digestsOf(await capture())).toEqual(BEFORE.weekly!.sha);
  });

  it("the debt plan carries no strategy and no comparison", async () => {
    await seed("monthly");
    const plan = (await call("GET", "/debt-plan")).body as Record<string, unknown>;
    expect(plan).not.toHaveProperty("strategy");
    expect(plan).not.toHaveProperty("comparison");
  });
});
