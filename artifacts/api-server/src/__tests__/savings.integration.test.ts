// ⭐ (SAVINGS) A raise held out of spendable cash — through the real ledger.
//
// Invented figures: a household paid 4,000 every other Friday from 11/13, checking read at 2,500 on 11/10, a few
// cards, a $500 buffer, the avalanche weekly on Fridays. A goal "Raise" is held in checking and fed 300 per paycheck.
// Asserted: held money leaves the curve once (the lows, the weekly room), never twice (the position); a raise paycheck
// credited gives the weekly payment the plain paycheck would; a spend of a charge that already left checking restores
// exactly the charge; each kind of move undoes; pending → posted credits once; an undone credit is not credited again.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";

const OWNER = `savings-${process.pid}-${randomUUID().slice(0, 8)}`;
const OTHER = `${OWNER}-other`;
let HH = "";
let HH_OTHER = "";
let CURRENT: "mine" | "other" = "mine";

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = CURRENT === "mine" ? OWNER : OTHER;
    req.actualUserId = req.userId;
    req.householdId = CURRENT === "mine" ? HH : HH_OTHER;
    req.householdOwnerId = req.userId;
    next();
  },
}));

import {
  db,
  avalancheSettingsTable,
  debtsTable,
  forecastResolutionsTable,
  forecastSettingsTable,
  goalMovesTable,
  goalsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  transactionsTable,
} from "@workspace/db";
import goalsRouter from "../routes/goals";
import { computeCashSignal, computeCashSignalDetailed } from "../lib/cashSignal";
import { loadWeeklyAvalanchePlan } from "../lib/avalancheWeeklyPlan";
import { buildMoneyPosition } from "../lib/moneyPosition";
import { spineSavingsOf } from "../lib/savingsLedger";
import { creditDueSavings } from "../lib/savingsMoves";
import { createTestHousehold } from "./_helpers/testHousehold";

const NOW = new Date("2026-11-14T18:00:00Z"); // Saturday, the day after the first payday
const EXT = `acct-${randomUUID()}`;
let paycheckId = "";
let checkingRowId = "";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(goalsRouter);
let server: Server;
let baseUrl = "";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(method: string, p: string, body?: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${baseUrl}${p}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (t.startsWith("<")) throw new Error(`${method} ${p} -> ${r.status} ${t.slice(0, 600)}`);
  return { status: r.status, body: t ? JSON.parse(t) : null };
}

async function wipe(hh: string, owner: string): Promise<void> {
  await db.delete(goalsTable).where(eq(goalsTable.householdId, hh));
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, hh));
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, hh));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.householdId, hh));
  await db.delete(debtsTable).where(eq(debtsTable.householdId, hh));
  await db.delete(avalancheSettingsTable).where(eq(avalancheSettingsTable.userId, owner));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, owner));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, hh));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.householdId, hh));
}

async function seed(): Promise<void> {
  const [item] = await db
    .insert(plaidItemsTable)
    .values({ userId: OWNER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "x", institutionName: "Test Bank", institutionSlug: "chase" })
    .returning();
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({ userId: OWNER, householdId: HH, itemId: item!.id, accountId: EXT, name: "CHECKING", mask: "0001", type: "depository", subtype: "checking" })
    .returning();
  checkingRowId = acct!.id;
  await db.insert(forecastSettingsTable).values({
    userId: OWNER,
    householdId: HH,
    daysAhead: 90,
    cashBuffer: "500",
    bankSnapshotBalance: "2500",
    bankSnapshotAt: new Date("2026-11-10T15:00:00Z"),
    bankSnapshotSource: "plaid",
    bankSnapshotAccountId: checkingRowId,
    bankSnapshotMask: "0001",
  });
  const item2 = (over: Partial<typeof recurringItemsTable.$inferInsert>) => ({
    userId: OWNER,
    householdId: HH,
    kind: "expense",
    frequency: "monthly",
    active: "true",
    createdAt: new Date("2026-01-01T18:00:00Z"),
    ...over,
  });
  const rows = await db
    .insert(recurringItemsTable)
    .values([
      item2({ name: "Paycheck", kind: "income", amount: "4000", frequency: "biweekly", anchorDate: "2026-11-13" }),
      item2({ name: "Rent", amount: "1800", dayOfMonth: 1, anchorDate: "2026-12-01" }),
      item2({ name: "Mid-month bills", amount: "900", dayOfMonth: 15, anchorDate: "2026-11-15" }),
    ] as Array<typeof recurringItemsTable.$inferInsert>)
    .returning();
  paycheckId = rows.find((r) => r.name === "Paycheck")!.id;
  await db.insert(debtsTable).values([
    { userId: OWNER, householdId: HH, name: "Card A", type: "credit_card", balance: "3000.00", apr: "0.2500", minPayment: "100", dueDay: 10, status: "active", createdAt: new Date("2026-11-10T15:00:00Z") },
    { userId: OWNER, householdId: HH, name: "Card B", type: "credit_card", balance: "9000.00", apr: "0.2000", minPayment: "250", dueDay: 20, status: "active", createdAt: new Date("2026-11-10T15:00:00Z") },
  ]);
  await db.insert(avalancheSettingsTable).values({
    userId: OWNER,
    householdId: HH,
    manualExtra: "2000",
    extraCadence: "weekly",
    extraWeekday: 5,
    updatedAt: new Date("2026-11-01T18:00:00Z"),
  });
}

async function deposit(amount: string, over: Partial<typeof transactionsTable.$inferInsert> = {}) {
  const [t] = await db
    .insert(transactionsTable)
    .values({
      userId: OWNER,
      householdId: HH,
      occurredOn: "2026-11-13",
      description: "PAYCHECK DIRECT DEP",
      amount,
      source: "plaid",
      plaidAccountId: EXT,
      plaidTransactionId: `t-${randomUUID()}`,
      pending: false,
      ...over,
    })
    .returning();
  return t!;
}
const charge = (amount: string, over: Partial<typeof transactionsTable.$inferInsert> = {}) =>
  deposit(amount, { occurredOn: "2026-11-12", description: "CORNER STORE", ...over });

async function goal(over: Record<string, unknown> = {}) {
  const r = await call("POST", "/goals", {
    name: "Raise",
    kind: "savings",
    reservedInChecking: true,
    paycheckItemId: paycheckId,
    perPaycheckAmount: "300.00",
    perPaycheckFrom: "2026-11-13",
    ...over,
  });
  expect(r.status).toBe(201);
  return r.body as { id: string; manualCurrentAmount: string };
}
const held = async (id: string) =>
  Number((await db.select().from(goalsTable).where(eq(goalsTable.id, id)))[0]!.manualCurrentAmount);
const room = async () => {
  const plan = await loadWeeklyAvalanchePlan(HH, OWNER);
  return plan!.weeks[0]!.room as number;
};
const sig = () => computeCashSignal(HH, OWNER, { horizonDays: 90 });

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  HH_OTHER = (await createTestHousehold(OTHER)).householdId;
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await wipe(HH, OWNER);
  await wipe(HH_OTHER, OTHER);
  await new Promise<void>((res) => server.close(() => res()));
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  CURRENT = "mine";
  await wipe(HH, OWNER);
  await seed();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("SAVINGS — held money leaves the curve once", () => {
  it("with no goal: nothing changes (null spine block, empty deposits list)", async () => {
    const s = await sig();
    expect(s.savingsDeposits).toEqual([]);
    const { ledger } = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 90 });
    expect(spineSavingsOf(ledger.savings, s)).toBeNull();
    expect(s.startingBalance).toBe(s.opening!.balance);
  });

  it("a held amount H lowers the whole curve and the weekly room by exactly H; bankToday stays the bank's figure", async () => {
    const base = await sig();
    const baseRoom = await room();
    const g = await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "250.00" });
    expect(await held(g.id)).toBe(250);
    const s = await sig();
    expect(s.bankToday).toBe(base.bankToday);
    expect(Number(s.startingBalance)).toBeCloseTo(Number(base.startingBalance) - 250, 2);
    // The weekly plan prices its curve net of H, so the first payment loses exactly H of room.
    expect(await room()).toBeCloseTo(baseRoom - 250, 2);
    const pos = await buildMoneyPosition(HH, OWNER);
    expect(pos.reservesHeld).toBe("250.00");
  });

  it("the position does not subtract twice: available = its own lowest − buffer, whatever is held", async () => {
    await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "250.00" });
    const pos = await buildMoneyPosition(HH, OWNER);
    expect(pos.reservesHeld).toBe("250.00");
    // Held money is already out of its curve: available is that curve's low less the buffer, nothing more.
    expect(Number(pos.availableUntilPayday)).toBeCloseTo(Math.max(0, Number(pos.lowestUntilPayday) - 500), 2);
  });

  it("the spine block: spendable = bank − held; bank below held gives short", async () => {
    const g = await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "250.00" });
    let { ledger } = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 90 });
    let s = await sig();
    expect(spineSavingsOf(ledger.savings, s)).toMatchObject({ goalId: g.id, name: "Raise", held: "250.00", spendable: "2250.00", short: "0.00" });
    await call("POST", `/goals/${g.id}/adjust`, { amount: "4000.00", reason: "test" });
    ({ ledger } = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 90 }));
    s = await sig();
    expect(spineSavingsOf(ledger.savings, s)).toMatchObject({ held: "4250.00", spendable: "-1750.00", short: "1750.00" });
  });

  it("the list of paydays on which the raise goes to Savings adds 0 to the curve", async () => {
    const withoutGoal = await sig();
    await goal();
    const s = await sig();
    expect(s.savingsDeposits.slice(0, 2)).toEqual([
      { date: "2026-11-27", amount: "300.00", label: "Raise to Raise" },
      { date: "2026-12-11", amount: "300.00", label: "Raise to Raise" },
    ]);
    // With nothing held yet the curve is the plain one, day for day.
    expect(s.daily!.map((d) => d.balance)).toEqual(withoutGoal.daily!.map((d) => d.balance));
  });
});

describe("SAVINGS — the paycheck credit", () => {
  it("a raise paycheck (plan + raise) pairs, is credited once, and prices the same weekly payment as the plain paycheck", async () => {
    // World A: the plain paycheck.
    await deposit("4000.00");
    const roomPlain = await room();
    const bankPlain = Number((await sig()).bankToday);
    await wipe(HH, OWNER);
    await seed();
    // World B: plan + raise (a 7.5% raise: inside planMatch's tier-2 band and its max($25, 25%) tolerance).
    const g = await goal();
    await deposit("4300.00");
    // The deposit is in the bank figure now; the credit is not written yet — the ledger already holds it.
    const { ledger } = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 90 });
    expect(ledger.savings.due).toMatchObject([{ goalId: g.id, occurrenceDate: "2026-11-13", cents: 30000 }]);
    expect(Number((await sig()).bankToday)).toBeCloseTo(bankPlain + 300, 2);
    const roomBeforeWrite = await room();
    expect(roomBeforeWrite).toBeCloseTo(roomPlain, 2);
    expect(await creditDueSavings(HH, OWNER)).toBe(1);
    expect(await held(g.id)).toBe(300);
    expect(await room()).toBeCloseTo(roomPlain, 2);
    // Run again: nothing more.
    expect(await creditDueSavings(HH, OWNER)).toBe(0);
    expect(await held(g.id)).toBe(300);
    const moves = await call("GET", `/goals/${g.id}/moves`);
    expect(moves.body.moves.map((m: { kind: string }) => m.kind)).toEqual(["paycheck"]);
  });

  it("a pending deposit counts at once; pending then posted credits once", async () => {
    const g = await goal();
    const pending = await deposit("4300.00", { pending: true, plaidTransactionId: `p-${randomUUID()}` });
    expect(await creditDueSavings(HH, OWNER)).toBe(1);
    expect(await held(g.id)).toBe(300);
    // Plaid replaces the pending row with a posted one.
    await db.delete(transactionsTable).where(eq(transactionsTable.id, pending.id));
    await deposit("4300.00", { occurredOn: "2026-11-14" });
    expect(await creditDueSavings(HH, OWNER)).toBe(0);
    expect(await held(g.id)).toBe(300);
  });

  it("an undone credit is never credited again", async () => {
    const g = await goal();
    await deposit("4300.00");
    await creditDueSavings(HH, OWNER);
    const [m] = (await call("GET", `/goals/${g.id}/moves`)).body.moves;
    const u = await call("POST", `/goals/${g.id}/moves/${m.id}/undo`);
    expect(u.status).toBe(200);
    expect(u.body.move.undoneAt).not.toBeNull();
    expect(await held(g.id)).toBe(0);
    expect(await creditDueSavings(HH, OWNER)).toBe(0);
    expect(await held(g.id)).toBe(0);
    expect((await call("POST", `/goals/${g.id}/moves/${m.id}/undo`)).status).toBe(400);
    // And the ledger does not count it as due.
    const { ledger } = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 90 });
    expect(ledger.savings.due).toEqual([]);
  });

  it("a 22.5% raise still pairs (planMatch's max($25, 25%) tolerance) and credits; a 30% deposit does not pair, and credits only once answered 'matched'", async () => {
    const g = await goal({ perPaycheckAmount: "900.00" });
    await deposit("4900.00");
    const { ledger } = await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 });
    expect(ledger.matches.map((m) => m.planAmount)).toEqual([4000]);
    expect(await creditDueSavings(HH, OWNER)).toBe(1);
    expect(await held(g.id)).toBe(900);
    await wipe(HH, OWNER);
    await seed();
    const g2 = await goal({ perPaycheckAmount: "1200.00" });
    const t = await deposit("5200.00");
    expect((await computeCashSignalDetailed(HH, OWNER, { horizonDays: 30 })).ledger.matches).toEqual([]);
    expect(await creditDueSavings(HH, OWNER)).toBe(0);
    await db.insert(forecastResolutionsTable).values({
      userId: OWNER,
      householdId: HH,
      recurringItemId: paycheckId,
      occurrenceDate: "2026-11-13",
      status: "matched",
      matchedTxnId: t.id,
    });
    expect(await creditDueSavings(HH, OWNER)).toBe(1);
    expect(await held(g2.id)).toBe(1200);
  });

  it("nothing before per_paycheck_from, and nothing for a paycheck a goal does not follow", async () => {
    const g = await goal({ perPaycheckFrom: "2026-11-20" });
    await deposit("4300.00");
    expect(await creditDueSavings(HH, OWNER)).toBe(0);
    expect(await held(g.id)).toBe(0);
  });
});

describe("SAVINGS — spending from Savings", () => {
  it("a spend releases exactly the charge and leaves the weekly payment where it was before the charge", async () => {
    const g = await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "250.00" });
    const before = await room();
    const c = await charge("-80.00");
    expect(await room()).toBeCloseTo(before - 80, 2);
    const cands = await call("GET", `/goals/${g.id}/spend-candidates`);
    expect(cands.body.candidates.map((x: { txnId: string }) => x.txnId)).toEqual([c.id]);
    const r = await call("POST", `/goals/${g.id}/spend`, { txnId: c.id });
    expect(r.status).toBe(200);
    expect(r.body.move).toMatchObject({ kind: "spent", amount: "-80.00", txnId: c.id });
    expect(await held(g.id)).toBe(170);
    expect(await room()).toBeCloseTo(before, 2);
    // Used once: not offered again, a second spend is refused.
    expect((await call("GET", `/goals/${g.id}/spend-candidates`)).body.candidates).toEqual([]);
    expect((await call("POST", `/goals/${g.id}/spend`, { txnId: c.id })).status).toBe(409);
    // Undo puts the money back under hold.
    expect((await call("POST", `/goals/${g.id}/moves/${r.body.move.id}/undo`)).status).toBe(200);
    expect(await held(g.id)).toBe(250);
    expect(await room()).toBeCloseTo(before - 80, 2);
  });

  it("is capped at what is held and at the charge; refuses money that did not leave checking", async () => {
    const g = await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "50.00" });
    const big = await charge("-80.00");
    const r = await call("POST", `/goals/${g.id}/spend`, { txnId: big.id });
    expect(r.body.move.amount).toBe("-50.00");
    expect(await held(g.id)).toBe(0);
    expect((await call("POST", `/goals/${g.id}/spend`, { txnId: (await charge("-10.00")).id })).status).toBe(400); // nothing held
    const g2 = await goal({ name: "Other", perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "100.00" });
    const dep = await deposit("20.00");
    expect((await call("POST", `/goals/${g2.id}/spend`, { txnId: dep.id })).status).toBe(400);
    const small = await charge("-30.00");
    const part = await call("POST", `/goals/${g2.id}/spend`, { txnId: small.id, amount: "12.50" });
    expect(part.body.move.amount).toBe("-12.50");
    const over = await charge("-5.00");
    expect((await call("POST", `/goals/${g2.id}/spend`, { txnId: over.id, amount: "999.00" })).body.move.amount).toBe("-5.00");
  });

  it("adjust corrects with a reason, refuses below zero, and undoes", async () => {
    const g = await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "100.00" });
    const a = await call("POST", `/goals/${g.id}/adjust`, { amount: "-40.00", reason: "raise was smaller" });
    expect(a.status).toBe(200);
    expect(await held(g.id)).toBe(60);
    expect((await call("POST", `/goals/${g.id}/adjust`, { amount: "-61.00", reason: "x" })).status).toBe(400);
    expect((await call("POST", `/goals/${g.id}/adjust`, { amount: "0", reason: "x" })).status).toBe(400);
    expect((await call("POST", `/goals/${g.id}/moves/${a.body.move.id}/undo`)).status).toBe(200);
    expect(await held(g.id)).toBe(100);
  });

  it("editing a held balance by hand writes its move; a paycheck-fed goal must use adjust", async () => {
    const g = await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "100.00" });
    expect((await call("PATCH", `/goals/${g.id}`, { manualCurrentAmount: "130.00" })).status).toBe(200);
    const moves = (await call("GET", `/goals/${g.id}/moves`)).body.moves;
    expect(moves.map((m: { amount: string }) => m.amount)).toEqual(["30.00", "100.00"]);
    const fed = await goal({ name: "Fed" });
    expect((await call("PATCH", `/goals/${fed.id}`, { manualCurrentAmount: "5.00" })).status).toBe(400);
  });

  it("household scoped and bounded: another household's goal is 404; moves honour limit", async () => {
    const g = await goal({ perPaycheckAmount: "0", paycheckItemId: null, perPaycheckFrom: null, manualCurrentAmount: "10.00" });
    for (let i = 0; i < 3; i++) await call("POST", `/goals/${g.id}/adjust`, { amount: "1.00", reason: `n${i}` });
    expect((await call("GET", `/goals/${g.id}/moves?limit=2`)).body.moves).toHaveLength(2);
    expect((await call("GET", `/goals/${g.id}/moves?limit=9999`)).status).toBe(400);
    CURRENT = "other";
    expect((await call("GET", `/goals/${g.id}/moves`)).status).toBe(404);
    expect((await call("POST", `/goals/${g.id}/adjust`, { amount: "1.00", reason: "x" })).status).toBe(404);
    expect((await call("GET", `/goals/${g.id}/spend-candidates`)).status).toBe(404);
    CURRENT = "mine";
    const all = await db.select().from(goalMovesTable).where(and(eq(goalMovesTable.goalId, g.id)));
    expect(all.every((m) => m.householdId === HH)).toBe(true);
  });
});
