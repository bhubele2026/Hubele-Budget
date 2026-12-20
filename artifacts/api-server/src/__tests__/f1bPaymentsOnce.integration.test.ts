// ⭐ (F1 items 3, 4 and 7) ONE PAYMENT, ONE BALANCE, THE RIGHT ENVELOPE.
//
// A made-up household, December 18 2026:
//   Harbor Platinum  a bank-linked card (the bank says $5,000.00); its debt row is stale (manual, $4,100.00)
//   Corner Loan      a manual debt
//   Retired Card     a manual debt paid off this month by a "We paid it" week
//   Hand-recorded payments, each with the bank's row for the same payment:
//     $900 to Harbor Platinum (filed under its own line; the bank row under Misc / Buffer), linked
//     $200 to Corner Loan (both rows under Corner Loan's line), linked
//     $150 to Corner Loan (not linked yet; the bank row two days later)
//     $1,000 "We paid it" for Retired Card (filed under Retired Card's line), linked
//   One grocery row of $80.
//
// Item 3  December's Spent counts each payment once, under the hand-recorded envelope; both rows of a linked
//         pair leave Needs you; the unlinked pair is proposed as a Fix row and counts once before AND after it.
// Item 4  Overview/Cards (GET /amex/summary), Register/Debt (GET /debts) and the payoff plan read one figure: the
//         bank's less the recorded payments the card has not posted; a posted one is never subtracted.
// Item 7  Migration 0255 files past "We paid it" claims in the Avalanche payment envelope, saves the old filing,
//         and a second run changes nothing; the line reads "A of T".

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { and, eq, inArray, sql } from "drizzle-orm";

const tag = `${process.pid}-${randomUUID().slice(0, 8)}`;
const OWNER = `f1b-${tag}`;
const OTHER = `f1b-other-${tag}`;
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
  correctionApplicationsTable,
  debtsTable,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  transactionsTable,
} from "@workspace/db";
import { effectiveDebtBalance } from "@workspace/avalanche-core";
import amexRouter from "../routes/amex";
import debtsRouter from "../routes/debts";
import { buildBudgetMonthView } from "../routes/budget";
import { createTestHousehold } from "./_helpers/testHousehold";
import { loadPaymentTwins } from "../lib/paymentTwins";
import { readUnresolvedBankRows } from "../lib/unresolvedBankRows";
import { buildReviewProposals } from "../lib/reviewProposals";
import { applyCorrection, undoCorrection } from "../lib/reviewCorrections";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { withPendingPayments } from "../lib/debtPending";
import { applyDebtPayment } from "../lib/debtPaymentApply";
import { findAvalanchePaymentCategoryId } from "../lib/avalanchePaymentCategory";

const NOW = new Date("2026-12-18T18:00:00Z");
const MONTH = "2026-12-01";
const LIABILITY_AT = new Date("2026-12-08T14:00:00Z"); // within the 5-day grace of the Dec 4 claim, so it is not yet "held" by the read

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
let cardExt = "";
let cardRow = "";
let checkingExt = "";
const cents = (v: string | number) => Math.round(Number(v) * 100);

async function cleanup(): Promise<void> {
  const hhIds = Object.values(HH).map((h) => h.householdId);
  if (hhIds.length === 0) return;
  await db.delete(correctionApplicationsTable).where(inArray(correctionApplicationsTable.householdId, hhIds));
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

type Txn = typeof transactionsTable.$inferInsert;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  for (const u of [OWNER, OTHER]) HH[u] = await createTestHousehold(u);
  await cleanup();
  const hh = HH[OWNER]!.householdId;
  const owned = { userId: OWNER, householdId: hh };

  const items: Record<string, string> = {};
  for (const [slug, name] of [["chase", "Chase"], ["american-express", "American Express"]] as const) {
    const [it] = await db
      .insert(plaidItemsTable)
      .values({ ...owned, itemId: `f1b-item-${slug}-${tag}`, accessToken: "t", institutionSlug: slug, institutionName: name })
      .returning();
    items[slug] = it!.id;
  }
  checkingExt = `chk-${tag}`;
  const [chk] = await db
    .insert(plaidAccountsTable)
    .values({ ...owned, itemId: items.chase!, accountId: checkingExt, name: "Everyday Checking", mask: "1111", type: "depository", subtype: "checking" })
    .returning();
  cardExt = `card-${tag}`;
  const [card] = await db
    .insert(plaidAccountsTable)
    .values({
      ...owned,
      itemId: items["american-express"]!,
      accountId: cardExt,
      name: "Harbor Platinum",
      mask: "2222",
      type: "credit",
      subtype: "credit card",
      liabilityKind: "credit",
      liabilityBalance: "5000.00",
      liabilityLastFetchedAt: LIABILITY_AT,
    })
    .returning();
  cardRow = card!.id;
  await db.insert(forecastSettingsTable).values({
    ...owned,
    daysAhead: 90,
    cashBuffer: "500.00",
    bankSnapshotBalance: "3000.00",
    bankSnapshotAt: new Date("2026-12-17T12:00:00Z"),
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
  // The bank-linked card: its row went manual when a payment was recorded by hand, and stopped following the bank.
  await mkDebt("harbor", "Harbor Platinum", {
    balance: "4100.00",
    plaidAccountId: cardRow,
    balanceSource: "manual",
    plaidLastSyncedAt: new Date("2026-11-10T12:00:00Z"),
    lastBalanceUpdate: new Date("2026-12-04T12:00:00Z"),
  });
  await mkDebt("corner", "Corner Loan", { balance: "2000.00", balanceSource: "manual", minPayment: "80" });
  await mkDebt("retired", "Retired Card", { balance: "0.00", balanceSource: "manual", status: "archived" });

  const mkCat = async (key: string, name: string, over: Partial<typeof budgetCategoriesTable.$inferInsert> = {}) => {
    const [c] = await db
      .insert(budgetCategoriesTable)
      .values({ ...owned, name, groupName: "Everyday", kind: "expense", sourceKind: "manual", sortOrder: 1, ...over })
      .returning();
    cat[key] = c!.id;
  };
  await mkCat("harbor", "Harbor Platinum", { groupName: "Debts", sourceKind: "auto_debts", debtId: debt.harbor });
  await mkCat("corner", "Corner Loan", { groupName: "Debts", sourceKind: "auto_debts", debtId: debt.corner });
  await mkCat("retired", "Retired Card", { groupName: "Debts", sourceKind: "auto_debts", debtId: debt.retired });
  await mkCat("misc", "Misc / Buffer");
  await mkCat("food", "Groceries");
  await mkCat("aval", "Avalanche payment", { groupName: "Avalanche — Extra to Highest APR" });
  await db.insert(budgetLinesTable).values([
    { ...owned, monthStart: MONTH, categoryId: cat.aval!, plannedAmount: "3000.00" },
    { ...owned, monthStart: MONTH, categoryId: cat.misc!, plannedAmount: "400.00" },
    { ...owned, monthStart: MONTH, categoryId: cat.food!, plannedAmount: "600.00" },
  ]);

  const base = { ...owned, pending: false };
  const bankRow = (key: string, occurredOn: string, amount: string, description: string, categoryId: string | null, over: Partial<Txn> = {}) => ({
    ...base,
    occurredOn,
    amount,
    description,
    categoryId,
    source: "plaid:chase",
    plaidAccountId: checkingExt,
    plaidTransactionId: `ptx-${key}-${tag}`,
    pfcDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
    ...over,
  });
  const claimRow = (occurredOn: string, amount: string, debtKey: string, name: string, categoryId: string | null, over: Partial<Txn> = {}) => ({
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
  const insert = async (key: string, v: Txn) => {
    const [r] = await db.insert(transactionsTable).values(v).returning();
    ids[key] = r!.id;
  };
  // The bank's rows first.
  await insert("bank1", bankRow("b1", "2026-12-04", "-900.00", "HARBOR PLATINUM CARD PAYMENT 4411", cat.misc!));
  await insert("bank2", bankRow("b2", "2026-12-08", "-200.00", "CORNER LOAN PAYMENT 77", cat.corner!));
  await insert("bank3", bankRow("b3", "2026-12-14", "-150.00", "CORNER LOAN PAYMENT 78", cat.misc!));
  // This twin's words say nothing about a card payment: before the fix household spending counted it as spend.
  await insert("bank4", bankRow("b4", "2026-12-11", "-1000.00", "RETIRED CARD ONE-OFF", cat.misc!, { pfcDetailed: null }));
  await insert("food", bankRow("f1", "2026-12-09", "-80.00", "CORNER GROCER", cat.food!, { pfcDetailed: null }));
  // The hand-recorded payments.
  await insert("claim1", claimRow("2026-12-04", "-900.00", "harbor", "Harbor Platinum", cat.harbor!, { paymentState: "confirmed", confirmedByTxnId: ids.bank1 }));
  await insert("claim2", claimRow("2026-12-08", "-200.00", "corner", "Corner Loan", cat.corner!, { paymentState: "confirmed", confirmedByTxnId: ids.bank2 }));
  await insert("claim3", claimRow("2026-12-12", "-150.00", "corner", "Corner Loan", cat.corner!));
  await insert("claim4", claimRow("2026-12-11", "-1000.00", "retired", "Retired Card (PAID OFF)", cat.retired!, { paymentState: "confirmed", confirmedByTxnId: ids.bank4 }));
  // The "We paid it" week that wrote claim4.
  await db.insert(avalancheWeekPaymentsTable).values({
    householdId: hh,
    weekDate: "2026-12-11",
    total: "1000.00",
    resolutionId: randomUUID(),
    replaced: [],
    debts: [
      {
        debtId: debt.retired,
        name: "Retired Card",
        amount: 1000,
        linked: false,
        balanceBefore: "1000.00",
        statusBefore: "active",
        balanceAfter: "0.00",
        statusAfter: "archived",
        lastBalanceUpdateBefore: null,
        snapshotDay: "2026-12-11",
        snapshotBefore: null,
        claimTxnId: ids.claim4,
        paidOff: true,
      },
    ],
    createdBy: OWNER,
  });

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
const lineActual = (view: Awaited<ReturnType<typeof buildBudgetMonthView>>, key: string) =>
  cents(view.lines.find((l) => l.categoryId === cat[key])?.actualAmount ?? "0");

const runMigration0255 = async () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/db/migrations/0255_avalanche_claim_refile.sql");
  await db.execute(sql.raw(readFileSync(file, "utf8")));
};

describe("item 3: a hand-recorded payment is counted once", () => {
  it("the twins are the bank rows: linked and unlinked pairs", async () => {
    const t = await loadPaymentTwins(HH[OWNER]!.householdId, "2026-12-01", "2026-12-31");
    const pairs = t.pairs.map((p) => [p.claimId, p.twinId, p.linked]).sort();
    expect(pairs).toEqual(
      [
        [ids.claim1, ids.bank1, true],
        [ids.claim2, ids.bank2, true],
        [ids.claim4, ids.bank4, true],
        [ids.claim3, ids.bank3, false],
      ].sort(),
    );
    expect([...t.skipIds].sort()).toEqual([ids.bank1, ids.bank2, ids.bank3, ids.bank4].sort());
  });

  it("December's Spent counts each payment once: before $2,580.00 (twice), after $1,330.00; each envelope line is the hand-recorded one", async () => {
    // Before (the fault): every categorised outflow row summed, as the month did.
    const raw = await db.select({ amount: transactionsTable.amount }).from(transactionsTable).where(eq(transactionsTable.householdId, HH[OWNER]!.householdId));
    expect(raw.reduce((s, r) => s + cents(r.amount.replace("-", "")), 0)).toBe(458000);
    const view = await buildBudgetMonthView(ctx(), MONTH);
    // Each once: 200 + 150 + 1000 + 80. The 900 to Harbor Platinum (a credit card LINKED to a Plaid account: its purchases are
    // already rows on their own lines) is a payment to a card H2 reads, so it counts on no line (budgetCardPayments test).
    expect(cents(view.summary.expenses.actual)).toBe(143000);
    expect(lineActual(view, "harbor")).toBe(0);
    expect(lineActual(view, "corner")).toBe(35000); // 200 + 150
    expect(lineActual(view, "retired")).toBe(100000);
    expect(lineActual(view, "misc")).toBe(0);
    expect(lineActual(view, "food")).toBe(8000);
  });

  it("household spending counts the bank twins as the debt payments they are, never as spend", async () => {
    const facts = await buildSpendingFacts(HH[OWNER]!.householdId, "2026-12-01", "2026-12-18");
    expect(facts.householdSpend.total).toBe(80);
    expect(facts.excluded.debtPaymentsTotal).toBe(4500); // the four claims and the four bank twins
    expect(facts.excluded.cardPayments).toBe(0);
  });

  it("both rows of a linked pair leave Needs you; the unlinked pair's rows stay until it is merged", async () => {
    const { rows } = await readUnresolvedBankRows(HH[OWNER]!.householdId, OWNER, { from: "2026-12-01", to: "2026-12-31" });
    const waiting = new Set(rows.map((r) => r.id));
    for (const k of ["claim1", "bank1", "claim2", "bank2", "claim4", "bank4"]) expect(waiting.has(ids[k]!), k).toBe(false);
    expect(waiting.has(ids.claim3!)).toBe(true);
    expect(waiting.has(ids.bank3!)).toBe(true);
  });

  it("the unlinked pair is a 'same payment' Fix row; applying it links them, nothing changes in Spent, undo unlinks", async () => {
    const view = await buildReviewProposals(HH[OWNER]!.householdId, OWNER);
    const fix = view.items.find((p) => p.kind === "same_payment");
    expect(fix).toBeTruthy();
    expect(fix!.action.code).toBe("link_same_payment");
    expect(fix!.rows.map((r) => r.id).sort()).toEqual([ids.claim3, ids.bank3].sort());
    expect(fix!.total).toBe("150.00");

    const spentBefore = (await buildBudgetMonthView(ctx(), MONTH)).summary.expenses.actual;
    const applied = await applyCorrection(HH[OWNER]!.householdId, OWNER, OWNER, fix!.key, {
      rowIds: fix!.rows.map((r) => r.id),
      proposalHash: fix!.proposalHash,
    });
    const [claim] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, ids.claim3!));
    expect(claim).toMatchObject({ paymentState: "confirmed", confirmedByTxnId: ids.bank3 });
    expect((await buildBudgetMonthView(ctx(), MONTH)).summary.expenses.actual).toBe(spentBefore);
    // Linked now, so both rows leave Needs you.
    const { rows } = await readUnresolvedBankRows(HH[OWNER]!.householdId, OWNER, { from: "2026-12-01", to: "2026-12-31" });
    expect(rows.some((r) => r.id === ids.claim3 || r.id === ids.bank3)).toBe(false);
    // The same fix is no longer proposed.
    expect((await buildReviewProposals(HH[OWNER]!.householdId, OWNER)).items.some((p) => p.kind === "same_payment")).toBe(false);

    await undoCorrection(HH[OWNER]!.householdId, OWNER, applied.applicationId);
    const [back] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, ids.claim3!));
    expect(back).toMatchObject({ paymentState: "claimed", confirmedByTxnId: null });
    expect((await buildBudgetMonthView(ctx(), MONTH)).summary.expenses.actual).toBe(spentBefore);
  });
});

describe("item 4: one balance for a bank-linked card", () => {
  const harbor = async () => (await get<any[]>("/debts")).find((d) => d.id === debt.harbor);

  it("payment recorded and not posted: the bank's $5,000.00 less the $900.00, once, on Debt, Register, Cards, Overview and the plan", async () => {
    const d = await harbor();
    expect(d.balance).toBe("5000.00");
    expect(d.pendingPaymentTotal).toBe("900.00");
    expect(effectiveDebtBalance(d)).toBe(4100);
    // "Synced" reads the liability's own time.
    expect(d.liabilityAsOf).toBe(LIABILITY_AT.toISOString());
    const s = await get(`/amex/summary?accountId=${cardExt}&from=2026-12-01&to=2026-12-18`);
    expect(s.owed.current).toBe("4100.00");
    expect(s.owed.tracked.balance).toBe("4100.00");
    expect(s.scope.cards[0].owed).toBe("4100.00");
    const all = await get(`/amex/summary?accountId=all&from=2026-12-01&to=2026-12-18`);
    expect(all.owed.current).toBe("4100.00");
    // The payoff plan's netted rows (debt plan, weekly plan, spine, dashboard) read the same.
    const rows = await db.select().from(debtsTable).where(eq(debtsTable.id, debt.harbor!));
    const [netted] = await withPendingPayments(HH[OWNER]!.householdId, rows);
    expect(effectiveDebtBalance(netted!)).toBe(4100);
  });

  it("the saved debt row is not rewritten", async () => {
    const [row] = await db.select().from(debtsTable).where(eq(debtsTable.id, debt.harbor!));
    expect(row).toMatchObject({ balance: "4100.00", balanceSource: "manual" });
  });

  it("a debt that is not bank-linked is untouched", async () => {
    const corner = (await get<any[]>("/debts")).find((d) => d.id === debt.corner);
    expect(corner.balance).toBe("2000.00");
    expect(corner.pendingPaymentTotal).toBeNull();
  });

  it("the card posts the payment: the bank's figure drops to $4,100.00 and nothing is subtracted twice", async () => {
    await db.insert(transactionsTable).values({
      userId: OWNER,
      householdId: HH[OWNER]!.householdId,
      occurredOn: "2026-12-06",
      amount: "900.00",
      description: "ONLINE PAYMENT - THANK YOU",
      source: "plaid:amex",
      plaidAccountId: cardExt,
      plaidTransactionId: `ptx-card-pay-${tag}`,
      pending: false,
    });
    await db.update(plaidAccountsTable).set({ liabilityBalance: "4100.00", liabilityLastFetchedAt: new Date("2026-12-18T12:00:00Z") }).where(eq(plaidAccountsTable.id, cardRow));
    const d = await harbor();
    expect(d.balance).toBe("4100.00");
    expect(d.pendingPaymentTotal).toBeNull();
    expect(effectiveDebtBalance(d)).toBe(4100);
    const s = await get(`/amex/summary?accountId=${cardExt}&from=2026-12-01&to=2026-12-18`);
    expect(s.owed.current).toBe("4100.00");
    expect(s.owed.tracked.balance).toBe("4100.00");
  });

  it("two payments, one posted: only the other is subtracted", async () => {
    await db.insert(transactionsTable).values({
      userId: OWNER,
      householdId: HH[OWNER]!.householdId,
      occurredOn: "2026-12-16",
      amount: "-250.00",
      description: "Payment — Harbor Platinum",
      source: "manual",
      debtId: debt.harbor!,
      paymentState: "claimed",
      categoryId: cat.harbor!,
      pending: false,
    });
    const d = await harbor();
    expect(d.pendingPaymentTotal).toBe("250.00");
    expect(effectiveDebtBalance(d)).toBe(3850);
    const s = await get(`/amex/summary?accountId=${cardExt}&from=2026-12-01&to=2026-12-18`);
    expect(s.owed.current).toBe("3850.00");
  });
});

describe("item 7: 'We paid it' lands in the Avalanche payment envelope", () => {
  it("applyDebtPayment files the claim under the category it is given", async () => {
    const hh = HH[OWNER]!.householdId;
    const target = await findAvalanchePaymentCategoryId(db, hh);
    expect(target).toBe(cat.aval);
    const written = await db.transaction((tx) =>
      applyDebtPayment(tx, { userId: OWNER, householdId: hh, debtId: debt.corner!, amount: 10, occurredOn: "2026-12-18", categoryId: target }),
    );
    expect(written!.transaction.categoryId).toBe(cat.aval);
    await db.delete(transactionsTable).where(eq(transactionsTable.id, written!.transaction.id));
    await db.update(debtsTable).set({ balance: "2000.00" }).where(eq(debtsTable.id, debt.corner!));
  });

  it("the Avalanche payment line reads $0 of $3,000 before the move; $1,000 of $3,000 after, and Spent counts it once", async () => {
    const lineOf = async () => (await buildBudgetMonthView(ctx(), MONTH)).lines.find((l) => l.categoryId === cat.aval)!;
    const before = await lineOf();
    expect([cents(before.actualAmount), cents(before.plannedAmount)]).toEqual([0, 300000]);
    const spentBefore = cents((await buildBudgetMonthView(ctx(), MONTH)).summary.expenses.actual);

    await runMigration0255();
    const after = await lineOf();
    expect([cents(after.actualAmount), cents(after.plannedAmount)]).toEqual([100000, 300000]);
    expect(lineActual(await buildBudgetMonthView(ctx(), MONTH), "retired")).toBe(0);
    // The same $1,000 moved between envelopes: Spent does not change.
    expect(cents((await buildBudgetMonthView(ctx(), MONTH)).summary.expenses.actual)).toBe(spentBefore);
    const [claim] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, ids.claim4!));
    expect(claim!.categoryId).toBe(cat.aval);
  });

  it("the old filing is saved, and a second run changes nothing", async () => {
    const saved = await db.select().from(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, HH[OWNER]!.householdId));
    expect(saved.map((r) => [r.transactionId, r.oldCategoryId])).toEqual([[ids.claim4, cat.retired]]);
    await runMigration0255();
    const again = await db.select().from(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, HH[OWNER]!.householdId));
    expect(again).toHaveLength(1);
    expect(again[0]!.movedAt.getTime()).toBe(saved[0]!.movedAt.getTime());
  });

  it("the reverse SQL puts the old filing back", async () => {
    await db.execute(sql`UPDATE transactions t SET category_id = b.old_category_id FROM avalanche_claim_refiles b WHERE t.id = b.transaction_id AND t.category_id IS DISTINCT FROM b.old_category_id`);
    const [claim] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, ids.claim4!));
    expect(claim!.categoryId).toBe(cat.retired);
    await db.delete(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, HH[OWNER]!.householdId));
    await runMigration0255();
    const [moved] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, ids.claim4!));
    expect(moved!.categoryId).toBe(cat.aval);
  });

  it("a household with no Avalanche payment category is skipped", async () => {
    const hh = HH[OWNER]!.householdId;
    await db.update(budgetCategoriesTable).set({ name: "Renamed envelope" }).where(eq(budgetCategoriesTable.id, cat.aval!));
    await db.update(transactionsTable).set({ categoryId: cat.retired! }).where(eq(transactionsTable.id, ids.claim4!));
    await db.delete(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, hh));
    await runMigration0255();
    const [claim] = await db.select().from(transactionsTable).where(and(eq(transactionsTable.id, ids.claim4!)));
    expect(claim!.categoryId).toBe(cat.retired);
    expect(await db.select().from(avalancheClaimRefilesTable).where(eq(avalancheClaimRefilesTable.householdId, hh))).toHaveLength(0);
    await db.update(budgetCategoriesTable).set({ name: "Avalanche payment" }).where(eq(budgetCategoriesTable.id, cat.aval!));
  });
});
