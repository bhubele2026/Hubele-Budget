// (F2 item 3) ONE "Needs you" RULE: the set of counted charges (`ids`) is what every chip, list and orange draws from.
//
// Invented data only. Today is Wed 2026-10-14 12:00 America/Chicago.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `f2-ny--${process.pid}-${randomUUID().slice(0, 8)}`;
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
import { listNeedsYouCardRows } from "../lib/needsYou";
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

const row: Record<string, string> = {};
let HHROWS = 0;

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
  const account = async (key: string, institution: string, name: string, mask: string, type: string, subtype: string) => {
    const [item] = await db
      .insert(plaidItemsTable)
      .values({ ...owned, itemId: `f2-item-${key}-${randomUUID()}`, accessToken: "t", institutionName: institution, institutionSlug: key, lastSyncedAt: NOW })
      .returning();
    const ext = `f2-${key}-${randomUUID().slice(0, 8)}`;
    const [r] = await db.insert(plaidAccountsTable).values({ ...owned, itemId: item!.id, accountId: ext, name, mask, type, subtype }).returning();
    return { rowId: r!.id, ext };
  };
  const checking = await account("cedar", "Cedar Hollow Bank", "Everyday Checking", "1234", "depository", "checking");
  const card = await account("carda", "Card A", "Card A", "9001", "credit", "credit card");
  await db.insert(forecastSettingsTable).values({
    ...owned,
    daysAhead: 90,
    startingBalance: "0",
    cashBuffer: "500.00",
    bankSnapshotBalance: "3000.00",
    bankSnapshotAt: new Date("2026-10-01T08:00:00-05:00"),
    bankSnapshotSource: "plaid",
    bankSnapshotAccountId: checking.rowId,
    bankSnapshotMask: "1234",
  });
  const cats: Record<string, string> = {};
  for (const [key, name] of [["dining", "Dining & Coffee"], ["groceries", "Groceries"]] as const) {
    const [r] = await db.insert(budgetCategoriesTable).values({ ...owned, name, kind: "expense", groupName: "Auto" }).returning();
    cats[key] = r!.id;
  }
  const add = async (key: string, on: string, desc: string, amount: string, ext: string, source: string, extra: Record<string, unknown> = {}) => {
    const [r] = await db
      .insert(transactionsTable)
      .values({
        ...owned,
        occurredOn: on,
        createdAt: createdAtStartOfHouseholdDay(on),
        description: desc,
        amount,
        plaidAccountId: ext,
        plaidTransactionId: `f2-${key}-${randomUUID().slice(0, 8)}`,
        source,
        forecastFlag: true,
        ...extra,
      })
      .returning({ id: transactionsTable.id });
    row[key] = r!.id;
    HHROWS += 1;
  };
  // Cards: the mix the owner's real book shows.
  await add("cardPending", "2026-10-13", "PINE LANE GOLF", "-21.00", card.ext, "plaid:carda", { pending: true });
  await add("cardBare", "2026-10-12", "ALDER STREET LIQUOR", "-18.40", card.ext, "plaid:carda");
  await add("cardLow", "2026-10-12", "MAPLE VIDEO", "-9.99", card.ext, "plaid:carda");
  await add("cardGuess", "2026-10-11", "BIRCH MUSIC", "-11.99", card.ext, "plaid:carda", { categoryId: cats.dining, categoryProvisional: true });
  await add("cardFiled", "2026-10-10", "WILLOW BAKERY", "-13.25", card.ext, "plaid:carda", { categoryId: cats.groceries, reviewed: true });
  await add("cardIgnored", "2026-10-10", "CARD A PAYMENT", "55.00", card.ext, "plaid:carda", { isTransfer: true });
  await add("cardDone", "2026-10-09", "OAK CINEMA", "-14.00", card.ext, "plaid:carda", { categoryId: cats.dining });
  // Checking: a filed row and one the queue holds.
  await add("bankFiled", "2026-10-09", "ELM HARDWARE", "-30.00", checking.ext, "plaid:cedar", { categoryId: cats.groceries, reviewed: true });
  await add("bankLow", "2026-10-12", "CEDAR UTILITY", "-64.00", checking.ext, "plaid:cedar");

  const decide = async (key: string, categoryId: string, band: string, confidence: string, extra: Record<string, unknown> = {}) => {
    await db.insert(categoryDecisionsTable).values({
      householdId: HH,
      transactionId: row[key]!,
      source: "model",
      categoryId,
      previousCategoryId: null,
      confidence,
      band,
      explanation: "H2's best guess.",
      inputHash: `f2-${key}`,
      createdAt: new Date("2026-10-13T09:00:00-05:00"),
      ...extra,
    });
  };
  await decide("cardLow", cats.dining!, "queue", "0.400");
  await decide("cardGuess", cats.dining!, "provisional", "0.700");
  await decide("bankLow", cats.groceries!, "queue", "0.400");
  // Answered already: resolved decisions are never open.
  await decide("cardFiled", cats.groceries!, "queue", "0.400", { resolvedAt: new Date("2026-10-13T10:00:00-05:00"), resolution: "accepted", resolvedVia: "user" });
  await decide("cardIgnored", cats.groceries!, "queue", "0.400", { resolvedAt: new Date("2026-10-13T10:00:00-05:00"), resolution: "skipped", resolvedVia: "user" });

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

describe("(F2 item 3) one Needs-you rule: the counted set is the one every surface reads", () => {
  it("ids is the counted set: count = ids.length = the spine's reviewCount = the review-count endpoint", async () => {
    const [n, spine, rc] = await Promise.all([needsYou(), ok("GET", "/spine"), ok("GET", "/forecast/review-count")]);
    expect(n.ids.length).toBe(n.count);
    expect(new Set(n.ids).size).toBe(n.ids.length);
    expect(spine.reviewCount).toBe(n.count);
    expect(await computeReviewCount(HH, OWNER)).toBe(n.count);
    expect(JSON.stringify(rc)).toContain(String(n.count));
  });

  it("the counted set holds the queued and guessed rows, and never a filed, answered or ignored one", async () => {
    const n = await needsYou();
    const ids = new Set<string>(n.ids);
    for (const k of ["cardLow", "cardGuess", "bankLow"]) expect(ids.has(row[k]!), `${k} is counted`).toBe(true);
    for (const k of ["cardFiled", "cardIgnored", "cardDone", "bankFiled"]) expect(ids.has(row[k]!), `${k} is not counted`).toBe(false);
  });

  it("Reconcile's list, the card chip's rows and the register's share are all drawn from the same set", async () => {
    const n = await needsYou();
    const spine = await ok("GET", "/spine");
    const ids = new Set<string>(n.ids);
    // Reconcile's list (not truncated here) is exactly the counted set.
    expect(n.truncated).toBe(false);
    expect(new Set(n.items.map((i: Json) => i.txId))).toEqual(ids);
    // Cards' chip rows are the counted card rows, and their number is the spine's card share.
    const cardRows = await listNeedsYouCardRows(HH, OWNER);
    expect(cardRows.every((r) => ids.has(r.id))).toBe(true);
    expect(cardRows.length).toBe(spine.reviewCountCard);
    expect(new Set(cardRows.map((r) => r.id))).toEqual(new Set([row.cardLow, row.cardGuess]));
    // The Register's chip is the rest.
    expect(spine.reviewCountOther).toBe(n.count - cardRows.length);
    expect(ids.has(row.bankLow!)).toBe(true);
  });

  it("a card row with no category and no open question is not counted, so it is not orange", async () => {
    const n = await needsYou();
    const ids = new Set<string>(n.ids);
    expect(ids.has(row.cardBare!)).toBe(false);
    expect(ids.has(row.cardPending!)).toBe(false);
  });

  it("filing a counted row takes it out of the set and the count together", async () => {
    const before = await needsYou();
    const [d] = await db.select({ id: categoryDecisionsTable.id }).from(categoryDecisionsTable).where(eq(categoryDecisionsTable.transactionId, row.cardLow!));
    await ok("POST", `/categorization/review/${d!.id}/accept`, {});
    const after = await needsYou();
    expect(after.ids).not.toContain(row.cardLow);
    expect(after.count).toBe(before.count - 1);
    expect(after.ids.length).toBe(after.count);
    expect(HHROWS).toBeGreaterThan(0);
  });
});
