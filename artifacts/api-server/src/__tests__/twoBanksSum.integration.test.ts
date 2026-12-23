// Two checking accounts read together: the figures are their sum, a debit is
// subtracted once on whichever account it posts, a move between them is no
// spending, savings stay apart, and unlinking the old account leaves the new one
// alone. One bank reads exactly as before. Invented institutions and amounts.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createServer, type Server } from "node:http";
import express from "express";
import {
  db,
  forecastSettingsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
} from "@workspace/db";
import { computeCashSignal } from "../lib/cashSignal";
import plaidRouter from "../routes/plaid";
import forecastRouter from "../routes/forecast";
import { buildForecastLedger } from "../lib/forecastLedger";
import { resolveLedgerScope } from "../lib/bankLedger";
import { loadBankSet, otherCheckingOnItem, writeAccountReadings } from "../lib/bankSet";
import { onItsWayFor } from "../lib/onItsWay";
import { buildSpendingFacts } from "../lib/spendingFacts";
import { syncOwnAccountTransfers } from "../lib/ownTransfers";
import { createTestHousehold } from "./_helpers/testHousehold";

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: Record<string, unknown>, _res: unknown, next: () => void) => {
    Object.assign(req, { userId: USER, actualUserId: USER, householdId: H, householdOwnerId: USER });
    next();
  },
}));
vi.mock("../lib/plaid", async () => {
  const actual = await vi.importActual<typeof import("../lib/plaid")>("../lib/plaid");
  return {
    ...actual,
    plaid: () => ({
      itemRemove: async () => ({ data: {} }),
      accountsBalanceGet: async (req: { options?: { account_ids?: string[] } }) => ({
        data: { accounts: (req.options?.account_ids ?? []).map((id) => ({ account_id: id, balances: { available: 4000, current: 4000 } })) },
      }),
    }),
  };
});

const USER = `twobanks-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`;
let H: string;
const EXT = { a: `ext-a-${randomUUID().slice(0, 6)}`, b: `ext-b-${randomUUID().slice(0, 6)}`, s: `ext-s-${randomUUID().slice(0, 6)}` };
const NOW = new Date("2026-05-14T18:00:00Z");
const READ_AT = new Date("2026-05-12T12:00:00Z");
const YESTERDAY = "2026-05-13";

let rowA = "";
let rowB = "";
let rowS = "";

async function clean() {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, USER));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.userId, USER));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, USER));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
}

async function mkAccount(bank: string, ext: string, name: string, mask: string, subtype: string, created: string, fresh: boolean) {
  const [item] = await db
    .insert(plaidItemsTable)
    .values({ userId: USER, householdId: H, itemId: `item-${randomUUID().slice(0, 8)}`, accessToken: `access-sandbox-${randomUUID()}`, institutionName: bank, institutionSlug: bank.toLowerCase().replace(/\s+/g, "-") })
    .returning();
  const [acct] = await db
    .insert(plaidAccountsTable)
    .values({ userId: USER, householdId: H, itemId: item!.id, accountId: ext, name, mask, type: "depository", subtype, createdAt: new Date(created), beforeOwnTransfers: !fresh })
    .returning();
  return acct!.id;
}

async function seed(opts: { secondBank: boolean }) {
  await clean();
  rowA = await mkAccount("Bank A", EXT.a, "Old Checking", "1111", "checking", "2026-01-01T12:00:00Z", false);
  if (opts.secondBank) {
    rowB = await mkAccount("Bank B", EXT.b, "New Checking", "2222", "checking", "2026-05-01T12:00:00Z", true);
    rowS = await mkAccount("Bank B", EXT.s, "New Savings", "3333", "savings", "2026-05-01T12:00:00Z", true);
  }
  const reading = (balance: string) => ({ balance, at: READ_AT.toISOString(), source: "plaid" as const, name: null, mask: null });
  await db.insert(forecastSettingsTable).values({
    userId: USER,
    householdId: H,
    bankSnapshotAccountId: rowA,
    bankSnapshotBalance: "1000.00",
    bankSnapshotAt: READ_AT,
    bankSnapshotSource: "plaid",
    bankSnapshotMask: "1111",
    accountSnapshots: opts.secondBank ? { [rowB]: reading("4000.00"), [rowS]: reading("900.00") } : {},
  });
}

async function debit(ext: string, amount: string, description: string, on = YESTERDAY) {
  const [r] = await db
    .insert(transactionsTable)
    .values({ userId: USER, householdId: H, occurredOn: on, description, amount, source: "plaid:bank", plaidAccountId: ext, plaidTransactionId: `pt-${randomUUID()}`, forecastFlag: true, createdAt: new Date(`${on}T15:00:00Z`) })
    .returning();
  return r!;
}

async function bill(name: string, amount: string) {
  await db.insert(recurringItemsTable).values({ userId: USER, householdId: H, name, kind: "expense", amount, frequency: "monthly", dayOfMonth: 13, anchorDate: "2026-01-13", active: "true" });
}

const signal = () => computeCashSignal(H, USER, { horizonDays: 30 });

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(plaidRouter);
app.use(forecastRouter);
let server: Server;
let baseUrl = "";

beforeAll(async () => {
  H = (await createTestHousehold(USER)).householdId;
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  server.close();
  await clean();
  await db.delete(settingsTable).where(eq(settingsTable.userId, USER));
});
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  process.env.H2_SECOND_BANK = "on";
});

describe("two checking accounts", () => {
  it("sums both, subtracts each account's debit once, and keeps savings out", async () => {
    await seed({ secondBank: true });
    await debit(EXT.a, "-30.00", "Coffee Shop");
    await debit(EXT.b, "-75.00", "Neighborhood Grocer");
    await debit(EXT.s, "-10.00", "Savings fee");
    const s = await signal();
    expect(s.bankToday).toBe("4895.00");
    expect(s.opening?.reading?.balance).toBe("5000.00");
    const set = await loadBankSet(H, USER);
    expect(set.externalIds).toEqual([EXT.a, EXT.b]);
    expect(set.savings.map((a) => a.externalId)).toEqual([EXT.s]);
    const scope = await resolveLedgerScope(H, USER, undefined);
    expect(scope.plaidAccountIds.sort()).toEqual([EXT.a, EXT.b].sort());
    expect(scope.anchor.todayBalance).toBe("4895.00");
  });

  it("a bill paid from either account is paid once and never expected on the other", async () => {
    await seed({ secondBank: true });
    await bill("Power Utility", "120.00");
    await bill("Water District", "60.00");
    await debit(EXT.a, "-120.00", "Power Utility");
    await debit(EXT.b, "-60.00", "Water District");
    const s = await signal();
    expect(s.bankToday).toBe("4820.00");
    // Tomorrow's balance carries neither bill again (the next one is a month out).
    expect(s.daily?.[1]?.balance).toBe("4820.00");
    expect(s.lowestProjected).toBe("4640.00"); // next month's two bills, once each
    const ledger = await buildForecastLedger(H, USER, { horizonDays: 7 });
    const paid = ledger.planOccurrences.filter((o) => o.dueDate === YESTERDAY).map((o) => [o.fate, !!o.txnId]);
    expect(paid).toEqual([
      ["paid_on_evidence", true],
      ["paid_on_evidence", true],
    ]);
  });

  it("a move between the two accounts nets to zero and is no spending or income", async () => {
    await seed({ secondBank: true });
    const before = await buildSpendingFacts(H, "2026-05-01", "2026-05-31");
    await debit(EXT.a, "-500.00", "Online transfer to ending 2222");
    await debit(EXT.b, "500.00", "Online transfer from ending 1111");
    expect((await syncOwnAccountTransfers(H, { today: "2026-05-14" })).paired).toBe(2);
    expect((await signal()).bankToday).toBe("5000.00");
    const after = await buildSpendingFacts(H, "2026-05-01", "2026-05-31");
    expect(after.householdSpend).toEqual(before.householdSpend);
    expect(after.realIncome).toEqual(before.realIncome);
  });

  it("unlinking the old account leaves the new one's own figures", async () => {
    await seed({ secondBank: true });
    await debit(EXT.a, "-30.00", "Coffee Shop");
    await debit(EXT.b, "-75.00", "Neighborhood Grocer");
    await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.id, rowA));
    const s = await signal();
    expect(s.bankToday).toBe("3925.00");
    expect(s.account.externalId).toBe(EXT.b);
  });

  it("a card payment debited from either account releases its hold", async () => {
    process.env.ON_ITS_WAY_START = "2026-05-01";
    try {
      for (const bank of [EXT.a, EXT.b]) {
        await seed({ secondBank: true });
        const card = `ext-c-${randomUUID().slice(0, 6)}`;
        const [item] = await db.select().from(plaidItemsTable).where(eq(plaidItemsTable.userId, USER));
        await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: item!.id, accountId: card, name: "Blue Card", mask: "4444", type: "credit", subtype: "credit card" });
        await debit(EXT.a, "-5.00", "Coffee Shop", "2026-05-02"); // history on the main bank
        await debit(card, "250.00", "Payment received, thank you");
        expect((await onItsWayFor(H, USER)).cents).toBe(25000);
        await debit(bank, "-250.00", "Blue Card payment");
        expect((await onItsWayFor(H, USER)).cents).toBe(0);
      }
    } finally {
      delete process.env.ON_ITS_WAY_START;
    }
  });

  it("a sync keeps the second account's own reading fresh without touching the others", async () => {
    await seed({ secondBank: true });
    const [acct] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.id, rowB));
    expect(await otherCheckingOnItem(H, acct!.itemId, rowA)).toEqual([{ rowId: rowB, externalId: EXT.b }]);
    await writeAccountReadings(USER, [{ rowId: rowB, balance: 4100, at: NOW, name: null, mask: null }]);
    const [settings] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
    expect(settings!.accountSnapshots?.[rowB]?.balance).toBe("4100.00");
    expect(settings!.accountSnapshots?.[rowS]?.balance).toBe("900.00");
    expect(settings!.bankSnapshotBalance).toBe("1000.00");
    expect((await signal()).bankToday).toBe("5100.00");
  });

  it("unlinking the old bank through the route keeps what it paid paid, and hands the main bank over", async () => {
    process.env.ON_ITS_WAY_START = "2026-05-01";
    try {
      await seed({ secondBank: true });
      const [itemB] = await db
        .select({ id: plaidAccountsTable.itemId })
        .from(plaidAccountsTable)
        .where(eq(plaidAccountsTable.id, rowB));
      const card = `ext-c-${randomUUID().slice(0, 6)}`;
      await db.insert(plaidAccountsTable).values({ userId: USER, householdId: H, itemId: itemB!.id, accountId: card, name: "Blue Card", mask: "4444", type: "credit", subtype: "credit card" });
      await bill("Power Utility", "120.00");
      await debit(EXT.a, "-120.00", "Power Utility");
      await debit(EXT.a, "-5.00", "Coffee Shop", "2026-05-02");
      await debit(card, "250.00", "Payment received, thank you");
      await debit(EXT.a, "-250.00", "Blue Card payment");
      const [acct] = await db.select().from(plaidAccountsTable).where(eq(plaidAccountsTable.id, rowA));
      const res = await fetch(`${baseUrl}/plaid/items/${acct!.itemId}`, { method: "DELETE" });
      expect(res.status).toBe(204);
      const s = await signal();
      expect(s.bankToday).toBe("4000.00");
      expect(s.daily?.[1]?.balance).toBe("4000.00");
      expect((await onItsWayFor(H, USER)).cents).toBe(0);
      const [settings] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
      expect(settings!.bankSnapshotAccountId).toBe(rowB);
      expect(settings!.retiredCheckingIds).toEqual([EXT.a]);
    } finally {
      delete process.env.ON_ITS_WAY_START;
    }
  });

  it("switching the main bank keeps the account being left in the sum", async () => {
    await seed({ secondBank: true });
    const res = await fetch(`${baseUrl}/forecast/bank-snapshot`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plaidAccountId: rowB }),
    });
    expect(res.status).toBe(200);
    const [settings] = await db.select().from(forecastSettingsTable).where(eq(forecastSettingsTable.userId, USER));
    expect(settings!.bankSnapshotAccountId).toBe(rowB);
    expect(settings!.accountSnapshots?.[rowA]?.balance).toBe("1000.00");
  });

  it("with the switch off the main bank is read alone", async () => {
    await seed({ secondBank: true });
    await debit(EXT.a, "-30.00", "Coffee Shop");
    await debit(EXT.b, "-75.00", "Neighborhood Grocer");
    process.env.H2_SECOND_BANK = "off";
    expect((await signal()).bankToday).toBe("970.00");
  });
});

describe("one bank", () => {
  it("reads the same with the switch on and off", async () => {
    await seed({ secondBank: false });
    await bill("Power Utility", "120.00");
    await debit(EXT.a, "-120.00", "Power Utility");
    await debit(EXT.a, "-30.00", "Coffee Shop");
    const on = JSON.stringify(await signal());
    process.env.H2_SECOND_BANK = "off";
    // A write moves the data revision, so nothing kept from the first read is served.
    await db.update(forecastSettingsTable).set({ updatedAt: new Date() }).where(eq(forecastSettingsTable.userId, USER));
    expect(JSON.stringify(await signal())).toBe(on);
    expect(JSON.parse(on).bankToday).toBe("850.00");
  });
});
