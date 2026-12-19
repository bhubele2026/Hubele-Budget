// (review fixes A1, A2) A failed ledger never ends as an unhandled rejection; a carried pair in question keeps asking.
//
// Invented data only. Cedar Hollow Bank checking ••1234 is the forecast's account. Today is Wed 2026-10-14 12:00 America/Chicago.
//
//
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `a-api-ledger-${process.pid}-${randomUUID().slice(0, 8)}`;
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
import { countNeedsYouSplit } from "../lib/needsYou";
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

let ledgerFailure: Promise<never>;
const unhandled: unknown[] = [];
const spy = (e: unknown) => unhandled.push(e);
const settle = () => new Promise((r) => setTimeout(r, 60));

beforeAll(async () => {
  vi.setSystemTime(NOW);
  process.on("unhandledRejection", spy);
  HH = (await createTestHousehold(OWNER)).householdId;
  await cleanup();
  const owned = { userId: OWNER, householdId: HH };
  const [item] = await db
    .insert(plaidItemsTable)
    .values({ ...owned, itemId: `aapi-item-${randomUUID()}`, accessToken: "t", institutionName: "Cedar Hollow Bank", institutionSlug: "cedar", lastSyncedAt: NOW })
    .returning();
  checkingExt = `aapi-cedar-${randomUUID().slice(0, 8)}`;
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
  const [shopping] = await db.insert(budgetCategoriesTable).values({ ...owned, name: "Shopping", kind: "expense", groupName: "Auto" }).returning();
  cat.shopping = shopping!.id;
  await db.insert(recurringItemsTable).values({
    ...owned,
    name: "Lantern Storage",
    kind: "bill",
    amount: "42",
    frequency: "monthly",
    dayOfMonth: 8,
    anchorDate: "2026-10-08",
    active: "true",
    categoryId: null,
  });
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  process.off("unhandledRejection", spy);
  vi.useRealTimers();
  if (server) await new Promise<void>((res) => server.close(() => res()));
  await cleanup();
});

const failing = (): Promise<never> => {
  ledgerFailure = Promise.reject(new Error("ledger build failed"));
  return ledgerFailure;
};

describe("(A1) a failed ledger build is never an unhandled rejection", () => {
  it("(a) nothing is waiting: the count still answers, nothing unhandled", async () => {
    expect(await computeReviewCount(HH, OWNER, { ledger: failing() })).toBe(0);
    expect(await countNeedsYouSplit(HH, OWNER, { ledger: failing() })).toEqual({ total: 0, card: 0, other: 0 });
    await settle();
    expect(unhandled).toEqual([]);
  });

  it("(b) rows are waiting: the call rejects with the real error, nothing unhandled", async () => {
    const bankRow = async (key: string, on: string, desc: string, amount: string, extra: Record<string, unknown> = {}) => {
      const [r] = await db
        .insert(transactionsTable)
        .values({
          userId: OWNER,
          householdId: HH,
          occurredOn: on,
          createdAt: createdAtStartOfHouseholdDay(on),
          description: desc,
          amount,
          plaidAccountId: checkingExt,
          plaidTransactionId: `aapi-${key}-${randomUUID().slice(0, 8)}`,
          source: "plaid:cedar",
          forecastFlag: true,
          ...extra,
        })
        .returning({ id: transactionsTable.id });
      row[key] = r!.id;
    };
    await bankRow("plain", "2026-10-12", "TINY SHOP ONE", "-14.76", { categoryId: cat.shopping });
    await expect(computeReviewCount(HH, OWNER, { ledger: failing() })).rejects.toThrow("ledger build failed");
    await settle();
    expect(unhandled).toEqual([]);
  });
});

describe("(A2) a pair an edit put in question carries from the pending row to the posted row", () => {
  it("the posted row keeps asking (list and count) although its amount no longer matches the plan", async () => {
    // Pending 10/11 at $42 was matched to Lantern Storage; the plan's amount was edited (needs_review on the pending row);
    // the bank posted the row on 10/12 under a new id at $47.40.
    const common = { userId: OWNER, householdId: HH, description: "STORAGE UNIT", plaidAccountId: checkingExt, source: "plaid:cedar", forecastFlag: true, categoryId: cat.shopping };
    const [pending] = await db
      .insert(transactionsTable)
      .values({ ...common, occurredOn: "2026-10-11", createdAt: createdAtStartOfHouseholdDay("2026-10-11"), amount: "-42.00", pending: true, plaidTransactionId: `aapi-p-${randomUUID().slice(0, 8)}` })
      .returning({ id: transactionsTable.id });
    const [posted] = await db
      .insert(transactionsTable)
      .values({ ...common, occurredOn: "2026-10-12", createdAt: createdAtStartOfHouseholdDay("2026-10-12"), amount: "-47.40", pending: false, plaidTransactionId: `aapi-q-${randomUUID().slice(0, 8)}` })
      .returning({ id: transactionsTable.id });
    row.posted = posted!.id;
    const [lantern] = await db.select({ id: recurringItemsTable.id }).from(recurringItemsTable).where(and(eq(recurringItemsTable.householdId, HH), eq(recurringItemsTable.name, "Lantern Storage")));
    await db.insert(forecastResolutionsTable).values({ userId: OWNER, householdId: HH, recurringItemId: lantern!.id, occurrenceDate: "2026-10-08", status: "needs_review", matchedTxnId: pending!.id });

    const n = await needsYou();
    expect(itemOf(n, row.posted!)?.kind).toBe("match");
    expect(itemOf(n, pending!.id)).toBeUndefined(); // the replaced pending row is not a row
    const [spine, review] = await Promise.all([ok("GET", "/spine"), ok("GET", "/banking/review?from=2026-10-01&to=2026-10-31")]);
    expect(spine.reviewCount).toBe(n.count);
    expect(review.reviewInbox.badgeCount).toBe(n.count);
    expect(review.reviewInbox.unresolvedInRange).toBe(n.items.filter((i: Json) => i.kind === "match").length);
    expect(n.items.filter((i: Json) => i.txId === row.posted)).toHaveLength(1);
  });
});
