// ⭐ (click-in 2b) GET /watch/week-rows — the rows behind a week figure the Watch stores, and proof that making them left
// `buildSpendingFacts`'s answer byte-identical when they are not asked for. All data synthetic (made-up merchants, no real
// accounts).
//
//   - PARITY (the owning function): for every category, the facts' `categoryShares` add up to `byCategory[].total` to the
//     cent: a hand-built week (purchases, a pending row, a split row, a card refund, a refund bigger than the spend, a debt
//     payment, an empty category) AND a seeded randomized ledger;
//   - UNCHANGED: the facts without `withShares` are the facts with it, less the one extra field, byte for byte;
//   - THE FIGURE CLICKED: `total` is the stored figure; when the rows now add up to something else, one `adj:look` row carries
//     the difference so the rows still add up to it, and a charge created after the look is counted in the note.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { inArray } from "drizzle-orm";

const tag = `${process.pid}-${randomUUID().slice(0, 8)}`;
const OWNER = `ci2b-watch-${tag}`;
const HH: Record<string, { householdId: string; ownerUserId: string }> = {};

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { headers: Record<string, string | string[] | undefined>; userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    const who = String(req.headers["x-test-user"] ?? OWNER);
    const hh = HH[who]!;
    req.userId = who;
    req.actualUserId = who;
    req.householdId = hh.householdId;
    req.householdOwnerId = hh.ownerUserId;
    next();
  },
}));

import {
  db,
  budgetCategoriesTable,
  debtsTable,
  plaidAccountsTable,
  plaidItemsTable,
  transactionSplitsTable,
  transactionsTable,
  watchWeekReviewsTable,
} from "@workspace/db";
import { GetWatchWeekRowsResponse } from "@workspace/api-zod";
import watchRouter from "../routes/watch";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { buildWeekRows } from "../lib/watch/weekRows";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(watchRouter);
let server: Server;
let baseUrl = "";
async function call(path: string): Promise<{ status: number; body: any }> {
  const r = await fetch(`${baseUrl}${path}`, { headers: { "x-test-user": OWNER } });
  return { status: r.status, body: await r.json() };
}

const NOW = new Date("2026-06-14T12:00:00-05:00");
const WEEK = { start: "2026-06-07", end: "2026-06-13" };
const cents = (v: string | number): number => Math.round(Number(v) * 100);
const cat: Record<string, string> = {};
let hh = "";
let checking = "";
let card = "";

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function cleanup(): Promise<void> {
  const hhIds = Object.values(HH).map((h) => h.householdId);
  if (hhIds.length) {
    await db.delete(transactionSplitsTable).where(inArray(transactionSplitsTable.householdId, hhIds));
    await db.delete(watchWeekReviewsTable).where(inArray(watchWeekReviewsTable.householdId, hhIds));
  }
  await db.delete(transactionsTable).where(inArray(transactionsTable.userId, [OWNER]));
  await db.delete(debtsTable).where(inArray(debtsTable.userId, [OWNER]));
  await db.delete(budgetCategoriesTable).where(inArray(budgetCategoriesTable.userId, [OWNER]));
  await db.delete(plaidAccountsTable).where(inArray(plaidAccountsTable.userId, [OWNER]));
  await db.delete(plaidItemsTable).where(inArray(plaidItemsTable.userId, [OWNER]));
}

type Seed = { on: string; desc: string; amount: string; acct: "chk" | "card"; cat?: string | null; pending?: boolean; debt?: string; created?: Date; splits?: Array<[string, string]> };
const ids: Record<string, string> = {};

async function seed(rows: Record<string, Seed>): Promise<void> {
  const owned = { userId: OWNER, householdId: hh };
  for (const [key, r] of Object.entries(rows)) {
    const [t] = await db
      .insert(transactionsTable)
      .values({
        ...owned,
        occurredOn: r.on,
        createdAt: r.created ?? new Date(`${r.on}T18:00:00-05:00`),
        description: r.desc,
        amount: r.amount,
        plaidAccountId: r.acct === "chk" ? checking : card,
        plaidTransactionId: `ci2b-${key}-${tag}`,
        source: r.acct === "chk" ? "plaid:chase" : "plaid:amex",
        categoryId: r.cat ? cat[r.cat]! : null,
        pending: r.pending ?? false,
        ...(r.debt ? { debtId: r.debt } : {}),
      })
      .returning({ id: transactionsTable.id });
    ids[key] = t!.id;
    if (r.splits) {
      await db.insert(transactionSplitsTable).values(r.splits.map(([c, amount]) => ({ householdId: hh, transactionId: t!.id, categoryId: cat[c]!, amount, userId: OWNER })));
    }
  }
}

beforeAll(async () => {
  vi.setSystemTime(NOW);
  HH[OWNER] = await createTestHousehold(OWNER);
  await cleanup();
  hh = HH[OWNER]!.householdId;
  const owned = { userId: OWNER, householdId: hh };
  const [item] = await db.insert(plaidItemsTable).values({ ...owned, itemId: `ci2b-item-${tag}`, accessToken: "t", institutionSlug: "northbank", institutionName: "Northbank" }).returning();
  checking = `ci2b-chk-${tag}`;
  card = `ci2b-card-${tag}`;
  await db.insert(plaidAccountsTable).values([
    { ...owned, itemId: item!.id, accountId: checking, name: "Everyday Checking", mask: "7421", type: "depository", subtype: "checking" },
    { ...owned, itemId: item!.id, accountId: card, name: "Cedar Card", mask: "3382", type: "credit", subtype: "credit card" },
  ]);
  const [debt] = await db.insert(debtsTable).values({ ...owned, name: "Cedar Card", balance: "400.00", apr: "0.2", minPayment: "25", type: "credit_card" }).returning();
  for (const n of ["Groceries", "Dining", "Gas", "Hobbies"]) {
    const [c] = await db.insert(budgetCategoriesTable).values({ ...owned, name: n, kind: "expense", groupName: "Everyday" }).returning();
    cat[n] = c!.id;
  }
  const [payoff] = await db.insert(budgetCategoriesTable).values({ ...owned, name: "Card Payoff", kind: "expense", debtId: debt!.id }).returning();
  cat["Card Payoff"] = payoff!.id;

  await seed({
    g1: { on: "2026-06-08", desc: "GREEN GROCER 101", amount: "-64.20", acct: "chk", cat: "Groceries" },
    g2: { on: "2026-06-10", desc: "CORNER MARKET 5", amount: "-18.05", acct: "card", cat: "Groceries" },
    g3: { on: "2026-06-12", desc: "FARM STAND", amount: "-9.75", acct: "chk", cat: "Groceries", pending: true },
    // a refund on the card, filed to Groceries: it takes $5.00 off the card's Groceries
    gRefund: { on: "2026-06-11", desc: "CORNER MARKET 5 REFUND", amount: "5.00", acct: "card", cat: "Groceries" },
    // a split row: $20.00 Groceries + $30.00 Dining
    split: { on: "2026-06-09", desc: "BIG BOX WHSE", amount: "-50.00", acct: "chk", cat: "Groceries", splits: [["Groceries", "-20.00"], ["Dining", "-30.00"]] },
    d1: { on: "2026-06-13", desc: "RIVER BISTRO", amount: "-41.50", acct: "chk", cat: "Dining" },
    gas1: { on: "2026-06-09", desc: "QUICK GAS 9", amount: "-30.00", acct: "card", cat: "Gas" },
    // a refund bigger than the Gas spend on the card: the floor leaves $12.00 over
    gasRefund: { on: "2026-06-12", desc: "QUICK GAS 9 REFUND", amount: "42.00", acct: "card", cat: "Gas" },
    // a payment to the card's debt: not spending
    pay: { on: "2026-06-10", desc: "CEDAR CARD AUTOPAY", amount: "-100.00", acct: "chk", cat: "Card Payoff", debt: debt!.id },
  });
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  await new Promise<void>((res) => server?.close(() => res()));
  await cleanup();
  vi.useRealTimers();
});

const sharesByCat = (facts: Awaited<ReturnType<typeof buildSpendingFacts>>) => {
  const m = new Map<string, number>();
  for (const s of facts.categoryShares ?? []) m.set(s.categoryId, (m.get(s.categoryId) ?? 0) + s.cents);
  return m;
};

describe("parity: the shares add up to the category totals", () => {
  it("on the hand-built week, for every category", async () => {
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end, { withShares: true });
    const by = sharesByCat(facts);
    for (const c of facts.byCategory) expect(by.get(c.categoryId), c.name).toBe(cents(c.total));
    // every category with shares but no total nets to nothing (a refund the floor could not net)
    for (const [id, v] of by) if (!facts.byCategory.some((c) => c.categoryId === id)) expect(v).toBe(0);
    const g = facts.byCategory.find((c) => c.categoryId === cat.Groceries)!;
    // 64.20 + 18.05 + 9.75 (pending) + 20.00 (split part) - 5.00 (the card refund) = 107.00
    expect(cents(g.total)).toBe(10700);
    // the Gas refund is bigger than the Gas spend: nothing is left in the category, and the rest is one adjust share
    expect(facts.byCategory.some((c) => c.categoryId === cat.Gas)).toBe(true);
    expect(cents(facts.byCategory.find((c) => c.categoryId === cat.Gas)!.total)).toBe(0);
    expect(facts.categoryShares!.some((s) => s.kind === "adjust" && s.categoryId === cat.Gas && s.cents === 1200)).toBe(true);
  });

  it("on a seeded randomized ledger (splits, refunds on the card, pending rows, debt payments)", async () => {
    const rnd = mulberry32(20261219);
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
    const names = ["Groceries", "Dining", "Gas", "Hobbies", "Card Payoff"];
    const rows: Record<string, Seed> = {};
    for (let i = 0; i < 70; i++) {
      const day = `2026-06-${String(7 + Math.floor(rnd() * 7)).padStart(2, "0")}`;
      const acct = rnd() < 0.5 ? "chk" : "card";
      const refund = acct === "card" && rnd() < 0.2;
      const amount = ((Math.floor(rnd() * 9000) + 100) / 100).toFixed(2);
      const c = pick(names);
      const splitRow = !refund && rnd() < 0.12;
      rows[`r${i}`] = {
        on: day,
        desc: `SHOP ${i} ${pick(["MARKET", "DINER", "FUEL", "HOBBY"])}`,
        amount: refund ? amount : `-${amount}`,
        acct,
        cat: rnd() < 0.15 ? null : c,
        pending: rnd() < 0.15,
        ...(splitRow ? { splits: [[pick(names.slice(0, 4)), `-${(Number(amount) / 2).toFixed(2)}`], [pick(names.slice(0, 4)), `-${(Number(amount) - Number((Number(amount) / 2).toFixed(2))).toFixed(2)}`]] as Array<[string, string]> } : {}),
      };
    }
    await seed(rows);
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end, { withShares: true });
    const by = sharesByCat(facts);
    expect(facts.byCategory.length).toBeGreaterThan(2);
    for (const c of facts.byCategory) expect(by.get(c.categoryId), c.name).toBe(cents(c.total));
    for (const [id, v] of by) if (!facts.byCategory.some((c) => c.categoryId === id)) expect(v, id).toBe(0);
    // the rows behind each category, through the real builder, equal the category's figure
    for (const c of facts.byCategory) {
      const r = await buildWeekRows(hh, { ...WEEK, categoryIds: [c.categoryId], figure: c.total });
      expect(cents(r.liveTotal), c.name).toBe(cents(c.total));
      expect(r.rows.reduce((t, x) => t + cents(x.amount), 0), c.name).toBe(cents(c.total));
    }
  });
});

describe("existing answers do not change", () => {
  it("the facts without `withShares` are the facts with it, less that one field, byte for byte", async () => {
    const plain = await buildSpendingFacts(hh, WEEK.start, WEEK.end);
    const withShares = await buildSpendingFacts(hh, WEEK.start, WEEK.end, { withShares: true });
    expect("categoryShares" in plain).toBe(false);
    const { categoryShares: _drop, ...rest } = withShares;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(plain));
  });
});

describe("the rows behind the figure clicked", () => {
  it("lists the line's rows and the footer is the figure to the cent", async () => {
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end);
    const figure = facts.byCategory.find((c) => c.categoryId === cat.Dining)!.total;
    const r = await buildWeekRows(hh, { ...WEEK, categoryIds: [cat.Dining!], figure });
    expect(r.total).toBe(Number(figure).toFixed(2));
    expect(r.rows.reduce((t, x) => t + cents(x.amount), 0)).toBe(cents(r.total));
    expect(r.rows.some((x) => x.id.startsWith("adj:"))).toBe(false);
    expect(r.note).toBeNull();
    expect(r.rows.every((x) => x.accountName.length > 0 || x.id.startsWith("adj:"))).toBe(true);
  });

  it("an empty line is an empty list that still adds up", async () => {
    const r = await buildWeekRows(hh, { ...WEEK, categoryIds: [cat.Hobbies!], figure: 0 });
    expect(r.count).toBe(r.rows.filter((x) => !x.id.startsWith("adj:")).length);
    expect(r.rows.reduce((t, x) => t + cents(x.amount), 0)).toBe(0);
    expect(r.total).toBe("0.00");
  });

  it("a stored figure the ledger has moved from: one row carries the difference and the rows still add up to the figure", async () => {
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end);
    const live = facts.byCategory.find((c) => c.categoryId === cat.Dining)!.total;
    const stored = live - 30; // the look saw $30.00 less than there is now
    const r = await buildWeekRows(hh, { ...WEEK, categoryIds: [cat.Dining!], figure: stored });
    expect(r.total).toBe(stored.toFixed(2));
    expect(cents(r.liveTotal)).toBe(cents(live));
    const adj = r.rows.find((x) => x.id === "adj:look")!;
    expect(cents(adj.amount)).toBe(-3000);
    expect(r.rows.reduce((t, x) => t + cents(x.amount), 0)).toBe(cents(stored));
    expect(r.note).toBe("30.00 more since the look.");
  });

  it("count is every row that matches (not the rows sent, not the adj:look line); a capped answer still carries the note", async () => {
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end);
    const live = facts.byCategory.find((c) => c.categoryId === cat.Dining)!.total;
    const all = await buildWeekRows(hh, { ...WEEK, categoryIds: [cat.Dining!], figure: live });
    expect(all.count).toBeGreaterThan(1);
    const capped = await buildWeekRows(hh, { ...WEEK, categoryIds: [cat.Dining!], figure: live - 30, limit: 1 });
    const real = capped.rows.filter((x) => !x.id.startsWith("adj:"));
    expect(capped.capped).toBe(true);
    expect(real).toHaveLength(1);
    expect(capped.count).toBe(all.count); // every matching row, however many were sent
    expect(capped.rows.some((x) => x.id === "adj:look")).toBe(true);
    expect(capped.total).toBe((live - 30).toFixed(2)); // the footer is still the true figure
    expect(capped.note).toBe("30.00 more since the look.");
  });

  it("a charge created after the look is counted in the note", async () => {
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end);
    const live = facts.byCategory.find((c) => c.categoryId === cat.Dining)!.total;
    // the look ran between the Dining rows' creation and "now": every Dining row seeded above was created after it
    const r = await buildWeekRows(hh, { ...WEEK, categoryIds: [cat.Dining!], figure: live, asOf: new Date("2026-06-01T00:00:00-05:00") });
    expect(r.note).toMatch(/^\d+ charges? came in since the look\.$/);
    const none = await buildWeekRows(hh, { ...WEEK, categoryIds: [cat.Dining!], figure: live, asOf: new Date("2026-12-31T00:00:00-05:00") });
    expect(none.note).toBeNull();
  });

  it("the week's total: every line's rows add up to the sum of the lines", async () => {
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end);
    const lines = [cat.Groceries!, cat.Dining!, cat.Gas!];
    const figure = facts.byCategory.filter((c) => lines.includes(c.categoryId)).reduce((t, c) => t + cents(c.total), 0) / 100;
    const r = await buildWeekRows(hh, { ...WEEK, categoryIds: lines, figure });
    expect(r.rows.reduce((t, x) => t + cents(x.amount), 0)).toBe(Math.round(figure * 100));
  });
});

describe("GET /watch/week-rows", () => {
  it("answers in the documented shape and refuses a bad query", async () => {
    const ok = await call(`/watch/week-rows?start=${WEEK.start}&end=${WEEK.end}&categoryIds=${cat.Dining}&figure=71.50`);
    expect(ok.status).toBe(200);
    GetWatchWeekRowsResponse.parse(ok.body);
    for (const bad of [
      `/watch/week-rows?start=2026-06-07&end=2026-06-13&figure=1`, // no categories
      `/watch/week-rows?start=2026-06-07&end=2026-06-13&categoryIds=nope&figure=1`,
      `/watch/week-rows?start=2026-06-13&end=2026-06-07&categoryIds=${cat.Dining}&figure=1`,
      `/watch/week-rows?start=2026-05-01&end=2026-06-13&categoryIds=${cat.Dining}&figure=1`, // longer than a week
      `/watch/week-rows?start=${WEEK.start}&end=${WEEK.end}&categoryIds=${cat.Dining}&figure=abc`,
      `/watch/week-rows?start=${WEEK.start}&end=${WEEK.end}&reviewLine=0&figure=1`, // no stored review for that week
    ]) {
      expect((await call(bad)).status, bad).toBe(400);
    }
  });

  it("with no asOf, 'since the look' is the latest run that STORED a week, not a newer run that failed", async () => {
    const { watchRunsTable: runs } = await import("@workspace/db");
    await db.insert(runs).values([
      { householdId: hh, ranAt: new Date("2020-01-01T00:00:00Z"), trigger: "hourly", detail: { week: { start: WEEK.start, end: WEEK.end, weeklyAmount: 350, lines: [] } } },
      { householdId: hh, ranAt: new Date("2099-01-01T00:00:00Z"), trigger: "hourly", detail: { error: "bank sync failed" } },
    ] as never);
    const facts = await buildSpendingFacts(hh, WEEK.start, WEEK.end);
    const live = facts.byCategory.find((c) => c.categoryId === cat.Dining)!.total;
    const r = await call(`/watch/week-rows?start=${WEEK.start}&end=${WEEK.end}&categoryIds=${cat.Dining}&figure=${live}`);
    expect(r.status).toBe(200);
    // Every charge was created after 2020, so they all came in since that look; had the 2099 error run been used, none would have.
    expect(r.body.note).toMatch(/came in since the look/);
  });

  it("a Last week line is asked for by its place in the stored review", async () => {
    await db.insert(watchWeekReviewsTable).values({
      householdId: hh,
      weekStart: WEEK.start,
      weekEnd: WEEK.end,
      facts: {
        version: 1,
        weekStart: WEEK.start,
        weekEnd: WEEK.end,
        lines: [
          { categoryId: cat.Groceries, name: "Groceries", amountCents: 12000, spentCents: 10700 },
          { categoryId: cat.Dining, name: "Dining", amountCents: 8000, spentCents: 7150 },
        ],
        total: { spentCents: 17850, amountCents: 20000 },
        transactionCount: 6,
        debt: { endCents: null, startCents: null, changeCents: null, paidCents: null },
        wins: [],
        plan: null,
      },
    } as never);
    const one = await call(`/watch/week-rows?start=${WEEK.start}&end=${WEEK.end}&reviewLine=1&figure=71.50`);
    expect(one.status).toBe(200);
    expect(one.body.rows.reduce((t: number, x: { amount: string }) => t + cents(x.amount), 0)).toBe(7150);
    const all = await call(`/watch/week-rows?start=${WEEK.start}&end=${WEEK.end}&reviewLine=all&figure=178.50`);
    expect(all.status).toBe(200);
    expect(all.body.rows.reduce((t: number, x: { amount: string }) => t + cents(x.amount), 0)).toBe(17850);
    expect((await call(`/watch/week-rows?start=${WEEK.start}&end=${WEEK.end}&reviewLine=9&figure=1`)).status).toBe(400);
  });
});
