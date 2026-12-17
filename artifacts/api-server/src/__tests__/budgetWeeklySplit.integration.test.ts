// ⭐ (WSPLIT) The weekly everyday amount, split across categories. A weekly hook
// item of 70.00 split 40 / 20 / 10 plans each category its share of every
// occurrence; the item, the plan total and a household with no split are
// untouched. Invented household, invented numbers.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `test-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
const OTHER = `${OWNER}-member`;

let TEST_HOUSEHOLD_ID: string;
let ACTOR = OWNER;
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (
    req: {
      method?: string;
      originalUrl?: string;
      userId?: string;
      actualUserId?: string;
      householdId?: string;
      householdOwnerId?: string;
    },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = OWNER;
    req.actualUserId = ACTOR;
    req.householdId = TEST_HOUSEHOLD_ID;
    req.householdOwnerId = OWNER;
    await (await import("./_helpers/budgetPassesOnRead")).runBudgetPassesOnRead(req);
    next();
  },
}));

import {
  db,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  recurringItemsTable,
  settingsTable,
  weeklySplitLinesTable,
  pool,
} from "@workspace/db";
import budgetRouter from "../routes/budget";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json({ limit: "20mb" }));
app.use(budgetRouter);

let server: Server;
let baseUrl: string;
let itemId: string;
const cat: Record<"pool" | "a" | "b" | "c" | "income" | "debt", string> = {} as never;

const JUNE = "2026-06-01"; // Saturdays 6, 13, 20, 27 = 4 occurrences
const AUGUST = "2026-08-01"; // Saturdays 1, 8, 15, 22, 29 = 5 occurrences

type Bucket = { planned: string; actual: string; lineCount: number };
type Month = {
  lines: Array<{
    categoryId: string;
    categoryName: string;
    plannedAmount: string;
    planSource: string;
    plannedSource: { kind: string; bills: Array<{ id: string; name: string; amount: string; frequency: string; eventCount: number }> };
  }>;
  planBySource: { bills: Bucket; unbacked: Bucket; plannedTotal: string };
};

const month = async (m: string): Promise<Month> => {
  const res = await fetch(`${baseUrl}/budget/months/${m}`);
  expect(res.status).toBe(200);
  return (await res.json()) as Month;
};
const line = (d: Month, id: string) => {
  const l = d.lines.find((x) => x.categoryId === id);
  if (!l) throw new Error(`no line for ${id}`);
  return l;
};
const putSplit = (lines: Array<{ categoryId: string; amount: string }>) =>
  fetch(`${baseUrl}/budget/weekly-split`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines }),
  });
const getSplit = async () => (await fetch(`${baseUrl}/budget/weekly-split`)).json() as Promise<{
  weeklyItemId: string | null;
  weeklyAmount: string | null;
  lines: Array<{ categoryId: string; categoryName: string; amount: string }>;
  valid: boolean;
}>;
const storedLines = () =>
  db.select().from(weeklySplitLinesTable).where(eq(weeklySplitLinesTable.householdId, TEST_HOUSEHOLD_ID));
const body = async (r: Response) => (await r.json()) as { code?: string; lines?: unknown[] };
const GOOD = () => [
  { categoryId: cat.a, amount: "40.00" },
  { categoryId: cat.b, amount: "20.00" },
  { categoryId: cat.c, amount: "10.00" },
];

beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(OWNER)).householdId;
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
      resolve();
    });
  });
  const mk = async (name: string, kind: string, sourceKind: string, sortOrder: number) => {
    const [row] = await db
      .insert(budgetCategoriesTable)
      .values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, name, kind, sourceKind, groupName: "Everyday", sortOrder })
      .returning({ id: budgetCategoriesTable.id });
    return row!.id;
  };
  cat.pool = await mk("Weekly pool", "expense", "manual", 1);
  cat.a = await mk("Split A", "expense", "manual", 2);
  cat.b = await mk("Split B", "expense", "manual", 3);
  cat.c = await mk("Split C", "expense", "manual", 4);
  cat.income = await mk("Split income", "income", "manual", 5);
  cat.debt = await mk("Split debt", "expense", "auto_debts", 6);
  const [item] = await db
    .insert(recurringItemsTable)
    .values({
      userId: OWNER,
      householdId: TEST_HOUSEHOLD_ID,
      name: "Weekly everyday",
      kind: "bill",
      amount: "70.00",
      frequency: "weekly",
      anchorDate: "2026-06-06",
      categoryId: cat.pool,
    })
    .returning({ id: recurringItemsTable.id });
  itemId = item!.id;
  // A second, ordinary bill so the plan total has something besides the hook.
  await db.insert(recurringItemsTable).values({
    userId: OWNER,
    householdId: TEST_HOUSEHOLD_ID,
    name: "Ordinary bill",
    kind: "bill",
    amount: "33.33",
    frequency: "monthly",
    dayOfMonth: 10,
    categoryId: cat.a,
  });
  const prefs = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: itemId } } };
  await db
    .insert(settingsTable)
    .values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, preferences: prefs })
    .onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: prefs } });
});

afterAll(async () => {
  for (const t of [weeklySplitLinesTable, recurringItemsTable, budgetLinesTable, budgetMonthsTable, budgetCategoriesTable, settingsTable]) {
    await db.delete(t).where(eq(t.householdId, TEST_HOUSEHOLD_ID));
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("weekly split — a month with and without a split", () => {
  it("with no split the item's own category carries every occurrence", async () => {
    const d = await month(JUNE);
    const pool = line(d, cat.pool);
    expect(pool.plannedAmount).toBe("280.00");
    expect(pool.planSource).toBe("bills");
    expect(pool.plannedSource.bills).toEqual([
      { id: itemId, name: "Weekly everyday", amount: "280.00", frequency: "weekly", eventCount: 4 },
    ]);
    // The ordinary bill's category carries only that bill.
    expect(line(d, cat.a).plannedAmount).toBe("33.33");
    expect(await getSplit()).toEqual({ weeklyItemId: itemId, weeklyAmount: "70.00", lines: [], valid: false });
  });

  it("⭐ plans each category its share x the month's occurrences (4 and 5), and the plan total does not move", async () => {
    // August is read for the first time with the split in force; June is
    // read first without it, to compare.
    const juneBefore = await month(JUNE);
    expect((await putSplit(GOOD())).status).toBe(200);
    const june = await month(JUNE);
    const aug = await month(AUGUST);

    expect(line(june, cat.a).plannedAmount).toBe((33.33 + 160).toFixed(2));
    expect(line(june, cat.b).plannedAmount).toBe("80.00");
    expect(line(june, cat.c).plannedAmount).toBe("40.00");
    expect(line(june, cat.b).plannedSource.bills).toEqual([
      { id: itemId, name: "Weekly everyday", amount: "80.00", frequency: "weekly", eventCount: 4 },
    ]);
    expect(line(june, cat.a).plannedSource.bills.map((b) => [b.name, b.amount, b.eventCount]).sort()).toEqual([
      ["Ordinary bill", "33.33", 1],
      ["Weekly everyday", "160.00", 4],
    ]);
    expect(line(aug, cat.a).plannedAmount).toBe((33.33 + 200).toFixed(2));
    expect(line(aug, cat.b).plannedAmount).toBe("100.00");
    expect(line(aug, cat.c).plannedAmount).toBe("50.00");
    expect(line(aug, cat.c).plannedSource.bills[0]).toMatchObject({ amount: "50.00", eventCount: 5 });
    for (const id of [cat.a, cat.b, cat.c]) expect(line(june, id).planSource).toBe("bills");

    // The item's own category is not in the split and received nothing: it is
    // not bill-backed by this item any more.
    const pool = line(aug, cat.pool);
    expect(pool.plannedSource.bills).toEqual([]);
    expect(pool.plannedSource.kind).toBe("manual");
    expect(pool.planSource).toBe("unbacked");
    expect(pool.plannedAmount).toBe("0");

    // June was read before the split, so the item's own category still holds that
    // earlier snapshot; it is an unbacked line, outside the plan total.
    expect(line(june, cat.pool).planSource).toBe("unbacked");
    expect(line(june, cat.pool).plannedSource.bills).toEqual([]);

    // Nothing else moved: the plan total and the bills bucket are the same cents.
    expect(june.planBySource.plannedTotal).toBe(juneBefore.planBySource.plannedTotal);
    expect(june.planBySource.bills.planned).toBe(juneBefore.planBySource.bills.planned);
    expect(june.planBySource.plannedTotal).toBe((280 + 33.33).toFixed(2));
    expect(aug.planBySource.plannedTotal).toBe((350 + 33.33).toFixed(2));
    // The recurring item itself is untouched.
    const [item] = await db.select().from(recurringItemsTable).where(eq(recurringItemsTable.id, itemId));
    expect(item).toMatchObject({ amount: "70.00", frequency: "weekly", categoryId: cat.pool });
  });

  it("clearing restores today's behaviour, byte for byte", async () => {
    const withSplit = await month(JUNE);
    const res = await putSplit([]);
    expect(res.status).toBe(200);
    expect((await body(res)).lines).toEqual([]);
    expect(await storedLines()).toEqual([]);
    const cleared = await month(JUNE);
    expect(line(cleared, cat.pool).plannedAmount).toBe("280.00");
    expect(line(cleared, cat.pool).planSource).toBe("bills");
    expect(line(cleared, cat.a).plannedAmount).toBe("33.33");
    expect(line(cleared, cat.b).planSource).toBe("unbacked");
    expect(cleared.planBySource.plannedTotal).toBe(withSplit.planBySource.plannedTotal);
  });

  it("with a split set, then cleared, the full month response equals one never split", async () => {
    // Read once with no split ever stored, set, clear, read again.
    const before = await month(AUGUST);
    expect((await putSplit(GOOD())).status).toBe(200);
    expect((await putSplit([])).status).toBe(200);
    expect(await month(AUGUST)).toEqual(before);
  });
});

describe("weekly split — refusals write nothing", () => {
  it("refuses a sum that is off by one cent", async () => {
    const res = await putSplit([
      { categoryId: cat.a, amount: "40.00" },
      { categoryId: cat.b, amount: "20.00" },
      { categoryId: cat.c, amount: "10.01" },
    ]);
    expect(res.status).toBe(400);
    expect((await body(res)).code).toBe("invalid_split");
    expect(await storedLines()).toEqual([]);
  });

  it("refuses a zero line, a repeated category and a missing amount", async () => {
    const zero = await putSplit([{ categoryId: cat.a, amount: "70.00" }, { categoryId: cat.b, amount: "0.00" }]);
    expect(zero.status).toBe(400);
    expect((await body(zero)).code).toBe("invalid_split");
    const twice = await putSplit([{ categoryId: cat.a, amount: "35.00" }, { categoryId: cat.a, amount: "35.00" }]);
    expect(twice.status).toBe(400);
    expect((await body(twice)).code).toBe("invalid_split");
    const bad = await fetch(`${baseUrl}/budget/weekly-split`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lines: [{ categoryId: cat.a }] }),
    });
    expect(bad.status).toBe(400);
    expect(await storedLines()).toEqual([]);
  });

  it("refuses a category that is not an expense category of this household", async () => {
    for (const bad of [cat.income, cat.debt, randomUUID()]) {
      const res = await putSplit([{ categoryId: cat.a, amount: "60.00" }, { categoryId: bad, amount: "10.00" }]);
      expect(res.status).toBe(400);
      expect((await body(res)).code).toBe("not_expense_category");
    }
    expect(await storedLines()).toEqual([]);
  });

  it("a failed replace keeps the split that was there", async () => {
    expect((await putSplit(GOOD())).status).toBe(200);
    const before = await storedLines();
    const res = await putSplit([{ categoryId: cat.a, amount: "69.99" }]);
    expect(res.status).toBe(400);
    expect((await storedLines()).map((l) => [l.categoryId, l.amount]).sort()).toEqual(before.map((l) => [l.categoryId, l.amount]).sort());
    expect((await putSplit([])).status).toBe(200);
  });

  it("refuses anyone but the household owner", async () => {
    ACTOR = OTHER;
    try {
      const res = await putSplit(GOOD());
      expect(res.status).toBe(403);
      expect((await putSplit([])).status).toBe(403);
    } finally {
      ACTOR = OWNER;
    }
    expect(await storedLines()).toEqual([]);
  });
});

describe("weekly split — a split the item has outgrown", () => {
  it("is ignored by the month and reported invalid by GET", async () => {
    expect((await putSplit(GOOD())).status).toBe(200);
    const split = await getSplit();
    expect(split.valid).toBe(true);
    expect(split.lines.map((l) => [l.categoryName, l.amount])).toEqual([
      ["Split A", "40.00"],
      ["Split B", "20.00"],
      ["Split C", "10.00"],
    ]);
    // The item's amount is edited later.
    await db.update(recurringItemsTable).set({ amount: "75.00" }).where(eq(recurringItemsTable.id, itemId));
    try {
      const after = await getSplit();
      expect(after.valid).toBe(false);
      expect(after.weeklyAmount).toBe("75.00");
      expect(after.lines).toHaveLength(3);
      const d = await month(AUGUST);
      expect(line(d, cat.pool).plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: "375.00", frequency: "weekly", eventCount: 5 },
      ]);
      expect(line(d, cat.b).plannedSource.bills).toEqual([]);
      expect(line(d, cat.b).planSource).toBe("unbacked");
      // A save that no longer adds up is refused too.
      expect((await putSplit(GOOD())).status).toBe(400);
    } finally {
      await db.update(recurringItemsTable).set({ amount: "70.00" }).where(eq(recurringItemsTable.id, itemId));
    }
    expect((await getSplit()).valid).toBe(true);
    expect((await putSplit([])).status).toBe(200);
  });

  it("has no weekly item to split: GET says so and PUT refuses", async () => {
    const [s] = await db.select().from(settingsTable).where(eq(settingsTable.userId, OWNER));
    await db.update(settingsTable).set({ preferences: { budgetMay2026AmountsV1: true } }).where(eq(settingsTable.userId, OWNER));
    try {
      expect(await getSplit()).toEqual({ weeklyItemId: null, weeklyAmount: null, lines: [], valid: false });
      const res = await putSplit(GOOD());
      expect(res.status).toBe(400);
      expect((await body(res)).code).toBe("no_weekly_item");
      expect(await storedLines()).toEqual([]);
    } finally {
      await db.update(settingsTable).set({ preferences: s!.preferences }).where(eq(settingsTable.userId, OWNER));
    }
  });
});

describe("weekly split — storage", () => {
  it("moves the household's data revision on a write", async () => {
    const rev = async () =>
      Number((await pool.query(`SELECT rev FROM household_data_revisions WHERE household_id = $1`, [TEST_HOUSEHOLD_ID])).rows[0]?.rev ?? 0);
    const before = await rev();
    expect((await putSplit(GOOD())).status).toBe(200);
    expect(await rev()).toBeGreaterThan(before);
    expect((await putSplit([])).status).toBe(200);
  });
});
