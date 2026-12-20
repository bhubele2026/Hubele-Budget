import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const TEST_USER = `test-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let TEST_HOUSEHOLD_ID: string;

// No budget passes on read: this test pins what a GET shows over rows stored at an older amount.
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = TEST_USER;
    req.actualUserId = TEST_USER;
    req.householdId = TEST_HOUSEHOLD_ID;
    req.householdOwnerId = TEST_USER;
    next();
  },
}));

import { db, householdMembersTable, householdsTable, avalancheSettingsTable, budgetCategoriesTable, budgetLinesTable, budgetMonthsTable } from "@workspace/db";
import budgetRouter from "../routes/budget";
import avalancheRouter, { resolveExtraForUser, AVALANCHE_PAYMENT_NAME, AVALANCHE_PAYMENT_GROUP } from "../routes/avalanche";
import { loadCategoryPlans } from "../lib/afford";
import { withManagedLinePlan, managedLinePlanFor } from "../lib/avalancheLinePlan";
import { readPictureLines } from "../lib/budgetPicture";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(budgetRouter);
app.use(avalancheRouter);
let server: Server;
let baseUrl: string;

// Household day: 2026-12-15 (midday in Chicago). Current month Dec; Jan and Feb are the later months; Nov is past.
const NOW = new Date("2026-12-15T18:00:00Z");
const PAST = "2026-11-01";
const CUR = "2026-12-01";
const NEXT = "2027-01-01";
const NEXT2 = "2027-02-01";
let managedId: string;
let incomeId: string;

type Detail = {
  lines: Array<{ categoryName: string; plannedAmount: string; planSource: string }>;
  summary: { expenses: { budget: string }; net: { budget: string } };
  groups: Array<{ groupName: string; plannedTotal?: string; planned?: string }>;
  planBySource: { debts: { planned: string }; plannedTotal: string; net: string };
};
const month = async (m: string): Promise<Detail> => {
  const res = await fetch(`${baseUrl}/budget/months/${m}`);
  expect(res.status).toBe(200);
  return (await res.json()) as Detail;
};
const stored = async (m: string): Promise<string | undefined> => {
  const [r] = await db
    .select()
    .from(budgetLinesTable)
    .where(and(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetLinesTable.monthStart, m), eq(budgetLinesTable.categoryId, managedId)));
  return r?.plannedAmount;
};
const setSetting = (v: string) =>
  db.update(avalancheSettingsTable).set({ manualExtra: v }).where(eq(avalancheSettingsTable.userId, TEST_USER));

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  const [m] = await db
    .insert(budgetCategoriesTable)
    .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name: AVALANCHE_PAYMENT_NAME, kind: "expense", groupName: AVALANCHE_PAYMENT_GROUP, sourceKind: "manual", sortOrder: 800 })
    .returning();
  managedId = m!.id;
  const [inc] = await db
    .insert(budgetCategoriesTable)
    .values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, name: "Test pay", kind: "income", groupName: "Income", sourceKind: "manual", sortOrder: 1 })
    .returning();
  incomeId = inc!.id;
  await db.insert(avalancheSettingsTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, manualExtra: "900.00" });
  for (const ms of [PAST, CUR, NEXT, NEXT2]) {
    await db.insert(budgetMonthsTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, monthStart: ms }).onConflictDoNothing();
    await db.insert(budgetLinesTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, monthStart: ms, categoryId: managedId, plannedAmount: "900.00" });
    await db.insert(budgetLinesTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, monthStart: ms, categoryId: incomeId, plannedAmount: "2000.00" });
  }
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const a = server.address();
      baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  for (const t of [budgetLinesTable, budgetMonthsTable, budgetCategoriesTable, avalancheSettingsTable]) {
    await db.delete(t).where(eq(t.userId, TEST_USER));
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.useRealTimers();
});

describe("the Avalanche payment line follows the setting", () => {
  it("later months read the setting; summary, group and planBySource.debts drop by exactly the difference", async () => {
    const before: Record<string, Detail> = {};
    for (const m of [NEXT, NEXT2]) before[m] = await month(m); // setting == stored: the stored view
    await setSetting("400.00");
    for (const m of [NEXT, NEXT2]) {
      const d = await month(m);
      const line = (x: Detail) => x.lines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME)!;
      expect(line(before[m]!).plannedAmount).toBe("900.00");
      expect(line(d).plannedAmount).toBe("400.00");
      expect(await stored(m)).toBe("900.00"); // a read writes nothing
      const drop = (a: string, b: string) => Math.round((Number(a) - Number(b)) * 100) / 100;
      expect(drop(before[m]!.summary.expenses.budget, d.summary.expenses.budget)).toBe(500);
      expect(drop(d.summary.net.budget, before[m]!.summary.net.budget)).toBe(500);
      expect(drop(before[m]!.planBySource.debts.planned, d.planBySource.debts.planned)).toBe(500);
      const g = (x: Detail) => x.groups.find((gr) => gr.groupName === AVALANCHE_PAYMENT_GROUP)!;
      const gv = (x: Detail) => Number((g(x) as unknown as { plannedTotal: string }).plannedTotal);
      expect(gv(before[m]!) - gv(d)).toBe(500);
    }
  });

  it("the current month reads the setting; a past month keeps what is stored", async () => {
    await setSetting("400.00");
    const cur = await month(CUR);
    expect(cur.lines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME)!.plannedAmount).toBe("400.00");
    const past = await month(PAST);
    expect(past.lines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME)!.plannedAmount).toBe("900.00");
  });

  it("changing the setting (PUT) updates stored rows for the current and later months, not past ones", async () => {
    await setSetting("900.00");
    const res = await fetch(`${baseUrl}/avalanche/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ manualExtra: "400.00" }) });
    expect(res.status).toBe(200);
    expect(await stored(PAST)).toBe("900.00");
    expect(await stored(CUR)).toBe("400.00");
    expect(await stored(NEXT)).toBe("400.00");
    expect(await stored(NEXT2)).toBe("400.00");
  });

  it("every other reader returns the month GET's figure", async () => {
    // Re-store an old amount in the later months and the current month; the setting is 400.
    await db.update(budgetLinesTable).set({ plannedAmount: "900.00" }).where(and(eq(budgetLinesTable.categoryId, managedId)));
    const get = Number((await month(CUR)).lines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME)!.plannedAmount);
    expect(get).toBe(400);
    // The /avalanche/extra headroom.
    const extra = await resolveExtraForUser(TEST_HOUSEHOLD_ID, TEST_USER);
    expect(Number(extra.plannedAvalanchePayment)).toBe(get);
    expect(Number(extra.plannedExpenses)).toBe(get);
    // "Can we afford this" category plans.
    const plans = await loadCategoryPlans(TEST_HOUSEHOLD_ID, TEST_USER, "2026-12-15");
    expect(Number(plans.find((p) => p.categoryId === managedId)!.planned)).toBe(get);
    // The watch facts' month lines.
    const rows = await withManagedLinePlan(TEST_HOUSEHOLD_ID, TEST_USER, CUR, [{ categoryId: managedId, planned: "900.00" }], "planned", "2026-12-15");
    expect(Number(rows[0]!.planned)).toBe(get);
    // The budget picture / funnel / Watch / Ask readers all read the month view's lines.
    const pic = await readPictureLines({ householdId: TEST_HOUSEHOLD_ID, householdOwnerId: TEST_USER, userId: TEST_USER }, NEXT);
    const extraLine = pic.lines.find((l) => l.name === AVALANCHE_PAYMENT_NAME)!;
    expect(Number(extraLine.plan)).toBe(get);
  });

  it("a second household's rows are untouched by the settings UPDATE", async () => {
    const OTHER = `${TEST_USER}-other`;
    const otherHh = (await createTestHousehold(OTHER)).householdId;
    const [oc] = await db
      .insert(budgetCategoriesTable)
      .values({ userId: OTHER, householdId: otherHh, name: AVALANCHE_PAYMENT_NAME, kind: "expense", groupName: AVALANCHE_PAYMENT_GROUP, sourceKind: "manual", sortOrder: 800 })
      .returning();
    await db.insert(budgetMonthsTable).values({ userId: OTHER, householdId: otherHh, monthStart: NEXT }).onConflictDoNothing();
    await db.insert(budgetLinesTable).values({ userId: OTHER, householdId: otherHh, monthStart: NEXT, categoryId: oc!.id, plannedAmount: "900.00" });
    try {
      const res = await fetch(`${baseUrl}/avalanche/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ manualExtra: "250.00" }) });
      expect(res.status).toBe(200);
      expect(await stored(NEXT)).toBe("250.00");
      const [o] = await db.select().from(budgetLinesTable).where(eq(budgetLinesTable.categoryId, oc!.id));
      expect(o!.plannedAmount).toBe("900.00");
    } finally {
      for (const t of [budgetLinesTable, budgetMonthsTable, budgetCategoriesTable]) await db.delete(t).where(eq(t.userId, OTHER));
      await db.delete(householdMembersTable).where(eq(householdMembersTable.userId, OTHER));
      await db.delete(householdsTable).where(eq(householdsTable.id, otherHh));
    }
  });

  it("a current month with NO stored managed row reads the setting", async () => {
    await setSetting("400.00");
    await db.delete(budgetLinesTable).where(and(eq(budgetLinesTable.categoryId, managedId), eq(budgetLinesTable.monthStart, CUR)));
    const d = await month(CUR);
    expect(d.lines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME)!.plannedAmount).toBe("400.00");
    expect(d.summary.expenses.budget).toBe("400.00");
    await db.insert(budgetLinesTable).values({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, monthStart: CUR, categoryId: managedId, plannedAmount: "400.00" });
  });

  it("current-month totals are unchanged when the stored row equals the setting", async () => {
    await setSetting("400.00");
    await db.update(budgetLinesTable).set({ plannedAmount: "400.00" }).where(and(eq(budgetLinesTable.categoryId, managedId), eq(budgetLinesTable.monthStart, CUR)));
    const d = await month(CUR);
    expect(d.lines.find((l) => l.categoryName === AVALANCHE_PAYMENT_NAME)!.plannedAmount).toBe("400.00");
    expect(d.summary.expenses.budget).toBe("400.00");
    expect(d.summary.net.budget).toBe("1600.00");
    expect(d.planBySource.debts.planned).toBe("400.00");
  });

  it("month boundary follows the household day, not the UTC day", async () => {
    // 2026-12-01 03:00 UTC is still 30 Nov in Chicago: December is a LATER month (follows the setting), November current.
    const lateNov = new Date("2026-12-01T03:00:00Z");
    expect(await managedLinePlanFor(TEST_USER, CUR, "2026-11-30")).toBe("400.00");
    vi.setSystemTime(lateNov);
    expect(await managedLinePlanFor(TEST_USER, PAST)).toBe("400.00"); // November is the current month
    // One day later in Chicago (07:00 UTC = 01:00 on 1 Dec): November is past, December current.
    vi.setSystemTime(new Date("2026-12-01T07:00:00Z"));
    expect(await managedLinePlanFor(TEST_USER, PAST)).toBeNull();
    expect(await managedLinePlanFor(TEST_USER, CUR)).toBe("400.00");
    vi.setSystemTime(NOW);
  });
});
