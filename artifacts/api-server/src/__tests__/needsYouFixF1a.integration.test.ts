// (F1a) Reconcile's wrong answers and the per-page needs-you count, pinned.
//
// Invented data only. Cedar Hollow Bank checking ••1234 is the forecast's account, Card A ••9001 a card.
// Today is Wed 2026-10-14 12:00 America/Chicago; the snapshot is $3,000.00 at Thu 10/1 08:00.
//
//   PAYROLL DEPOSIT 10/9   +1800.00  a rule proposed Dining (queue); a biweekly income item "Cedar Payroll" +1800 due 10/9
//                                    -> files under the item's category and leaves the inbox
//   SIDE PAYROLL 10/12    +240.00   an old saved suggestion is Dining, no plan -> no suggestion ("Pick a category")
//   ACH DEBIT 10/9         -30.00    plans Garden Club -33 and Library Fund -28 -> neither is offered (amount differs)
//   PAYMENT 7731 10/12     -42.00    plan Lantern Storage -42 -> offered (exact to the cent)
//   Card A: one charge in the queue; the rest of the inbox is checking rows.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `f1a-fix-${process.pid}-${randomUUID().slice(0, 8)}`;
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
import { GetBankingAutoDoneResponse, GetBankingNeedsYouResponse, RunBankingAutoSortResponse } from "@workspace/api-zod";
import bankingRouter from "../routes/banking";
import forecastRouter from "../routes/forecast";
import spineRouter from "../routes/spine";
import categorizationRouter from "../routes/categorization";
import { computeReviewCount } from "../lib/reviewCount";
import { openReviewCount } from "../lib/categorizer/review";
import { pickOneObvious, planPaycheckFilings, suggestPlansForRow, type PickPlan } from "../lib/bankAutoSort";
import { buildForecastLedger } from "../lib/forecastLedger";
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
let cardExt = "";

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
      .values({ ...owned, itemId: `f1a-item-${key}-${randomUUID()}`, accessToken: "t", institutionName: institution, institutionSlug: key, lastSyncedAt: NOW })
      .returning();
    const ext = `f1a-${key}-${randomUUID().slice(0, 8)}`;
    const [r] = await db
      .insert(plaidAccountsTable)
      .values({ ...owned, itemId: item!.id, accountId: ext, name, mask, type, subtype })
      .returning();
    return { rowId: r!.id, ext };
  };
  const checking = await account("cedar", "Cedar Hollow Bank", "Everyday Checking", "1234", "depository", "checking");
  const spare = await account("spare", "Cedar Hollow Bank", "Spare Savings", "5678", "depository", "savings");
  const card = await account("carda", "Card A", "Card A", "9001", "credit", "credit card");
  checkingExt = checking.ext;
  cardExt = card.ext;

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

  for (const [key, name, kind] of [
    ["dining", "Dining & Coffee", "expense"],
    ["groceries", "Groceries", "expense"],
    ["paycheck", "Paycheck", "income"],
  ] as const) {
    const [r] = await db.insert(budgetCategoriesTable).values({ ...owned, name, kind, groupName: "Auto" }).returning();
    cat[key] = r!.id;
  }

  const plan = async (name: string, kind: string, amount: string, frequency: string, day: number, categoryId: string | null) => {
    await db.insert(recurringItemsTable).values({
      ...owned,
      name,
      kind,
      amount,
      frequency,
      dayOfMonth: day,
      anchorDate: `2026-10-${String(day).padStart(2, "0")}`,
      active: "true",
      categoryId,
    });
  };
  await plan("Cedar Payroll", "income", "1800", "biweekly", 9, cat.paycheck!);
  await plan("Garden Club Dues", "bill", "33", "monthly", 4, null);
  await plan("Library Fund", "bill", "28", "monthly", 5, null);
  await plan("Lantern Storage", "bill", "42", "monthly", 8, null);

  const bank = async (key: string, on: string, desc: string, amount: string, ext: string, source: string, extra: Record<string, unknown> = {}) => {
    const [r] = await db
      .insert(transactionsTable)
      .values({
        ...owned,
        occurredOn: on,
        createdAt: createdAtStartOfHouseholdDay(on),
        description: desc,
        amount,
        plaidAccountId: ext,
        plaidTransactionId: `f1a-${key}-${randomUUID().slice(0, 8)}`,
        source,
        forecastFlag: true,
        ...extra,
      })
      .returning({ id: transactionsTable.id });
    row[key] = r!.id;
  };
  await bank("payroll", "2026-10-09", "CEDAR PAYROLL DIRECT DEP", "1800.00", checking.ext, "plaid:cedar");
  // On a second account the forecast does not read, so it waits only in the category queue.
  await bank("refund", "2026-10-12", "SIDE GIG PAYROLL PPD", "240.00", spare.ext, "plaid:cedar");
  await bank("ach", "2026-10-09", "ACH DEBIT 5521", "-30.00", checking.ext, "plaid:cedar");
  await bank("storage", "2026-10-12", "PAYMENT 7731", "-42.00", checking.ext, "plaid:cedar");
  await bank("cardCharge", "2026-10-11", "WILLOW BAKERY", "-13.25", card.ext, "plaid:carda");

  // The payroll deposit was already matched to its planned paycheck (10/9) by a person.
  const [paycheckItem] = await db.select({ id: recurringItemsTable.id }).from(recurringItemsTable).where(and(eq(recurringItemsTable.householdId, HH), eq(recurringItemsTable.name, "Cedar Payroll")));
  await db.insert(forecastResolutionsTable).values({ ...owned, recurringItemId: paycheckItem!.id, occurrenceDate: "2026-10-09", status: "matched", matchedTxnId: row.payroll! });

  // The queue: a rule proposed Dining for the payroll deposit and the refund (money in against an expense category);
  // a plain suggestion on the card charge that is fine.
  for (const [key, categoryId, source, band, confidence] of [
    ["payroll", cat.dining!, "rule", "queue", "0.500"],
    ["refund", cat.dining!, "rule", "queue", "0.500"],
    ["cardCharge", cat.groceries!, "memory", "provisional", "0.750"],
  ] as const) {
    await db.insert(categoryDecisionsTable).values({
      householdId: HH,
      transactionId: row[key]!,
      source,
      categoryId,
      previousCategoryId: null,
      confidence,
      band,
      explanation: "Money in, but this would file it under an expense category.",
      inputHash: `f1a-${key}`,
      createdAt: new Date("2026-10-13T09:00:00-05:00"),
    });
  }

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

describe("a deposit is never offered a spending category", () => {
  it("the refund's saved Dining suggestion is not offered (read path, no data write)", async () => {
    const n = await needsYou();
    const it = itemOf(n, row.refund!);
    expect(it, "the refund is on the list").toBeTruthy();
    expect(it!.suggestion).toBeNull();
    expect(it!.kind).toBe("category");
    expect(it!.reason).toMatch(/money in/i);
    // Register reads the applied category: the same row has none, so both say "pick one".
    const [t] = await db.select({ categoryId: transactionsTable.categoryId }).from(transactionsTable).where(eq(transactionsTable.id, row.refund!));
    expect(t!.categoryId).toBeNull();
    // No write happened: the decision still names what it was saved with.
    const [d] = await db.select({ categoryId: categoryDecisionsTable.categoryId }).from(categoryDecisionsTable).where(eq(categoryDecisionsTable.transactionId, row.refund!));
    expect(d!.categoryId).toBe(cat.dining);
  });
});

describe("a planned item is suggested only when the amount matches", () => {
  it("amounts that differ are not offered; the exact one is", async () => {
    const n = await needsYou();
    expect(itemOf(n, row.ach!)?.suggestion ?? null).toBeNull();
    const s = itemOf(n, row.storage!)?.suggestion;
    expect(s?.label).toMatch(/Lantern Storage/);
  });
});

describe("(F1 review fix 7b) an income item that is no longer active files nothing", () => {
  it("planPaycheckFilings plans the payroll row while the item is active, and nothing once it is not (same ledger)", async () => {
    const ledger = await buildForecastLedger(HH, OWNER, { horizonDays: 30 });
    const [item] = await db.select({ id: recurringItemsTable.id }).from(recurringItemsTable).where(and(eq(recurringItemsTable.householdId, HH), eq(recurringItemsTable.name, "Cedar Payroll")));
    try {
      expect((await planPaycheckFilings(HH, ledger)).map((f) => f.txnId)).toContain(row.payroll);
      await db.update(recurringItemsTable).set({ active: "false" }).where(eq(recurringItemsTable.id, item!.id));
      expect((await planPaycheckFilings(HH, ledger)).map((f) => f.txnId)).not.toContain(row.payroll);
    } finally {
      await db.update(recurringItemsTable).set({ active: "true" }).where(eq(recurringItemsTable.id, item!.id));
    }
  });
});

describe("a deposit matched to its planned paycheck takes that item's category and leaves the inbox", () => {
  it("before the auto-sort the payroll row is listed; after it, filed under Paycheck and gone", async () => {
    const before = await needsYou();
    expect(itemOf(before, row.payroll!), "listed before").toBeTruthy();
    expect(itemOf(before, row.payroll!)!.suggestion).toBeNull(); // a deposit is never offered Dining
    await ok("POST", "/banking/auto-sort");
    const [t] = await db.select({ categoryId: transactionsTable.categoryId }).from(transactionsTable).where(eq(transactionsTable.id, row.payroll!));
    expect(t!.categoryId).toBe(cat.paycheck);
    const after = await needsYou();
    expect(itemOf(after, row.payroll!), "gone after").toBeUndefined();
  });
});

describe("the spine splits the inbox into card rows and the rest", () => {
  it("reviewCountCard + reviewCountOther = reviewCount = the needs-you count, and the card row is the card's", async () => {
    const [spine, n] = await Promise.all([ok("GET", "/spine"), needsYou()]);
    expect(spine.reviewCount).toBe(n.count);
    expect(spine.reviewCountCard).toBe(1);
    expect(spine.reviewCountOther).toBe(n.count - 1);
    expect(spine.reviewCountCard + spine.reviewCountOther).toBe(spine.reviewCount);
    expect(checkingExt).not.toBe(cardExt);
  });
});
