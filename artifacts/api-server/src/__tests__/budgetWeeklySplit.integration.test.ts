// ⭐ (WSPLIT) The weekly everyday amount, split across categories. A weekly hook
// item of 70.00 split 40 / 20 / 10 plans each category its share of every
// occurrence; the item, the plan total and a household with no split are
// untouched. Invented household, invented numbers.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `test-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
const OTHER = `${OWNER}-member`;
const STRANGER = `${OWNER}-stranger`;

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
import avalancheRouter from "../routes/avalanche";
import forecastRouter from "../routes/forecast";
import { householdTodayISO } from "../lib/householdClock";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json({ limit: "20mb" }));
app.use(budgetRouter);
app.use(avalancheRouter);
app.use(forecastRouter);

let server: Server;
let baseUrl: string;
let itemId: string;
let strangerHousehold: string;
let strangerCat: string;
const extra: Record<"avalanche" | "excluded", string> = {} as never;
const cat: Record<"pool" | "a" | "b" | "c" | "income" | "debt", string> = {} as never;

// ⭐ (STAGE 10) The weekly item counts BY DAYS in the month plan: 70.00 x days / 7.
const JUNE = "2026-06-01"; // 30 days = 300.00; Saturdays 6, 13, 20, 27 = 4 occurrences
const AUGUST = "2026-08-01"; // 31 days = 310.00; Saturdays 1, 8, 15, 22, 29 = 5 occurrences

type Bucket = { planned: string; actual: string; lineCount: number };
type Month = {
  lines: Array<{
    categoryId: string;
    categoryName: string;
    plannedAmount: string;
    planSource: string;
    plannedSource: { kind: string; bills: Array<{ id: string; name: string; amount: string; frequency: string; eventCount: number; basis?: string; daysInMonth?: number; weeklyAmount?: string }> };
  }>;
  planBySource: { bills: Bucket; unbacked: Bucket; plannedTotal: string };
  summary: { expenses: { budget: string } };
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
const SPLIT_FROM = "2026-06-01";
/** PUT; a stored split is then dated SPLIT_FROM (the clock's own date would put these test months before it) unless `keepDate`. */
const putSplit = async (lines: Array<{ categoryId: string; amount: string }>, keepDate = false) => {
  const res = await fetch(`${baseUrl}/budget/weekly-split`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines }),
  });
  if (res.ok && lines.length > 0 && !keepDate) {
    await db.update(weeklySplitLinesTable).set({ effectiveFrom: SPLIT_FROM }).where(eq(weeklySplitLinesTable.householdId, TEST_HOUSEHOLD_ID));
  }
  return res;
};
const redate = (from: string) =>
  db.update(weeklySplitLinesTable).set({ effectiveFrom: from }).where(eq(weeklySplitLinesTable.householdId, TEST_HOUSEHOLD_ID));
const pinMonth = async (m: string, pinned: boolean) => {
  const res = await fetch(`${baseUrl}/budget/months/${m}/pin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pinned }),
  });
  expect(res.status).toBe(200);
};
const pinLine = async (m: string, categoryId: string) => {
  const res = await fetch(`${baseUrl}/budget/lines/pin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ monthStart: m, categoryId, pinned: true }),
  });
  expect(res.status).toBe(200);
};
const storedBudgetLines = async (m: string) =>
  (await db.select().from(budgetLinesTable).where(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID)))
    .filter((l) => l.monthStart === m)
    .map((l) => [l.categoryId, l.plannedAmount, l.pinned] as const)
    .sort();
const wipeMonth = async (m: string) => {
  await db.delete(budgetLinesTable).where(and(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetLinesTable.monthStart, m)));
  await db.delete(budgetMonthsTable).where(and(eq(budgetMonthsTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetMonthsTable.monthStart, m)));
};
const getSplit = async () => (await fetch(`${baseUrl}/budget/weekly-split`)).json() as Promise<{
  effectiveFrom: string | null;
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
  extra.avalanche = await mk("Avalanche payment", "expense", "manual", 7);
  const [hidden] = await db
    .insert(budgetCategoriesTable)
    .values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, name: "Split hidden", kind: "expense", sourceKind: "manual", groupName: "Everyday", excludeFromBudget: true })
    .returning({ id: budgetCategoriesTable.id });
  extra.excluded = hidden!.id;
  strangerHousehold = (await createTestHousehold(STRANGER)).householdId;
  const [foreign] = await db
    .insert(budgetCategoriesTable)
    .values({ userId: STRANGER, householdId: strangerHousehold, name: "Split foreign", kind: "expense", sourceKind: "manual", groupName: "Everyday" })
    .returning({ id: budgetCategoriesTable.id });
  strangerCat = foreign!.id;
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
  await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, strangerHousehold));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("weekly split — a month with and without a split", () => {
  it("with no split the item's own category carries every occurrence", async () => {
    const d = await month(JUNE);
    const pool = line(d, cat.pool);
    expect(pool.plannedAmount).toBe("300.00");
    expect(pool.planSource).toBe("bills");
    expect(pool.plannedSource.bills).toEqual([
      { id: itemId, name: "Weekly everyday", amount: "300.00", frequency: "weekly", eventCount: 4, basis: "days", daysInMonth: 30, weeklyAmount: "70.00" },
    ]);
    // The ordinary bill's category carries only that bill.
    expect(line(d, cat.a).plannedAmount).toBe("33.33");
    expect(await getSplit()).toEqual({ weeklyItemId: itemId, weeklyAmount: "70.00", effectiveFrom: null, lines: [], valid: false });
  });

  it("⭐ plans each category its share x the month's occurrences (4 and 5), and the plan total does not move", async () => {
    // August is read for the first time with the split in force; June is
    // read first without it, to compare.
    const juneBefore = await month(JUNE);
    expect((await putSplit(GOOD())).status).toBe(200);
    const june = await month(JUNE);
    const aug = await month(AUGUST);

    // June 30 days = 300.00 over 40/20/10: 171.43 / 85.71 / 42.86 (largest remainder gives A and C the 2 spare cents).
    expect(line(june, cat.a).plannedAmount).toBe((33.33 + 171.43).toFixed(2));
    expect(line(june, cat.b).plannedAmount).toBe("85.71");
    expect(line(june, cat.c).plannedAmount).toBe("42.86");
    expect(line(june, cat.b).plannedSource.bills).toEqual([
      { id: itemId, name: "Weekly everyday", amount: "85.71", frequency: "weekly", eventCount: 4, basis: "days", daysInMonth: 30, weeklyAmount: "20.00" },
    ]);
    expect(line(june, cat.a).plannedSource.bills.map((b) => [b.name, b.amount, b.eventCount]).sort()).toEqual([
      ["Ordinary bill", "33.33", 1],
      ["Weekly everyday", "171.43", 4],
    ]);
    // August 31 days = 310.00: 177.14 / 88.57 / 44.29.
    expect(line(aug, cat.a).plannedAmount).toBe((33.33 + 177.14).toFixed(2));
    expect(line(aug, cat.b).plannedAmount).toBe("88.57");
    expect(line(aug, cat.c).plannedAmount).toBe("44.29");
    expect(line(aug, cat.c).plannedSource.bills[0]).toMatchObject({ amount: "44.29", eventCount: 5 });
    for (const id of [cat.a, cat.b, cat.c]) expect(line(june, id).planSource).toBe("bills");

    // The item's own category is not in the split and received nothing: it stays
    // bill-backed by the item at 0.00, so no stored or carried-forward plan resurfaces.
    for (const d of [june, aug]) {
      const pool = line(d, cat.pool);
      expect(pool.plannedAmount).toBe("0.00");
      expect(pool.planSource).toBe("bills");
      expect(pool.plannedSource.kind).toBe("bills");
      expect(pool.plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: "0.00", frequency: "weekly", eventCount: 0, basis: "days", daysInMonth: d === june ? 30 : 31, weeklyAmount: "70.00" },
      ]);
    }

    // Nothing else moved: the plan total and the bills bucket are the same cents.
    expect(june.planBySource.plannedTotal).toBe(juneBefore.planBySource.plannedTotal);
    expect(june.planBySource.bills.planned).toBe(juneBefore.planBySource.bills.planned);
    expect(june.planBySource.plannedTotal).toBe((300 + 33.33).toFixed(2));
    expect(aug.planBySource.plannedTotal).toBe((310 + 33.33).toFixed(2));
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
    expect(line(cleared, cat.pool).plannedAmount).toBe("300.00");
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
        { id: itemId, name: "Weekly everyday", amount: "332.14", frequency: "weekly", eventCount: 5, basis: "days", daysInMonth: 31, weeklyAmount: "75.00" },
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
      expect(await getSplit()).toEqual({ weeklyItemId: null, weeklyAmount: null, effectiveFrom: null, lines: [], valid: false });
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

describe("weekly split — a pinned month or line is exactly what it was without a split", () => {
  it("a month pinned BEFORE the split is set", async () => {
    await pinMonth("2026-07-01", true);
    const before = await month("2026-07-01");
    expect((await putSplit(GOOD())).status).toBe(200);
    expect(await month("2026-07-01")).toEqual(before);
    expect((await putSplit([])).status).toBe(200);
    expect(await month("2026-07-01")).toEqual(before);
  });

  it("a month pinned AFTER the split is set; and the pin stores the same lines as without a split", async () => {
    const m = "2026-10-01";
    expect((await putSplit(GOOD())).status).toBe(200);
    await pinMonth(m, true);
    const pinnedWithSplit = await month(m);
    const storedWithSplit = await storedBudgetLines(m);
    expect(storedWithSplit.length).toBeGreaterThan(0);
    expect((await putSplit([])).status).toBe(200);
    expect(await month(m)).toEqual(pinnedWithSplit);
    // The pin's rows, written again with no split at all, are the same rows.
    await wipeMonth(m);
    await pinMonth(m, true);
    expect(await storedBudgetLines(m)).toEqual(storedWithSplit);
  });

  it("a single pinned line on a split category", async () => {
    const m = "2026-11-01";
    await pinLine(m, cat.a);
    const before = await month(m);
    expect((await putSplit(GOOD())).status).toBe(200);
    expect(await month(m)).toEqual(before);
    expect((await putSplit([])).status).toBe(200);
  });

  it("a single pinned line on the item's own category", async () => {
    const m = "2026-12-01";
    await pinLine(m, cat.pool);
    const before = await month(m);
    expect((await putSplit(GOOD())).status).toBe(200);
    expect(await month(m)).toEqual(before);
    expect((await putSplit([])).status).toBe(200);
  });
});

describe("weekly split — stored hand-planned lines", () => {
  it("the own category stays at 0.00 bills; split categories replace their hand-planned lines; the plan total is the same", async () => {
    const m = "2026-09-01"; // 30 days = 300.00; Saturdays 5, 12, 19, 26
    await db.insert(budgetMonthsTable).values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, monthStart: m }).onConflictDoNothing();
    await db.insert(budgetLinesTable).values(
      [
        [cat.pool, "999.00"],
        [cat.a, "11.00"],
        [cat.b, "22.00"],
        [cat.c, "33.00"],
      ].map(([categoryId, plannedAmount]) => ({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, monthStart: m, categoryId: categoryId!, plannedAmount: plannedAmount! })),
    );
    const without = await month(m);
    expect(line(without, cat.pool).plannedAmount).toBe("300.00");
    expect((await putSplit(GOOD())).status).toBe(200);
    const withSplit = await month(m);
    const poolLine = line(withSplit, cat.pool);
    expect(poolLine.plannedAmount).toBe("0.00");
    expect(poolLine.planSource).toBe("bills");
    expect(line(withSplit, cat.b).plannedAmount).toBe("85.71");
    expect(line(withSplit, cat.c).plannedAmount).toBe("42.86");
    expect(line(withSplit, cat.a).plannedAmount).toBe((33.33 + 171.43).toFixed(2));
    expect(withSplit.planBySource.plannedTotal).toBe(without.planBySource.plannedTotal);
    expect(withSplit.planBySource.bills.planned).toBe(without.planBySource.bills.planned);
    // The stale 999.00 is nowhere in the month's expense budget.
    const expenseLines = withSplit.lines.filter((l) => [cat.pool, cat.a, cat.b, cat.c].includes(l.categoryId));
    expect(expenseLines.some((l) => l.plannedAmount === "999.00")).toBe(false);
    expect(Number(withSplit.summary.expenses.budget)).toBeLessThan(Number(without.summary.expenses.budget) + 999);
    expect(Number(withSplit.summary.expenses.budget)).toBeLessThan(999);
    expect((await putSplit([])).status).toBe(200);
  });
});

describe("weekly split — which categories a split may name", () => {
  it("refuses the Avalanche payment line, an excluded category, and another household's category; writes nothing", async () => {
    for (const bad of [extra.avalanche, extra.excluded, strangerCat]) {
      const res = await putSplit([{ categoryId: cat.a, amount: "60.00" }, { categoryId: bad, amount: "10.00" }]);
      expect(res.status).toBe(400);
      expect((await body(res)).code).toBe("not_expense_category");
    }
    expect(await storedLines()).toEqual([]);
  });

  it("a split is ignored when the weekly item is income, or its own category is not an expense category", async () => {
    expect((await putSplit(GOOD())).status).toBe(200);
    try {
      await db.update(recurringItemsTable).set({ kind: "income" }).where(eq(recurringItemsTable.id, itemId));
      const income = await month(JUNE);
      expect(line(income, cat.b).plannedSource.bills).toEqual([]);
      await db.update(recurringItemsTable).set({ kind: "bill", categoryId: cat.debt }).where(eq(recurringItemsTable.id, itemId));
      const debt = await month(JUNE);
      expect(line(debt, cat.b).plannedSource.bills).toEqual([]);
    } finally {
      await db.update(recurringItemsTable).set({ kind: "bill", categoryId: cat.pool }).where(eq(recurringItemsTable.id, itemId));
      expect((await putSplit([])).status).toBe(200);
    }
  });
});

describe("weekly split — the date it takes effect", () => {
  it("a new split starts the first of the household's current month; replacing keeps the date; clearing removes it", async () => {
    expect((await putSplit(GOOD(), true)).status).toBe(200);
    expect((await getSplit()).effectiveFrom).toBe(`${householdTodayISO().slice(0, 7)}-01`);
    await redate("2026-02-01");
    expect((await putSplit([{ categoryId: cat.a, amount: "70.00" }], true)).status).toBe(200);
    expect((await getSplit()).effectiveFrom).toBe("2026-02-01");
    expect((await putSplit([])).status).toBe(200);
    const cleared = await getSplit();
    expect(cleared.effectiveFrom).toBeNull();
    expect(await storedLines()).toEqual([]);
  });

  it("⭐ a month wholly before the date equals the no-split month; the month it starts and later months use the split", async () => {
    const beforeSplit = await month(JUNE);
    expect((await putSplit(GOOD())).status).toBe(200);
    await redate("2026-08-01");
    expect(await month(JUNE)).toEqual(beforeSplit);
    expect(line(await month(AUGUST), cat.b).plannedAmount).toBe("88.57");
    expect(line(await month("2026-09-01"), cat.b).plannedAmount).toBe("85.71");
    expect((await putSplit([])).status).toBe(200);
  });
});

describe("weekly split — money endpoints do not move", () => {
  it("avalanche extra and weekly plan, and the forecast, are identical with a split set and cleared", async () => {
    const read = async () => {
      const out: Record<string, unknown> = {};
      for (const path of ["/avalanche/extra", "/avalanche/weekly", "/forecast"]) {
        const res = await fetch(`${baseUrl}${path}`);
        // The build instant is the one field that is allowed to differ between two reads.
        const text = (await res.text()).replace(/"computedAt":"[^"]*"/g, '"computedAt":""');
        out[path] = { status: res.status, body: text };
        expect(res.status, path).toBe(200);
      }
      return out;
    };
    const cleared = await read();
    expect((await putSplit(GOOD())).status).toBe(200);
    const withSplit = await read();
    expect((await putSplit([])).status).toBe(200);
    expect(withSplit).toEqual(cleared);
    expect(await read()).toEqual(cleared);
  });
});

describe("weekly split — saves queue", () => {
  it("two saves at once both land cleanly and leave one valid split", async () => {
    const other = [{ categoryId: cat.a, amount: "35.00" }, { categoryId: cat.b, amount: "35.00" }];
    const [r1, r2] = await Promise.all([putSplit(GOOD()), putSplit(other)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const after = await getSplit();
    expect(after.valid).toBe(true);
    expect(await storedLines()).toHaveLength(after.lines.length);
    expect((await putSplit([])).status).toBe(200);
  });
});

describe("weekly split — the item's own category", () => {
  it("a weekly item filed under the Avalanche payment line: the split is ignored and the month equals the no-split month", async () => {
    expect((await putSplit(GOOD())).status).toBe(200);
    try {
      await db.update(recurringItemsTable).set({ categoryId: extra.avalanche }).where(eq(recurringItemsTable.id, itemId));
      const withSplit = await month(JUNE);
      expect((await putSplit([])).status).toBe(200);
      const without = await month(JUNE);
      expect(withSplit).toEqual(without);
      expect(without.planBySource.bills.planned).toBe(withSplit.planBySource.bills.planned);
    } finally {
      await db.update(recurringItemsTable).set({ categoryId: cat.pool }).where(eq(recurringItemsTable.id, itemId));
      expect((await putSplit([])).status).toBe(200);
    }
  });

  it("PUT refuses an income item or an own category the month would ignore, and GET never says valid for one", async () => {
    for (const patch of [{ kind: "income" }, { categoryId: extra.avalanche }, { categoryId: cat.debt }]) {
      await db.update(recurringItemsTable).set(patch).where(eq(recurringItemsTable.id, itemId));
      try {
        const res = await putSplit(GOOD());
        expect(res.status).toBe(400);
        expect((await body(res)).code).toBe("item_not_splittable");
        expect(await storedLines()).toEqual([]);
      } finally {
        await db.update(recurringItemsTable).set({ kind: "bill", categoryId: cat.pool }).where(eq(recurringItemsTable.id, itemId));
      }
    }
    // A split stored while the item was fine reads invalid once the item moves.
    expect((await putSplit(GOOD())).status).toBe(200);
    expect((await getSplit()).valid).toBe(true);
    await db.update(recurringItemsTable).set({ categoryId: extra.avalanche }).where(eq(recurringItemsTable.id, itemId));
    try {
      expect((await getSplit()).valid).toBe(false);
    } finally {
      await db.update(recurringItemsTable).set({ categoryId: cat.pool }).where(eq(recurringItemsTable.id, itemId));
      expect((await putSplit([])).status).toBe(200);
    }
  });
});

describe("weekly split — an effective date inside a month", () => {
  // June 2026: 30 days = 300.00; occurrences Saturdays 6, 13, 20, 27. Days before the date
  // stay on the own category at 70.00 x days / 7; the rest of the 300.00 goes to the lines.
  const check = async (from: string, o: { ownCents: number; a: number; b: number; c: number; ownCount: number; splitCount: number }) => {
    const without = await month(JUNE);
    expect((await putSplit(GOOD())).status).toBe(200);
    await redate(from);
    try {
      const d = await month(JUNE);
      const own = line(d, cat.pool);
      const m = (c: number) => (c / 100).toFixed(2);
      expect(own.plannedAmount).toBe(m(o.ownCents));
      expect(own.plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: m(o.ownCents), frequency: "weekly", eventCount: o.ownCount, basis: "days", daysInMonth: 30, weeklyAmount: "70.00" },
      ]);
      expect(own.planSource).toBe("bills");
      expect(line(d, cat.a).plannedAmount).toBe(((3333 + o.a) / 100).toFixed(2));
      expect(line(d, cat.b).plannedAmount).toBe(m(o.b));
      expect(line(d, cat.c).plannedAmount).toBe(m(o.c));
      expect(line(d, cat.c).plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: m(o.c), frequency: "weekly", eventCount: o.splitCount, basis: "days", daysInMonth: 30, weeklyAmount: "10.00" },
      ]);
      // Own + lines = the month total, to the cent; and the plan total is the no-split month's.
      expect(o.ownCents + o.a + o.b + o.c).toBe(30000);
      expect(d.planBySource.plannedTotal).toBe(without.planBySource.plannedTotal);
      expect(d.planBySource.bills.planned).toBe(without.planBySource.bills.planned);
    } finally {
      expect((await putSplit([])).status).toBe(200);
    }
  };
  it("a date between two occurrences: the 13 days before it stay on the own category, the rest split", async () => {
    // own = 70.00 x 13 / 7 = 130.00; rest 170.00 -> 97.14 / 48.57 / 24.29 (the spare cent to C).
    await check("2026-06-14", { ownCents: 13000, a: 9714, b: 4857, c: 2429, ownCount: 2, splitCount: 2 });
  });
  it("a date ON an occurrence splits that occurrence too", async () => {
    // own = 70.00 x 12 / 7 = 120.00; rest 180.00 -> 102.86 / 51.43 / 25.71 (spare cents to B then A).
    await check("2026-06-13", { ownCents: 12000, a: 10286, b: 5143, c: 2571, ownCount: 1, splitCount: 3 });
  });
});
