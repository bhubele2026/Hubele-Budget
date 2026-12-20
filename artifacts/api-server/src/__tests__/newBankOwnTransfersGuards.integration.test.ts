// Own-account transfers: what the pairing may and may not touch. Invented
// institutions, masks and amounts only. Each test is a case an independent
// review reproduced against the first version.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import {
  budgetCategoriesTable,
  db,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
} from "@workspace/db";
import { ownTransferEvidence } from "@workspace/avalanche-core";
import { ownTransferStart, syncOwnAccountTransfers } from "../lib/ownTransfers";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { createTestHousehold } from "./_helpers/testHousehold";

const USER = `newbank-guard-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
let H: string;
const sfx = randomUUID().slice(0, 6);
const A = `ext-a-${sfx}`;
const B = `ext-b-${sfx}`;
let incomeCat: string;
let item: string;

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
}

/** Two depository accounts; the second is listed on `secondListed` (the pairing starts that day). */
async function seed(secondListed = "2026-06-20", opts: { legacy?: boolean } = {}) {
  await clean();
  const [it] = await db
    .insert(plaidItemsTable)
    .values({
      userId: USER,
      householdId: H,
      itemId: `item-${randomUUID()}`,
      accessToken: `access-sandbox-${randomUUID()}`,
      institutionName: "Cedar Hollow Bank",
      institutionSlug: "cedar-hollow-bank",
    })
    .returning();
  item = it!.id;
  const base = { userId: USER, householdId: H, itemId: item, type: "depository" };
  await db.insert(plaidAccountsTable).values({
    ...base,
    accountId: A,
    name: "Cedar Checking",
    mask: "1111",
    subtype: "checking",
    createdAt: new Date("2026-01-05T12:00:00Z"),
    beforeOwnTransfers: !!opts.legacy,
  });
  await db.insert(plaidAccountsTable).values({
    ...base,
    accountId: B,
    name: "Cedar Savings",
    mask: "2222",
    subtype: "savings",
    createdAt: new Date(`${secondListed}T12:00:00Z`),
    beforeOwnTransfers: !!opts.legacy,
  });
}

const tx = async (acct: string, amount: string, on: string, desc: string, extra: Record<string, unknown> = {}) =>
  (
    await db
      .insert(transactionsTable)
      .values({
        userId: USER,
        householdId: H,
        occurredOn: on,
        description: desc,
        amount,
        source: "plaid:cedar-hollow-bank",
        plaidAccountId: acct,
        plaidTransactionId: `pt-${randomUUID()}`,
        pending: false,
        ...extra,
      })
      .returning()
  )[0]!;
const get = async (id: string) => (await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)))[0]!;

beforeAll(async () => {
  H = (await createTestHousehold(USER)).householdId;
  const [c] = await db
    .insert(budgetCategoriesTable)
    .values({ userId: USER, householdId: H, name: `Paycheck-${sfx}`, kind: "income" })
    .returning();
  incomeCat = c!.id;
});
afterAll(async () => {
  await clean();
  await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.userId, USER));
});
beforeEach(() => seed());

describe("a pair is never undone by time or by unlinking", () => {
  it("a pair older than the lookback stays a transfer on a later run", async () => {
    const o = await tx(A, "-750.00", "2026-07-01", "Online transfer to savings");
    const i = await tx(B, "750.00", "2026-07-01", "Online transfer from checking");
    expect((await syncOwnAccountTransfers(H, { today: "2026-07-05" })).paired).toBe(2);
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    expect((await get(o.id)).isTransfer).toBe(true);
    expect((await get(i.id)).isTransfer).toBe(true);
  });

  it("past months' spending is byte-identical after a much later run", async () => {
    await tx(A, "-750.00", "2026-07-01", "Online transfer to savings");
    await tx(B, "750.00", "2026-07-01", "Online transfer from checking");
    await syncOwnAccountTransfers(H, { today: "2026-07-05" });
    const before = JSON.stringify(await buildSpendingFacts(H, "2026-07-01", "2026-07-31"));
    await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    expect(JSON.stringify(await buildSpendingFacts(H, "2026-07-01", "2026-07-31"))).toBe(before);
  });

  it("unlinking the second bank clears nothing", async () => {
    const o = await tx(A, "-900.00", "2026-12-01", "Online transfer");
    await tx(B, "900.00", "2026-12-01", "Online transfer");
    await syncOwnAccountTransfers(H, { today: "2026-12-10" });
    await db.delete(plaidAccountsTable).where(and(eq(plaidAccountsTable.userId, USER), eq(plaidAccountsTable.accountId, B)));
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-10" })).toEqual({ paired: 0, cleared: 0 });
    expect((await get(o.id)).isTransfer).toBe(true);
  });

  it("a pair whose partner is removed, inside the window, is plain again", async () => {
    const o = await tx(A, "-120.00", "2026-12-01", "Online transfer");
    const i = await tx(B, "120.00", "2026-12-01", "Online transfer");
    await syncOwnAccountTransfers(H, { today: "2026-12-10" });
    await db.delete(transactionsTable).where(eq(transactionsTable.id, i.id));
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-10" })).toEqual({ paired: 0, cleared: 1 });
    expect((await get(o.id)).isTransfer).toBe(false);
  });
});

describe("equal cents is not enough", () => {
  it("a paycheck and a rent payment of the same amount stay income and spending", async () => {
    const pay = await tx(B, "1250.00", "2026-12-05", "Acme Corp payroll", { categoryId: incomeCat });
    const rent = await tx(A, "-1250.00", "2026-12-03", "Oakwood Property rent");
    const before = await buildSpendingFacts(H, "2026-12-01", "2026-12-31");
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    const after = await buildSpendingFacts(H, "2026-12-01", "2026-12-31");
    expect((await get(pay.id)).isTransfer).toBe(false);
    expect((await get(rent.id)).isTransfer).toBe(false);
    expect(after.realIncome).toEqual(before.realIncome);
    expect(after.householdSpend).toEqual(before.householdSpend);
  });

  it("same cents, no transfer words, no named account: no pair", async () => {
    await tx(A, "-300.00", "2026-12-03", "Hardware Depot");
    await tx(B, "300.00", "2026-12-04", "Refund Hardware Depot");
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
  });

  it("evidence on ONE side is enough: Plaid's transfer category, or the other account named", async () => {
    const o1 = await tx(A, "-310.00", "2026-12-03", "ACH debit", { pfcPrimary: "TRANSFER_OUT" });
    const i1 = await tx(B, "310.00", "2026-12-03", "ACH credit");
    const o2 = await tx(A, "-45.00", "2026-12-06", "To account ending 2222");
    const i2 = await tx(B, "45.00", "2026-12-07", "Deposit");
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-15" })).paired).toBe(4);
    for (const r of [o1, i1, o2, i2]) expect((await get(r.id)).isTransfer).toBe(true);
  });

  it("a row a person or a rule filed on an income or an expense category never pairs", async () => {
    const [exp] = await db
      .insert(budgetCategoriesTable)
      .values({ userId: USER, householdId: H, name: `Savings goal-${sfx}`, kind: "expense" })
      .returning();
    const o = await tx(A, "-500.00", "2026-12-03", "Online transfer", { categoryId: exp!.id });
    const i = await tx(B, "500.00", "2026-12-03", "Online transfer");
    const p = await tx(B, "640.00", "2026-12-04", "Online transfer", { categoryId: incomeCat });
    const q = await tx(A, "-640.00", "2026-12-04", "Online transfer");
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    for (const r of [o, i, p, q]) expect((await get(r.id)).isTransfer).toBe(false);
    await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.id, exp!.id));
  });

  it("a card payment, a debt payment or a loan payment never pairs", async () => {
    const flagged = await tx(A, "-210.00", "2026-12-03", "Online transfer", { isExternalCardPayment: true });
    const claimed = await tx(A, "-220.00", "2026-12-03", "Online transfer", { paymentState: "claimed" });
    const loan = await tx(A, "-230.00", "2026-12-03", "Online transfer", { pfcPrimary: "LOAN_PAYMENTS" });
    for (const [amt, r] of [["210.00", flagged], ["220.00", claimed], ["230.00", loan]] as const) {
      await tx(B, amt, "2026-12-03", "Online transfer");
      expect((await get(r.id)).isTransfer).toBe(false);
    }
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
  });

  it("ownTransferEvidence reads only Plaid's category, the word transfer, or another account named", () => {
    const accts = [
      { key: "A", name: "Cedar Checking", mask: "1111" },
      { key: "B", name: "Cedar Savings", mask: "2222" },
    ];
    const ev = (description: string, pfcPrimary: string | null = null) =>
      ownTransferEvidence({ accountKey: "A", description, pfcPrimary }, accts);
    expect(ev("ACH debit", "TRANSFER_IN")).toEqual(["*"]);
    expect(ev("Online Transfer to savings")).toEqual(["*"]);
    expect(ev("to cedar savings")).toEqual(["B"]);
    expect(ev("ending 2222")).toEqual(["B"]);
    expect(ev("ending 1111")).toEqual([]); // its own account is not "another account"
    expect(ev("Acme payroll")).toEqual([]);
    expect(ev("Order 12223 shipped")).toEqual([]); // a longer number is not a last four
  });
});

describe("past months do not move when a second bank is linked", () => {
  it("rows before the second account was listed are never read or rewritten", async () => {
    await seed("2026-12-01");
    const oldOut = await tx(A, "-400.00", "2026-11-10", "Online transfer");
    const oldIn = await tx(B, "400.00", "2026-11-10", "Online transfer");
    const newOut = await tx(A, "-60.00", "2026-12-04", "Online transfer");
    const newIn = await tx(B, "60.00", "2026-12-04", "Online transfer");
    const novBefore = JSON.stringify(await buildSpendingFacts(H, "2026-11-01", "2026-11-30"));
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-15" })).paired).toBe(2);
    expect((await get(oldOut.id)).isTransfer).toBe(false);
    expect((await get(oldIn.id)).isTransfer).toBe(false);
    expect((await get(newOut.id)).isTransfer).toBe(true);
    expect((await get(newIn.id)).isTransfer).toBe(true);
    expect(JSON.stringify(await buildSpendingFacts(H, "2026-11-01", "2026-11-30"))).toBe(novBefore);
  });
});

describe("a person's override", () => {
  it("drops the stale pair id once, and a second run writes nothing", async () => {
    const o = await tx(A, "-40.00", "2026-12-08", "Online transfer");
    const i = await tx(B, "40.00", "2026-12-08", "Online transfer");
    await syncOwnAccountTransfers(H, { today: "2026-12-10" });
    // The PATCH route sets isTransfer and the override; it does not touch the pair id.
    await db.update(transactionsTable).set({ isTransfer: false, isTransferUserOverridden: true }).where(eq(transactionsTable.id, o.id));
    const r1 = await syncOwnAccountTransfers(H, { today: "2026-12-10" });
    expect(r1).toEqual({ paired: 0, cleared: 1 }); // its partner is plain again
    expect((await get(o.id)).ownTransferPairId).toBeNull();
    expect((await get(o.id)).isTransfer).toBe(false);
    expect((await get(i.id)).isTransfer).toBe(false);
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-10" })).toEqual({ paired: 0, cleared: 0 });
  });
});

describe("deploying changes nothing", () => {
  it("ownTransferStart: off for fewer than two accounts, or only accounts linked before the release", () => {
    const d = (iso: string, before = false) => ({ createdAt: new Date(`${iso}T12:00:00Z`), beforeOwnTransfers: before });
    expect(ownTransferStart([d("2026-01-01")])).toBeNull();
    expect(ownTransferStart([d("2026-01-01", true), d("2026-02-01", true)])).toBeNull();
    expect(ownTransferStart([d("2026-01-01", true), d("2026-12-05")])).toBe("2026-12-05");
    expect(ownTransferStart([d("2026-01-01"), d("2026-03-01"), d("2026-04-01")])).toBe("2026-03-01");
  });

  it("two accounts that were both linked at the release: matching rows stay exactly as stored", async () => {
    await seed("2026-02-01", { legacy: true });
    const o = await tx(A, "-500.00", "2026-12-08", "Online transfer to savings");
    const i = await tx(B, "500.00", "2026-12-08", "Online transfer from checking");
    const snapshot = async () => JSON.stringify(await db.select().from(transactionsTable).where(eq(transactionsTable.userId, USER)).orderBy(transactionsTable.id));
    const before = await snapshot();
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-10" })).toEqual({ paired: 0, cleared: 0 });
    expect(await snapshot()).toBe(before);
    expect((await get(o.id)).isTransfer).toBe(false);
    expect((await get(i.id)).isTransfer).toBe(false);
  });

  it("a bank linked after the release switches it on, from that day, and only then", async () => {
    await seed("2026-02-01", { legacy: true });
    const oldO = await tx(A, "-500.00", "2026-12-02", "Online transfer");
    const oldI = await tx(B, "500.00", "2026-12-02", "Online transfer");
    await db.insert(plaidAccountsTable).values({
      userId: USER,
      householdId: H,
      itemId: item,
      accountId: `ext-c-${sfx}`,
      name: "Harbor Checking",
      mask: "3333",
      type: "depository",
      subtype: "checking",
      createdAt: new Date("2026-12-05T12:00:00Z"),
    });
    const newO = await tx(A, "-75.00", "2026-12-06", "Online transfer");
    const newI = await tx(`ext-c-${sfx}`, "75.00", "2026-12-06", "Online transfer");
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-10" })).paired).toBe(2);
    expect((await get(oldO.id)).isTransfer).toBe(false);
    expect((await get(oldI.id)).isTransfer).toBe(false);
    expect((await get(newO.id)).isTransfer).toBe(true);
    expect((await get(newI.id)).isTransfer).toBe(true);
  });

  it("migration 0266 run again flags no account", async () => {
    const [a] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.accountId, A));
    expect(a!.beforeOwnTransfers).toBe(false);
    const file = new URL("../../../../lib/db/migrations/0266_plaid_accounts_before_own_transfers.sql", import.meta.url);
    await db.execute(sql.raw(readFileSync(file, "utf8")));
    const [again] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.accountId, A));
    expect(again!.beforeOwnTransfers).toBe(false);
  });
});
