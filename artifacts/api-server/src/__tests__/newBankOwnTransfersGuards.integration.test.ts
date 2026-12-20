// Own-account transfers: what the pairing may and may not touch. Invented
// institutions, masks and amounts only. Each test is a case an independent
// review reproduced against the first version.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  budgetCategoriesTable,
  db,
  pool,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
} from "@workspace/db";
import { ownTransferBlocked, ownTransferEvidence } from "@workspace/avalanche-core";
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
        // A real move between the two accounts carries Plaid's detailed account-transfer category on both rows.
        pfcDetailed: desc.startsWith("Online transfer") ? (Number(amount) < 0 ? "TRANSFER_OUT_ACCOUNT_TRANSFER" : "TRANSFER_IN_ACCOUNT_TRANSFER") : null,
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

  it("evidence on BOTH rows pairs: the detailed account-transfer category, or each naming the other account", async () => {
    const o1 = await tx(A, "-310.00", "2026-12-03", "ACH debit", { pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    const i1 = await tx(B, "310.00", "2026-12-03", "ACH credit", { pfcDetailed: "TRANSFER_IN_SAVINGS" });
    const o2 = await tx(A, "-45.00", "2026-12-06", "To account ending 2222");
    const i2 = await tx(B, "45.00", "2026-12-07", "From account ending 1111");
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-15" })).paired).toBe(4);
    for (const r of [o1, i1, o2, i2]) expect((await get(r.id)).isTransfer).toBe(true);
  });

  it("evidence on ONE row only does not pair", async () => {
    const o = await tx(A, "-310.00", "2026-12-03", "ACH debit", { pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    const i = await tx(B, "310.00", "2026-12-03", "ACH credit");
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    expect((await get(o.id)).isTransfer).toBe(false);
    expect((await get(i.id)).isTransfer).toBe(false);
  });

  it("a Zelle rent out and a Zelle from a relative in, same amount: neither is a transfer", async () => {
    const rent = await tx(A, "-1200.00", "2026-12-03", "Zelle payment to landlord", { pfcPrimary: "TRANSFER_OUT", pfcDetailed: "TRANSFER_OUT_OTHER_TRANSFER_OUT" });
    const gift = await tx(B, "1200.00", "2026-12-04", "Zelle payment from relative", { pfcPrimary: "TRANSFER_IN", pfcDetailed: "TRANSFER_IN_OTHER_TRANSFER_IN" });
    const before = await buildSpendingFacts(H, "2026-12-01", "2026-12-31");
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    const after = await buildSpendingFacts(H, "2026-12-01", "2026-12-31");
    expect([(await get(rent.id)).isTransfer, (await get(gift.id)).isTransfer]).toEqual([false, false]);
    expect(after.householdSpend).toEqual(before.householdSpend);
  });

  it("even a Zelle row filed under the account-transfer category never pairs", async () => {
    await tx(A, "-640.00", "2026-12-03", "Zelle payment to landlord", { pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    await tx(B, "640.00", "2026-12-03", "Zelle payment from relative", { pfcDetailed: "TRANSFER_IN_ACCOUNT_TRANSFER" });
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
  });

  it("a check deposit against a rent payment, and an ATM withdrawal against a deposit: no pair", async () => {
    const dep = await tx(B, "900.00", "2026-12-03", "Mobile check deposit", { pfcPrimary: "TRANSFER_IN", pfcDetailed: "TRANSFER_IN_DEPOSIT" });
    const rent = await tx(A, "-900.00", "2026-12-04", "Oakwood Property rent", { pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    const atm = await tx(A, "-200.00", "2026-12-06", "ATM withdrawal", { pfcPrimary: "TRANSFER_OUT", pfcDetailed: "TRANSFER_OUT_WITHDRAWAL" });
    const cash = await tx(B, "200.00", "2026-12-06", "Cash deposit", { pfcPrimary: "TRANSFER_IN", pfcDetailed: "TRANSFER_IN_ACCOUNT_TRANSFER" });
    const loan = await tx(B, "5000.00", "2026-12-07", "Loan proceeds", { pfcDetailed: "TRANSFER_IN_CASH_ADVANCES_AND_LOANS" });
    const pay = await tx(A, "-5000.00", "2026-12-07", "Online transfer", { pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    for (const r of [dep, rent, atm, cash, loan, pay]) expect((await get(r.id)).isTransfer).toBe(false);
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

  it("ownTransferEvidence reads only the detailed account-transfer category, or another account named", () => {
    const accts = [
      { key: "A", name: "Cedar Checking", mask: "1111" },
      { key: "B", name: "Cedar Savings", mask: "2222" },
    ];
    const ev = (description: string, pfcDetailed: string | null = null) =>
      ownTransferEvidence({ accountKey: "A", description, pfcDetailed }, accts);
    expect(ev("ACH debit", "TRANSFER_OUT_ACCOUNT_TRANSFER")).toEqual(["*"]);
    expect(ev("ACH debit", "TRANSFER_IN_SAVINGS")).toEqual(["*"]);
    expect(ev("ACH debit", "TRANSFER_OUT_OTHER_TRANSFER_OUT")).toEqual([]);
    expect(ev("Online Transfer to savings")).toEqual([]); // the bare word is not evidence
    expect(ev("to cedar savings")).toEqual(["B"]);
    expect(ev("ending 2222")).toEqual(["B"]);
    expect(ev("ending 1111")).toEqual([]); // its own account is not "another account"
    expect(ev("Order 12223 shipped")).toEqual([]); // a longer number is not a last four
    expect(ownTransferBlocked({ description: "x", pfcPrimary: "TRANSFER_IN", pfcDetailed: "TRANSFER_IN_DEPOSIT" })).toBe(true);
    expect(ownTransferBlocked({ description: "x", pfcPrimary: "INCOME", pfcDetailed: "INCOME_WAGES" })).toBe(true);
    expect(ownTransferBlocked({ description: "Venmo cashout", pfcPrimary: null, pfcDetailed: null })).toBe(true);
    expect(ownTransferBlocked({ description: "x", pfcPrimary: "TRANSFER_OUT", pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" })).toBe(false);
  });
});

describe("past months do not move when a second bank is linked", () => {
  it("the new account's own funding transfer before its link day is a transfer; the old account's stored row is untouched", async () => {
    await seed("2026-12-01"); // B is the account linked on 12/01; A was already there
    await db.update(plaidAccountsTable).set({ beforeOwnTransfers: true }).where(eq(plaidAccountsTable.accountId, A));
    const fundOut = await tx(A, "-400.00", "2026-11-10", "Online transfer");
    const fundIn = await tx(B, "400.00", "2026-11-10", "Online transfer");
    const oldIn = await tx(A, "75.00", "2026-11-12", "Online transfer"); // two accounts' worth of pre-link rows: only B's may be written
    const oldOut = await tx(`ext-old-${sfx}`, "-75.00", "2026-11-12", "Online transfer");
    await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: item, accountId: `ext-old-${sfx}`, name: "Cedar Old", mask: "4444", type: "depository", subtype: "checking", createdAt: new Date("2026-01-06T12:00:00Z"), beforeOwnTransfers: true });
    const snap = async (id: string) => JSON.stringify(await get(id));
    const [a0, c0, d0] = [await snap(fundOut.id), await snap(oldIn.id), await snap(oldOut.id)];
    const newOut = await tx(A, "-60.00", "2026-12-04", "Online transfer");
    const newIn = await tx(B, "60.00", "2026-12-04", "Online transfer");
    const r = await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    expect(r.cleared).toBe(0);
    // The funding transfer: only the new account's row is written, and it points at its partner.
    const fi = await get(fundIn.id);
    expect(fi.isTransfer).toBe(true);
    expect(fi.ownTransferPairId).toBe(fundOut.id);
    // Old accounts' rows from before the link day: byte-identical (this month's stored facts for them do not move).
    expect(await snap(fundOut.id)).toBe(a0);
    expect(await snap(oldIn.id)).toBe(c0);
    expect(await snap(oldOut.id)).toBe(d0);
    // From the link day on, both sides are written.
    expect((await get(newOut.id)).isTransfer).toBe(true);
    expect((await get(newIn.id)).isTransfer).toBe(true);
    // Idempotent.
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
  });

  it("a pair is never written half when the partner is older than the window", async () => {
    await seed("2026-06-20");
    // today 2026-12-15: the window starts 2026-08-17. A pair straddling it has an old partner.
    const old = await tx(A, "-310.00", "2026-08-15", "Online transfer");
    const edge = await tx(B, "310.00", "2026-08-18", "Online transfer");
    const inside1 = await tx(A, "-95.00", "2026-08-18", "Online transfer");
    const inside2 = await tx(B, "95.00", "2026-08-19", "Online transfer");
    const r = await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    expect(r).toEqual({ paired: 2, cleared: 0 });
    expect((await get(old.id)).isTransfer).toBe(false);
    expect((await get(edge.id)).isTransfer).toBe(false);
    expect((await get(inside1.id)).isTransfer).toBe(true);
    expect((await get(inside2.id)).isTransfer).toBe(true);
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
      beforeOwnTransfers: false, // linked by the owner after the release
    });
    const newO = await tx(A, "-75.00", "2026-12-06", "Online transfer");
    const newI = await tx(`ext-c-${sfx}`, "75.00", "2026-12-06", "Online transfer");
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-10" })).paired).toBe(2);
    expect((await get(oldO.id)).isTransfer).toBe(false);
    expect((await get(oldI.id)).isTransfer).toBe(false);
    expect((await get(newO.id)).isTransfer).toBe(true);
    expect((await get(newI.id)).isTransfer).toBe(true);
  });

  it("migration 0266 on a database where the column is ABSENT marks every existing account, and an account added later is born true", async () => {
    const sqlText = readFileSync(new URL("../../../../lib/db/migrations/0266_plaid_accounts_before_own_transfers.sql", import.meta.url), "utf8");
    const client = await pool.connect();
    try {
      await client.query("create schema mig_before_own");
      await client.query("set search_path = mig_before_own");
      await client.query("create table plaid_accounts (id int primary key)");
      await client.query("insert into plaid_accounts values (1), (2), (3)");
      await client.query(sqlText); // the production path: the column is absent
      let r = await client.query("select id, before_own_transfers from plaid_accounts order by id");
      expect(r.rows.map((x) => x.before_own_transfers)).toEqual([true, true, true]);
      await client.query("insert into plaid_accounts (id) values (4)");
      r = await client.query("select before_own_transfers from plaid_accounts where id = 4");
      expect(r.rows[0].before_own_transfers).toBe(true); // only the owner's linking says false
      await client.query("update plaid_accounts set before_own_transfers = false where id = 4");
      await client.query(sqlText); // run again: changes nothing
      r = await client.query("select before_own_transfers from plaid_accounts where id = 4");
      expect(r.rows[0].before_own_transfers).toBe(false);
    } finally {
      await client.query("set search_path = public");
      await client.query("drop schema if exists mig_before_own cascade");
      client.release();
    }
  });

});

describe("a lapsed pair clears only the flag the pairing set", () => {
  it("a row filed in the Transfer category stays a transfer; a plain row goes back to counting", async () => {
    await seed();
    const [tc] = await db.insert(budgetCategoriesTable).values({ userId: USER, householdId: H, name: "Transfer", kind: "expense" }).returning();
    const filedOut = await tx(A, "-300.00", "2026-12-01", "Online transfer", { categoryId: tc!.id, isTransfer: true });
    const filedIn = await tx(B, "300.00", "2026-12-01", "Online transfer");
    const plainOut = await tx(A, "-410.00", "2026-12-02", "Online transfer");
    const plainIn = await tx(B, "410.00", "2026-12-02", "Online transfer");
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-10" })).paired).toBe(4);
    await db.delete(transactionsTable).where(inArray(transactionsTable.id, [filedIn.id, plainIn.id]));
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-10" })).cleared).toBe(2);
    expect((await get(filedOut.id)).isTransfer).toBe(true);
    expect((await get(plainOut.id)).isTransfer).toBe(false);
    expect((await get(plainOut.id)).ownTransferPairId).toBeNull();
  });
});
