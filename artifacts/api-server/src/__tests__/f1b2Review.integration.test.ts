// ⭐ (F1 review fixes 1 to 5) A made-up household, December 18 2026. Each fix has a case that fails on the
// F1 build and passes now:
//   1  an UNLINKED pair (claim + bank row paired at read time) counts ONCE in cash: the bank ledger's register,
//      the cash through today and the forecast curve's start, before AND after the merge; an unpaired claim still counts;
//   2  a card row dated before the claim (inside the grace) is read, so the posted payment is not subtracted again;
//   3  Cards and Overview (GET /amex/summary) read the SAME figure as Debt (GET /debts), per card and for "all";
//   4  a linked twin that was a PENDING bank row: the posted row that replaced it is the twin (counts once, leaves Needs you);
//   5  a figure read more than the grace after the claim already holds it; the one undecidable case is pinned.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq, inArray, sql } from "drizzle-orm";

const tag = `${process.pid}-${randomUUID().slice(0, 8)}`;
const OWNER = `f1b2-${tag}`;
const HH: Record<string, { householdId: string; ownerUserId: string }> = {};

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    const hh = HH[OWNER]!;
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = hh.householdId;
    req.householdOwnerId = hh.ownerUserId;
    next();
  },
}));

import {
  db,
  avalancheClaimRefilesTable,
  avalancheWeekPaymentsTable,
  budgetCategoriesTable,
  budgetLinesTable,
  budgetMonthsTable,
  debtsTable,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
} from "@workspace/db";
import { effectiveDebtBalance, type CashRow } from "@workspace/avalanche-core";
import amexRouter from "../routes/amex";
import debtsRouter from "../routes/debts";
import { buildBudgetMonthView } from "../routes/budget";
import { createTestHousehold } from "./_helpers/testHousehold";
import { loadPaymentTwins, loadConfirmedPairIds } from "../lib/paymentTwins";
import { readUnresolvedBankRows } from "../lib/unresolvedBankRows";
import { balanceAtEndOf, loadRegister, resolveLedgerScope } from "../lib/bankLedger";
import { classifyLedgerRowsThroughToday } from "../lib/ledgerCashRows";
import { markPairedClaims } from "../lib/pairedClaimCash";
import { buildForecastLedger } from "../lib/forecastLedger";
import { loadLinkedCards, unpostedPayments } from "../lib/linkedCardBalance";
import { owedFigureAsOf } from "../lib/amexSummary";
import { findAvalanchePaymentCategoryId } from "../lib/avalanchePaymentCategory";

const CARD_CLAIMS = 185000;
const NOW = new Date("2026-12-18T18:00:00Z");
const MONTH = "2026-12-01";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(amexRouter);
app.use(debtsRouter);
let server: Server;
let baseUrl = "";
const get = async <T = any>(p: string): Promise<T> => {
  const r = await fetch(`${baseUrl}${p}`);
  if (r.status !== 200) throw new Error(`GET ${p} -> ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
};

const ids: Record<string, string> = {};
const cat: Record<string, string> = {};
const debt: Record<string, string> = {};
const cardExt: Record<string, string> = {};
let checkingExt = "";
let chkRow = "";
const cents = (v: string | number) => Math.round(Number(v) * 100);
type Txn = typeof transactionsTable.$inferInsert;

async function cleanup(): Promise<void> {
  const hhIds = Object.values(HH).map((h) => h.householdId);
  if (hhIds.length === 0) return;
  await db.delete(avalancheClaimRefilesTable).where(inArray(avalancheClaimRefilesTable.householdId, hhIds));
  await db.delete(avalancheWeekPaymentsTable).where(inArray(avalancheWeekPaymentsTable.householdId, hhIds));
  await db.update(transactionsTable).set({ confirmedByTxnId: null }).where(inArray(transactionsTable.householdId, hhIds));
  await db.delete(transactionsTable).where(inArray(transactionsTable.householdId, hhIds));
  await db.delete(budgetLinesTable).where(inArray(budgetLinesTable.householdId, hhIds));
  await db.delete(budgetMonthsTable).where(inArray(budgetMonthsTable.householdId, hhIds));
  await db.delete(budgetCategoriesTable).where(inArray(budgetCategoriesTable.householdId, hhIds));
  await db.delete(debtsTable).where(inArray(debtsTable.householdId, hhIds));
  await db.delete(forecastSettingsTable).where(inArray(forecastSettingsTable.householdId, hhIds));
  await db.delete(plaidAccountsTable).where(inArray(plaidAccountsTable.householdId, hhIds));
  await db.delete(plaidItemsTable).where(inArray(plaidItemsTable.householdId, hhIds));
}

const CARDS: Record<string, { name: string; bank: string; fetchedAt: string }> = {
  a: { name: "Atlas Card", bank: "9600.00", fetchedAt: "2026-12-16T14:00:00Z" },
  b: { name: "Birch Card", bank: "5000.00", fetchedAt: "2026-12-16T14:00:00Z" },
  c: { name: "Cove Card", bank: "4000.00", fetchedAt: "2026-12-16T14:00:00Z" },
  d: { name: "Dune Card", bank: "2500.00", fetchedAt: "2026-12-10T08:00:00Z" },
  e: { name: "Elm Card", bank: "3000.00", fetchedAt: "2026-12-16T14:00:00Z" },
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  HH[OWNER] = await createTestHousehold(OWNER);
  await cleanup();
  const hh = HH[OWNER]!.householdId;
  const owned = { userId: OWNER, householdId: hh };

  const items: Record<string, string> = {};
  for (const [slug, name] of [["chase", "Chase"], ["american-express", "American Express"]] as const) {
    const [it] = await db
      .insert(plaidItemsTable)
      .values({ ...owned, itemId: `f1b2-item-${slug}-${tag}`, accessToken: "t", institutionSlug: slug, institutionName: name })
      .returning();
    items[slug] = it!.id;
  }
  checkingExt = `chk-${tag}`;
  const [chk] = await db
    .insert(plaidAccountsTable)
    .values({ ...owned, itemId: items.chase!, accountId: checkingExt, name: "Everyday Checking", mask: "1111", type: "depository", subtype: "checking" })
    .returning();
  chkRow = chk!.id;
  await db.insert(forecastSettingsTable).values({
    ...owned,
    daysAhead: 90,
    cashBuffer: "500.00",
    bankSnapshotBalance: "3000.00",
    bankSnapshotAt: new Date("2026-12-07T18:00:00Z"),
    bankSnapshotSource: "manual",
    bankSnapshotAccountId: chk!.id,
  });

  const mkDebt = async (key: string, name: string, over: Partial<typeof debtsTable.$inferInsert>) => {
    const [d] = await db
      .insert(debtsTable)
      .values({ ...owned, name, type: "credit_card", apr: "0.2400", minPayment: "0", status: "active", createdAt: new Date("2026-06-01T12:00:00Z"), ...over } as typeof debtsTable.$inferInsert)
      .returning();
    debt[key] = d!.id;
  };
  await mkDebt("corner", "Corner Loan", { type: "loan", balance: "2000.00", balanceSource: "manual", minPayment: "80" });
  await mkDebt("pine", "Pine Loan", { type: "loan", balance: "1500.00", balanceSource: "manual", minPayment: "60" });

  const cardRowId: Record<string, string> = {};
  for (const [k, c] of Object.entries(CARDS)) {
    cardExt[k] = `card-${k}-${tag}`;
    const [a] = await db
      .insert(plaidAccountsTable)
      .values({
        ...owned,
        itemId: items["american-express"]!,
        accountId: cardExt[k]!,
        name: c.name,
        mask: `20${k.charCodeAt(0) - 90 + 40}`,
        type: "credit",
        subtype: "credit card",
        liabilityKind: "credit",
        liabilityBalance: c.bank,
        liabilityLastFetchedAt: new Date(c.fetchedAt),
      })
      .returning();
    cardRowId[k] = a!.id;
    await mkDebt(k, c.name, { balance: "1111.00", plaidAccountId: a!.id, balanceSource: "manual", plaidLastSyncedAt: new Date("2026-11-10T12:00:00Z"), lastBalanceUpdate: new Date("2026-12-04T12:00:00Z") });
  }

  const mkCat = async (key: string, name: string) => {
    const [c] = await db.insert(budgetCategoriesTable).values({ ...owned, name, groupName: "Debts", kind: "expense", sourceKind: "manual", sortOrder: 1 }).returning();
    cat[key] = c!.id;
  };
  await mkCat("corner", "Corner Loan");
  await mkCat("pine", "Pine Loan");
  await mkCat("misc", "Misc / Buffer");
  await db.insert(budgetLinesTable).values(["corner", "pine", "misc"].map((k) => ({ ...owned, monthStart: MONTH, categoryId: cat[k]!, plannedAmount: "400.00" })));

  const base = { ...owned, pending: false };
  const bank = (key: string, occurredOn: string, amount: string, description: string, categoryId: string | null, over: Partial<Txn> = {}): Txn => ({
    ...base,
    occurredOn,
    amount,
    description,
    categoryId,
    source: "plaid:chase",
    plaidAccountId: checkingExt,
    plaidTransactionId: `ptx-${key}-${tag}`,
    ...over,
  });
  const claim = (occurredOn: string, amount: string, debtKey: string, name: string, categoryId: string | null, over: Partial<Txn> = {}): Txn => ({
    ...base,
    occurredOn,
    amount,
    description: `Payment — ${name}`,
    categoryId,
    source: "manual",
    debtId: debt[debtKey]!,
    paymentState: "claimed",
    ...over,
  });
  const cardRow = (key: string, occurredOn: string, amount: string, k: string): Txn => ({
    ...base,
    occurredOn,
    amount,
    description: "ONLINE PAYMENT - THANK YOU",
    source: "plaid:amex",
    plaidAccountId: cardExt[k]!,
    plaidTransactionId: `ptx-${key}-${tag}`,
    // The card feed's payment row is tagged to the card's debt (the pending rule reads tagged rows).
    debtId: debt[k]!,
  });
  const insert = async (key: string, v: Txn) => {
    const [r] = await db.insert(transactionsTable).values(v).returning();
    ids[key] = r!.id;
  };

  // Fix 1: an unlinked loan payment (bank row a day later) and a claim with no bank row.
  await insert("bankCorner", bank("bc", "2026-12-11", "-250.00", "CORNER LOAN PAYMENT 78", cat.misc!));
  await insert("claimCorner", claim("2026-12-10", "-250.00", "corner", "Corner Loan", cat.corner!));
  await insert("claimAlone", claim("2026-12-12", "-75.00", "corner", "Corner Loan", cat.corner!));
  // Fix 4: a linked claim whose bank row was PENDING, and the posted row that replaced it.
  await insert("pendingPine", bank("pp", "2026-12-10", "-200.00", "PINE LOAN PAYMENT", cat.misc!, { pending: true, createdAt: new Date("2026-12-10T15:00:00Z") }));
  await insert("postedPine", bank("pq", "2026-12-11", "-200.00", "PINE LOAN PAYMENT", cat.misc!, { createdAt: new Date("2026-12-11T15:00:00Z") }));
  await insert("claimPine", claim("2026-12-10", "-200.00", "pine", "Pine Loan", cat.pine!, { paymentState: "confirmed", confirmedByTxnId: ids.pendingPine }));
  // Cards.
  await insert("a-card", cardRow("a1", "2026-12-17", "900.00", "a"));
  await insert("a-claim", claim("2026-12-17", "-900.00", "a", "Atlas Card", null));
  await insert("b-card", cardRow("b1", "2026-12-14", "300.00", "b"));
  await insert("b-claim", claim("2026-12-15", "-300.00", "b", "Birch Card", null));
  await insert("c-claim", claim("2026-12-08", "-400.00", "c", "Cove Card", null));
  await insert("d-card", cardRow("d1", "2026-12-10", "150.00", "d"));
  await insert("d-claim", claim("2026-12-10", "-150.00", "d", "Dune Card", null));
  await insert("e-claim", claim("2026-12-17", "-100.00", "e", "Elm Card", null));

  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  vi.useRealTimers();
  await cleanup();
  await new Promise<void>((res) => server.close(() => res()));
});

const ctx = () => ({ householdId: HH[OWNER]!.householdId, householdOwnerId: OWNER, userId: OWNER });

describe("fix 1: an unlinked pair counts once in cash, before and after the merge", () => {
  const scope = () => resolveLedgerScope(HH[OWNER]!.householdId, OWNER, undefined);
  /** Money out of the ledger from the 7th (the snapshot day) to the end of today (cents). */
  const outflow = async () => {
    const reg = await loadRegister(await scope());
    return { reg, out: cents(balanceAtEndOf(reg, "2026-12-07")!) - cents(balanceAtEndOf(reg, "2026-12-18")!) };
  };

  it("read-time pairing finds the loan pair (the confirm pass never linked it)", async () => {
    const t = await loadPaymentTwins(HH[OWNER]!.householdId, "2026-12-01", "2026-12-31");
    const p = t.pairs.find((x) => x.claimId === ids.claimCorner);
    expect(p).toMatchObject({ twinId: ids.bankCorner, linked: false });
    expect(t.pairs.some((x) => x.claimId === ids.claimAlone)).toBe(false);
  });

  const expectCountedOnce = async () => {
    // 250 (the bank row once) + 75 (the claim with no bank row still counts) + 200 (the Pine bank row; its pending twin and claim add 0)
    // + 1,850 of the five cards' recorded payments (900 + 300 + 400 + 150 + 100: claims with no bank row, they count).
    const { reg, out } = await outflow();
    expect(out).toBe(52500 + CARD_CLAIMS);
    expect(reg.byId.get(ids.claimCorner!)!.countsInBalance).toBe(false);
    expect(reg.byId.get(ids.bankCorner!)!.countsInBalance).toBe(true);
    expect(reg.byId.get(ids.claimAlone!)!.countsInBalance).toBe(true);
    // The cash through today the spine and "Why this number?" read, and the curve the forecast starts from.
    const through = await classifyLedgerRowsThroughToday({
      householdId: HH[OWNER]!.householdId,
      anchor: { at: new Date("2026-12-07T18:00:00Z"), day: "2026-12-07" },
      accountExternalId: checkingExt,
      todayISO: "2026-12-18",
    });
    expect(Math.round(through.throughToday.net * 100)).toBe(-(52500 + CARD_CLAIMS));
    const ledger = await buildForecastLedger(HH[OWNER]!.householdId, OWNER, { horizonDays: 90 });
    expect(Math.round(ledger.bankToday * 100)).toBe(300000 - 52500 - CARD_CLAIMS);
  };

  it("before the merge: 250 once, the lone claim counts", expectCountedOnce);

  it("the claim adds 0 only while cash counts its bank row: a twin on another account, or an expired hold, leaves the claim counting", async () => {
    const hh = HH[OWNER]!.householdId;
    const found = await db.select().from(transactionsTable).where(inArray(transactionsTable.id, [ids.claimCorner!, ids.bankCorner!]));
    const rows = found.map(
      (r) =>
        ({
          id: r.id,
          occurredOn: r.occurredOn,
          amount: Number(r.amount),
          createdAt: r.createdAt,
          occurredAt: null,
          pending: r.pending,
          description: r.description,
          source: r.source,
          plaidAccountId: r.plaidAccountId,
          plaidTransactionId: r.plaidTransactionId,
        }) as CashRow,
    );
    const zeroed = (out: CashRow[]) => out.find((r) => r.id === ids.claimCorner)!.claimConfirmed === true;
    // On the checking account, posted: the bank row is the payment, the claim adds 0.
    expect(zeroed(await markPairedClaims(hh, rows, { accountExternalId: checkingExt, todayISO: "2026-12-18" }))).toBe(true);
    // The same bank row read as another account's: cash never counts it, so the 250.00 claim must.
    expect(zeroed(await markPairedClaims(hh, rows, { accountExternalId: `elsewhere-${tag}`, todayISO: "2026-12-18" }))).toBe(false);
    // The bank row a hold that expired (pending, more than 7 days old): it adds 0, so the claim must count.
    const asHold = rows.map((r) => (r.id === ids.bankCorner ? { ...r, pending: true } : r));
    expect(zeroed(await markPairedClaims(hh, asHold, { accountExternalId: checkingExt, todayISO: "2026-12-30" }))).toBe(false);
  });

  it("after the merge (the link written): the same figures", async () => {
    await db.update(transactionsTable).set({ paymentState: "confirmed", confirmedByTxnId: ids.bankCorner! }).where(eq(transactionsTable.id, ids.claimCorner!));
    await expectCountedOnce();
    await db.update(transactionsTable).set({ paymentState: "claimed", confirmedByTxnId: null }).where(eq(transactionsTable.id, ids.claimCorner!));
  });

  it("Budget still counts the pair once under the hand-recorded envelope", async () => {
    const view = await buildBudgetMonthView(ctx(), MONTH);
    const line = (k: string) => cents(view.lines.find((l) => l.categoryId === cat[k])?.actualAmount ?? "0");
    expect(line("corner")).toBe(32500); // 250 + 75
    expect(line("misc")).toBe(0);
  });
});

describe("fix 4: a twin that was a pending bank row", () => {
  it("the posted row that replaced it is the twin: skipped in spend, out of Needs you", async () => {
    const t = await loadPaymentTwins(HH[OWNER]!.householdId, "2026-12-01", "2026-12-31");
    const p = t.pairs.find((x) => x.claimId === ids.claimPine);
    expect(p).toMatchObject({ twinId: ids.postedPine, linked: true });
    expect(t.skipIds.has(ids.postedPine!)).toBe(true);
    const view = await buildBudgetMonthView(ctx(), MONTH);
    const line = (k: string) => cents(view.lines.find((l) => l.categoryId === cat[k])?.actualAmount ?? "0");
    expect(line("pine")).toBe(20000); // the claim once
    const pairIds = await loadConfirmedPairIds(HH[OWNER]!.householdId, "2026-12-01", "2026-12-31");
    for (const k of ["claimPine", "pendingPine", "postedPine"]) expect(pairIds.has(ids[k]!), k).toBe(true);
    const { rows } = await readUnresolvedBankRows(HH[OWNER]!.householdId, OWNER, { from: "2026-12-01", to: "2026-12-31" });
    expect(rows.some((r) => [ids.claimPine, ids.pendingPine, ids.postedPine].includes(r.id))).toBe(false);
  });
});

describe("fixes 2, 3 and 5: one card figure on every page", () => {
  const debts = async () => await get<any[]>("/debts");
  const eff = (d: any) => effectiveDebtBalance(d).toFixed(2);
  const sumAll = (ks: string[], by: Record<string, string>) => (ks.reduce((s, k) => s + cents(by[k]!), 0) / 100).toFixed(2);

  it("fix 2: a card row dated the day BEFORE the claim is that payment: not subtracted again", async () => {
    const d = (await debts()).find((x) => x.id === debt.b);
    expect(d.balance).toBe("5000.00");
    expect(d.pendingPaymentTotal).toBeNull();
    expect(eff(d)).toBe("5000.00");
    const linked = (await loadLinkedCards(HH[OWNER]!.householdId, [{ id: debt.b!, status: "active", plaidAccountId: (await db.select().from(debtsTable).where(eq(debtsTable.id, debt.b!)))[0]!.plaidAccountId }])).get(debt.b!);
    expect(linked!.unposted.count).toBe(0);
  });

  it("fix 3: the card payment row dated after the liability's day is netted once (8,700.00), on Debt AND on Cards/Overview", async () => {
    const d = (await debts()).find((x) => x.id === debt.a);
    expect(d.balance).toBe("9600.00");
    expect(d.pendingPaymentTotal).toBe("900.00");
    expect(eff(d)).toBe("8700.00");
    const s = await get(`/amex/summary?accountId=${cardExt.a}&from=2026-12-01&to=2026-12-18`);
    expect(s.owed.current).toBe("8700.00");
    expect(s.scope.cards[0].owed).toBe("8700.00");
  });

  it("⭐ (small truths T4-2) the date beside Owed is the date of the figure: the day it last moved when a payment after the bank's reading is netted, else the reading's own", async () => {
    const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const asOfDay = async (k: string) => day((await get(`/amex/summary?accountId=${cardExt[k]}&from=2026-12-01&to=2026-12-18`)).owed.asOf);
    expect(await asOfDay("a")).toBe("2026-12-17"); // read Dec 16; the card's own payment row of Dec 17 is netted: 8,700 is Dec 17's figure
    expect(await asOfDay("e")).toBe("2026-12-17"); // read Dec 16; a payment recorded for Dec 17 is netted
    expect(await asOfDay("b")).toBe("2026-12-16"); // nothing netted after the reading: the figure IS the reading
    expect(await asOfDay("c")).toBe("2026-12-16");
    const everything = await get(`/amex/summary?accountId=all&from=2026-12-01&to=2026-12-18`);
    expect(day(everything.owed.asOf)).toBe("2026-12-17"); // the newest of the cards' figures
    expect(owedFigureAsOf("2026-12-16T14:00:00.000Z", [null, undefined])).toBe("2026-12-16T14:00:00.000Z");
    expect(owedFigureAsOf("2026-12-16T14:00:00.000Z", ["2026-12-15", "2026-12-19"])).toBe("2026-12-19T18:00:00.000Z");
  });

  it("fix 5: a figure read more than the grace after the claim already holds it; the lone claim after the read still subtracts", async () => {
    const all = await debts();
    expect(eff(all.find((x) => x.id === debt.c))).toBe("4000.00"); // read Dec 16, claim Dec 8: 8 days, held
    expect(eff(all.find((x) => x.id === debt.e))).toBe("2900.00"); // claim Dec 17, after the read: 3,000 less 100
  });

  it("fix 5, the one case the data cannot tell apart: read earlier the same day it posts, the claim is subtracted zero times (bounded, pinned)", async () => {
    const d = (await debts()).find((x) => x.id === debt.d);
    expect(d.balance).toBe("2500.00");
    expect(eff(d)).toBe("2500.00");
    // The pure rule, stated: same-day row matches the claim (posted); no later row, a read 6 days on, holds a lone claim.
    const claim = [{ id: "c1", cents: 15000, occurredOn: "2026-12-10" }];
    expect(unpostedPayments(claim, [{ id: "r1", cents: 15000, occurredOn: "2026-12-10" }], "2026-12-10")).toEqual([]);
    expect(unpostedPayments(claim, [], "2026-12-15")).toEqual(claim); // 5 days: not yet held
    expect(unpostedPayments(claim, [], "2026-12-16")).toEqual([]); // 6 days: held
    expect(unpostedPayments(claim, [], null)).toEqual(claim);
  });

  it("fix 3: GET /amex/summary owed.current equals the GET /debts effective balance to the cent: each card, and 'all'", async () => {
    const all = await debts();
    const byKey: Record<string, string> = {};
    for (const k of Object.keys(CARDS)) {
      const d = all.find((x) => x.id === debt[k]);
      byKey[k] = eff(d);
      const s = await get(`/amex/summary?accountId=${cardExt[k]}&from=2026-12-01&to=2026-12-18`);
      expect(s.owed.current, `card ${k}`).toBe(byKey[k]);
      expect(s.scope.cards[0].owed, `card ${k} row`).toBe(byKey[k]);
      expect(s.owed.tracked.balance, `card ${k} tracked`).toBe(byKey[k]);
    }
    expect(byKey).toEqual({ a: "8700.00", b: "5000.00", c: "4000.00", d: "2500.00", e: "2900.00" });
    const everything = await get(`/amex/summary?accountId=all&from=2026-12-01&to=2026-12-18`);
    expect(everything.owed.current).toBe(sumAll(Object.keys(CARDS), byKey));
    expect(everything.owed.current).toBe("23100.00");
  });
});

describe("fix 6: migration 0255 (a hand re-filing stays, the reverse is guarded, one deterministic target)", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/db/migrations/0255_avalanche_claim_refile.sql");
  const migration = readFileSync(file, "utf8");
  const run = () => db.execute(sql.raw(migration));
  const catOf = async (key: string) => (await db.select({ c: transactionsTable.categoryId }).from(transactionsTable).where(eq(transactionsTable.id, ids[key]!)))[0]!.c;
  const backups = async () => (await db.select().from(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, HH[OWNER]!.householdId))).length;
  let target = "";

  it("'Avalanche payment' beside the legacy 'Avalanche extra': the migration and the lookup pick the same one (a same-name pair cannot exist: budget_categories_household_name_uq)", async () => {
    const hh = HH[OWNER]!.householdId;
    for (const [n, name] of [[1, "Avalanche payment"], [2, "Avalanche extra"]] as const) {
      const [c] = await db.insert(budgetCategoriesTable).values({ userId: OWNER, householdId: hh, name, groupName: "Avalanche", kind: "expense", sourceKind: "manual", sortOrder: n }).returning();
      cat[`aval${n}`] = c!.id;
    }
    target = cat.aval1!;
    expect(await findAvalanchePaymentCategoryId(db, hh)).toBe(target);
    const claimRow = (key: string, locked: boolean): Txn => ({
      userId: OWNER, householdId: hh, occurredOn: "2026-12-11", amount: "-100.00", description: `Payment — ${key}`, source: "manual",
      debtId: debt.corner!, paymentState: "claimed", categoryId: cat.corner!, categoryLockedByUser: locked, pending: false,
    });
    for (const [k, locked] of [["weekOpen", false], ["weekLocked", true]] as const) {
      const [r] = await db.insert(transactionsTable).values(claimRow(k, locked)).returning();
      ids[k] = r!.id;
    }
    await db.insert(avalancheWeekPaymentsTable).values({
      householdId: hh, weekDate: "2026-12-11", total: "200.00", resolutionId: randomUUID(), replaced: [], createdBy: OWNER,
      debts: ["weekOpen", "weekLocked"].map((k) => ({
        debtId: debt.corner, name: "Corner Loan", amount: 100, linked: false, balanceBefore: "2000.00", statusBefore: "active", balanceAfter: "1900.00",
        statusAfter: "active", lastBalanceUpdateBefore: null, snapshotDay: "2026-12-11", snapshotBefore: null, claimTxnId: ids[k], paidOff: false,
      })),
    });
    await run();
    expect(await catOf("weekOpen")).toBe(target);
    // A claim the person filed by hand is never moved, and nothing is saved for it.
    expect(await catOf("weekLocked")).toBe(cat.corner);
    expect(await backups()).toBe(1);
  });

  it("a second run changes nothing", async () => {
    const before = await db.select().from(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, HH[OWNER]!.householdId));
    await run();
    const after = await db.select().from(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, HH[OWNER]!.householdId));
    expect(after).toEqual(before);
    expect(await catOf("weekOpen")).toBe(target);
  });

  it("the reverse puts back only claims still filed in the Avalanche payment category", async () => {
    const reverse = migration
      .split("\n")
      .filter((l) => l.startsWith("--   ") && !l.startsWith("--   (only") && !l.includes("DELETE FROM"))
      .map((l) => l.replace(/^--   /, ""))
      .join("\n")
      .replace(/^[\s\S]*?(UPDATE transactions t)/, "$1");
    expect(reverse).toContain("c.id LIMIT 1");
    // The person moves it again after the migration: the reverse must leave it where they put it.
    await db.update(transactionsTable).set({ categoryId: cat.misc! }).where(eq(transactionsTable.id, ids.weekOpen!));
    await db.execute(sql.raw(reverse));
    expect(await catOf("weekOpen")).toBe(cat.misc);
    // Still in the target: the reverse restores the old filing.
    await db.update(transactionsTable).set({ categoryId: target }).where(eq(transactionsTable.id, ids.weekOpen!));
    await db.execute(sql.raw(reverse));
    expect(await catOf("weekOpen")).toBe(cat.corner);
  });
});
