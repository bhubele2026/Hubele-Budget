// A transfer between the household's own two bank accounts is never spending,
// and a bank account at a card issuer is never read as a card. Invented
// institutions, masks and amounts only.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  db,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
  settingsTable,
} from "@workspace/db";
import { pairOwnAccountTransfers } from "@workspace/avalanche-core";
import { syncOwnAccountTransfers } from "../lib/ownTransfers";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { resolveAmexAnchor } from "../lib/amexAnchorRead";
import { buildAmexSummary } from "../lib/amexSummary";
import { plaidSourceFor } from "../lib/plaid";
import { createTestHousehold } from "./_helpers/testHousehold";

const USER = `newbank-xfer-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
let H: string;
const suffix = randomUUID().slice(0, 6);

const row = (id: string, accountKey: string, cents: number, date: string, evidence: string[] = ["*"]) => ({ id, accountKey, cents, date, evidence });

describe("pairOwnAccountTransfers (pure)", () => {
  it("pairs an outflow with the same amount in on another account within 3 days", () => {
    const p = pairOwnAccountTransfers([
      row("o1", "A", -50000, "2026-12-01"),
      row("i1", "B", 50000, "2026-12-03"),
    ]);
    expect(p.get("o1")).toBe("i1");
    expect(p.get("i1")).toBe("o1");
  });
  it("equal cents alone is not a pair: both rows need evidence", () => {
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01", []), row("i", "B", 100, "2026-12-01", [])]).size).toBe(0);
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01", []), row("i", "B", 100, "2026-12-01", ["A"])]).size).toBe(0);
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01", ["*"]), row("i", "B", 100, "2026-12-01", [])]).size).toBe(0);
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01", ["B"]), row("i", "B", 100, "2026-12-01", ["A"])]).size).toBe(2);
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01", ["C"]), row("i", "B", 100, "2026-12-01", ["A"])]).size).toBe(0);
  });
  it("does not pair across 4 days, the same account, or different amounts", () => {
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01"), row("i", "B", 100, "2026-12-05")]).size).toBe(0);
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01"), row("i", "A", 100, "2026-12-01")]).size).toBe(0);
    expect(pairOwnAccountTransfers([row("o", "A", -100, "2026-12-01"), row("i", "B", 101, "2026-12-01")]).size).toBe(0);
  });
  it("two same-amount transfers pair one to one, closest date first, stable under input order", () => {
    const rows = [
      row("o1", "A", -2500, "2026-12-01"),
      row("o2", "A", -2500, "2026-12-02"),
      row("i1", "B", 2500, "2026-12-01"),
      row("i2", "B", 2500, "2026-12-02"),
    ];
    const a = pairOwnAccountTransfers(rows);
    const b = pairOwnAccountTransfers([...rows].reverse());
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    expect(a.get("o1")).toBe("i1");
    expect(a.get("o2")).toBe("i2");
    expect(a.size).toBe(4);
  });
  it("a row pairs at most once: a third same-amount outflow stays unpaired", () => {
    const p = pairOwnAccountTransfers([
      row("o1", "A", -700, "2026-12-01"),
      row("o2", "A", -700, "2026-12-01"),
      row("i1", "B", 700, "2026-12-01"),
    ]);
    expect(p.size).toBe(2);
  });
});

describe("plaidSourceFor", () => {
  it("a depository account at a card issuer is not on the card ledger", () => {
    expect(plaidSourceFor("amex", "depository")).toBe("plaid:amex-bank");
    expect(plaidSourceFor("amex", "credit")).toBe("plaid:amex");
    expect(plaidSourceFor("amex", null)).toBe("plaid:amex");
    expect(plaidSourceFor("cedar-hollow-bank", "depository")).toBe("plaid:cedar-hollow-bank");
  });
});

let itemBank: string;
let itemIssuer: string;
const EXT = { bank: `ext-bank-${suffix}`, issuerChecking: `ext-ichk-${suffix}`, cardA: `ext-carda-${suffix}`, cardB: `ext-cardb-${suffix}` };

async function insertTxn(v: {
  acct: string;
  source: string;
  amount: string;
  on: string;
  desc: string;
}) {
  const [r] = await db
    .insert(transactionsTable)
    .values({
      userId: USER,
      householdId: H,
      occurredOn: v.on,
      description: v.desc,
      amount: v.amount,
      source: v.source,
      plaidAccountId: v.acct,
      plaidTransactionId: `pt-${randomUUID()}`,
      pending: false,
    })
    .returning();
  return r!;
}

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
}

beforeAll(async () => {
  H = (await createTestHousehold(USER)).householdId;
  await clean();
});
afterAll(async () => {
  await clean();
  await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
});

async function seedAccounts(withIssuerChecking: boolean) {
  await clean();
  const mk = async (name: string, slug: string) => {
    const [it] = await db
      .insert(plaidItemsTable)
      .values({
        userId: USER,
        householdId: H,
        itemId: `item-${slug}-${randomUUID().slice(0, 6)}`,
        accessToken: `access-sandbox-${randomUUID()}`,
        institutionName: name,
        institutionSlug: slug,
      })
      .returning();
    return it!.id;
  };
  itemBank = await mk("Cedar Hollow Bank", "cedar-hollow-bank");
  itemIssuer = await mk("American Express", "amex");
  const acct = (itemId: string, accountId: string, name: string, mask: string, type: string, subtype: string, createdAt?: Date, fresh = false) =>
    db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId, accountId, name, mask, type, subtype, ...(createdAt ? { createdAt } : {}), beforeOwnTransfers: !fresh });
  await acct(itemBank, EXT.bank, "Cedar Checking", "1111", "depository", "checking", new Date("2026-06-01T12:00:00Z"));
  await acct(itemIssuer, EXT.cardA, "Platinum Card", "2222", "credit", "credit card");
  await acct(itemIssuer, EXT.cardB, "Gold Card", "2222", "credit", "credit card");
  if (withIssuerChecking) {
    await acct(itemIssuer, EXT.issuerChecking, "Rewards Checking", "3333", "depository", "checking", new Date("2026-12-01T12:00:00Z"), true);
  }
  // The card ledger and the existing bank's rows (the shape linked today).
  await insertTxn({ acct: EXT.cardA, source: "plaid:amex", amount: "-40.00", on: "2026-12-02", desc: "Corner Market" });
  await insertTxn({ acct: EXT.cardB, source: "plaid:amex", amount: "-25.50", on: "2026-12-03", desc: "Hardware Depot" });
  await insertTxn({ acct: EXT.bank, source: "plaid:cedar-hollow-bank", amount: "-12.25", on: "2026-12-04", desc: "Coffee Shop" });
}

const RANGE = ["2026-12-01", "2026-12-31"] as const;

async function figures() {
  const f = await buildSpendingFacts(H, RANGE[0], RANGE[1]);
  const anchor = await resolveAmexAnchor(H, USER, null);
  const summary = await buildAmexSummary(H, USER, { accountId: "all", from: RANGE[0], to: RANGE[1] });
  return JSON.stringify({ spend: f.householdSpend, income: f.realIncome, anchor: { ...anchor, asOf: "x" }, summary });
}

describe("finding 1: a checking account at the card issuer", () => {
  beforeEach(() => seedAccounts(false));

  it("changes no card figure and no spending figure beyond its own purchases", async () => {
    const before = await figures();
    await seedAccounts(true);
    // Its rows: a purchase and a card payment, on the bank source the sync now writes.
    await insertTxn({ acct: EXT.issuerChecking, source: plaidSourceFor("amex", "depository"), amount: "-18.00", on: "2026-12-05", desc: "Neighborhood Grocer" });
    const paymentRow = await insertTxn({ acct: EXT.issuerChecking, source: plaidSourceFor("amex", "depository"), amount: "-300.00", on: "2026-12-06", desc: "AMEX EPAYMENT ACH PMT" });
    const withAcct = JSON.parse(await figures());
    const base = JSON.parse(before);
    // Cards page: byte-identical.
    expect(withAcct.summary).toEqual(base.summary);
    expect(withAcct.anchor).toEqual(base.anchor);
    // Spending: only the grocery purchase is added; the card payment is a card payment.
    expect(withAcct.spend.total - base.spend.total).toBeCloseTo(18, 2);
    expect(paymentRow.source).toBe("plaid:amex-bank");
  });

  it("an account not yet carrying rows still leaves the owed figure and the card list alone", async () => {
    const before = JSON.parse(await figures());
    await seedAccounts(true);
    const after = JSON.parse(await figures());
    expect(after.summary).toEqual(before.summary);
    expect(after.anchor).toEqual(before.anchor);
  });
});

describe("finding 3: own-account transfers", () => {
  beforeEach(() => seedAccounts(true));

  it("a paired transfer changes no spending or income figure; an unpaired similar outflow still counts", async () => {
    const base = JSON.parse(await figures());
    const out = await insertTxn({ acct: EXT.bank, source: "plaid:cedar-hollow-bank", amount: "-500.00", on: "2026-12-10", desc: "Moving money to ending 3333" });
    const inn = await insertTxn({ acct: EXT.issuerChecking, source: "plaid:amex-bank", amount: "500.00", on: "2026-12-11", desc: "Moving money from ending 1111" });
    // Before the rule: the outflow counts.
    const unpaired = JSON.parse(await figures());
    expect(unpaired.spend.total - base.spend.total).toBeCloseTo(500, 2);
    const r = await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    expect(r.paired).toBe(2);
    const paired = JSON.parse(await figures());
    expect(paired.spend).toEqual(base.spend);
    expect(paired.income).toEqual(base.income);
    const [o] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, out.id));
    const [i] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, inn.id));
    expect([o!.isTransfer, i!.isTransfer]).toEqual([true, true]);
    expect([o!.ownTransferPairId, i!.ownTransferPairId]).toEqual([inn.id, out.id]);
    // Idempotent.
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    // A similar outflow with no partner still counts.
    await insertTxn({ acct: EXT.bank, source: "plaid:cedar-hollow-bank", amount: "-77.00", on: "2026-12-12", desc: "Moving money to ending 3333" });
    await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    const after = JSON.parse(await figures());
    expect(after.spend.total - base.spend.total).toBeCloseTo(77, 2);
  });

  it("two same-amount transfers pair one to one; a lapsed pair is cleared; a hand-flagged row is never touched", async () => {
    const mk = (acct: string, src: string, amt: string, on: string) => insertTxn({ acct, source: src, amount: amt, on, desc: Number(amt) < 0 ? "Moving money to ending 3333" : "Moving money from ending 1111" });
    const o1 = await mk(EXT.bank, "plaid:cedar-hollow-bank", "-200.00", "2026-12-08");
    const o2 = await mk(EXT.bank, "plaid:cedar-hollow-bank", "-200.00", "2026-12-09");
    const i1 = await mk(EXT.issuerChecking, "plaid:amex-bank", "200.00", "2026-12-08");
    const i2 = await mk(EXT.issuerChecking, "plaid:amex-bank", "200.00", "2026-12-09");
    expect((await syncOwnAccountTransfers(H, { today: "2026-12-15" })).paired).toBe(4);
    const get = async (id: string) => (await db.select().from(transactionsTable).where(eq(transactionsTable.id, id)))[0]!;
    expect((await get(o1.id)).ownTransferPairId).toBe(i1.id);
    expect((await get(o2.id)).ownTransferPairId).toBe(i2.id);
    // The partner of o2 goes away: o2 is plain again, and counts.
    await db.delete(transactionsTable).where(eq(transactionsTable.id, i2.id));
    const r = await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    expect(r.cleared).toBe(1);
    expect((await get(o2.id)).isTransfer).toBe(false);
    // A row the person flagged as NOT a transfer is not offered to the pairing.
    await db.update(transactionsTable).set({ isTransferUserOverridden: true, isTransfer: false, ownTransferPairId: null }).where(eq(transactionsTable.id, o1.id));
    await syncOwnAccountTransfers(H, { today: "2026-12-15" });
    expect((await get(o1.id)).isTransfer).toBe(false);
  });

  it("one-sided: the other account is not linked yet, so nothing changes", async () => {
    await seedAccounts(false);
    const out = await insertTxn({ acct: EXT.bank, source: "plaid:cedar-hollow-bank", amount: "-90.00", on: "2026-12-10", desc: "Online transfer" });
    expect(await syncOwnAccountTransfers(H, { today: "2026-12-15" })).toEqual({ paired: 0, cleared: 0 });
    const [o] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, out.id));
    expect(o!.isTransfer).toBe(false);
  });
});
