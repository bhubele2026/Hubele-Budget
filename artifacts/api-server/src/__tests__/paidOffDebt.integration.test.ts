// A FINISHED DEBT keeps counting (owner, 2026-12-19): archived, balance 0, anchor above 0. It raises "% paid"; it never re-enters the plan.
// Synthetic data only.

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";

const OWNER = `paid-owner-${process.pid}-${randomUUID().slice(0, 8)}`;
const OTHER = `paid-other-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
let HH_OTHER = "";
let current = { user: OWNER, hh: () => HH };

process.env.OWNER_EMAIL = "owner@example.com";

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = current.user;
    req.actualUserId = current.user;
    req.householdId = current.hh();
    req.householdOwnerId = current.user;
    next();
  },
}));

vi.mock("@clerk/express", () => ({
  clerkClient: {
    users: {
      getUser: async (userId: string) => ({
        id: userId,
        primaryEmailAddressId: "e1",
        emailAddresses: [{ id: "e1", emailAddress: userId === OWNER ? "owner@example.com" : "member@example.com" }],
      }),
    },
  },
}));

import {
  db,
  avalancheSettingsTable,
  debtBalanceHistoryTable,
  debtLedgerEventsTable,
  debtMilestonesTable,
  debtProgressSnapshotsTable,
  debtStatementsTable,
  debtsTable,
} from "@workspace/db";
import { payoffPct } from "@workspace/avalanche-core";
import express from "express";
import debtsRouter from "../routes/debts";
import debtPlanRouter from "../routes/debtPlan";
import { createTestApp } from "./_helpers/createTestApp";
import { createTestHousehold } from "./_helpers/testHousehold";
import { writeAchievedMilestones } from "../lib/debtProgressSnapshot";
import { withPendingPayments } from "../lib/debtPending";
import { householdTodayISO } from "../lib/householdClock";

const router = express.Router();
router.use(debtsRouter);
router.use(debtPlanRouter);
const { request } = createTestApp(router);

async function wipe(householdId: string): Promise<void> {
  await db.delete(debtMilestonesTable).where(eq(debtMilestonesTable.householdId, householdId));
  await db.delete(debtProgressSnapshotsTable).where(eq(debtProgressSnapshotsTable.householdId, householdId));
  await db.delete(debtLedgerEventsTable).where(eq(debtLedgerEventsTable.householdId, householdId));
  await db.delete(debtStatementsTable).where(eq(debtStatementsTable.householdId, householdId));
  await db.delete(debtBalanceHistoryTable).where(eq(debtBalanceHistoryTable.householdId, householdId));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, householdId));
  await db.delete(avalancheSettingsTable).where(eq(avalancheSettingsTable.householdId, householdId));
}
beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  await wipe(HH);
});
beforeEach(async () => {
  current = { user: OWNER, hh: () => HH };
  await wipe(HH);
});
afterAll(async () => {
  await wipe(HH);
});

async function addDebt(o: Partial<typeof debtsTable.$inferInsert> & { name: string }) {
  const [d] = await db
    .insert(debtsTable)
    .values({ userId: OWNER, householdId: HH, balance: "3000.00", originalBalance: "5000.00", apr: "0.2249", minPayment: "85.00", type: "credit_card", ...o })
    .returning();
  return d!;
}
const pctNow = async () => {
  const rows = await db.select().from(debtsTable).where(eq(debtsTable.householdId, HH));
  return payoffPct(await withPendingPayments(HH, rows));
};
/** The plan's answer with the parts that read "% paid" taken out: what is left must not move when a finished debt is added. */
const planWithoutPct = async () => {
  const r = await request("GET", "/debt-plan");
  expect(r.status).toBe(200);
  const strip = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !/milestone|pct|percent|^asOf$/i.test(k)).map(([k, x]) => [k, strip(x)])) : v;
  return JSON.stringify(strip(r.json));
};
const activeList = async () => {
  const r = await request("GET", "/debts");
  expect(r.status).toBe(200);
  return (r.json as Array<{ id: string; status: string }>).filter((d) => d.status === "active");
};

describe("a finished debt counts as paid", () => {
  it("one archived debt at $0 with an anchor raises the % paid; the same debt with a balance, or with no anchor, changes nothing", async () => {
    await addDebt({ name: "Active A", balance: "3000.00", originalBalance: "5000.00" });
    await addDebt({ name: "Active B", balance: "1000.00", originalBalance: "1000.00", apr: "0.1", minPayment: "40.00" });
    const base = (await pctNow())!;
    expect(base).toBeCloseTo((2000 / 6000) * 100, 6);
    const fin = await addDebt({ name: "Finished", balance: "0.00", originalBalance: "4000.00", status: "archived", minPayment: "0.00" });
    const withPaid = (await pctNow())!;
    expect(withPaid).toBeCloseTo(((2000 + 4000) / (6000 + 4000)) * 100, 6);
    expect(withPaid).toBeGreaterThan(base);
    await db.update(debtsTable).set({ balance: "10.00" }).where(eq(debtsTable.id, fin.id));
    expect(await pctNow()).toBeCloseTo(base, 9);
    await db.update(debtsTable).set({ balance: "0.00", originalBalance: null }).where(eq(debtsTable.id, fin.id));
    expect(await pctNow()).toBeCloseTo(base, 9);
    await db.update(debtsTable).set({ originalBalance: "0.00" }).where(eq(debtsTable.id, fin.id));
    expect(await pctNow()).toBeCloseTo(base, 9);
  });
  it("it never re-enters the plan: the plan's answer, the active list, the minimums and the debt-free date are byte for byte the same with and without it", async () => {
    await addDebt({ name: "Active A", balance: "3000.00", originalBalance: "5000.00" });
    await addDebt({ name: "Active B", balance: "1000.00", originalBalance: "1000.00", apr: "0.1", minPayment: "40.00" });
    const before = await planWithoutPct();
    const activeBefore = JSON.stringify(await activeList());
    await addDebt({ name: "Finished", balance: "0.00", originalBalance: "4000.00", status: "archived", minPayment: "0.00" });
    expect(await planWithoutPct()).toBe(before);
    expect(JSON.stringify(await activeList())).toBe(activeBefore);
  });
  it("the milestone rows say the same percentage the spine's rule gives (the finished debt is in both)", async () => {
    await addDebt({ name: "Active A", balance: "3000.00", originalBalance: "5000.00" });
    await addDebt({ name: "Finished", balance: "0.00", originalBalance: "4000.00", status: "archived", minPayment: "0.00" });
    await writeAchievedMilestones(HH, householdTodayISO());
    const rows = await db.select().from(debtMilestonesTable).where(eq(debtMilestonesTable.householdId, HH));
    const pct = (await pctNow())!;
    expect(pct).toBeCloseTo(((2000 + 4000) / (5000 + 4000)) * 100, 6);
    expect(rows.some((r) => r.key === "pct_50")).toBe(true);
    expect(rows.some((r) => r.key === "pct_75")).toBe(false);
  });
});
