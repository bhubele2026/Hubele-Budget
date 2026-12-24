// (Get it back) The routes over a real database, on an invented household: made-up cards, merchants and round figures.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";

const S = `gib-${process.pid}-${randomUUID().slice(0, 6)}`;
const OWNER = `${S}-owner`;
const STRANGER = `${S}-stranger`;
let HH: string;
let STRANGER_HH: string;
let CURRENT_HH: string;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = CURRENT_HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import { budgetCategoriesTable, db, debtsTable, plaidAccountsTable, plaidItemsTable, transactionsTable } from "@workspace/db";
import { loadCardPlanFacts } from "../monitor/cardPlan/load";
import getItBackRouter from "../routes/getItBack";
import watchCardPlanRouter from "../routes/watchCardPlan";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(watchCardPlanRouter);
app.use(getItBackRouter);
let server: Server;
let baseUrl: string;

const call = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(`${baseUrl}${p}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
};

const RULES = {
  accounts: [
    { key: "blue", label: "Lakeside Blue ··1234", mask: "1234", annualFee: 100, feeMonth: 1, feeDay: 15, rewardKind: "cash" },
    { key: "gold", label: "Pine Gold ··5678", mask: "5678", annualFee: 200, feeMonth: 6, rewardKind: "points", pointValue: 0.01 },
  ],
  rules: [
    { ref: "blue-base", kind: "earn", label: "Everything", accountKey: "blue", rate: 0.02 },
    { ref: "gold-base", kind: "earn", label: "Everything", accountKey: "gold", rate: 1 },
    { ref: "dining", kind: "credit", label: "Dining credit", accountKey: "gold", amount: 10, period: "monthly", creditTerms: ["dining credit"], needsEnroll: true, how: "Enroll on the card's page." },
    { ref: "pass", kind: "perk", label: "Lounge pass", accountKey: "gold", period: "quarterly", count: 4 },
    { ref: "grocer", kind: "merchant_account", label: "Corner Grocer", accountKey: "blue", terms: ["corner grocer"] },
  ],
};

async function tx(description: string, amount: number, occurredOn: string, account: string, extra: Record<string, unknown> = {}) {
  await db.insert(transactionsTable).values({ userId: OWNER, householdId: HH, occurredOn, description, amount: amount.toFixed(2), plaidAccountId: `${S}-${account}`, source: "plaid", pending: false, ...extra });
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T18:00:00Z"));
  HH = (await createTestHousehold(OWNER)).householdId;
  STRANGER_HH = (await createTestHousehold(STRANGER)).householdId;
  CURRENT_HH = HH;
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const a = server.address();
      baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
      resolve();
    });
  });
  const [item] = await db.insert(plaidItemsTable).values({ userId: OWNER, householdId: HH, itemId: `${S}-item`, accessToken: "synthetic-no-access", institutionName: "Harbor Bank" }).returning({ id: plaidItemsTable.id });
  await db.insert(plaidAccountsTable).values([
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: `${S}-blue`, name: "Lakeside Blue", mask: "1234", type: "credit", subtype: "credit card" },
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: `${S}-gold`, name: "Pine Gold", mask: "5678", type: "credit", subtype: "credit card" },
  ]);
  expect((await call("POST", "/watch/card-plan/rules", RULES)).status).toBe(200);
  // 120 small rows: more than one page of rows behind the figure.
  for (let i = 0; i < 120; i += 1) await tx("HARDWARE STORE", -10, `2026-03-${String((i % 28) + 1).padStart(2, "0")}`, "blue");
  await tx("CORNER GROCER", -50, "2026-12-02", "gold");
  await tx("DINING CREDIT", 6, "2026-12-03", "gold");
  await tx("ONLINE PAYMENT - THANK YOU", 500, "2026-12-04", "blue");
});

afterAll(async () => {
  vi.useRealTimers();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const get = async (p = "") => (await call("GET", `/cards/get-it-back${p}`)).body;

describe("get it back", () => {
  it("round-trips the new rule and account fields", async () => {
    const { body } = await call("GET", "/watch/card-plan/rules");
    expect(body.accounts[1]).toMatchObject({ annualFee: 200, feeMonth: 6, feeDay: null, rewardKind: "points", pointValue: 0.01 });
    expect(body.rules.find((r: any) => r.ref === "dining")).toMatchObject({ creditTerms: ["dining credit"], needsEnroll: true, how: "Enroll on the card's page." });
    expect(body.rules.find((r: any) => r.ref === "pass")).toMatchObject({ period: "quarterly", count: 4 });
    expect((await call("POST", "/watch/card-plan/rules", { rules: [{ ref: "bad", kind: "earn", label: "B", accountKey: "blue" }] })).status).toBe(400);
  });

  it("computes the page", async () => {
    const page = await get();
    expect(page).toMatchObject({ asOf: "2026-12-20", year: 2026, years: [2025, 2026, 2027], rowsCut: false });
    expect(page.summary).toEqual({ fees: 300, credits: 6, cashBack: 24.5, back: 30.5, net: -269.5, leftOnTable: 0.5, creditsAvailable: 4 });
    expect(page.cards.map((c: any) => [c.key, c.spend, c.cashBack, c.points, c.credits, c.feeDate])).toEqual([
      ["blue", 1200, 24, 0, 0, "2026-01-15"],
      ["gold", 50, 0.5, 50, 6, "2026-06-01"],
    ]);
    expect(page.cards[0].renewal).toMatchObject({ show: true, daysToFee: 26, verdict: "ask_offer", windowStart: "2026-01-15", windowEnd: "2027-01-14", fee: 100, back: 24 });
    expect(page.doNow).toMatchObject([{ ref: "dining", got: 6, left: 4, source: "rows", daysLeft: 11, needsEnroll: true }]);
    const next = await get("?year=2027");
    expect(next.summary).toMatchObject({ fees: 300, back: 0 });
    expect(next.schedule[0].cells.every((c: any) => c.state === "coming")).toBe(true);
    expect((await get("?year=2025")).summary).toMatchObject({ fees: 300, back: 0 });
    expect((await call("GET", "/cards/get-it-back?year=2024")).status).toBe(400);
  });

  it("returns rows that add up to the figure, capped at 100 with the whole total", async () => {
    const page = await get();
    const rows = async (key: string) => (await call("GET", `/cards/get-it-back/rows?key=${encodeURIComponent(key)}`)).body;
    const cash = await rows("summary:cashBack");
    expect([cash.total, cash.count, cash.rows.length, cash.truncated, cash.limit]).toEqual([page.summary.cashBack, 121, 100, true, 100]);
    expect(cash.spendTotal).toBe(1250);
    expect(cash.rows[0].date >= cash.rows[99].date).toBe(true);
    for (const [key, figure] of [["summary:credits", page.summary.credits], ["summary:leftOnTable", page.summary.leftOnTable], ["card:gold:cashBack", page.cards[1].cashBack], ["card:gold:spend", page.cards[1].spend], ["credit:dining:2026-12-01", 6], ["earn:gold-base", page.cards[1].earn[0].earned], ["renewal:gold", page.cards[1].renewal.back]] as const) {
      const got = await rows(key);
      expect([key, got.total]).toEqual([key, figure]);
      expect(got.truncated).toBe(false);
      expect(got.rows.reduce((t: number, r: any) => t + Math.round(r.amount * 100), 0)).toBe(Math.round(figure * 100));
    }
    expect((await rows("credit:dining:2026-12-01")).rows[0]).toMatchObject({ kind: "credit", cardKey: "gold", spend: null });
    expect((await call("GET", "/cards/get-it-back/rows?key=nope")).status).toBe(400);
    expect((await call("GET", "/cards/get-it-back/rows?key=card:nobody:spend")).status).toBe(404);
  });

  it("marks a use and takes it back, for this household only", async () => {
    expect((await call("POST", "/cards/get-it-back/marks", { ruleRef: "pass", usedOn: "2026-12-30" })).status).toBe(400);
    expect((await call("POST", "/cards/get-it-back/marks", { ruleRef: "grocer", usedOn: "2026-12-10" })).status).toBe(404);
    const made = await call("POST", "/cards/get-it-back/marks", { ruleRef: "dining", usedOn: "2026-12-10" });
    expect(made.status).toBe(201);
    const after = await get();
    expect(after.doNow).toEqual([]);
    expect(after.summary.credits).toBe(10);
    const rows = (await call("GET", "/cards/get-it-back/rows?key=summary:credits")).body;
    expect(rows.total).toBe(10);
    expect(rows.rows.map((r: any) => [r.kind, r.amount, r.name])).toEqual([["mark", 4, "Dining credit"], ["credit", 6, expect.any(String)]]);

    CURRENT_HH = STRANGER_HH;
    const theirs = await get();
    expect(theirs.cards).toEqual([]);
    expect(theirs.summary).toMatchObject({ fees: 0, back: 0 });
    expect((await call("GET", "/cards/get-it-back/rows?key=card:gold:spend")).status).toBe(404);
    expect((await call("GET", "/cards/get-it-back/rows?key=summary:cashBack")).body.rows).toEqual([]);
    expect((await call("POST", "/cards/get-it-back/marks", { ruleRef: "dining", usedOn: "2026-12-10" })).status).toBe(404);
    expect((await call("DELETE", `/cards/get-it-back/marks/${made.body.id}`)).status).toBe(404);

    CURRENT_HH = HH;
    expect((await call("DELETE", `/cards/get-it-back/marks/${made.body.id}`)).status).toBe(204);
    expect((await call("DELETE", "/cards/get-it-back/marks/nope")).status).toBe(400);
    expect((await get()).summary.credits).toBe(6);
  });

  it("pays a reward on a reimbursable charge, and an ignored one, but none on a transfer, a payment, a fee or interest", async () => {
    const filed = async (name: string) => (await db.insert(budgetCategoriesTable).values({ userId: OWNER, householdId: HH, name, kind: "expense", sourceKind: "manual", groupName: "Everyday" }).returning({ id: budgetCategoriesTable.id }))[0]!.id;
    const reimbursement = await filed("Reimbursement");
    const ignore = await filed("Ignore");
    const before = await get();
    await tx("CORNER GROCER", -200, "2026-12-06", "gold", { categoryId: reimbursement });
    await tx("HOTEL", -40, "2026-12-07", "gold", { categoryId: ignore });
    await tx("ONLINE TRANSFER", -30, "2026-12-07", "gold", { categoryId: reimbursement, isTransfer: true });
    await tx("ONLINE PAYMENT - THANK YOU", 70, "2026-12-07", "gold", { categoryId: reimbursement });
    await tx("ANNUAL MEMBERSHIP FEE", -20, "2026-12-07", "gold");
    await tx("PURCHASE INTEREST CHARGE", -10, "2026-12-07", "gold", { categoryId: reimbursement });
    const after = await get();
    expect(after.cards[1].spend - before.cards[1].spend).toBe(240);
    expect(after.cards[1].cashBack - before.cards[1].cashBack).toBeCloseTo(2.4, 2);
    expect(after.summary.leftOnTable - before.summary.leftOnTable).toBe(2);
    const rows = (await call("GET", "/cards/get-it-back/rows?key=card:gold:spend")).body;
    expect(rows.total).toBe(after.cards[1].spend);
  });

  it("counts a card's charges whatever they are filed under, but never a payment, and only proven refunds", async () => {
    const [income] = await db.insert(budgetCategoriesTable).values({ userId: OWNER, householdId: HH, name: "Salary", kind: "income", sourceKind: "manual", groupName: "Income" }).returning({ id: budgetCategoriesTable.id });
    const before = (await get()).cards[1].spend;
    await tx("FUEL PREPAY 100", -30, "2026-12-08", "gold");
    await tx("WORK SUPPLY", -20, "2026-12-08", "gold", { categoryId: income!.id });
    await tx("MOVE", -15, "2026-12-08", "gold", { pfcPrimary: "TRANSFER_OUT", pfcDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" });
    await tx("POINTS REDEMPTION", 9, "2026-12-09", "gold");
    await tx("WORK SUPPLY", 5, "2026-12-10", "gold");
    expect((await get()).cards[1].spend - before).toBe(45);
  });

  it("reads only the rows the page needs, and says when the read was cut", async () => {
    await db.insert(transactionsTable).values({ userId: OWNER, householdId: HH, occurredOn: "2026-12-11", description: "UNRELATED CHECKING ROW", amount: "-5.00", source: "plaid", pending: false });
    const all = (await loadCardPlanFacts(HH, "2026-12-20", { force: true, page: true }))!;
    expect(all.rows.some((r) => r.text === "unrelated checking row")).toBe(false);
    expect(all.rowsCut).toBe(false);
    const cut = (await loadCardPlanFacts(HH, "2026-12-20", { force: true, page: true, rowsMax: 5 }))!;
    expect([cut.rows.length, cut.rowsCut]).toEqual([5, true]);
  });

  it("keeps stored fee, reward and rule fields an older write leaves out, and clears on null", async () => {
    const old = await call("POST", "/watch/card-plan/rules", {
      accounts: [{ key: "gold", label: "Pine Gold ··5678", mask: "5678" }],
      rules: [{ ref: "dining", kind: "credit", label: "Dining credit", accountKey: "gold", amount: 10, period: "monthly" }],
    });
    expect(old.status).toBe(200);
    expect(old.body.accounts.find((a: any) => a.key === "gold")).toMatchObject({ annualFee: 200, feeMonth: 6, rewardKind: "points", pointValue: 0.01 });
    expect(old.body.rules.find((r: any) => r.ref === "dining")).toMatchObject({ creditTerms: ["dining credit"], needsEnroll: true, how: "Enroll on the card's page." });
    const cleared = await call("POST", "/watch/card-plan/rules", { accounts: [{ key: "gold", label: "Pine Gold ··5678", mask: "5678", annualFee: null }], rules: [{ ref: "pass", kind: "perk", label: "Lounge pass", accountKey: "gold", period: "quarterly", count: null }] });
    expect(cleared.body.accounts.find((a: any) => a.key === "gold")).toMatchObject({ annualFee: null, feeMonth: 6 });
    expect(cleared.body.rules.find((r: any) => r.ref === "pass").count).toBeNull();
  });

  it("refuses an earn rule on an account with no reward kind or no point value", async () => {
    const earn = { ref: "e2", kind: "earn", label: "E", accountKey: "bare", rate: 3 };
    for (const account of [{ key: "bare", label: "Bare" }, { key: "bare", label: "Bare", rewardKind: "points" }]) {
      expect((await call("POST", "/watch/card-plan/rules", { accounts: [account], rules: [earn] })).status).toBe(400);
    }
    // Taking the point value away from a card that already has an earn rule is refused too.
    expect((await call("POST", "/watch/card-plan/rules", { accounts: [{ key: "gold", label: "Pine Gold ··5678", mask: "5678", pointValue: null }] })).status).toBe(400);
  });

  it("never earns on transfers, fees, interest or returned payments, whatever the bank says of them", async () => {
    const before = (await get()).cards[1].spend;
    for (const name of ["BALANCE TRANSFER", "AUTOPAY PAYMENT RETURNED", "ONLINE TRANSFER TO CHECKING", "INTEREST CHARGE ON PURCHASES", "RENEWAL MEMBERSHIP FEE", "LATE FEE", "CASH ADVANCE FEE"]) {
      await tx(name, -11, "2026-12-12", "gold");
      expect([name, (await get()).cards[1].spend - before]).toEqual([name, 0]);
    }
    await tx("FAKEVILLE PREPAY", -13, "2026-12-12", "gold");
    expect((await get()).cards[1].spend - before).toBe(13);
  });

  it("matches refunds whose store or order numbers differ, or that say refund", async () => {
    const before = (await get()).cards[1].spend;
    for (const [buy, back] of [["ACME STORE 123", "ACME STORE 987"], ["SHOPSITE.COM*AB12", "SHOPSITE.COM*ZZ98"], ["WIDGET BARN", "STORE REFUND"]] as const) {
      await tx(buy, -70, "2026-12-13", "gold");
      await tx(back, 70, "2026-12-14", "gold");
      expect([buy, (await get()).cards[1].spend - before]).toEqual([buy, 0]);
    }
  });

  it("merges every optional field on an upsert", async () => {
    const full = { ref: "capped", kind: "earn", label: "Capped", accountKey: "gold", terms: ["grocer"], amount: 500, rate: 3 };
    await call("POST", "/watch/card-plan/rules", { accounts: [{ key: "gold", label: "Pine Gold ··5678", mask: "5678", rewardKind: "points", pointValue: 0.01 }], rules: [full] });
    const res = await call("POST", "/watch/card-plan/rules", { accounts: [{ key: "gold", label: "Pine Gold" }], rules: [{ ref: "capped", kind: "earn", label: "Capped", rate: 4 }] });
    expect(res.status).toBe(200);
    expect(res.body.rules.find((r: any) => r.ref === "capped")).toMatchObject({ accountKey: "gold", terms: ["grocer"], amount: 500, rate: 4 });
    expect(res.body.accounts.find((a: any) => a.key === "gold")).toMatchObject({ mask: "5678" });
    const cleared = await call("POST", "/watch/card-plan/rules", { rules: [{ ref: "capped", kind: "earn", label: "Capped", terms: [], amount: null }] });
    expect(cleared.body.rules.find((r: any) => r.ref === "capped")).toMatchObject({ terms: [], amount: null, rate: 4 });
  });

  it("takes a card's charged fee over the scheduled one, and opens both kinds of line", async () => {
    const res = await call("POST", "/watch/card-plan/rules", { accounts: [{ key: "gold", label: "Pine Gold", annualFee: 250, feeMonth: 6, feeTerms: ["Yearly Card Charge"], feeFrom: "2026-01-01" }] });
    expect(res.status).toBe(200);
    expect(res.body.accounts.find((a: any) => a.key === "gold")).toMatchObject({ feeFrom: "2026-01-01", feeTerms: ["Yearly Card Charge"] });
    // History from before the fee date: what was not charged near it is then known not to have been.
    await tx("OLD GROCER", -1, "2026-03-01", "gold");
    const before = await get();
    await tx("YEARLY CARD CHARGE", -95, "2026-06-03", "gold");
    const page = await get();
    const [blue, gold] = page.cards;
    expect(gold).toMatchObject({ fee: 95, feeDate: null, feePostedOn: "2026-06-03", annualFee: 250 });
    expect(gold.spend).toBe(before.cards[1].spend);
    expect(blue).toMatchObject({ fee: 100, feeDate: "2026-01-15", feePostedOn: null });
    expect(page.summary.fees).toBe(195);
    const rows = async (key: string) => (await call("GET", `/cards/get-it-back/rows?key=${key}`)).body;
    const all = await rows("summary:fees");
    expect([all.total, all.count]).toEqual([195, 2]);
    expect(all.rows.map((r: any) => [r.kind, r.name, r.amount, r.date])).toEqual([["purchase", expect.any(String), 95, "2026-06-03"], ["scheduled", "Annual fee", 100, "2026-01-15"]]);
    expect((await rows("card:gold:fees")).total).toBe(95);
    expect((await rows("card:blue:fees")).rows).toMatchObject([{ kind: "scheduled", id: "fee:blue:2026" }]);
    // An upsert that leaves the new fields out keeps them; null clears.
    const kept = await call("POST", "/watch/card-plan/rules", { accounts: [{ key: "gold", label: "Pine Gold" }] });
    expect(kept.body.accounts.find((a: any) => a.key === "gold")).toMatchObject({ feeFrom: "2026-01-01", feeTerms: ["Yearly Card Charge"] });
    const gone = await call("POST", "/watch/card-plan/rules", { accounts: [{ key: "gold", label: "Pine Gold", feeFrom: null, feeTerms: null }] });
    expect(gone.body.accounts.find((a: any) => a.key === "gold")).toMatchObject({ feeFrom: null, feeTerms: [] });
  });

  it("refuses a short fee word, a unit change under a held figure, and a figure under a cent", async () => {
    const post = (body: unknown) => call("POST", "/watch/card-plan/rules", body);
    for (const feeTerms of [["ab"], ["=ab "], ["  x  "]]) expect((await post({ accounts: [{ key: "gold", label: "Pine Gold", feeTerms }] })).status).toBe(400);
    const said = { ref: "unit", kind: "stated_reward", label: "Issuer's figure", accountKey: "gold", amount: 100, fromDate: "2024-01-01" };
    expect((await post({ rules: [{ ...said, amount: 0.001 }] })).status).toBe(400);
    expect((await post({ rules: [said] })).status).toBe(200);
    const cash = { key: "gold", label: "Pine Gold", rewardKind: "cash" };
    expect((await post({ accounts: [cash] })).status).toBe(400);
    // Sending the rule without an amount is not restating it.
    const { amount: _held, ...bare } = said;
    expect((await post({ accounts: [cash], rules: [bare] })).status).toBe(400);
    expect((await post({ accounts: [cash], rules: [{ ...said, amount: 1 }] })).status).toBe(200);
    expect((await post({ accounts: [{ key: "gold", label: "Pine Gold", rewardKind: "points" }], rules: [{ ...said, active: false }] })).status).toBe(200);
  });

  it("counts a matching credit even when it was filed to a debt and marked a transfer", async () => {
    const [debt] = await db.insert(debtsTable).values({ userId: OWNER, householdId: HH, name: "Pine Gold", balance: "100.00", apr: "0.2", minPayment: "25.00" }).returning({ id: debtsTable.id });
    expect((await call("POST", "/watch/card-plan/rules", { rules: [{ ref: "travel", kind: "credit", label: "Travel credit", accountKey: "gold", amount: 30, period: "monthly", creditTerms: ["travel credit"] }] })).status).toBe(200);
    await tx("TRAVEL CREDIT", 20, "2026-11-03", "gold");
    await tx("TRAVEL CREDIT", 15, "2026-11-04", "gold", { debtId: debt!.id, isTransfer: true, isTransferUserOverridden: true });
    const rows = (await call("GET", "/cards/get-it-back/rows?key=credit:travel:2026-11-01")).body;
    expect([rows.total, rows.count, rows.rows.map((r: any) => r.amount)]).toEqual([30, 2, [10, 20]]);
    const cell = (await get()).schedule.find((r: any) => r.ref === "travel").cells[10];
    expect(cell).toMatchObject({ state: "used", got: 30 });
  });

  it("shows the issuer's own figure, one active per account and year", async () => {
    const said = { ref: "said", kind: "stated_reward", label: "Issuer's figure", accountKey: "blue", amount: 77.25, fromDate: "2026-01-01" };
    for (const bad of [{ ...said, fromDate: "2026-02-01" }, { ...said, amount: 0 }, { ...said, accountKey: null }]) {
      expect((await call("POST", "/watch/card-plan/rules", { rules: [bad] })).status).toBe(400);
    }
    expect((await call("POST", "/watch/card-plan/rules", { rules: [said, { ...said, ref: "again" }] })).status).toBe(400);
    expect((await call("POST", "/watch/card-plan/rules", { rules: [said] })).status).toBe(200);
    expect((await call("POST", "/watch/card-plan/rules", { rules: [{ ...said, ref: "again" }] })).status).toBe(400);
    expect((await call("POST", "/watch/card-plan/rules", { rules: [{ ...said, amount: 80 }, { ...said, ref: "old", fromDate: "2025-01-01" }] })).status).toBe(200);
    const page = await get();
    const blue = page.cards[0];
    expect(blue).toMatchObject({ cashBack: 80, stated: 80, estimated: 24, cashBackSource: "stated" });
    expect(blue.statedAsOf).toBe("2026-12-20");
    expect(page.summary.cashBack).toBeCloseTo(80 + page.cards[1].cashBack, 2);
    const rows = async (key: string) => (await call("GET", `/cards/get-it-back/rows?key=${key}`)).body;
    expect((await rows("card:blue:cashBack")).rows).toMatchObject([{ kind: "stated", name: "Issuer's figure", amount: 80, date: "" }]);
    const all = await rows("summary:cashBack");
    expect(all.total).toBe(page.summary.cashBack);
    expect(all.rows[0]).toMatchObject({ kind: "stated" });
    expect((await rows("card:blue:estimated")).total).toBe(24);
    expect((await rows("earn:blue-base")).total).toBe(24);
  });
});
