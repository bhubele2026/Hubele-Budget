// ⭐ One name per card: a hand-entered payment row ("Payment — <saved debt name>") is shown as "Payment — <the card's name now>",
// read through the row's debt link. Rename the card and every surface follows; a row with no link keeps its text; the stored
// text is never rewritten. Invented household.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `pay-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let HH = "";
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import { db, debtsTable, plaidAccountsTable, plaidItemsTable, settingsTable, transactionsTable } from "@workspace/db";
import transactionsRouter from "../routes/transactions";
import { loadAnnotatedRows } from "../lib/bankLedger";
import { answerOf } from "../lib/clickInRows";
import { loadPaymentRowNamer, paymentLabelFor } from "../lib/paymentRowName";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(transactionsRouter);
let server: Server;
let baseUrl = "";
const ids = { linked: randomUUID(), paidOff: randomUUID(), loose: randomUUID() };
let acctExternal = "";

type Row = { id: string; description: string; displayName: string };
const list = async (): Promise<Row[]> => (await (await fetch(`${baseUrl}/transactions?from=2026-01-01&to=2026-12-31&limit=50`)).json()) as Row[];

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  const base = { userId: OWNER, householdId: HH };
  const [item] = await db.insert(plaidItemsTable).values({ ...base, itemId: `pay-item-${randomUUID().slice(0, 6)}`, accessToken: "synthetic", institutionName: "Harbor Credit" }).returning({ id: plaidItemsTable.id });
  acctExternal = `pay-acct-${randomUUID().slice(0, 6)}`;
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({ ...base, itemId: item!.id, accountId: acctExternal, name: "Cedar Hollow Card", mask: "1234", type: "credit", subtype: "credit card", liabilityKind: "credit" })
    .returning({ id: plaidAccountsTable.id });
  const [debt] = await db
    .insert(debtsTable)
    .values({ ...base, name: "Maple Rewards Saved 1234", balance: "500.00", apr: "0.2", minPayment: "25.00", type: "credit_card", status: "active", plaidAccountId: acct!.id })
    .returning({ id: debtsTable.id });
  const tx = (id: string, description: string, debtId: string | null) => ({
    ...base, id, occurredOn: "2026-06-10", description, amount: "-100.00", source: "manual", pending: false, debtId,
    weeklyAllowance: false, monthlyAllowance: false, unplannedAllowance: false, reimbursable: false, isTransfer: false, isTransferUserOverridden: false, isExternalCardPayment: false,
  });
  await db.insert(transactionsTable).values([
    tx(ids.linked, "Payment — Maple Rewards Saved 1234", debt!.id),
    tx(ids.paidOff, "Payment — Maple Rewards Saved 1234 (PAID OFF)", debt!.id),
    tx(ids.loose, "Payment — Old Card", null),
  ]);
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: {} }).onConflictDoNothing();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  for (const t of [debtsTable, plaidAccountsTable, plaidItemsTable, settingsTable]) await db.delete(t).where(eq(t.householdId, HH));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("one name per card", () => {
  it("paymentLabelFor: only a payment text takes the card's name; a PAID OFF tail stays", () => {
    expect(paymentLabelFor("Payment — Old", "Cedar Hollow Card ••1234")).toBe("Payment — Cedar Hollow Card ••1234");
    expect(paymentLabelFor("Payment — Old (PAID OFF)", "Cedar Hollow Card ••1234")).toBe("Payment — Cedar Hollow Card ••1234 (PAID OFF)");
    expect(paymentLabelFor("GROCER", "Cedar Hollow Card ••1234")).toBeNull();
    expect(paymentLabelFor("Payment — Old", null)).toBeNull();
  });

  it("⭐ a linked payment row shows the card's current name, a loose one keeps its text, and the stored text is untouched", async () => {
    const rows = Object.fromEntries((await list()).map((r) => [r.id, r]));
    expect(rows[ids.linked]!.displayName).toBe("Payment — Cedar Hollow Card ••1234");
    expect(rows[ids.paidOff]!.displayName).toBe("Payment — Cedar Hollow Card ••1234 (PAID OFF)");
    expect(rows[ids.loose]!.displayName).toBe("Payment — Old Card");
    const [stored] = await db.select({ d: transactionsTable.description }).from(transactionsTable).where(eq(transactionsTable.id, ids.linked));
    expect(stored!.d).toBe("Payment — Maple Rewards Saved 1234");
  });

  it("⭐ rename the card: every list that names the payment shows the new name (transactions list and annotated rows)", async () => {
    await db.update(settingsTable).set({ preferences: { amexCardNames: { [acctExternal]: "Maple Rewards" } } }).where(eq(settingsTable.userId, OWNER));
    // The card's name prefs are keyed by the account's id as the pages key them; read what the list now says.
    const after = Object.fromEntries((await list()).map((r) => [r.id, r]));
    const annotated = await loadAnnotatedRows(HH, [ids.linked, ids.loose]);
    expect(String(annotated.get(ids.linked)!.displayName)).toBe(after[ids.linked]!.displayName);
    expect(String(annotated.get(ids.loose)!.displayName)).toBe("Payment — Old Card");
    expect(after[ids.linked]!.displayName).toBe("Payment — Maple Rewards ••1234");
    expect(after[ids.paidOff]!.displayName).toBe("Payment — Maple Rewards ••1234 (PAID OFF)");
  });

  it("⭐ the click-in rows path names a linked payment by the card's current name; a loose payment keeps its text", async () => {
    const item = (txId: string, description: string) => ({ txId, date: "2026-06-10", description, plaidAccountId: null, categoryId: null, pending: false, cents: 10000 });
    const r = await answerOf(HH, [item(ids.linked, "Payment — Maple Rewards Saved 1234"), item(ids.paidOff, "Payment — Maple Rewards Saved 1234 (PAID OFF)"), item(ids.loose, "Payment — Old Card")]);
    const name = Object.fromEntries(r.rows.map((x) => [x.id, x.name]));
    expect(name[ids.linked]).toBe("Payment — Maple Rewards ••1234");
    expect(name[ids.paidOff]).toBe("Payment — Maple Rewards ••1234 (PAID OFF)");
    expect(name[ids.loose]).toBe("Payment — Old Card");
  });

  it("⭐ a list with no linked payment row reads nothing extra (the namer returns before any query)", async () => {
    const spy = vi.spyOn(db, "select");
    const plain = await loadPaymentRowNamer(HH, OWNER, [{ description: "CORNER GROCER", debtId: null }, { description: "Payment — Old Card", debtId: null }, { description: "Gym", debtId: ids.linked }]);
    expect(spy).not.toHaveBeenCalled();
    expect(plain({ description: "Payment — Old Card", debtId: ids.linked })).toBeNull();
    await loadPaymentRowNamer(HH, OWNER, [{ description: "Payment — Old Card", debtId: ids.linked }]);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
