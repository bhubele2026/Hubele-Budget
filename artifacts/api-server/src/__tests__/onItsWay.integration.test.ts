// ⭐ MONEY ON ITS WAY (T1): a card payment the linked card shows, with no bank debit yet, is held against checking.
// Invented bank, cards, digits and amounts only. Today is Sunday 2026-12-20; the bank was read on the 19th.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `on-its-way-${process.pid}-${randomUUID().slice(0, 8)}`;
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

import {
  db,
  avalancheSettingsTable,
  debtsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  transactionsTable,
} from "@workspace/db";
import onItsWayRouter from "../routes/onItsWay";
import { computeCashSignal, computeCashSignalDetailed, computeCashSignalWithOverlay } from "../lib/cashSignal";
import { loadWeeklyAvalanchePlan } from "../lib/avalancheWeeklyPlan";
import { buildAffordBaseline } from "../lib/afford";
import { curveHeldDollars } from "../lib/forecastLedger";
import { NOTHING_ON_ITS_WAY, ON_ITS_WAY_DEBIT_AFTER_DAYS, ON_ITS_WAY_DEBIT_BEFORE_DAYS, ON_ITS_WAY_START, onItsWayFor, readOnItsWay, releaseHolds, type PayCredit, type PayDebit } from "../lib/onItsWay";
import { syncOwnAccountTransfers } from "../lib/ownTransfers";
import { householdRevision } from "../lib/ledgerCache";
import { createTestHousehold } from "./_helpers/testHousehold";

const NOW = new Date("2026-12-20T18:00:00Z");
const TODAY = "2026-12-20";
const sfx = randomUUID().slice(0, 6);
const BANK = `bk-${sfx}`;
const C1 = `c1-${sfx}`;
const C2 = `c2-${sfx}`;
const SNAPSHOT = 3000;

const app = express();
app.use(express.json());
app.use(onItsWayRouter);
let server: Server;
let baseUrl = "";
async function call(method: string, p: string, body?: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${baseUrl}${p}`, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, HH));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, HH));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.householdId, HH));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.householdId, HH));
  await db.delete(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, OWNER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, OWNER));
}

let counter = 0;
const row = async (acct: string, amount: string, on: string, description: string, over: Partial<typeof transactionsTable.$inferInsert> = {}) =>
  (
    await db
      .insert(transactionsTable)
      .values({ userId: OWNER, householdId: HH, occurredOn: on, description, amount, source: "plaid:test", plaidAccountId: acct, plaidTransactionId: `pt-${sfx}-${counter++}`, pending: false, forecastFlag: true, ...over })
      .returning()
  )[0]!;
const credit = (acct: string, amount: string, on = "2026-12-19", description = "Online Payment - Thank You", over: Partial<typeof transactionsTable.$inferInsert> = {}) => row(acct, amount, on, description, over);
const debit = (amount: string, on: string, description = "Online Transfer", over: Partial<typeof transactionsTable.$inferInsert> = {}) => row(BANK, `-${amount}`, on, description, over);

async function seed(opts: { weekly?: boolean } = {}) {
  await clean();
  await db.insert(forecastSettingsTable).values({ userId: OWNER, householdId: HH, daysAhead: 90, cashBuffer: "500", bankSnapshotBalance: String(SNAPSHOT), bankSnapshotAt: new Date("2026-12-19T15:00:00Z"), bankSnapshotSource: "manual" });
  const [item] = await db.insert(plaidItemsTable).values({ userId: OWNER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "test-token", institutionName: "Cedar Hollow Bank", institutionSlug: "cedar-hollow-bank" }).returning();
  const [cardItem] = await db.insert(plaidItemsTable).values({ userId: OWNER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "test-token", institutionName: "Harbor Cards", institutionSlug: "harbor-cards" }).returning();
  const acct = (accountId: string, name: string, mask: string, type: string, subtype: string, itemId = item!.id) =>
    db.insert(plaidAccountsTable).values({ userId: OWNER, householdId: HH, itemId, accountId, name, mask, type, subtype });
  await acct(BANK, "Cedar Checking", "9001", "depository", "checking");
  await acct(C1, "Harbor Sample", "1111", "credit", "credit card", cardItem!.id);
  await acct(C2, "Harbor Second", "2222", "credit", "credit card", cardItem!.id);
  const rec = (over: Partial<typeof recurringItemsTable.$inferInsert>) => ({ userId: OWNER, householdId: HH, kind: "expense", frequency: "monthly", active: "true", createdAt: new Date("2026-01-01T18:00:00Z"), ...over });
  await db.insert(recurringItemsTable).values([
    rec({ name: "Paycheck", kind: "income", amount: "2000", frequency: "biweekly", anchorDate: "2026-12-25" }),
    rec({ name: "Rent", amount: "1500", dayOfMonth: 1, anchorDate: "2027-01-01" }),
  ] as Array<typeof recurringItemsTable.$inferInsert>);
  // The bank's own history begins 2026-12-01.
  await debit("12.00", "2026-12-01", "Coffee Shop");
  if (opts.weekly) {
    await db.insert(debtsTable).values({ userId: OWNER, householdId: HH, name: "Sample Loan", type: "personal_loan", balance: "9000.00", apr: "0.2500", minPayment: "100", dueDay: 12, status: "active", balanceSource: "manual", createdAt: new Date("2026-11-01T15:00:00Z") });
    await db.insert(avalancheSettingsTable).values({ userId: OWNER, householdId: HH, manualExtra: "2600", extraCadence: "weekly", extraWeekday: 5, updatedAt: new Date("2026-11-01T18:00:00Z") });
  }
}

const ids = (h: { rows: Array<{ id: string }> }) => h.rows.map((r) => r.id).sort();
const held = () => onItsWayFor(HH, OWNER);

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  await clean();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await clean();
  await new Promise<void>((res) => server.close(() => res()));
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("the pairing window (pure)", () => {
  const cr = (id: string, accountId: string, date: string, cents: number): PayCredit => ({ id, accountId, date, cents });
  const db_ = (id: string, date: string, cents: number, named: PayDebit["named"] = { kind: "none" }): PayDebit => ({ id, date, cents, named });
  it(`a debit from ${ON_ITS_WAY_DEBIT_BEFORE_DAYS} days before to ${ON_ITS_WAY_DEBIT_AFTER_DAYS} days after the card's date releases; one day further does not`, () => {
    const c = [cr("c", "A", "2026-12-10", 5000)];
    expect(ON_ITS_WAY_DEBIT_BEFORE_DAYS).toBe(5); // the forecast's own card-credit pairing's CARD_CREDIT_PAIR_BEFORE
    expect(releaseHolds(c, [db_("d", "2026-12-05", 5000)]).get("c")).toBe("d");
    expect(releaseHolds(c, [db_("d", "2026-12-04", 5000)]).size).toBe(0);
    expect(releaseHolds(c, [db_("d", "2026-12-17", 5000)]).get("c")).toBe("d");
    expect(releaseHolds(c, [db_("d", "2026-12-18", 5000)]).size).toBe(0);
    expect(releaseHolds(c, [db_("d", "2026-12-10", 5001)]).size).toBe(0);
  });
  it("one debit releases one hold; of two debits the earlier unused one does; two equal payments release one each", () => {
    const two = [cr("c1", "A", "2026-12-10", 5000), cr("c2", "B", "2026-12-10", 5000)];
    expect([...releaseHolds(two, [db_("d1", "2026-12-12", 5000)]).keys()]).toEqual(["c1"]);
    const both = releaseHolds(two, [db_("late", "2026-12-14", 5000), db_("early", "2026-12-11", 5000)]);
    expect(both.get("c1")).toBe("early");
    expect(both.get("c2")).toBe("late");
    expect(releaseHolds([cr("c", "A", "2026-12-10", 5000)], [db_("late", "2026-12-14", 5000), db_("early", "2026-12-11", 5000)]).get("c")).toBe("early");
  });
  it("a debit that names a card releases only that card; a four-digit reference that is none of our cards names nothing", () => {
    const two = [cr("c1", "A", "2026-12-10", 5000), cr("c2", "B", "2026-12-10", 5000)];
    expect(releaseHolds(two, [db_("d", "2026-12-11", 5000, { kind: "linked", accountIds: ["B"] })]).get("c2")).toBe("d");
    expect(releaseHolds(two, [db_("d", "2026-12-11", 5000, { kind: "other" })]).get("c1")).toBe("d");
  });
  it("nothing in, nothing out", () => {
    expect(releaseHolds([], []).size).toBe(0);
    expect(curveHeldDollars({ savings: { heldCents: 12345 } as never, onItsWay: NOTHING_ON_ITS_WAY })).toBe(123.45);
  });
});

describe("T1(a): a card payment with no bank debit lowers the forecast from its date", () => {
  it("holds both payments (650.00): the curve starts 650.00 lower, the bank figure does not move", async () => {
    await seed();
    const base = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 });
    expect((await held()).cents).toBe(0);
    expect(base.signal.bankToday).toBe("3000.00");
    expect(Number(base.signal.daily![0]!.balance)).toBe(3000);

    const a = await credit(C1, "400.00");
    const b = await credit(C2, "250.00");
    const h = await held();
    expect(ids(h)).toEqual([a.id, b.id].sort());
    expect(h.cents).toBe(65000);
    const withHold = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 });
    expect(withHold.signal.bankToday).toBe("3000.00");
    expect(withHold.ledger.startBalanceAtAnchor).toBe(SNAPSHOT);
    expect(Number(withHold.signal.daily![0]!.balance)).toBe(2350);
    // Every day follows, to the cent; the lowest point moves by the same amount.
    base.signal.daily!.forEach((d, i) => expect(withHold.signal.daily![i]!.balance).toBeCloseTo(Number(d.balance) - 650, 2));
    expect(Number(withHold.signal.lowestProjected)).toBeCloseTo(Number(base.signal.lowestProjected) - 650, 2);
    expect(Number(withHold.signal.maxSafeExtra)).toBeLessThanOrEqual(Number(base.signal.maxSafeExtra));
    // "Can we afford this?" starts from the same lowered balance.
    expect((await buildAffordBaseline(HH, OWNER)).startingBalance).toBe(2350);
  });

  it("a refund, a statement credit, an old payment before the bank's history and a pending row that expired are never held", async () => {
    await seed();
    await credit(C1, "40.00", "2026-12-18", "Refund - Corner Market");
    await credit(C1, "25.00", "2026-12-18", "Statement Credit");
    await credit(C1, "60.00", "2026-11-28", "Online Payment - Thank You"); // before 2026-12-01: cannot be judged
    await credit(C2, "70.00", "2026-12-02", "Online Payment - Thank You", { pending: true }); // pending 18 days: counts nowhere
    expect((await held()).rows).toEqual([]);
    const ok = await credit(C2, "80.00", "2026-12-18", "Payment Received");
    expect(ids(await held())).toEqual([ok.id]);
  });
});

describe("T1(b): when the debit arrives, the forecast is as if it had been there all along", () => {
  it("a posted debit (the bank reads it) and a pending debit both end the hold; the curve is the held curve, now from the bank", async () => {
    await seed();
    await credit(C1, "400.00");
    await credit(C2, "250.00");
    const heldCurve = (await computeCashSignal(HH, OWNER, { horizonDays: 30 })).daily!.map((d) => d.balance);
    await debit("400.00", "2026-12-20", "ONLINE PMT TO ****1111");
    await debit("250.00", "2026-12-20", "Transfer to card", { pending: true });
    expect((await held()).cents).toBe(0);
    const after = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 });
    // Nothing counted twice: the bank now reads the money out (a pending debit counts in the bank figure), and the hold is gone.
    expect(after.signal.bankToday).toBe("2350.00");
    expect(after.ledger.onItsWay.cents).toBe(0);
    expect(after.signal.daily!.map((d) => d.balance)).toEqual(heldCurve);
  });

  it("a debit the snapshot already holds (dated before the read) ends the hold: the bank balance already has it", async () => {
    await seed();
    await credit(C1, "400.00");
    await debit("400.00", "2026-12-18");
    expect((await held()).cents).toBe(0);
    expect(Number((await computeCashSignal(HH, OWNER, { horizonDays: 30 })).daily![0]!.balance)).toBe(3000);
  });

  it("a pending debit that expired (counts nowhere) does not release the hold", async () => {
    await seed();
    await credit(C1, "400.00", "2026-12-10");
    await debit("400.00", "2026-12-11", "Transfer", { pending: true });
    expect((await held()).cents).toBe(40000);
  });
});

describe("T1(c): a payment already paired is never held", () => {
  it("a stored pair id keeps it out; the app's own pairing (a card linked after the feature) pairs it and nothing is held", async () => {
    await seed();
    const credited = await credit(C1, "400.00");
    expect((await held()).cents).toBe(40000);
    const d = await debit("400.00", "2026-12-20", "ONLINE PMT TO ****1111");
    expect((await held()).cents).toBe(0);
    // Pair ids as the sync writes them, then the debit gone from the window: still not held.
    await db.update(transactionsTable).set({ ownTransferPairId: d.id }).where(eq(transactionsTable.id, credited.id));
    await db.delete(transactionsTable).where(eq(transactionsTable.id, d.id));
    expect((await held()).cents).toBe(0);
  });
  it("the real sync pairing marks both rows, and the function holds nothing", async () => {
    await seed();
    await db.update(plaidAccountsTable).set({ beforeOwnTransfers: false, createdAt: new Date("2026-12-01T12:00:00Z") }).where(eq(plaidAccountsTable.householdId, HH));
    await credit(C1, "400.00", "2026-12-19", "Payment Thank You");
    await debit("400.00", "2026-12-20", "ONLINE PMT TO ****1111");
    const r = await syncOwnAccountTransfers(HH, { today: TODAY });
    expect(r.paired).toBe(2);
    expect((await held()).cents).toBe(0);
  });
});

describe("T1(d): two payments of the same amount on two cards hold twice and release one each", () => {
  it("two holds; one unnamed debit releases one; the second releases the other; a named debit goes to its card", async () => {
    await seed();
    const a = await credit(C1, "300.00");
    const b = await credit(C2, "300.00");
    expect((await held()).cents).toBe(60000);
    const d1 = await debit("300.00", "2026-12-20", "Online Transfer");
    let h = await held();
    expect(h.cents).toBe(30000);
    expect(h.rows).toHaveLength(1);
    await debit("300.00", "2026-12-20", "Online Transfer 2");
    expect((await held()).cents).toBe(0);
    // A debit that names the second card leaves the FIRST card's payment on its way.
    await db.delete(transactionsTable).where(eq(transactionsTable.id, d1.id));
    await db.delete(transactionsTable).where(and(eq(transactionsTable.householdId, HH), eq(transactionsTable.description, "Online Transfer 2")));
    await debit("300.00", "2026-12-20", "ONLINE PMT TO ****2222");
    h = await held();
    expect(ids(h)).toEqual([a.id]);
    expect(h.rows[0]!.accountId).toBe(C1);
    expect(b.id).not.toBe(a.id);
  });
});

describe("Not from checking", () => {
  it("drops the hold, the curve moves back, and the undo holds it again; the write moves the data revision; a non-card row is a 404", async () => {
    await seed();
    const a = await credit(C1, "400.00");
    const plainDebit = await debit("5.00", "2026-12-20", "Coffee");
    const before = await computeCashSignal(HH, OWNER, { horizonDays: 30 });
    expect(Number(before.daily![0]!.balance)).toBe(2595);
    const rev0 = await householdRevision(HH);
    const set = await call("PUT", `/forecast/on-its-way/${a.id}/not-from-checking`, { notFromChecking: true });
    expect(set).toEqual({ status: 200, body: { id: a.id, notFromChecking: true } });
    expect(await householdRevision(HH)).not.toBe(rev0);
    expect((await held()).cents).toBe(0);
    expect((await call("GET", "/forecast/on-its-way")).body).toMatchObject({ total: "0.00", count: 0, rows: [] });
    expect(Number((await computeCashSignal(HH, OWNER, { horizonDays: 30 })).daily![0]!.balance)).toBe(2995);
    expect((await call("PUT", `/forecast/on-its-way/${a.id}/not-from-checking`, { notFromChecking: false })).body.notFromChecking).toBe(false);
    expect((await held()).cents).toBe(40000);
    expect((await call("PUT", `/forecast/on-its-way/${plainDebit.id}/not-from-checking`, { notFromChecking: true })).status).toBe(404);
    expect((await call("PUT", `/forecast/on-its-way/${a.id}/not-from-checking`, { nope: 1 })).status).toBe(400);
  });
});

describe("GET /forecast/on-its-way", () => {
  it("answers the rows behind a figure: the total and each row negative, the card named, largest first", async () => {
    await seed();
    const small = await credit(C2, "250.00", "2026-12-19", "Online Payment - Thank You");
    const big = await credit(C1, "400.00", "2026-12-18", "Online Payment - Thank You");
    const r = await call("GET", "/forecast/on-its-way");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: "-650.00", count: 2, capped: false, limit: 100 });
    expect(r.body.rows.map((x: { id: string }) => x.id)).toEqual([big.id, small.id]);
    expect(r.body.rows[0]).toMatchObject({ key: big.id, date: "2026-12-18", name: "Online Payment - Thank You", accountName: "Harbor Sample", mask: "1111", pending: false, amount: "-400.00", categoryId: null });
    expect((await call("GET", "/forecast/on-its-way?limit=1")).body).toMatchObject({ count: 2, capped: true, limit: 1, total: "-650.00" });
  });
  it("is an empty answer for a household with nothing on its way", async () => {
    await seed();
    expect((await call("GET", "/forecast/on-its-way")).body).toEqual({ total: "0.00", count: 0, capped: false, limit: 100, rows: [] });
  });
});

describe("Pay this Friday and the avalanche extra follow the hold", () => {
  it("the week's payment never exceeds what checking covers after what is on its way", async () => {
    await seed({ weekly: true });
    const planWithout = (await loadWeeklyAvalanchePlan(HH, OWNER))!;
    const dueWithout = planWithout.weeks[0]!.due;
    await credit(C1, "400.00");
    await credit(C2, "250.00");
    const plan = (await loadWeeklyAvalanchePlan(HH, OWNER))!;
    const due = plan.weeks[0]!.due;
    expect(due).toBeLessThanOrEqual(dueWithout);
    const signal = await computeCashSignal(HH, OWNER, { horizonDays: 60 });
    // The curve the plan is priced on starts at the bank less 650; the lowest point with the payment never goes under the buffer.
    expect(Number(signal.lowestProjected)).toBeGreaterThanOrEqual(500 - 0.01);
    expect(Number(signal.daily![0]!.balance)).toBeLessThanOrEqual(SNAPSHOT - 650);
    // The week is sized by what checking can cover (here: down to the buffer), so it falls by exactly what is on its way.
    expect(dueWithout - due).toBeCloseTo(650, 2);
    expect(Number(signal.lowestProjected)).toBeCloseTo(500, 2);
  });
});

describe("the safety bound", () => {
  it("a household whose bank has no stored row holds nothing; no snapshot, nothing", async () => {
    await seed();
    await credit(C1, "400.00");
    await db.delete(transactionsTable).where(and(eq(transactionsTable.householdId, HH), eq(transactionsTable.plaidAccountId, BANK)));
    expect((await held()).rows).toEqual([]);
  });
});

describe("review fixes", () => {
  it("B1: a card payment a person filed BY HAND as a Transfer is held; one marked 'not a transfer' is not", async () => {
    await seed();
    const filed = await credit(C1, "400.00", "2026-12-19", "Online Payment - Thank You", { isTransfer: true, isTransferUserOverridden: true });
    expect(ids(await held())).toEqual([filed.id]);
    await credit(C2, "250.00", "2026-12-19", "Online Payment - Thank You", { isTransfer: false, isTransferUserOverridden: true });
    expect(ids(await held())).toEqual([filed.id]);
  });

  it("B2: a pending bank debit dated 3 days ahead ends the hold, and the curve subtracts the money once, on that date", async () => {
    await seed();
    const base = (await computeCashSignal(HH, OWNER, { horizonDays: 30 })).daily!;
    await credit(C1, "400.00", "2026-12-19");
    expect((await held()).cents).toBe(40000);
    await debit("400.00", "2026-12-23", "Transfer to card", { pending: true });
    expect((await held()).cents).toBe(0);
    const sig = await computeCashSignal(HH, OWNER, { horizonDays: 30 });
    expect(Number(sig.daily![0]!.balance)).toBe(3000);
    sig.daily!.forEach((d, i) => expect(Number(d.balance)).toBeCloseTo(Number(base[i]!.balance) - (d.date >= "2026-12-23" ? 400 : 0), 2));
  });

  it("B2: a future-dated debit the forecast does not read (not flagged) does not release the hold", async () => {
    await seed();
    await credit(C1, "400.00", "2026-12-19");
    await debit("400.00", "2026-12-23", "Transfer to card", { forecastFlag: false });
    expect((await held()).cents).toBe(40000);
  });

  it("B3: the start is fixed: a payment before the start day is never held, and a hold is still held on day 60 and day 400", async () => {
    expect(ON_ITS_WAY_START).toBe("2026-12-01");
    await seed();
    await debit("5.00", "2026-11-01", "Older bank row");
    await credit(C1, "60.00", "2026-11-30");
    const keep = await credit(C1, "400.00", "2026-12-19");
    expect(ids(await held())).toEqual([keep.id]);
    for (const dayN of [60, 400]) {
      vi.setSystemTime(new Date(NOW.getTime() + dayN * 86_400_000));
      expect(ids(await held()), `day ${dayN}`).toEqual([keep.id]);
    }
    vi.setSystemTime(NOW);
  });

  it("S1: a plain transfer of the same cents matched to a plan item does not release; an issuer-named debit does; an unmatched plain debit still does", async () => {
    await seed();
    const card = await credit(C1, "400.00", "2026-12-19");
    const rent = await debit("400.00", "2026-12-19", "Transfer to landlord");
    const [item] = await db.select().from(recurringItemsTable).where(eq(recurringItemsTable.householdId, HH));
    await db.insert(forecastResolutionsTable).values({ userId: OWNER, householdId: HH, recurringItemId: item!.id, occurrenceDate: "2026-12-19", status: "matched", matchedTxnId: rent.id });
    const ledger = (await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 })).ledger;
    expect(ids(ledger.onItsWay)).toEqual([card.id]); // the landlord's transfer has a job: the card payment is still on its way
    await debit("400.00", "2026-12-21", "HARBOR CARDS PMT");
    expect((await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 })).ledger.onItsWay.cents).toBe(0); // the issuer-named one releases
    await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, HH));
    await db.delete(transactionsTable).where(and(eq(transactionsTable.householdId, HH), eq(transactionsTable.description, "HARBOR CARDS PMT")));
    expect((await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 })).ledger.onItsWay.cents).toBe(0); // unmatched plain debit: pass 3
  });

  it("S1 (pure): the issuer-named debit goes first even when a plain one is earlier; a debit tagged to another debt or claimed is never pass 3; deterministic", () => {
    const c = [{ id: "c", accountId: "A", date: "2026-12-10", cents: 5000 }];
    const plain: PayDebit = { id: "plain", date: "2026-12-10", cents: 5000, named: { kind: "none" } };
    const issuer: PayDebit = { id: "issuer", date: "2026-12-12", cents: 5000, named: { kind: "none" }, issuerOf: ["A"] };
    const bank: PayDebit = { id: "bank", date: "2026-12-12", cents: 5000, named: { kind: "none" }, paymentLike: true };
    expect(releaseHolds(c, [plain, issuer]).get("c")).toBe("issuer");
    expect(releaseHolds(c, [plain, bank, issuer]).get("c")).toBe("bank");
    expect(releaseHolds(c, [{ ...plain, blocked: true }]).size).toBe(0);
    expect(releaseHolds(c, [{ ...plain, taggedCards: ["A"], blocked: true }]).get("c")).toBe("plain");
    expect(releaseHolds(c, [plain])).toEqual(releaseHolds(c, [plain]));
    expect([...releaseHolds(c, [issuer, plain]).entries()]).toEqual([...releaseHolds(c, [plain, issuer]).entries()]);
  });

  it("S3: a refund the bank itself tagged as a card payment is never held", async () => {
    await seed();
    await credit(C1, "40.00", "2026-12-18", "Merchant refund payment", { pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" });
    await credit(C1, "70.00", "2026-12-18", "Balance transfer", { pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" });
    expect((await held()).rows).toEqual([]);
  });

  it("S4: pending rows on the card side (a posted twin replaced the pending one) are read; with none, no superseded read is needed and the answer is the same", async () => {
    await seed();
    const pend = await credit(C1, "400.00", "2026-12-19", "Online Payment - Thank You", { pending: true });
    expect(ids(await held())).toEqual([pend.id]);
    const posted = await credit(C1, "400.00", "2026-12-20", "Online Payment - Thank You");
    const h = await held();
    expect(h.cents).toBe(40000);
    expect(ids(h)).toEqual([posted.id]); // the pending copy a posted row replaced counts nowhere
  });

  it("S5: a proposed-fix dry run reads the same holds, so before and after differ by the fix alone", async () => {
    await seed();
    await credit(C1, "400.00");
    const overlay = { rows: new Map(), addMatched: [], removedResolutionIds: new Set<string>(), resolvedPlanKeys: new Set<string>() };
    const dry = await computeCashSignalWithOverlay(HH, OWNER, { horizonDays: 30 }, overlay as never);
    const real = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 });
    expect(dry.ledger.onItsWay.cents).toBe(40000);
    expect(dry.signal.daily).toEqual(real.signal.daily);
  });

  it("M1: a payment the card returned (a later negative row of the same cents with return wording) is not held; one return ends one hold", async () => {
    await seed();
    const a = await credit(C1, "400.00", "2026-12-15");
    await credit(C1, "-400.00", "2026-12-17", "PAYMENT RETURNED");
    expect((await held()).rows).toEqual([]);
    const b = await credit(C1, "400.00", "2026-12-18");
    expect(ids(await held())).toEqual([b.id]);
    expect(a.id).not.toBe(b.id);
  });
});
