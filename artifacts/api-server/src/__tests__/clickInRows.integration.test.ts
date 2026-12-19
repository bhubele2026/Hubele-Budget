// ⭐ (click-in 2) THE ROWS BEHIND A BUDGET FIGURE AND A CALENDAR DAY: parity, to the cent.
// One made-up household (clickIn2Scenario): an over-plan line (Rent), a refund on a card, a split row, a pending row,
// a pending row its posted row replaced, an empty line (Hobbies), income below plan. Clock pinned to Wed 2026-12-16.
//
//   GET /budget/months/:m/rows   rows total == the month view's figure: every line's actualAmount, a group's actualTotal,
//                                the headline Spent (summary.expenses.actual), the Income chip (planBySource.income.actual);
//                                sum(rows) == total; a capped answer keeps the full total.
//   GET /budget/picture/day-rows rows total == the calendar's day figure, for every day of the week, and the week's days
//                                foot to the week total; a refund not netted in full is one labelled adjustment.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `ci2-rows-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import { db, transactionsTable } from "@workspace/db";
import { GetBudgetLayerLinesResponse, GetBudgetMonthRowsResponse, GetBudgetPictureDayRowsResponse } from "@workspace/api-zod";
import budgetRouter from "../routes/budget";
import budgetPictureRouter from "../routes/budgetPicture";
import clickInRowsRouter from "../routes/clickInRows";
import { NOW, MS, cleanupClickIn2, seedClickIn2, type ClickIn2Scenario } from "./_helpers/clickIn2Scenario";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
for (const r of [budgetRouter, budgetPictureRouter, clickInRowsRouter]) app.use(r);
let server: Server;
let baseUrl = "";
let s: ClickIn2Scenario;

/* eslint-disable @typescript-eslint/no-explicit-any */
const get = async (path: string): Promise<any> => {
  const r = await fetch(`${baseUrl}${path}`);
  if (r.status !== 200) throw new Error(`GET ${path} -> ${r.status} ${JSON.stringify(await r.json())}`);
  return r.json();
};
const c = (v: string | number) => Math.round(Number(v) * 100);
const sumRows = (rows: Array<{ amount: string }>) => rows.reduce((t, r) => t + c(r.amount), 0);

beforeAll(async () => {
  vi.setSystemTime(NOW);
  s = await seedClickIn2(OWNER);
  HH = s.householdId;
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await cleanupClickIn2(s);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const month = () => get(`/budget/months/${MS}`);
const rowsOf = async (qs: string) => {
  const body = await get(`/budget/months/${MS}/rows?${qs}`);
  expect(() => GetBudgetMonthRowsResponse.parse(body)).not.toThrow();
  return body as { total: string; count: number; capped: boolean; limit: number; rows: Array<{ id: string; key: string; amount: string; name: string; pending: boolean; categoryName: string | null }> };
};

describe("click-in 2 · Budget rows tie to the month view", () => {
  it("⭐ every line: rows total == the line's actualAmount, sum(rows) == total, count == rows", async () => {
    const v = await month();
    let withRows = 0;
    for (const l of v.lines) {
      const r = await rowsOf(`categoryIds=${l.categoryId}`);
      expect(c(r.total), l.categoryName).toBe(c(l.actualAmount));
      expect(sumRows(r.rows), l.categoryName).toBe(c(r.total));
      expect(r.count).toBe(r.rows.length);
      expect(r.capped).toBe(false);
      if (r.count > 0) withRows++;
    }
    expect(v.lines.length).toBeGreaterThanOrEqual(7);
    expect(withRows).toBeGreaterThanOrEqual(5);
  });

  it("the over-plan line, the split row, the pending rows, the refund and the empty line, by name", async () => {
    const v = await month();
    const line = (name: string) => v.lines.find((l: any) => l.categoryName === name);
    const rent = await rowsOf(`categoryIds=${line("Rent").categoryId}`);
    expect(rent.rows.map((r) => r.amount).sort()).toEqual(["1200.00", "60.00"]);
    expect(c(line("Rent").actualAmount)).toBeGreaterThan(c(line("Rent").plannedAmount)); // over plan

    const groceries = await rowsOf(`categoryIds=${line("Groceries").categoryId}`);
    // 42.18 + 31.07 on the card, and the 45.00 part of the split row; the 12.50 refund counts in no line.
    expect(groceries.rows.map((r) => r.amount).sort()).toEqual(["31.07", "42.18", "45.00"]);
    expect(groceries.total).toBe("118.25");
    expect(groceries.rows.some((r) => r.categoryName?.includes("part of a split"))).toBe(true);
    expect(groceries.rows.find((r) => r.id === s.tx["refund"])).toBeUndefined();

    const dining = await rowsOf(`categoryIds=${line("Dining").categoryId}`);
    // The posted 48.00 counts; the pending 40.00 it replaced counts nowhere; the pending 18.40 counts; the 25.00 split part.
    expect(dining.rows.map((r) => r.amount).sort()).toEqual(["18.40", "25.00", "48.00"]);
    expect(dining.rows.find((r) => r.id === s.tx["noodlePending"])).toBeUndefined();
    expect(dining.rows.find((r) => r.id === s.tx["bistro"])!.pending).toBe(true);

    const hobbies = await rowsOf(`categoryIds=${line("Hobbies").categoryId}`);
    expect(hobbies).toMatchObject({ total: "0.00", count: 0, rows: [] });
  });

  it("⭐ the headline Spent, the Income chip and each group: rows total == the month view's figure", async () => {
    const v = await month();
    const spent = await rowsOf("scope=expenses");
    expect(c(spent.total)).toBe(c(v.summary.expenses.actual));
    expect(sumRows(spent.rows)).toBe(c(spent.total));
    const income = await rowsOf("scope=income");
    expect(c(income.total)).toBe(c(v.planBySource.income.actual));
    expect(income.rows.map((r) => r.amount)).toEqual(["2500.00"]);
    // Every row of a list has its own key (a split row's parts share a transaction, not a key), and a month before the Budget's floor lists nothing.
    expect(new Set(spent.rows.map((r) => r.key)).size).toBe(spent.rows.length);
    const early = await fetch(`${baseUrl}/budget/months/2026-03-01/rows?scope=expenses`);
    expect(early.status).toBe(200);
    expect(((await early.json()) as any).count).toBe(0);
    for (const g of v.groups) {
      if (g.lines.length === 0) continue;
      const r = await rowsOf(`categoryIds=${g.lines.map((l: any) => l.categoryId).join(",")}`);
      expect(c(r.total), g.groupName).toBe(c(g.actualTotal));
      expect(sumRows(r.rows), g.groupName).toBe(c(r.total));
    }
  });

  it("a capped answer keeps the true total and says it is capped", async () => {
    const full = await rowsOf("scope=expenses");
    expect(full.count).toBeGreaterThan(2);
    const capped = await rowsOf("scope=expenses&limit=2");
    expect(capped.capped).toBe(true);
    expect(capped.rows).toHaveLength(2);
    expect(capped.count).toBe(full.count);
    expect(capped.total).toBe(full.total);
    expect(capped.rows.map((r) => r.amount)).toEqual(full.rows.slice(0, 2).map((r) => r.amount));
  });

  it("refuses a missing scope, a bad id and a bad month", async () => {
    for (const path of [`/budget/months/${MS}/rows`, `/budget/months/${MS}/rows?categoryIds=nope`, `/budget/months/2026-12-15/rows?scope=expenses`]) {
      expect((await fetch(`${baseUrl}${path}`)).status, path).toBe(400);
    }
  });
});

describe("click-in 2 · Calendar day rows tie to the picture", () => {
  const picture = () => get(`/budget/picture?month=${MS.slice(0, 7)}`);
  const dayRows = async (date: string) => {
    const body = await get(`/budget/picture/day-rows?month=${MS.slice(0, 7)}&date=${date}`);
    expect(() => GetBudgetPictureDayRowsResponse.parse(body)).not.toThrow();
    return body as { date: string; total: string; count: number; rows: Array<{ id: string; kind?: string; key: string; amount: string; name: string }> };
  };

  it("⭐ every day the calendar shows: rows total == the day's figure, sum(rows) == total; the days foot to the week", async () => {
    const p = await picture();
    let listed = 0;
    for (const w of p.calendar.weeks) {
      for (const d of w.days) {
        const r = await dayRows(d.date);
        expect(c(r.total), d.date).toBe(c(d.spend ?? "0"));
        expect(sumRows(r.rows), d.date).toBe(c(r.total));
        if (r.rows.length > 0) listed++;
      }
    }
    expect(listed).toBeGreaterThanOrEqual(3);
    const wk = p.calendar.weeks.find((w: any) => w.start <= "2026-12-16" && "2026-12-16" <= w.end);
    expect(wk.days.reduce((t: number, d: any) => t + c(d.spend ?? "0"), 0)).toBe(c(wk.total));
  });

  it("the refund nets on its day; the split parts and the pending row are on theirs", async () => {
    const d15 = await dayRows("2026-12-15");
    expect(d15.rows.map((r) => r.amount).sort()).toEqual(["-12.50", "48.00"]);
    expect(d15.total).toBe("35.50");
    const d16 = await dayRows("2026-12-16");
    expect(d16.rows.map((r) => r.amount).sort()).toEqual(["18.40", "25.00", "45.00"]);
    expect(d16.total).toBe("88.40");
    // A day still to come has no figure and no rows.
    expect(await dayRows("2026-12-17")).toMatchObject({ total: "0.00", count: 0, rows: [] });
  });

  it("a refund bigger than what it nets against is one labelled adjustment, and the rows still add up", async () => {
    const extra = await db
      .insert(transactionsTable)
      .values({
        userId: OWNER,
        householdId: HH,
        occurredOn: "2026-12-14",
        createdAt: new Date("2026-12-14T15:00:00Z"),
        description: "SHOE SHOP REFUND",
        amount: "-100.00",
        source: "amex",
        plaidAccountId: s.acct.card,
        categoryId: s.cat["Dining"]!,
        pending: false,
      })
      .returning({ id: transactionsTable.id });
    try {
      const p = await picture();
      const day = p.calendar.weeks.flatMap((w: any) => w.days).find((d: any) => d.date === "2026-12-14");
      const r = await dayRows("2026-12-14");
      expect(c(r.total)).toBe(c(day.spend));
      expect(sumRows(r.rows)).toBe(c(r.total));
      const adj = r.rows.filter((x) => x.kind === "adjustment");
      expect(adj).toHaveLength(1);
      expect(adj[0]!.name).toBe("Refunds not netted in full");
      expect(r.rows.some((x) => x.amount === "-100.00")).toBe(true);
    } finally {
      await db.delete(transactionsTable).where(eq(transactionsTable.id, extra[0]!.id));
    }
  });

  it("refuses a bad day or month", async () => {
    for (const path of ["/budget/picture/day-rows?month=2026-12&date=nope", "/budget/picture/day-rows?month=2026-13&date=2026-12-14", "/budget/picture/day-rows?date=2026-12-14"]) {
      expect((await fetch(`${baseUrl}${path}`)).status, path).toBe(400);
    }
  });
});

describe("click-in 2 · Funnel layer lines tie to the picture", () => {
  const layerLines = async (layer: string) => {
    const body = await get(`/budget/picture/layer-lines?month=${MS.slice(0, 7)}&layer=${layer}`);
    expect(() => GetBudgetLayerLinesResponse.parse(body)).not.toThrow();
    return body as { count: number; plan: string; paid: string; pieces: Array<{ categoryId: string; name: string; plan: string; paid: string }> };
  };

  it("⭐ every layer: the lines' plan and paid == the layer's plan and paid, and the line count matches", async () => {
    const p = await get(`/budget/picture?month=${MS.slice(0, 7)}`);
    let withLines = 0;
    for (const l of p.funnel.layers) {
      const r = await layerLines(l.key);
      expect(r.plan, l.key).toBe(l.plan);
      expect(r.paid, l.key).toBe(l.paid);
      expect(r.count, l.key).toBe(l.lineCount);
      expect(r.pieces.reduce((t, x) => t + c(x.plan), 0)).toBe(c(l.plan));
      expect(r.pieces.reduce((t, x) => t + c(x.paid), 0)).toBe(c(l.paid));
      if (r.count > 0) withLines++;
    }
    expect(withLines).toBeGreaterThanOrEqual(2);
    // The River's one "Cards and loans" node is the two card layers together.
    const cards = await layerLines("cards");
    const byKey = (k: string) => p.funnel.layers.find((l: any) => l.key === k);
    expect(c(cards.plan)).toBe(c(byKey("minimums").plan) + c(byKey("extra").plan));
  });

  it("each piece's paid is its line's actual, and its rows tie to it", async () => {
    const v = await month();
    const bills = await layerLines("bills");
    expect(bills.pieces.map((x) => x.name)).toContain("Rent");
    for (const piece of bills.pieces) {
      const line = v.lines.find((l: any) => l.categoryId === piece.categoryId);
      expect(c(piece.paid)).toBe(c(line.actualAmount));
      expect(c((await rowsOf(`categoryIds=${piece.categoryId}`)).total)).toBe(c(piece.paid));
    }
  });

  it("refuses a bad layer or month", async () => {
    for (const path of ["/budget/picture/layer-lines?month=2026-12&layer=sideways", "/budget/picture/layer-lines?layer=bills"]) {
      expect((await fetch(`${baseUrl}${path}`)).status, path).toBe(400);
    }
  });
});
