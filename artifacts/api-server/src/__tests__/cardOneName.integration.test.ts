// ⭐ ONE NAME PER CARD: the click-in rows, the held list, the Card plan's labels and the Watch's on-its-way line all name a
// linked card the way the pages do (its saved short name, else its cleaned product name, then the "••" mask), never the
// bank's raw name. A bank account keeps its bank name. Invented bank, cards, digits and amounts only.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { accountNameWithMask } from "@workspace/avalanche-core";

const OWNER = `card-one-name-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";

import { db, forecastSettingsTable, plaidAccountsTable, plaidItemsTable, settingsTable, transactionsTable, householdsTable } from "@workspace/db";
import { loadAccountNamer } from "../lib/debtNames";
import { answerOf } from "../lib/clickInRows";
import { onItsWayFor } from "../lib/onItsWay";
import { onItsWayFactsOf } from "../monitor/onItsWayFacts";
import { detectOnItsWay } from "../monitor/detectors/onItsWay";
import { loadCardPlanFacts } from "../monitor/cardPlan/load";
import { buildCardPlanReport } from "../monitor/cardPlan/checks";
import { writeRules } from "../monitor/cardPlan/rulesIo";
import type { MonitorFacts } from "../monitor/types";
import { createTestHousehold } from "./_helpers/testHousehold";

const NOW = new Date("2026-12-20T18:00:00Z");
const TODAY = "2026-12-20";
const sfx = randomUUID().slice(0, 6);
const BANK = `bk-${sfx}`;
const NAMED = `named-${sfx}`; // the bank calls it "Sample Card®"; the household calls it "Everyday"
const SUBTYPE = `sub-${sfx}`; // type not "credit", but the subtype says credit card (the web reads it as a card)
const NONAME = `noname-${sfx}`; // a bank account the bank gave no name
const PLAIN = `plain-${sfx}`; // no saved name: the cleaned product name
let n = 0;
const row = async (acct: string, amount: string, on: string, description: string) =>
  (await db.insert(transactionsTable).values({ userId: OWNER, householdId: HH, occurredOn: on, description, amount, source: "plaid:test", plaidAccountId: acct, plaidTransactionId: `pt-${sfx}-${n++}`, pending: false, forecastFlag: true }).returning())[0]!;

let heldA = "";
let heldB = "";

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  HH = (await createTestHousehold(OWNER)).householdId;
  await db.insert(forecastSettingsTable).values({ userId: OWNER, householdId: HH, daysAhead: 90, cashBuffer: "500", bankSnapshotBalance: "3000", bankSnapshotAt: new Date("2026-12-19T15:00:00Z"), bankSnapshotSource: "manual" });
  const [item] = await db.insert(plaidItemsTable).values({ userId: OWNER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "synthetic-no-access", institutionName: "Harbor Cards", institutionSlug: "harbor-cards", lastSyncedAt: new Date("2026-12-20T17:00:00Z") }).returning();
  const [bankItem] = await db.insert(plaidItemsTable).values({ userId: OWNER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "synthetic-no-access", institutionName: "Cedar Hollow Bank", institutionSlug: "cedar-hollow-bank", lastSyncedAt: new Date("2026-12-20T17:00:00Z") }).returning();
  await db.insert(plaidAccountsTable).values([
    { userId: OWNER, householdId: HH, itemId: bankItem!.id, accountId: BANK, name: "Cedar Checking", mask: "9001", type: "depository", subtype: "checking" },
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: NAMED, name: "Sample Card®", mask: "6641", type: "credit", subtype: "credit card" },
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: PLAIN, name: "Harbor Cards SAMPLE CARD®", mask: "3318", type: "credit", subtype: "credit card" },
    { userId: OWNER, householdId: HH, itemId: item!.id, accountId: SUBTYPE, name: "Harbor Cards ODD CARD®", mask: "7720", type: "other", subtype: "credit card" },
    { userId: OWNER, householdId: HH, itemId: bankItem!.id, accountId: NONAME, name: null, mask: "5502", type: "depository", subtype: "savings" },
  ]);
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: { amexCardNames: { [NAMED]: "Everyday" } } });
  // The bank's history begins 2026-12-01; two card payments, no bank debit: both are held.
  await row(BANK, "-12.00", "2026-12-01", "Coffee Shop");
  heldA = (await row(NAMED, "400.00", "2026-12-10", "Online Payment - Thank You")).id;
  heldB = (await row(PLAIN, "250.00", "2026-12-10", "Online Payment - Thank You")).id;
  await row(NAMED, "-9.00", "2026-12-15", "Purchase Interest Charge");
  await row(PLAIN, "-8.00", "2026-12-16", "Purchase Interest Charge");
  await row(BANK, "-30.00", "2026-12-17", "Corner Store");
  await writeRules(HH, { accounts: [{ key: "a", label: "Everyday card", mask: "6641" }, { key: "b", label: "Plain card", mask: "3318" }], rules: [{ ref: "r", kind: "plan_recurring", label: "R", terms: ["x"] }] } as never, true);
});
afterAll(async () => {
  vi.useRealTimers();
  await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, OWNER));
  await db.delete(settingsTable).where(eq(settingsTable.userId, OWNER));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.householdId, HH));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.householdId, HH));
  await db.delete(householdsTable).where(eq(householdsTable.id, HH));
});

const printed = (r: { accountName: string | null; mask: string | null }) => accountNameWithMask(r.accountName ?? "", r.mask);

describe("a card reads the same on every page", () => {
  it("(a) the click-in rows answer: the saved short name, else the cleaned product name; a bank account keeps its bank name", async () => {
    const item = (txId: string, plaidAccountId: string) => ({ txId, date: "2026-12-10", description: "Row", plaidAccountId, categoryId: null, pending: false, cents: 1000 });
    const ans = await answerOf(HH, [item("t1", NAMED), item("t2", PLAIN), item("t3", BANK)]);
    const byId = new Map(ans.rows.map((r) => [r.id, r] as const));
    expect(printed(byId.get("t1")!)).toBe("Everyday ••6641");
    expect(printed(byId.get("t2")!)).toBe("Sample Card ••3318");
    expect(printed(byId.get("t3")!)).toBe("Cedar Checking ••9001");
  });

  it("(b) the held list", async () => {
    const held = await onItsWayFor(HH, OWNER);
    const byId = new Map(held.rows.map((r) => [r.id, r] as const));
    expect(held.rows).toHaveLength(2);
    expect(printed(byId.get(heldA)!)).toBe("Everyday ••6641");
    expect(printed(byId.get(heldB)!)).toBe("Sample Card ••3318");
  });

  it("(c) the Card plan's labels, and none of them carries the middle-dot mask", async () => {
    const facts = (await loadCardPlanFacts(HH, TODAY, { force: true }))!;
    const labels = new Map(facts.rows.filter((r) => r.plaidAccountId).map((r) => [r.plaidAccountId!, r.accountLabel] as const));
    expect(labels.get(NAMED)).toBe("Everyday ••6641");
    expect(labels.get(PLAIN)).toBe("Sample Card ••3318");
    expect(labels.get(BANK)).toBe("Cedar Checking ••9001");
    for (const r of facts.rows) expect(r.accountLabel, r.accountLabel).not.toContain("··");
    const report = buildCardPlanReport(facts);
    const text = [...report.followed, ...report.broken, ...report.comingUp, ...report.cannotSee].map((l) => l.text);
    expect(text.some((t) => t.startsWith("Everyday ••6641: interest of"))).toBe(true);
    expect(text.some((t) => t.startsWith("Sample Card ••3318: interest of"))).toBe(true);
    for (const t of text) expect(t, t).not.toContain("··");
  });

  it("(d) the Watch's on-its-way line", async () => {
    const held = await onItsWayFor(HH, OWNER);
    const found = detectOnItsWay({ onItsWay: onItsWayFactsOf(held, TODAY) } as unknown as MonitorFacts);
    const summaries = (Array.isArray(found) ? found : []).map((f) => (f.payload as { summary: string }).summary);
    expect(summaries).toContain("$400 paid to Everyday ••6641 on Dec 10: no bank debit after 10 days.");
    expect(summaries).toContain("$250 paid to Sample Card ••3318 on Dec 10: no bank debit after 10 days.");
    for (const s of summaries) expect(s).not.toMatch(/Sample Card®|··/);
  });

  it("a card is read as the web reads it (type credit OR a subtype saying credit card); a bank account with no name gives null so the caller's fallbacks run", async () => {
    const namer = await loadAccountNamer(HH);
    expect(namer(SUBTYPE)).toMatchObject({ name: "Odd Card", mask: "7720", isCard: true });
    expect(namer(NAMED)).toMatchObject({ name: "Everyday", isCard: true });
    expect(namer(NONAME)).toMatchObject({ name: null, isCard: false });
    expect(namer(BANK)).toMatchObject({ name: "Cedar Checking", isCard: false });
    expect(namer("nope")).toBeNull();
    // The nameless bank account keeps the old behaviour in the click-in rows (its own mask, the old fallback words).
    const ans = await answerOf(HH, [{ txId: "t9", date: "2026-12-10", description: "Row", plaidAccountId: NONAME, categoryId: null, pending: false, cents: 100 }]);
    expect(ans.rows[0]!.mask).toBe("5502");
  });
});
