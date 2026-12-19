// ⭐ (click-in 1) GET /amex/summary/rows — the rows behind the Cards page's
// "Charged this week" figure, and proof that the refactor which made one
// classification pass (`classifyCardRows`) left GET /amex/summary's figures
// byte-identical. All data synthetic (the S5 scenario, plus one expired hold).
//
//   - SNAPSHOT: the summary's answers for the week and each day are pinned in
//     __snapshots__/amexSummaryUnchanged.json, written from the code BEFORE the
//     refactor;
//   - PARITY: for the week and each of its seven days, each bucket
//     (purchases, payments, refunds): rows total == the summary's figure to the
//     cent and the count matches, on a replaced pending row, an expired hold,
//     a not-mine row, a refund and a payment;
//   - sum(rows) == total when not capped; capped=true with the full total when
//     more than `limit` rows exist.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq, gte, inArray, lte } from "drizzle-orm";

const tag = `${process.pid}-${randomUUID().slice(0, 8)}`;
const OWNER = `ci1-amex-${tag}`;
const EMPTY = `ci1-amex-empty-${tag}`;
const HH: Record<string, { householdId: string; ownerUserId: string }> = {};

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: {
      headers: Record<string, string | string[] | undefined>;
      userId?: string;
      actualUserId?: string;
      householdId?: string;
      householdOwnerId?: string;
    },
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
  debtStatementsTable,
  debtsTable,
  forecastSettingsTable,
  merchantAliasesTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  settingsTable,
  transactionSplitsTable,
  transactionsTable,
} from "@workspace/db";
import { GetAmexSummaryRowsResponse } from "@workspace/api-zod";
import amexRouter from "../routes/amex";
import { createTestHousehold } from "./_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "./_helpers/ledgerCreatedAt";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { loadSupersededPendingIds } from "../lib/supersededPending";
import { merchantSignature } from "../lib/merchantNameExtract";
import {
  S5_ACCOUNTS,
  S5_CATEGORIES,
  S5_DEBTS,
  S5_EXPECTED,
  S5_ROWS,
  S5_WEEK,
  type S5AccountKey,
  type S5Row,
} from "./_fixtures/amexCheckingScenario";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(amexRouter);

let server: Server;
let baseUrl = "";

async function call(path: string, as: string = OWNER): Promise<{ status: number; body: any }> {
  const r = await fetch(`${baseUrl}${path}`, { headers: { "x-test-user": as } });
  return { status: r.status, body: await r.json() };
}
async function get<T = any>(path: string, as: string = OWNER): Promise<T> {
  const r = await call(path, as);
  if (r.status !== 200) throw new Error(`GET ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as T;
}

const ext: Record<string, string> = {};
const rowId: Record<string, string> = {};
const ids: Record<string, string> = {};
const cat: Record<string, string> = {};
const debtId: Record<string, string> = {};
// Twelve days on from the fixture's own "now": a pending row dated 10/05 that never posted is an expired hold.
const NOW = new Date("2026-10-20T12:00:00-05:00");
const EXTRA_ROWS: S5Row[] = [
  { key: "oldHold", account: "plat", on: "2026-10-05", desc: "CORNER CAFE 9", amount: "-35.00", category: "Groceries", pending: true },
];
const LIABILITY_AT = new Date("2026-10-08T07:00:00.000Z");

const ac = (t: { amount: string; count: number }) => `${t.amount}/${t.count}`;
const cents = (v: string | number) => Math.round(Number(v) * 100);
const summary = (accountId: string, from: string = S5_WEEK.from, to: string = S5_WEEK.to, extra = "") =>
  get(`/amex/summary?accountId=${accountId}&from=${from}&to=${to}${extra}`);

async function cleanup(): Promise<void> {
  const users = [OWNER, EMPTY];
  const hhIds = Object.values(HH).map((h) => h.householdId);
  if (hhIds.length) {
    await db.delete(transactionSplitsTable).where(inArray(transactionSplitsTable.householdId, hhIds));
    await db.delete(merchantAliasesTable).where(inArray(merchantAliasesTable.householdId, hhIds));
    await db.delete(debtStatementsTable).where(inArray(debtStatementsTable.householdId, hhIds));
  }
  await db.delete(transactionsTable).where(inArray(transactionsTable.userId, users));
  await db.delete(debtsTable).where(inArray(debtsTable.userId, users));
  await db.delete(recurringItemsTable).where(inArray(recurringItemsTable.userId, users));
  await db.delete(budgetCategoriesTable).where(inArray(budgetCategoriesTable.userId, users));
  await db.delete(forecastSettingsTable).where(inArray(forecastSettingsTable.userId, users));
  await db.delete(settingsTable).where(inArray(settingsTable.userId, users));
  await db.delete(plaidAccountsTable).where(inArray(plaidAccountsTable.userId, users));
  await db.delete(plaidItemsTable).where(inArray(plaidItemsTable.userId, users));
}

beforeAll(async () => {
  vi.setSystemTime(NOW);
  for (const u of [OWNER, EMPTY]) HH[u] = await createTestHousehold(u);
  await cleanup();
  const hh = HH[OWNER]!.householdId;
  const owned = { userId: OWNER, householdId: hh };

  // ── Accounts: one item per institution.
  const items: Record<string, string> = {};
  for (const [slug, name] of [["chase", "Chase"], ["amex", "American Express"]] as const) {
    const [it] = await db
      .insert(plaidItemsTable)
      .values({ ...owned, itemId: `s5-item-${slug}-${tag}`, accessToken: "t", institutionSlug: slug, institutionName: name })
      .returning();
    items[slug] = it!.id;
  }
  for (const [key, a] of Object.entries(S5_ACCOUNTS) as Array<[S5AccountKey, (typeof S5_ACCOUNTS)[S5AccountKey]]>) {
    ext[key] = `${a.accountId}-${tag}`;
    const [row] = await db
      .insert(plaidAccountsTable)
      .values({
        ...owned,
        itemId: items[a.slug]!,
        accountId: ext[key]!,
        name: a.name,
        mask: a.mask,
        type: a.type,
        subtype: a.subtype,
        liabilityBalance: a.liability,
        liabilityLastFetchedAt: a.liability ? LIABILITY_AT : null,
      })
      .returning();
    rowId[key] = row!.id;
  }
  await db.insert(forecastSettingsTable).values({
    ...owned,
    daysAhead: 90,
    cashBuffer: "500.00",
    bankSnapshotBalance: "3000.00",
    bankSnapshotAt: new Date("2026-10-04T08:00:00-05:00"),
    bankSnapshotSource: "manual",
    bankSnapshotAccountId: rowId.chase!,
  });

  // ── Debts: the Gold card is tracked as one; a car loan beside it.
  const [gold] = await db
    .insert(debtsTable)
    .values({ ...owned, name: S5_DEBTS.gold.name, balance: S5_DEBTS.gold.balance, apr: S5_DEBTS.gold.apr, minPayment: S5_DEBTS.gold.minPayment, type: "credit_card", plaidAccountId: rowId.gold!, balanceSource: "plaid" })
    .returning();
  debtId.gold = gold!.id;
  const [car] = await db
    .insert(debtsTable)
    .values({ ...owned, name: S5_DEBTS.car.name, balance: S5_DEBTS.car.balance, apr: S5_DEBTS.car.apr, minPayment: S5_DEBTS.car.minPayment, type: "auto_loan" })
    .returning();
  debtId.car = car!.id;
  await db.insert(debtStatementsTable).values({
    householdId: hh,
    debtId: debtId.gold!,
    statementDate: S5_DEBTS.gold.statement.date,
    statementBalance: S5_DEBTS.gold.statement.balance,
    minPayment: S5_DEBTS.gold.minPayment,
    source: "plaid",
  });

  // ── Categories, plans, hooks.
  for (const n of S5_CATEGORIES) {
    const [c] = await db.insert(budgetCategoriesTable).values({ ...owned, name: n, kind: "expense", groupName: "S5" }).returning();
    cat[n] = c!.id;
  }
  const hookIds: Record<string, string> = {};
  for (const [key, name, amount, frequency, anchorDate] of [
    ["weekly", "Weekly Spend", "450", "weekly", "2026-10-10"],
    ["monthly", "Monthly Spend", "200", "monthly", "2026-10-28"],
  ] as const) {
    const [p] = await db
      .insert(recurringItemsTable)
      // ⭐ (Stage 9) Monthly Spend is filed under Home (the monthly hook reads its category); the weekly hook reads none, its Groceries filing is incidental.
      .values({ ...owned, name, kind: "bill", amount, frequency, dayOfMonth: Number(anchorDate.slice(8, 10)), anchorDate, active: "true", categoryId: key === "weekly" ? cat.Groceries! : cat.Home! })
      .returning();
    hookIds[key] = p!.id;
  }

  // ── The rows. A pending row is created before the posted row that replaces it.
  for (const r of [...S5_ROWS, ...EXTRA_ROWS]) {
    const [t] = await db
      .insert(transactionsTable)
      .values({
        ...owned,
        occurredOn: r.on,
        createdAt: createdAtStartOfHouseholdDay(r.on),
        description: r.desc,
        amount: r.amount,
        plaidAccountId: ext[r.account]!,
        plaidTransactionId: `s5-${r.key}-${tag}`,
        source: r.account === "chase" ? "plaid:chase" : "plaid:amex",
        categoryId: r.category ? cat[r.category]! : null,
        categoryLockedByUser: r.byHand ?? false,
        isTransferUserOverridden: r.byHand ?? false,
        isTransfer: r.transfer ?? false,
        pending: r.pending ?? false,
        pfcDetailed: r.pfc ?? null,
      })
      .returning({ id: transactionsTable.id });
    ids[r.key] = t!.id;
    if (r.splits) {
      await db.insert(transactionSplitsTable).values(
        r.splits.map(([c, amount]) => ({ householdId: hh, transactionId: t!.id, categoryId: cat[c]!, amount, userId: OWNER })),
      );
    }
  }
  await db.insert(merchantAliasesTable).values({ ...owned, signature: merchantSignature("COSTCO WHSE"), alias: "Costco" });

  // ── The owner's preferences: the hooks, a card name, the "not mine" row.
  await db.insert(settingsTable).values({
    ...owned,
    preferences: {
      everydayHooks: { weekly: { recurringItemId: hookIds.weekly }, monthly: { recurringItemId: hookIds.monthly } },
      amexCardNames: { [ext.plat!]: "Everyday Plat" },
      amexExcludedTxnIds: [ids.notMine],
    },
  });

  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  vi.useRealTimers();
  if (server) await new Promise<void>((res) => server.close(() => res()));
  await cleanup();
});


const DAYS = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 86_400_000)) out.push(d.toISOString().slice(0, 10));
  return out;
};

describe("click-in 1 · GET /amex/summary is byte-identical to before the one-pass refactor", () => {
  it("the week and each day, for each card and for all cards, match the pinned snapshot", async () => {
    const week = DAYS(S5_WEEK.from, S5_WEEK.to);
    const out: Record<string, unknown> = {};
    for (const [label, id] of [["plat", ext.plat!], ["gold", ext.gold!], ["blue", ext.blue!], ["all", "all"]] as const) {
      out[`${label} week`] = await summary(id);
      for (const day of week) out[`${label} ${day}`] = await summary(id, day, day);
    }
    out["all long"] = await summary("all", "2026-09-01", "2026-10-10");
    // The household's ids differ per run: take them out so the pin is the figures.
    const text = JSON.stringify(out, null, 2)
      .split(`-${tag}`)
      .join("")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>");
    await expect(text).toMatchFileSnapshot("./__snapshots__/amexSummaryUnchanged.json");
  });
});

type RowsAnswer = {
  bucket: string;
  period: { from: string; to: string; day: string | null };
  total: string;
  count: number;
  capped: boolean;
  limit: number;
  rows: Array<{
    id: string;
    date: string;
    name: string;
    description: string;
    accountId: string;
    accountName: string;
    mask: string | null;
    categoryName: string | null;
    pending: boolean;
    amount: string;
  }>;
};
const BUCKETS = ["purchases", "payments", "refunds"] as const;
const rowsOf = (accountId: string, bucket: string, extra = "", from: string = S5_WEEK.from, to: string = S5_WEEK.to) =>
  get<RowsAnswer>(`/amex/summary/rows?accountId=${accountId}&from=${from}&to=${to}&bucket=${bucket}${extra}`);

describe("click-in 1 · GET /amex/summary/rows — the rows are the figure, to the cent", () => {
  it("the week: for every card scope and bucket, total and count equal the summary, and the rows add up", async () => {
    for (const id of [ext.plat!, ext.gold!, ext.blue!, "all"]) {
      const s = await summary(id);
      for (const bucket of BUCKETS) {
        const r = await rowsOf(id, bucket);
        const figure = s[bucket];
        expect(`${id === "all" ? "all" : "card"} ${bucket} ${r.total}/${r.count}`).toBe(`${id === "all" ? "all" : "card"} ${bucket} ${figure.amount}/${figure.count}`);
        expect(r.capped).toBe(false);
        expect(r.rows).toHaveLength(r.count);
        expect(r.rows.reduce((sum, row) => sum + cents(row.amount), 0)).toBe(cents(r.total));
        // Largest first.
        const amounts = r.rows.map((row) => cents(row.amount));
        expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
      }
    }
  });

  it("each of the seven days: rows equal that day's figure (purchasesByDay, and the summary of that one day), for each bucket", async () => {
    const s = await summary(ext.plat!);
    for (const day of DAYS(S5_WEEK.from, S5_WEEK.to)) {
      const one = await summary(ext.plat!, day, day);
      const byDay = s.purchasesByDay.find((d: any) => d.date === day);
      for (const bucket of BUCKETS) {
        const r = await rowsOf(ext.plat!, bucket, `&day=${day}`);
        const figure = one[bucket];
        expect(`${day} ${bucket} ${r.total}/${r.count}`).toBe(`${day} ${bucket} ${figure.amount}/${figure.count}`);
        expect(r.rows.reduce((sum, row) => sum + cents(row.amount), 0)).toBe(cents(r.total));
        expect(r.rows.every((row) => row.date === day)).toBe(true);
        if (bucket === "purchases") expect(`${day} ${r.total}/${r.count}`).toBe(`${day} ${byDay.amount}/${byDay.count}`);
      }
    }
    // A day with nothing is an honest zero, not an error.
    const empty = await rowsOf(ext.plat!, "purchases", "&day=2026-10-04");
    expect(empty).toMatchObject({ total: "0.00", count: 0, capped: false, rows: [] });
  });

  it("which rows: the replaced pending row, the expired hold and the not-mine row are out; the refund and the payment are in their own bucket", async () => {
    const purchases = await rowsOf(ext.plat!, "purchases");
    const names = purchases.rows.map((r) => r.description);
    expect(names).not.toContain("CORNER CAFE 9"); // expired hold
    expect(names).not.toContain("AIRLINE TICKET"); // marked not mine
    expect(names).not.toContain("MEMBERSHIP FEE"); // other charge
    expect(purchases.rows.filter((r) => r.description === "SHELL OIL 123")).toEqual([expect.objectContaining({ pending: false, date: "2026-10-06" })]);
    expect((await rowsOf(ext.plat!, "refunds")).rows.map((r) => r.description)).toEqual(["WHOLE FOODS #123"]);
    expect((await rowsOf(ext.plat!, "payments")).rows.map((r) => r.description)).toEqual(["ONLINE PAYMENT - THANK YOU"]);
    // Each row is a real transaction of this household.
    expect(purchases.rows.map((r) => r.id).sort()).toEqual(
      [ids.wholeFoods, ids.shellPosted, ids.bestBuy, ids.target, ids.affirm, ids.costco, ids.traderJoes].map((x) => x!).sort(),
    );
  });

  it("what a row says: merchant (a rename wins), card with its digits, category (Split / not filed), pending, amount", async () => {
    const r = await rowsOf(ext.plat!, "purchases");
    const by = (d: string) => r.rows.find((x) => x.description === d)!;
    expect(by("COSTCO WHSE")).toMatchObject({ name: "Costco", accountName: "Everyday Plat", mask: "1001", categoryName: null, amount: "80.00", pending: false });
    expect(by("TRADER JOE S #712")).toMatchObject({ categoryName: "Split", amount: "70.00" });
    expect(by("WHOLE FOODS #123")).toMatchObject({ categoryName: "Groceries", amount: "60.00", date: "2026-10-05" });
    // All cards: the card each row is on, named as the Cards page names it (the tier word, unless the household named it).
    const all = await rowsOf("all", "purchases");
    expect(all.rows.find((x) => x.description === "DELTA AIR 006")).toMatchObject({ accountName: "Platinum", mask: "2002" });
  });

  it("capped: more rows than `limit` → capped, the largest only, and total and count are still the whole figure", async () => {
    const s = await summary(ext.plat!);
    const r = await rowsOf(ext.plat!, "purchases", "&limit=3");
    expect(r).toMatchObject({ capped: true, limit: 3, total: s.purchases.amount, count: s.purchases.count });
    expect(r.rows.map((x) => x.amount)).toEqual(["120.00", "80.00", "70.00"]);
    // Nothing capped when `limit` covers them all.
    expect((await rowsOf(ext.plat!, "purchases", "&limit=7")).capped).toBe(false);
    expect((await rowsOf(ext.plat!, "purchases", "&limit=6")).capped).toBe(true);
  });

  it("refusals: a day outside the period, a bad bucket or limit, an unknown card, and the summary's own checks", async () => {
    const bad = async (path: string) => (await call(path)).status;
    const q = `from=${S5_WEEK.from}&to=${S5_WEEK.to}`;
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&${q}&bucket=purchases&day=2026-10-11`)).toBe(400);
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&${q}&bucket=purchases&day=2026-10-03`)).toBe(400);
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&${q}&bucket=purchases&day=2026-02-31`)).toBe(400);
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&${q}&bucket=other`)).toBe(400);
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&${q}`)).toBe(400);
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&${q}&bucket=purchases&limit=101`)).toBe(400);
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&${q}&bucket=purchases&limit=0`)).toBe(400);
    expect(await bad(`/amex/summary/rows?accountId=nope&${q}&bucket=purchases`)).toBe(404);
    expect(await bad(`/amex/summary/rows?accountId=${ext.plat}&from=2026-10-10&to=2026-10-04&bucket=purchases`)).toBe(400);
  });

  it("the answer matches its schema", async () => {
    const r = await rowsOf(ext.plat!, "purchases");
    const parsed = GetAmexSummaryRowsResponse.safeParse(r);
    expect(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 3))).toBe(true);
  });

  it("over the default cap: 130 purchases on one card → 100 rows, capped, the full total and count", async () => {
    const hh = HH[EMPTY]!.householdId;
    const owned = { userId: EMPTY, householdId: hh };
    const [item] = await db.insert(plaidItemsTable).values({ ...owned, itemId: `ci1-bulk-item-${tag}`, accessToken: "t", institutionSlug: "amex", institutionName: "American Express" }).returning();
    const accountId = `ci1-bulk-card-${tag}`;
    await db.insert(plaidAccountsTable).values({ ...owned, itemId: item!.id, accountId, name: "Platinum Card", mask: "9009", type: "credit", subtype: "credit card", liabilityBalance: "100.00", liabilityLastFetchedAt: LIABILITY_AT });
    await db.insert(transactionsTable).values(
      Array.from({ length: 130 }, (_, i) => ({
        ...owned,
        occurredOn: "2026-10-06",
        createdAt: createdAtStartOfHouseholdDay("2026-10-06"),
        description: `BULK SHOP ${i + 1}`,
        amount: `-${(i + 1).toFixed(2)}`,
        plaidAccountId: accountId,
        plaidTransactionId: `ci1-bulk-${i}-${tag}`,
        source: "plaid:amex",
      })),
    );
    const as = (path: string) => get<any>(path, EMPTY);
    const q = `accountId=${accountId}&from=${S5_WEEK.from}&to=${S5_WEEK.to}`;
    const s = await as(`/amex/summary?${q}`);
    const r = await as(`/amex/summary/rows?${q}&bucket=purchases`);
    // 1 + 2 + … + 130 = 8,515
    expect(s.purchases).toEqual({ amount: "8515.00", count: 130 });
    expect(r).toMatchObject({ total: "8515.00", count: 130, capped: true, limit: 100 });
    expect(r.rows).toHaveLength(100);
    expect(r.rows[0].amount).toBe("130.00");
    expect(r.rows[99].amount).toBe("31.00");
    // The 100 shown are the largest: their sum is 31 + … + 130 = 8,050.
    expect(r.rows.reduce((sum: number, row: any) => sum + cents(row.amount), 0)).toBe(805_000);
  });
});
