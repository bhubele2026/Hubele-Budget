// (G1 item 2) A row is asked about a match only when it is planned, pinned.
//
// Invented data only. Cedar Hollow Bank checking ••1234 is the forecast's account. Today is Wed 2026-10-14 12:00 America/Chicago.
//
//   TINY SHOP ONE  10/12  -14.76  no plan of that amount, a category already on the row, no open decision -> NOT in Needs you
//   TINY SHOP TWO  10/12   -9.99  no plan of that amount, an open provisional decision (Dining)             -> kind "category", suggestion Dining
//   PAYMENT 7731   10/12  -42.00  plan Lantern Storage -42 (money out)                                    -> kind "match"
//   TINY SHOP THREE 10/13 -7.25   no plan, no category on the row                                        -> kind "category", nothing suggested
//   REBATE OUT     10/11  -15.50  only same-amount plan is Orchard Rebate +15.50 (money in)                -> NOT "match", not listed
//   FUEL           10/12  -64.00  plan Winter Fuel -64 falls 18 days later: the picker offers any date     -> still "match"
//
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `g1b-planned-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import {
  db,
  bankAutoMatchDeclinesTable,
  budgetCategoriesTable,
  categoryDecisionsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  transactionsTable,
} from "@workspace/db";
import { GetBankingNeedsYouResponse } from "@workspace/api-zod";
import bankingRouter from "../routes/banking";
import forecastRouter from "../routes/forecast";
import spineRouter from "../routes/spine";
import categorizationRouter from "../routes/categorization";
import { computeReviewCount } from "../lib/reviewCount";
import { createTestHousehold } from "./_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "./_helpers/ledgerCreatedAt";

const NOW = new Date("2026-10-14T12:00:00-05:00");

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
for (const r of [bankingRouter, forecastRouter, spineRouter, categorizationRouter]) app.use(r);

let server: Server;
let baseUrl = "";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const r = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: text ? (JSON.parse(text) as Json) : {} };
}
async function ok(method: string, path: string, body?: unknown): Promise<Json> {
  const r = await call(method, path, body);
  if (r.status !== 200) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const needsYou = async (): Promise<Json> => {
  const body = await ok("GET", "/banking/needs-you");
  expect(() => GetBankingNeedsYouResponse.parse(body)).not.toThrow();
  return body;
};
const itemOf = (n: Json, txId: string): Json | undefined => n.items.find((i: Json) => i.txId === txId);

const row: Record<string, string> = {};
const cat: Record<string, string> = {};
let checkingExt = "";

async function cleanup(): Promise<void> {
  if (!HH) return;
  await db.delete(bankAutoMatchDeclinesTable).where(eq(bankAutoMatchDeclinesTable.householdId, HH));
  await db.delete(categoryDecisionsTable).where(eq(categoryDecisionsTable.householdId, HH));
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, HH));
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.householdId, HH));
  await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.householdId, HH));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, OWNER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.householdId, HH));
}

beforeAll(async () => {
  vi.setSystemTime(NOW);
  HH = (await createTestHousehold(OWNER)).householdId;
  await cleanup();
  const owned = { userId: OWNER, householdId: HH };

  const [item] = await db
    .insert(plaidItemsTable)
    .values({ ...owned, itemId: `g1b-item-${randomUUID()}`, accessToken: "t", institutionName: "Cedar Hollow Bank", institutionSlug: "cedar", lastSyncedAt: NOW })
    .returning();
  checkingExt = `g1b-cedar-${randomUUID().slice(0, 8)}`;
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({ ...owned, itemId: item!.id, accountId: checkingExt, name: "Everyday Checking", mask: "1234", type: "depository", subtype: "checking" })
    .returning();
  await db.insert(forecastSettingsTable).values({
    ...owned,
    daysAhead: 90,
    startingBalance: "0",
    cashBuffer: "500.00",
    bankSnapshotBalance: "3000.00",
    bankSnapshotAt: new Date("2026-10-01T08:00:00-05:00"),
    bankSnapshotSource: "plaid",
    bankSnapshotAccountId: acct!.id,
    bankSnapshotMask: "1234",
  });
  for (const [key, name, kind] of [
    ["dining", "Dining & Coffee", "expense"],
    ["shopping", "Shopping", "expense"],
  ] as const) {
    const [r] = await db.insert(budgetCategoriesTable).values({ ...owned, name, kind, groupName: "Auto" }).returning();
    cat[key] = r!.id;
  }
  const plan = async (name: string, kind: string, amount: string, day: number, month = "10") => {
    await db.insert(recurringItemsTable).values({
      ...owned,
      name,
      kind,
      amount,
      frequency: "monthly",
      dayOfMonth: day,
      anchorDate: `2026-${month}-${String(day).padStart(2, "0")}`,
      active: "true",
      categoryId: null,
    });
  };
  await plan("Lantern Storage", "bill", "42", 8);
  await plan("Orchard Rebate", "income", "15.50", 20);
  await plan("Winter Fuel", "bill", "64", 30);

  const bank = async (key: string, on: string, desc: string, amount: string, extra: Record<string, unknown> = {}) => {
    const [r] = await db
      .insert(transactionsTable)
      .values({
        ...owned,
        occurredOn: on,
        createdAt: createdAtStartOfHouseholdDay(on),
        description: desc,
        amount,
        plaidAccountId: checkingExt,
        plaidTransactionId: `g1b-${key}-${randomUUID().slice(0, 8)}`,
        source: "plaid:cedar",
        forecastFlag: true,
        ...extra,
      })
      .returning({ id: transactionsTable.id });
    row[key] = r!.id;
  };
  await bank("shopOne", "2026-10-12", "TINY SHOP ONE", "-14.76", { categoryId: cat.shopping });
  await bank("shopTwo", "2026-10-12", "TINY SHOP TWO", "-9.99", { categoryId: cat.dining, categoryProvisional: true });
  await bank("provNoDec", "2026-10-13", "TINY SHOP FOUR", "-6.40", { categoryId: cat.shopping, categoryProvisional: true });
  await bank("noCat", "2026-10-13", "TINY SHOP THREE", "-7.25");
  await bank("storage", "2026-10-12", "PAYMENT 7731", "-42.00");
  await bank("rebateOut", "2026-10-11", "REBATE OUT", "-15.50", { categoryId: cat.shopping });
  await bank("fuel", "2026-10-12", "FUEL", "-64.00", { categoryId: cat.shopping });
  // Paid 10/08 against Lantern Storage at $300, then the plan's amount was edited: the pair is in question.
  await bank("stale", "2026-10-08", "STORAGE UNIT", "-300.00", { categoryId: cat.shopping });
  const [lantern] = await db.select({ id: recurringItemsTable.id }).from(recurringItemsTable).where(and(eq(recurringItemsTable.householdId, HH), eq(recurringItemsTable.name, "Lantern Storage")));
  await db.insert(forecastResolutionsTable).values({ ...owned, recurringItemId: lantern!.id, occurrenceDate: "2026-09-08", status: "needs_review", matchedTxnId: row.stale! });

  await db.insert(categoryDecisionsTable).values({
    householdId: HH,
    transactionId: row.shopTwo!,
    source: "memory",
    categoryId: cat.dining!,
    previousCategoryId: null,
    confidence: "0.750",
    band: "provisional",
    explanation: "Learned from a correction.",
    inputHash: "g1b-shopTwo",
    createdAt: new Date("2026-10-13T09:00:00-05:00"),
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

describe("a row is asked about a match only when it is planned", () => {
  it("(1) money out, no plan of its amount, a category on it, no open decision: not in Needs you", async () => {
    expect(itemOf(await needsYou(), row.shopOne!)).toBeUndefined();
  });

  it("(2) the same with an open category decision: kind category, with the category suggestion", async () => {
    const it = itemOf(await needsYou(), row.shopTwo!);
    expect(it, "listed").toBeTruthy();
    expect(it!.kind).toBe("category");
    expect(it!.suggestion?.label).toBe("Dining & Coffee");
    expect(it!.suggestion?.categoryId).toBe(cat.dining);
    expect(it!.reason).not.toMatch(/matched to the plan/i);
  });

  it("(2b) the same with no category on it at all: kind category, nothing suggested, asks for the category", async () => {
    const it = itemOf(await needsYou(), row.noCat!);
    expect(it?.kind).toBe("category");
    expect(it?.suggestion).toBeNull();
    expect(it?.reason).toMatch(/category/i);
  });

  it("(2c) a provisional category with no decision: kind category, reason says H2 is unsure (not 'no category')", async () => {
    const it = itemOf(await needsYou(), row.provNoDec!);
    expect(it?.kind).toBe("category");
    expect(it?.reason).toBe("H2 isn't sure of the category.");
    expect(itemOf(await needsYou(), row.noCat!)?.reason).toBe("No category yet. Pick one.");
  });

  it("(3) a plan of exactly its amount and direction: kind match, offered that plan", async () => {
    const it = itemOf(await needsYou(), row.storage!);
    expect(it?.kind).toBe("match");
    expect(it?.suggestion?.label).toMatch(/Lantern Storage/);
  });

  it("(3b) an exact plan far from the row's date still asks (the picker offers any date)", async () => {
    expect(itemOf(await needsYou(), row.fuel!)?.kind).toBe("match");
  });

  it("(3c) a pair an edit put in question keeps asking, whatever the plan's amount now is", async () => {
    expect(itemOf(await needsYou(), row.stale!)?.kind).toBe("match");
  });

  it("(4) a row whose only same-amount plan is the opposite direction is not a match (and is not listed)", async () => {
    expect(itemOf(await needsYou(), row.rebateOut!)).toBeUndefined();
  });

  it("nothing is written: the dropped rows stay unanswered", async () => {
    await needsYou();
    const rows = await db.select({ id: forecastResolutionsTable.matchedTxnId }).from(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, HH));
    const ids = new Set(rows.map((r) => r.id));
    for (const k of ["shopOne", "shopTwo", "rebateOut"]) expect(ids.has(row[k]!)).toBe(false);
  });

  it("(5) every count agrees: list, spine, review-count, Reconcile's badge and its charges to match", async () => {
    const [n, spine, rc, review] = await Promise.all([
      needsYou(),
      ok("GET", "/spine"),
      ok("GET", "/forecast/review-count"),
      ok("GET", "/banking/review?from=2026-10-01&to=2026-10-31"),
    ]);
    // storage, fuel and the pair in question are matches; shopTwo and noCat are category rows.
    expect(n.items.map((i: Json) => `${i.kind}:${i.txId}`).sort()).toEqual(
      [`match:${row.storage}`, `match:${row.fuel}`, `match:${row.stale}`, `category:${row.shopTwo}`, `category:${row.noCat}`, `category:${row.provNoDec}`].sort(),
    );
    expect(n.count).toBe(6);
    expect(spine.reviewCount).toBe(6);
    expect(spine.reviewCountCard + spine.reviewCountOther).toBe(spine.reviewCount);
    expect(rc.count).toBe(6);
    expect(review.reviewInbox.badgeCount).toBe(6);
    expect(review.reviewInbox.unresolvedInRange).toBe(3); // the three match rows; the category row is not "to match"
    expect(await computeReviewCount(HH, OWNER)).toBe(6);
  });
});
