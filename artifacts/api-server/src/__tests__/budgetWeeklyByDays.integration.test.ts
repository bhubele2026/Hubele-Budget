// ⭐ (STAGE 10) THE WEEKLY EVERYDAY ITEM COUNTS BY DAYS IN THE BUDGET MONTH:
// amount x days in the month / 7, whole cents (a weekly 70.00 is 310.00 in a
// 31-day month, 300.00 in 30, 280.00 in 28, 290.00 in 29). Every other item
// still counts on its real dates, and the forecast, the cash signal and the
// weekly avalanche still take the weekly amount on each real date. Invented
// household, invented numbers.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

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
  avalancheSettingsTable,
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
const cat: Record<"pool" | "a" | "b" | "c" | "pay" | "monthly" | "otherWeekly", string> = {} as never;
let payId: string;
let monthlyId: string;
let otherWeeklyId: string;
let strangerHousehold: string;
let strangerItem: string;
const STRANGER = `${OWNER}-stranger`;

// Calendar months, one per length. Weekly 70.00 anchored on a Saturday.
const MONTHS = {
  dec2026: { start: "2026-12-01", days: 31, total: 31000 },
  apr2027: { start: "2027-04-01", days: 30, total: 30000 },
  feb2027: { start: "2027-02-01", days: 28, total: 28000 },
  feb2028: { start: "2028-02-01", days: 29, total: 29000 },
  jan2027: { start: "2027-01-01", days: 31, total: 31000 }, // 5 Saturdays; and 3 paydays
} as const;
const ANCHOR = "2026-06-06";
const WEEKLY = 7000;
const SPLIT_FROM = "2026-01-01";

type Bill = { id: string; name: string; amount: string; frequency: string; eventCount: number; basis?: string; daysInMonth?: number; weeklyAmount?: string };
type MonthBody = {
  lines: Array<{ categoryId: string; plannedAmount: string; planSource: string; plannedSource: { kind: string; bills: Bill[] } }>;
  planBySource: { bills: { planned: string }; plannedTotal: string };
};
const month = async (m: string): Promise<MonthBody> => {
  const res = await fetch(`${baseUrl}/budget/months/${m}`);
  expect(res.status).toBe(200);
  return (await res.json()) as MonthBody;
};
const line = (d: MonthBody, id: string) => {
  const l = d.lines.find((x) => x.categoryId === id);
  if (!l) throw new Error(`no line for ${id}`);
  return l;
};
const cents = (s: string) => Math.round(Number(s) * 100);
/** Saturdays (every 7 days from the anchor) inside a month, counted here independently of the app. */
const occurrencesIn = (start: string, days: number) => {
  const t0 = Date.parse(`${start}T00:00:00Z`);
  const a = Date.parse(`${ANCHOR}T00:00:00Z`);
  let n = 0;
  for (let i = 0; i < days; i++) if ((t0 + i * 86_400_000 - a) % (7 * 86_400_000) === 0) n++;
  return n;
};
const putSplit = async (lines: Array<{ categoryId: string; amount: string }>) => {
  const res = await fetch(`${baseUrl}/budget/weekly-split`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines }),
  });
  if (res.ok && lines.length > 0) {
    await db.update(weeklySplitLinesTable).set({ effectiveFrom: SPLIT_FROM }).where(eq(weeklySplitLinesTable.householdId, TEST_HOUSEHOLD_ID));
  }
  expect(res.status).toBe(200);
};
const redate = (from: string) =>
  db.update(weeklySplitLinesTable).set({ effectiveFrom: from }).where(eq(weeklySplitLinesTable.householdId, TEST_HOUSEHOLD_ID));
const GOOD = () => [
  { categoryId: cat.a, amount: "40.00" },
  { categoryId: cat.b, amount: "20.00" },
  { categoryId: cat.c, amount: "10.00" },
];
const sumCents = (d: MonthBody, ids: string[]) => ids.reduce((t, id) => t + cents(line(d, id).plannedAmount), 0);
/** The OLD rule, for the same data: with no hook set the item is an ordinary weekly bill counted on its dates. */
const HOOKS_ON = { budgetMay2026AmountsV1: true, everydayHooks: { weekly: { recurringItemId: "" } } };
const setHook = async (on: boolean | string) => {
  const prefs = on ? { ...HOOKS_ON, everydayHooks: { weekly: { recurringItemId: on === true ? itemId : on } } } : { budgetMay2026AmountsV1: true };
  await db.update(settingsTable).set({ preferences: prefs }).where(eq(settingsTable.userId, OWNER));
};
const pinMonth = async (m: string) => {
  const res = await fetch(`${baseUrl}/budget/months/${m}/pin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pinned: true }),
  });
  expect(res.status).toBe(200);
};

beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(OWNER)).householdId;
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
      resolve();
    });
  });
  const mk = async (name: string, kind: string, sortOrder: number) => {
    const [row] = await db
      .insert(budgetCategoriesTable)
      .values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, name, kind, sourceKind: "manual", groupName: "Everyday", sortOrder })
      .returning({ id: budgetCategoriesTable.id });
    return row!.id;
  };
  cat.pool = await mk("Day pool", "expense", 1);
  cat.a = await mk("Day A", "expense", 2);
  cat.b = await mk("Day B", "expense", 3);
  cat.c = await mk("Day C", "expense", 4);
  cat.pay = await mk("Day paychecks", "income", 5);
  cat.monthly = await mk("Day monthly", "expense", 6);
  cat.otherWeekly = await mk("Day other weekly", "expense", 7);
  const item = async (v: Record<string, unknown>) =>
    (await db.insert(recurringItemsTable).values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, ...v } as never).returning({ id: recurringItemsTable.id }))[0]!.id;
  itemId = await item({ name: "Weekly everyday", kind: "bill", amount: "70.00", frequency: "weekly", anchorDate: ANCHOR, categoryId: cat.pool });
  // Biweekly paychecks: January 2027 has THREE paydays (1, 15, 29).
  payId = await item({ name: "Paycheck", kind: "income", amount: "1000.00", frequency: "biweekly", anchorDate: "2027-01-01", categoryId: cat.pay });
  monthlyId = await item({ name: "Monthly bill", kind: "bill", amount: "120.00", frequency: "monthly", dayOfMonth: 10, categoryId: cat.monthly });
  // Another weekly SPENDING item that is not the hook: it keeps counting its dates.
  otherWeeklyId = await item({ name: "Other weekly", kind: "bill", amount: "25.00", frequency: "weekly", anchorDate: ANCHOR, categoryId: cat.otherWeekly });
  await db
    .insert(settingsTable)
    .values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, preferences: { budgetMay2026AmountsV1: true } })
    .onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: { budgetMay2026AmountsV1: true } } });
  strangerHousehold = (await createTestHousehold(STRANGER)).householdId;
  strangerItem = (
    await db.insert(recurringItemsTable).values({ userId: STRANGER, householdId: strangerHousehold, name: "Foreign weekly", kind: "bill", amount: "70.00", frequency: "weekly", anchorDate: ANCHOR }).returning({ id: recurringItemsTable.id })
  )[0]!.id;
  await setHook(true);
});

afterAll(async () => {
  for (const t of [weeklySplitLinesTable, recurringItemsTable, budgetLinesTable, budgetMonthsTable, budgetCategoriesTable, settingsTable]) {
    await db.delete(t).where(eq(t.householdId, TEST_HOUSEHOLD_ID));
  }
  for (const t of [recurringItemsTable, budgetCategoriesTable, settingsTable]) await db.delete(t).where(eq(t.householdId, strangerHousehold));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("stage 10 — the weekly item counts by days (no split)", () => {
  for (const [name, m] of Object.entries(MONTHS)) {
    it(`${name}: ${m.days} days = ${(m.total / 100).toFixed(2)}, the occurrences stay real, and the plan total moves by exactly the difference`, async () => {
      const occ = occurrencesIn(m.start, m.days);
      await setHook(false); // the old rule, same data
      const old = await month(m.start);
      await setHook(true);
      const now = await month(m.start);

      expect(cents(line(old, cat.pool).plannedAmount)).toBe(occ * WEEKLY);
      const pool = line(now, cat.pool);
      expect(cents(pool.plannedAmount)).toBe(m.total);
      expect(pool.plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: (m.total / 100).toFixed(2), frequency: "weekly", eventCount: occ, basis: "days", daysInMonth: m.days, weeklyAmount: "70.00", days: m.days },
      ]);
      // plannedTotal moves by (new month total - occurrences x amount), and by nothing else.
      expect(cents(now.planBySource.plannedTotal) - cents(old.planBySource.plannedTotal)).toBe(m.total - occ * WEEKLY);
      expect(cents(now.planBySource.bills.planned) - cents(old.planBySource.bills.planned)).toBe(m.total - occ * WEEKLY);
      for (const l of now.lines) {
        if (l.categoryId === cat.pool) continue;
        expect(l.plannedAmount, l.categoryId).toBe(line(old, l.categoryId).plannedAmount);
      }
    });
  }

  it("the four lengths from the rule: 310.00, 300.00, 280.00, 290.00", async () => {
    const got = [];
    for (const m of [MONTHS.dec2026, MONTHS.apr2027, MONTHS.feb2027, MONTHS.feb2028]) got.push(line(await month(m.start), cat.pool).plannedAmount);
    expect(got).toEqual(["310.00", "300.00", "280.00", "290.00"]);
  });

  it("an income or monthly-frequency item in the hook slot is not counted by days", async () => {
    for (const patch of [{ kind: "income" }, { frequency: "monthly", dayOfMonth: 5 }]) {
      const before = await db.select().from(recurringItemsTable).where(eq(recurringItemsTable.id, itemId));
      await db.update(recurringItemsTable).set(patch).where(eq(recurringItemsTable.id, itemId));
      try {
        const bill = line(await month(MONTHS.dec2026.start), cat.pool).plannedSource.bills[0]!;
        expect(bill.basis).toBeUndefined();
      } finally {
        await db.update(recurringItemsTable).set({ kind: before[0]!.kind, frequency: before[0]!.frequency, dayOfMonth: before[0]!.dayOfMonth }).where(eq(recurringItemsTable.id, itemId));
      }
    }
  });
});

describe("stage 10 — everything else still counts on its real dates", () => {
  it("a paycheck item with three paydays in a month still counts three", async () => {
    const d = await month(MONTHS.jan2027.start);
    const pay = line(d, cat.pay);
    expect(pay.plannedAmount).toBe("3000.00");
    expect(pay.plannedSource.bills).toEqual([{ id: payId, name: "Paycheck", amount: "3000.00", frequency: "biweekly", eventCount: 3 }]);
    // Two paydays in a month where the calendar gives two.
    expect(line(await month(MONTHS.feb2027.start), cat.pay).plannedSource.bills[0]).toMatchObject({ amount: "2000.00", eventCount: 2 });
  });

  it("a monthly item is unchanged in every month length", async () => {
    for (const m of Object.values(MONTHS)) {
      expect(line(await month(m.start), cat.monthly).plannedSource.bills).toEqual([
        { id: monthlyId, name: "Monthly bill", amount: "120.00", frequency: "monthly", eventCount: 1 },
      ]);
    }
  });

  it("another weekly item that is not the hook still counts its Saturdays x its amount", async () => {
    for (const m of Object.values(MONTHS)) {
      const occ = occurrencesIn(m.start, m.days);
      expect(line(await month(m.start), cat.otherWeekly).plannedSource.bills).toEqual([
        { id: otherWeeklyId, name: "Other weekly", amount: (occ * 25).toFixed(2), frequency: "weekly", eventCount: occ },
      ]);
    }
  });
});

describe("stage 10 — the weekly split foots to the month total, to the cent", () => {
  it("40/20/10 in 31, 30, 28 and 29 days: the lines add up exactly to the total, own category 0", async () => {
    await putSplit(GOOD());
    try {
      for (const m of [MONTHS.dec2026, MONTHS.apr2027, MONTHS.feb2027, MONTHS.feb2028]) {
        const d = await month(m.start);
        expect(sumCents(d, [cat.a, cat.b, cat.c]), m.start).toBe(m.total);
        expect(line(d, cat.pool).plannedAmount).toBe("0.00");
        // No line is off by more than a cent from weekly x days / 7.
        for (const [id, w] of [[cat.a, 4000], [cat.b, 2000], [cat.c, 1000]] as const) {
          expect(Math.abs(cents(line(d, id).plannedAmount) - (w * m.days) / 7)).toBeLessThan(1);
        }
        // The plan total is the no-split month's.
        expect(cents(d.planBySource.plannedTotal)).toBe(
          m.total + 12000 /* monthly */ + occurrencesIn(m.start, m.days) * 2500 /* other weekly */,
        );
      }
      // The worked example: 310.00 = 177.14 + 88.57 + 44.29.
      const dec = await month(MONTHS.dec2026.start);
      expect([cat.a, cat.b, cat.c].map((id) => line(dec, id).plannedAmount)).toEqual(["177.14", "88.57", "44.29"]);
      // Each split line's entry says how it was made.
      expect(line(dec, cat.b).plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: "88.57", frequency: "weekly", eventCount: 4, basis: "days", daysInMonth: 31, weeklyAmount: "20.00", days: 31 },
      ]);
    } finally {
      await putSplit([]);
    }
  });

  it("a date inside the month: own + lines = the total; before the month, all own; from its first day, all lines", async () => {
    await putSplit(GOOD());
    try {
      // February 2027, 28 days = 280.00. From the 15th: 14 days before = 140.00 own, 140.00 to the lines.
      await redate("2027-02-15");
      let d = await month(MONTHS.feb2027.start);
      expect(line(d, cat.pool).plannedAmount).toBe("140.00");
      expect(sumCents(d, [cat.pool, cat.a, cat.b, cat.c])).toBe(28000);
      expect([cat.a, cat.b, cat.c].map((id) => line(d, id).plannedAmount)).toEqual(["80.00", "40.00", "20.00"]);
      // A date in a later month: this month is all own category.
      await redate("2027-03-01");
      d = await month(MONTHS.feb2027.start);
      expect(line(d, cat.pool).plannedAmount).toBe("280.00");
      expect(sumCents(d, [cat.a, cat.b, cat.c])).toBe(0);
      // From the first day of the month: all lines.
      await redate("2027-02-01");
      d = await month(MONTHS.feb2027.start);
      expect(line(d, cat.pool).plannedAmount).toBe("0.00");
      expect(sumCents(d, [cat.a, cat.b, cat.c])).toBe(28000);
      // 31-day month, uneven date (day 11): own = 70.00 x 10 / 7 = 100.00; lines = 210.00.
      await redate("2026-12-11");
      d = await month(MONTHS.dec2026.start);
      expect(line(d, cat.pool).plannedAmount).toBe("100.00");
      expect([cat.a, cat.b, cat.c].map((id) => line(d, id).plannedAmount)).toEqual(["120.00", "60.00", "30.00"]);
      expect(sumCents(d, [cat.pool, cat.a, cat.b, cat.c])).toBe(31000);
    } finally {
      await putSplit([]);
    }
  });
});

describe("stage 10 — pins", () => {
  it("a pinned month keeps its stored snapshot, whatever the rule", async () => {
    const m = MONTHS.dec2026.start;
    // A month pinned BEFORE this change stored 4 Saturdays x 70.00: pin through the route, then put that figure back.
    await pinMonth(m);
    await db
      .update(budgetLinesTable)
      .set({ plannedAmount: "280.00" })
      .where(and(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetLinesTable.monthStart, m), eq(budgetLinesTable.categoryId, cat.pool)));
    try {
      const d = await month(m);
      expect(line(d, cat.pool).plannedAmount).toBe("280.00");
      expect(line(d, cat.pool).plannedSource.kind).toBe("pinned");
      // ...with a split set too.
      await putSplit(GOOD());
      expect(await month(m)).toEqual(d);
    } finally {
      await putSplit([]);
      await db.delete(budgetLinesTable).where(and(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetLinesTable.monthStart, m)));
      await db.delete(budgetMonthsTable).where(and(eq(budgetMonthsTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetMonthsTable.monthStart, m)));
    }
  });

  it("a pin stores what the page shows: the own category at the by-days figure, split lines never stored", async () => {
    const stored = async (m: string) =>
      new Map(
        (await db.select().from(budgetLinesTable).where(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID)))
          .filter((l) => l.monthStart === m)
          .map((l) => [l.categoryId, l.plannedAmount] as const),
      );
    const wipe = async (m: string) => {
      await db.delete(budgetLinesTable).where(and(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetLinesTable.monthStart, m)));
      await db.delete(budgetMonthsTable).where(and(eq(budgetMonthsTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetMonthsTable.monthStart, m)));
    };
    for (const withSplit of [false, true]) {
      const m = MONTHS.apr2027.start; // 30 days = 300.00 (the old rule stored 4 x 70.00 = 280.00)
      if (withSplit) await putSplit(GOOD());
      try {
        const shown = line(await month(m), cat.pool).plannedAmount;
        await pinMonth(m);
        const s = await stored(m);
        expect(s.get(cat.pool)).toBe("300.00");
        if (!withSplit) expect(shown).toBe("300.00");
        // The split's own lines have no stored row at all from the pin.
        for (const id of [cat.a, cat.b, cat.c]) expect(s.has(id)).toBe(false);
        expect(s.get(cat.monthly)).toBe("120.00");
        expect(s.get(cat.otherWeekly)).toBe("100.00"); // 4 Saturdays x 25.00, unchanged
      } finally {
        if (withSplit) await putSplit([]);
        await wipe(m);
      }
    }
  });
});

describe("stage 10 — what must not move", () => {
  // The forecast, the cash signal and the weekly avalanche take the weekly amount on each real
  // Saturday. Their bodies do not depend on the month rule: reading months of every length and
  // setting or clearing a split changes nothing in them, and each real occurrence is in them
  // at the full weekly amount on its own date.
  const ENDPOINTS = ["/forecast", "/forecast/cash-signal", "/avalanche/weekly", "/avalanche/extra"];
  const read = async () => {
    const out: Record<string, string> = {};
    for (const path of ENDPOINTS) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status, path).toBe(200);
      out[path] = (await res.text()).replace(/"(computedAt|generatedAt|builtAt|fetchedAt)":"[^"]*"/g, '"$1":""');
    }
    return out;
  };

  it("the four bodies are identical after months of every length are read and a split is set and cleared", async () => {
    const before = await read();
    for (const m of Object.values(MONTHS)) await month(m.start);
    await putSplit(GOOD());
    for (const m of Object.values(MONTHS)) await month(m.start);
    const withSplit = await read();
    await putSplit([]);
    const after = await read();
    expect(withSplit).toEqual(before);
    expect(after).toEqual(before);
  });

  it("the forecast carries every real Saturday at the full weekly amount, not a by-days figure", async () => {
    const body = JSON.parse((await read())["/forecast"]!) as { events?: Array<{ itemId?: string; date: string; amount: number }> };
    const mine = (body.events ?? []).filter((e) => e.itemId === itemId);
    expect(mine.length).toBeGreaterThan(8);
    const a = Date.parse(`${ANCHOR}T00:00:00Z`);
    for (const e of mine) {
      expect(Math.abs(e.amount)).toBe(70);
      expect((Date.parse(`${e.date}T00:00:00Z`) - a) % (7 * 86_400_000)).toBe(0);
    }
    // No Saturday inside the window is missing.
    const dates = mine.map((e) => e.date).sort();
    for (let i = 1; i < dates.length; i++) {
      expect((Date.parse(`${dates[i]}T00:00:00Z`) - Date.parse(`${dates[i - 1]}T00:00:00Z`)) / 86_400_000).toBe(7);
    }
  });
});

const money = (c: number) => (c / 100).toFixed(2);
const poolBill = (d: MonthBody) => line(d, cat.pool).plannedSource.bills;
const NOV = "2026-11-01"; // the month BEFORE the cutover: 30 days, Saturdays 7, 14, 21, 28
const itemPatch = async (patch: Record<string, unknown>) => {
  const [before] = await db.select().from(recurringItemsTable).where(eq(recurringItemsTable.id, itemId));
  await db.update(recurringItemsTable).set(patch).where(eq(recurringItemsTable.id, itemId));
  return async () => {
    await db.update(recurringItemsTable).set({ kind: before!.kind, frequency: before!.frequency, active: before!.active, anchorDate: before!.anchorDate }).where(eq(recurringItemsTable.id, itemId));
  };
};
const wipeMonth = async (m: string) => {
  await db.delete(budgetLinesTable).where(and(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetLinesTable.monthStart, m)));
  await db.delete(budgetMonthsTable).where(and(eq(budgetMonthsTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetMonthsTable.monthStart, m)));
};
const storedPool = async (m: string) =>
  (await db.select().from(budgetLinesTable).where(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID))).find((l) => l.monthStart === m && l.categoryId === cat.pool)?.plannedAmount;

describe("stage 10 — the cutover: a month before 2026-12 is never re-planned", () => {
  it("November 2026 equals the occurrences rule exactly: the same response with the hook set and unset", async () => {
    await setHook(false);
    const old = await month(NOV);
    await setHook(true);
    expect(await month(NOV)).toEqual(old);
    expect(line(old, cat.pool).plannedAmount).toBe("280.00");
    expect(poolBill(old)).toEqual([{ id: itemId, name: "Weekly everyday", amount: "280.00", frequency: "weekly", eventCount: 4 }]);
  });

  it("with a split, November keeps the old per-occurrence split (160 / 80 / 40) and carries no by-days fields", async () => {
    await putSplit(GOOD());
    try {
      const d = await month(NOV);
      expect([cat.a, cat.b, cat.c].map((id) => line(d, id).plannedAmount)).toEqual(["160.00", "80.00", "40.00"]);
      expect(line(d, cat.pool).plannedAmount).toBe("0.00");
      expect(line(d, cat.b).plannedSource.bills).toEqual([{ id: itemId, name: "Weekly everyday", amount: "80.00", frequency: "weekly", eventCount: 4 }]);
      expect(d.lines.some((l) => l.plannedSource.bills.some((b) => b.basis !== undefined))).toBe(false);
    } finally {
      await putSplit([]);
    }
  });

  it("a pin of November stores the occurrences figure; December (the cutover month) stores by days", async () => {
    try {
      await pinMonth(NOV);
      expect(await storedPool(NOV)).toBe("280.00");
      await pinMonth(MONTHS.dec2026.start);
      expect(await storedPool(MONTHS.dec2026.start)).toBe("310.00");
    } finally {
      await wipeMonth(NOV);
      await wipeMonth(MONTHS.dec2026.start);
    }
  });
});

describe("stage 10 — a split line that names the item's own category", () => {
  const two = () => [
    { categoryId: cat.pool, amount: "40.00" },
    { categoryId: cat.b, amount: "30.00" },
  ];
  it("full month: ONE entry per category, 177.14 + 132.86 = 310.00, occurrences counted once", async () => {
    await putSplit(two());
    try {
      const d = await month(MONTHS.dec2026.start);
      expect(poolBill(d)).toEqual([
        { id: itemId, name: "Weekly everyday", amount: "177.14", frequency: "weekly", eventCount: 4, basis: "days", daysInMonth: 31, weeklyAmount: "40.00", days: 31 },
      ]);
      expect(line(d, cat.b).plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: "132.86", frequency: "weekly", eventCount: 4, basis: "days", daysInMonth: 31, weeklyAmount: "30.00", days: 31 },
      ]);
      expect(sumCents(d, [cat.pool, cat.b])).toBe(31000);
    } finally {
      await putSplit([]);
    }
  });

  it("mid-month date (day 11 of 31): own 100.00 + its line 120.00 on ONE row; the row counts all 4 Saturdays", async () => {
    await putSplit(two());
    await redate("2026-12-11");
    try {
      const d = await month(MONTHS.dec2026.start);
      // own 70.00 x 10 / 7 = 100.00; the rest 210.00 -> pool 40/70 = 120.00, B 90.00.
      expect(poolBill(d)).toEqual([
        { id: itemId, name: "Weekly everyday", amount: "220.00", frequency: "weekly", eventCount: 4, basis: "days", daysInMonth: 31, weeklyAmount: "70.00", days: 31 },
      ]);
      expect(line(d, cat.b).plannedSource.bills).toEqual([
        { id: itemId, name: "Weekly everyday", amount: "90.00", frequency: "weekly", eventCount: 3, basis: "days", daysInMonth: 31, weeklyAmount: "30.00", days: 21 },
      ]);
      expect(sumCents(d, [cat.pool, cat.b])).toBe(31000);
    } finally {
      await putSplit([]);
    }
  });

  it("the own row says how many days it covers when the date is mid-month", async () => {
    await putSplit(GOOD());
    await redate("2027-02-15");
    try {
      const d = await month(MONTHS.feb2027.start);
      expect(poolBill(d)[0]).toMatchObject({ amount: "140.00", days: 14, weeklyAmount: "70.00", eventCount: 2 });
      expect(line(d, cat.a).plannedSource.bills[0]).toMatchObject({ days: 14, weeklyAmount: "40.00", eventCount: 2 });
    } finally {
      await putSplit([]);
    }
  });
});

describe("stage 10 — splits that leave leftover cents", () => {
  it("a one-line split carries the whole month", async () => {
    await putSplit([{ categoryId: cat.a, amount: "70.00" }]);
    try {
      const d = await month(MONTHS.dec2026.start);
      expect(line(d, cat.a).plannedAmount).toBe("310.00");
      expect(line(d, cat.pool).plannedAmount).toBe("0.00");
    } finally {
      await putSplit([]);
    }
  });

  it("7 lines of 10.00 in a 31-day month sum to exactly 310.00; the 4 spare cents go to the first four by id", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const [row] = await db
        .insert(budgetCategoriesTable)
        .values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, name: `Day seven ${i}`, kind: "expense", sourceKind: "manual", groupName: "Everyday", sortOrder: 20 + i })
        .returning({ id: budgetCategoriesTable.id });
      ids.push(row!.id);
    }
    await putSplit(ids.map((categoryId) => ({ categoryId, amount: "10.00" })));
    try {
      const d = await month(MONTHS.dec2026.start);
      const got = ids.map((id) => cents(line(d, id).plannedAmount));
      expect(got.reduce((t, c) => t + c, 0)).toBe(31000);
      expect(got.every((c) => c === 4428 || c === 4429)).toBe(true);
      const bumped = ids.filter((id) => cents(line(d, id).plannedAmount) === 4429).sort();
      expect(bumped).toEqual([...ids].sort().slice(0, 4));
    } finally {
      await putSplit([]);
    }
  });
});

describe("stage 10 — hook items that are not counted by days", () => {
  it("a biweekly hook item keeps the occurrences rule", async () => {
    const restore = await itemPatch({ frequency: "biweekly" });
    try {
      const b = poolBill(await month(MONTHS.dec2026.start))[0]!;
      expect(b.basis).toBeUndefined();
      expect(b).toMatchObject({ frequency: "biweekly", eventCount: 2, amount: "140.00" });
    } finally {
      await restore();
    }
  });

  it("a hook id pointing at a deleted item, or at another household's item, changes nothing", async () => {
    try {
      for (const id of [randomUUID(), strangerItem]) {
        await setHook(id);
        const b = poolBill(await month(MONTHS.dec2026.start))[0]!;
        expect(b).toEqual({ id: itemId, name: "Weekly everyday", amount: "280.00", frequency: "weekly", eventCount: 4 });
      }
    } finally {
      await setHook(true);
    }
  });

  it("an inactive hook item plans nothing; an oddly-cased active value plans 0.00 as before, never a by-days amount", async () => {
    let restore = await itemPatch({ active: "false" });
    try {
      expect(poolBill(await month(MONTHS.dec2026.start))).toEqual([]);
    } finally {
      await restore();
    }
    restore = await itemPatch({ active: "TRUE" });
    try {
      const b = poolBill(await month(MONTHS.dec2026.start))[0]!;
      expect(b).toMatchObject({ amount: "0.00", eventCount: 0 });
      expect(b.basis).toBeUndefined();
    } finally {
      await restore();
    }
  });

  it("a pinned line on the item's own category shows its stored value under by-days", async () => {
    const m = MONTHS.apr2027.start;
    const res = await fetch(`${baseUrl}/budget/lines/pin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ monthStart: m, categoryId: cat.pool, pinned: true }),
    });
    expect(res.status).toBe(200);
    try {
      await db
        .update(budgetLinesTable)
        .set({ plannedAmount: "123.00" })
        .where(and(eq(budgetLinesTable.householdId, TEST_HOUSEHOLD_ID), eq(budgetLinesTable.monthStart, m), eq(budgetLinesTable.categoryId, cat.pool)));
      const d = await month(m);
      expect(line(d, cat.pool).plannedAmount).toBe("123.00");
      expect(line(d, cat.pool).plannedSource.kind).toBe("pinned");
      // The popover still shows the live by-days amount.
      expect(poolBill(d)[0]).toMatchObject({ amount: "300.00", basis: "days" });
    } finally {
      await wipeMonth(m);
    }
  });
});

describe("stage 10 — a pin and the avalanche headroom", () => {
  // /avalanche/extra reads the household's CURRENT month. The item is anchored on that month's
  // first day so it has 5 occurrences (1, 8, 15, 22, 29) in any month of 29+ days.
  const cur = householdTodayISO().slice(0, 7) + "-01";
  const curDays = Math.round((Date.parse(`${(() => { const [y, mo] = cur.split("-").map(Number); return new Date(Date.UTC(y!, mo!, 1)).toISOString().slice(0, 10); })()}T00:00:00Z`) - Date.parse(`${cur}T00:00:00Z`)) / 86_400_000);
  type Extra = { source: string; amount: string; plannedExpenses: string; availableMoney: string };
  const extra = async () => (await (await fetch(`${baseUrl}/avalanche/extra`)).json()) as Extra;

  for (const manual of [false, true]) {
    it(`${manual ? "manual extra source: the extra amount itself" : "headroom"} moves by exactly (by-days - occurrences x amount)`, async () => {
      const restore = await itemPatch({ anchorDate: cur });
      if (manual) {
        await db
          .insert(avalancheSettingsTable)
          .values({ userId: OWNER, householdId: TEST_HOUSEHOLD_ID, extraSource: "manual", manualExtra: "123.00" })
          .onConflictDoUpdate({ target: avalancheSettingsTable.userId, set: { extraSource: "manual", manualExtra: "123.00" } });
      }
      try {
        const occ = 5;
        const byDays = Math.round((WEEKLY * curDays) / 7);
        // The old rule's pin: the item as an ordinary weekly bill (hook unset).
        await setHook(false);
        await wipeMonth(cur);
        await pinMonth(cur);
        expect(await storedPool(cur)).toBe(money(occ * WEEKLY));
        const old = await extra();
        // The new rule's pin.
        await setHook(true);
        await wipeMonth(cur);
        await pinMonth(cur);
        expect(await storedPool(cur)).toBe(money(byDays));
        const now = await extra();
        expect(Math.round((Number(now.plannedExpenses) - Number(old.plannedExpenses)) * 100)).toBe(byDays - occ * WEEKLY);
        // Income is not in this fixture's plan; so available money moves by the same figure, the other way (floored at 0).
        if (Number(old.availableMoney) > 0 && Number(now.availableMoney) > 0) {
          expect(Math.round((Number(now.availableMoney) - Number(old.availableMoney)) * 100)).toBe(-(byDays - occ * WEEKLY));
        }
        if (manual) {
          expect(old.amount).toBe("123.00");
          expect(now.amount).toBe("123.00");
        }
        // eslint-disable-next-line no-console
        console.log(`[stage10 headroom] month ${cur} days ${curDays}: stored ${money(occ * WEEKLY)} -> ${money(byDays)}; plannedExpenses ${old.plannedExpenses} -> ${now.plannedExpenses}; amount ${old.amount} -> ${now.amount}; availableMoney ${old.availableMoney} -> ${now.availableMoney}`);
      } finally {
        await wipeMonth(cur);
        await restore();
        await db.delete(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, OWNER));
      }
    });
  }
});

describe("stage 10 — the money endpoints do not depend on the month rule", () => {
  it("the hook item's forecast events are the same real Saturdays at the full weekly amount, hook preference set or unset", async () => {
    const events = async () => {
      const body = (await (await fetch(`${baseUrl}/forecast`)).json()) as { events?: Array<{ itemId?: string; date: string; amount: number }> };
      return (body.events ?? []).filter((e) => e.itemId === itemId);
    };
    await setHook(false);
    const unset = await events();
    await setHook(true);
    const set = await events();
    expect(set).toEqual(unset);
    expect(set.length).toBeGreaterThan(8);
    for (const e of set) expect(Math.abs(e.amount)).toBe(70);
    // (The hook preference itself legitimately moves the forecast CURVE: the hook occurrence is sized by
    // the allowance plan, not the month plan. That is why the whole bodies are not compared across it.)
  });

  it("nothing but the Budget month view and the pin snapshot can reach the by-days rule", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.ts$/.test(f) && !/\.test\.ts$/.test(f) && /countsByDays|weeklyHookMonthShares|weeklyMonthTotalCents|WEEKLY_BY_DAYS_FROM/.test(readFileSync(p, "utf8"))) hits.push(p.slice(root.length + 1));
      }
    };
    walk(root);
    expect(hits.sort()).toEqual(["lib/weeklySplitStore.ts", "routes/budget.ts"]);
  });
});
