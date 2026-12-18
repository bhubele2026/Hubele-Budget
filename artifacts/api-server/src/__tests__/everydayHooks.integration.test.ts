// ⭐ (PR-B2, owner decision 7) THE EVERYDAY HOOKS ON THE FORECAST.
//
// The "Weekly Spend" bill is a DATE: each occurrence is the Amex payoff for its
// week — the week's charges on the weekly-cadence cards plus what is left of
// the allowance while the week is open — and the bill's stored $300 is
// ignored. Wed 2026-10-07 12:00 CT; balance 2,000.00 read Sun 10/4 08:00;
// buffer 0; Weekly Spend stored at $300 on Saturdays, filed under the
// "Groceries" category. Last week (9/27–10/3) Amex Platinum $120; this week
// $40 so far, all filed under Groceries.
//
// ⭐ (Stage 9) No tag, no allowance plan, no cap, no category read: the open
// week holds back max(0, stored $300 − own), `own` being the in-full cards'
// purchases (minus refunds) in the week; the Saturday amount is own + that.
//
// Hand-worked base (T1): last week closed unpaid → −120 on the next business
// day (Thu 10/8); this week 40 owed + (300 − 40 spent in Groceries) = 300 on
// Sat 10/10; each later week 0 + 300. Daily: 10/7 2,000 · 10/8 1,880 ·
// 10/10 1,580 · 10/17 1,280.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  allowancePlansTable,
  budgetCategoriesTable,
  forecastSettingsTable,
  forecastResolutionsTable,
  householdsTable,
  plaidAccountsTable,
  plaidItemsTable,
  recurringItemsTable,
  settingsTable,
  transactionsTable,
} from "@workspace/db";
import { computeCashSignal, type CashSignal } from "../lib/cashSignal";
import { keepServerOwnedPreferences, SERVER_OWNED_PREFERENCE_KEYS } from "../routes/settings";
import { createTestHousehold } from "./_helpers/testHousehold";
import { createdAtStartOfHouseholdDay } from "./_helpers/ledgerCreatedAt";

const TEST_USER = `everyday-hooks-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let HH: string;
const NOW = new Date("2026-10-07T17:00:00Z"); // Wed 12:00 CT
const CHASE = `hooks-chase-${randomUUID().slice(0, 6)}`;
const PLAT = `hooks-plat-${randomUUID().slice(0, 6)}`;
let weeklySpendId = "";
let GROC = "";

async function cleanup(user = TEST_USER): Promise<void> {
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.userId, user));
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, user));
  await db.delete(recurringItemsTable).where(eq(recurringItemsTable.userId, user));
  await db.delete(budgetCategoriesTable).where(eq(budgetCategoriesTable.userId, user));
  await db.delete(forecastSettingsTable).where(eq(forecastSettingsTable.userId, user));
  await db.delete(plaidAccountsTable).where(eq(plaidAccountsTable.userId, user));
  await db.delete(plaidItemsTable).where(eq(plaidItemsTable.userId, user));
  await db.delete(settingsTable).where(eq(settingsTable.userId, user));
}

beforeAll(async () => {
  HH = (await createTestHousehold(TEST_USER)).householdId;
});
afterAll(async () => {
  await cleanup();
  if (HH) await db.delete(allowancePlansTable).where(eq(allowancePlansTable.householdId, HH));
});
afterEach(() => {
  vi.useRealTimers();
});

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  await cleanup();
  await db.delete(allowancePlansTable).where(eq(allowancePlansTable.householdId, HH));
  const [chaseItem] = await db
    .insert(plaidItemsTable)
    .values({ userId: TEST_USER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "t", institutionSlug: "chase" })
    .returning();
  const [amexItem] = await db
    .insert(plaidItemsTable)
    .values({ userId: TEST_USER, householdId: HH, itemId: `item-${randomUUID()}`, accessToken: "t", institutionSlug: "amex" })
    .returning();
  const [chase] = await db
    .insert(plaidAccountsTable)
    .values({ userId: TEST_USER, householdId: HH, itemId: chaseItem!.id, accountId: CHASE, name: "Chase Checking", mask: "5526", type: "depository", subtype: "checking" })
    .returning();
  await db
    .insert(plaidAccountsTable)
    .values({ userId: TEST_USER, householdId: HH, itemId: amexItem!.id, accountId: PLAT, name: "Amex Platinum", mask: "1001", type: "credit", subtype: "credit card" });
  await db.insert(forecastSettingsTable).values({
    userId: TEST_USER,
    householdId: HH,
    daysAhead: 30,
    startingBalance: "0",
    cashBuffer: "0",
    bankSnapshotBalance: "2000",
    bankSnapshotAt: new Date("2026-10-04T13:00:00Z"),
    bankSnapshotSource: "plaid",
    bankSnapshotAccountId: chase!.id,
  });
  const [groc] = await db
    .insert(budgetCategoriesTable)
    .values({ userId: TEST_USER, householdId: HH, name: "Groceries", kind: "expense", sourceKind: "manual" })
    .returning();
  GROC = groc!.id;
  const [ws] = await db
    .insert(recurringItemsTable)
    .values({ userId: TEST_USER, householdId: HH, name: "Weekly Spend", kind: "bill", amount: "300", frequency: "weekly", anchorDate: "2026-10-10", active: "true", categoryId: GROC })
    .returning();
  weeklySpendId = ws!.id;
  await setHooks({ weekly: { recurringItemId: weeklySpendId }, monthly: null });
  await txn({ on: "2026-09-29", amount: "-120.00", desc: "TARGET", account: PLAT, source: "plaid:amex", cat: true });
  await txn({ on: "2026-10-05", amount: "-40.00", desc: "HEB GROCERY", account: PLAT, source: "plaid:amex", cat: true });
});

async function setHooks(hooks: unknown, extra: Record<string, unknown> = {}): Promise<void> {
  await db
    .insert(settingsTable)
    .values({ userId: TEST_USER, householdId: HH, preferences: hooks === undefined ? {} : { everydayHooks: hooks }, ...extra })
    .onConflictDoUpdate({ target: settingsTable.userId, set: { preferences: hooks === undefined ? {} : { everydayHooks: hooks }, ...extra } });
}

async function txn(t: {
  on: string;
  amount: string;
  desc: string;
  account: string;
  source: string;
  weekly?: boolean;
  unplanned?: boolean;
  reimbursable?: boolean;
  forecastFlag?: boolean;
  /** Filed under the hook's category (Groceries). */
  cat?: boolean;
}): Promise<string> {
  const [r] = await db
    .insert(transactionsTable)
    .values({
      userId: TEST_USER,
      householdId: HH,
      occurredOn: t.on,
      description: t.desc,
      amount: t.amount,
      plaidAccountId: t.account,
      source: t.source,
      weeklyAllowance: t.weekly ?? false,
      unplannedAllowance: t.unplanned ?? false,
      reimbursable: t.reimbursable ?? false,
      categoryId: t.cat ? GROC : null,
      forecastFlag: t.forecastFlag ?? t.account === CHASE,
      createdAt: createdAtStartOfHouseholdDay(t.on),
    })
    .returning({ id: transactionsTable.id });
  return r!.id;
}

const signal = () => computeCashSignal(HH, TEST_USER, { horizonDays: 30 });
const hookEvents = (sig: CashSignal) =>
  (sig.events ?? []).filter((e) => e.itemId === weeklySpendId).map((e) => [e.date, e.amount, e.originalDate, e.assumption]);
const balanceOn = (sig: CashSignal, date: string) => sig.daily?.find((d) => d.date === date)?.balance;

describe("(PR-B2, decision 7) a hook occurrence is its card payoff", () => {
  it("T1 the stored $300 holds back what the category has not spent: last week's $120 lands Thu 10/8; this week 40 + (300 − 40) = 300 on Sat 10/10; later weeks 300", async () => {
    const sig = await signal();
    expect(sig.bankToday).toBe("2000.00");
    expect(hookEvents(sig)).toEqual([
      ["2026-10-08", "-120.00", "2026-10-03", "overdue_assumed_unpaid"],
      ["2026-10-10", "-300.00", "2026-10-10", null],
      ["2026-10-17", "-300.00", "2026-10-17", null],
      ["2026-10-24", "-300.00", "2026-10-24", null],
      ["2026-10-31", "-300.00", "2026-10-31", null],
    ]);
    // 2,000 − 120 (10/8) = 1,880; − 300 (10/10) = 1,580; − 300 (10/17) = 1,280.
    expect([balanceOn(sig, "2026-10-07"), balanceOn(sig, "2026-10-08"), balanceOn(sig, "2026-10-10"), balanceOn(sig, "2026-10-17")]).toEqual([
      "2000.00",
      "1880.00",
      "1580.00",
      "1280.00",
    ]);
    // (Stage 9) The stored amount is the reserve's size now (no plan): not "ignored".
    // Pre-Stage-9 this was a banner (hookAmountIgnored) listing the $300; it is asserted as it stands.
    expect(sig.hookAmountIgnored).toBeUndefined();
    // (S2) Each occurrence's reserve and what it was sized from: the stored amount.
    // (F1) Sized from the first of last month (an unpaid week stays owed past
    // the 14-day drag floor), so 9/5 – 9/19 are listed too (nothing charged).
    expect(sig.hookReserves?.map((r) => [r.occurrenceDate, r.amount, r.basis])).toEqual([
      ["2026-09-05", "0.00", "stored_amount"],
      ["2026-09-12", "0.00", "stored_amount"],
      ["2026-09-19", "0.00", "stored_amount"],
      ["2026-09-26", "0.00", "stored_amount"],
      ["2026-10-03", "120.00", "stored_amount"],
      ["2026-10-10", "300.00", "stored_amount"],
      ["2026-10-17", "300.00", "stored_amount"],
      ["2026-10-24", "300.00", "stored_amount"],
      ["2026-10-31", "300.00", "stored_amount"],
    ]);
    // A hook never enters the bill matcher.
    expect((sig.matches ?? []).filter((m) => m.planItemId === weeklySpendId)).toEqual([]);
  });

  it("T2 a Chase debit filed under the hook's category does NOT shrink this week's payoff: category spend is not read, 300 stays", async () => {
    await txn({ on: "2026-10-06", amount: "-30.00", desc: "SHELL OIL", account: CHASE, source: "plaid:chase", cat: true });
    const sig = await signal();
    expect(sig.bankToday).toBe("1970.00");
    // Groceries spent (70) is not read: own = 40 (card) → left 300 − 40 = 260; 40 + 260 = 300.
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
    expect(sig.hookReserves?.find((r) => r.occurrenceDate === "2026-10-10")).toMatchObject({ amount: "300.00", allowanceLeft: "260.00", incurred: "40.00" });
    // Cash is 30 lower (the debit is real), the hook is not: 1,970 − 120 (10/8) − 300 = 1,550.
    expect(balanceOn(sig, "2026-10-10")).toBe("1550.00");
  });

  it("T3 a card charge filed under the category moves money from left to owed: the payoff stays 300", async () => {
    await txn({ on: "2026-10-06", amount: "-25.00", desc: "QT FUEL", account: PLAT, source: "plaid:amex", cat: true });
    const sig = await signal();
    // own = 40 + 25 = 65 → left 300 − 65 = 235; 65 + 235 = 300.
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
  });

  it("T4 a card charge in ANOTHER category (the unplanned flag is ignored) is part of own: it moves from left to owed, the payoff stays 300", async () => {
    await txn({ on: "2026-10-06", amount: "-25.00", desc: "HOME DEPOT", account: PLAT, source: "plaid:amex", unplanned: true });
    const sig = await signal();
    // own = 40 + 25 = 65 → left 300 − 65 = 235; 65 + 235 = 300 (category is irrelevant).
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
  });

  it("T5 (Stage 9) the reimbursable flag no longer takes a charge out of the reserve: filed under the category it counts, payoff 300", async () => {
    await txn({ on: "2026-10-06", amount: "-25.00", desc: "URGENT CARE", account: PLAT, source: "plaid:amex", weekly: true, reimbursable: true, cat: true });
    const sig = await signal();
    // own = 65 → left 235; 65 + 235 = 300 (the flags change nothing).
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
  });

  it("T5b an UNFILED card charge is part of own like any other: it moves from left to owed, 300", async () => {
    await txn({ on: "2026-10-06", amount: "-50.00", desc: "WALGREENS", account: PLAT, source: "plaid:amex" });
    const sig = await signal();
    // own = 40 + 50 = 90 → left 300 − 90 = 210; 90 + 210 = 300.
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
  });

  it("T5c in-full card purchases beyond the stored amount are owed in full and nothing is held back: own 440 → 440 + max(0, 300 − 440) = 440", async () => {
    await txn({ on: "2026-10-06", amount: "-400.00", desc: "BEST BUY", account: PLAT, source: "plaid:amex" });
    const sig = await signal();
    // own = 40 + 400 = 440 ≥ 300 → left 0; 440 + 0 = 440.
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-440.00", "2026-10-10", null]);
    expect(sig.hookReserves?.find((r) => r.occurrenceDate === "2026-10-10")).toMatchObject({ amount: "440.00", allowanceLeft: "0.00", incurred: "440.00" });
  });

  it("T6 last week paid by an Amex payment of that amount: off the curve, listed as paid (never silent)", async () => {
    const paid = await txn({ on: "2026-10-06", amount: "-120.00", desc: "AMERICAN EXPRESS ACH PMT", account: CHASE, source: "plaid:chase" });
    const sig = await signal();
    expect(sig.bankToday).toBe("1880.00");
    expect(hookEvents(sig)[0]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
    expect(sig.overdueAssumedPaid?.find((p) => p.planKey === `${weeklySpendId}|2026-10-03`)).toMatchObject({
      txnId: paid,
      planAmount: "-120.00",
      confidence: "card_payment",
      unpaidRemainder: "0.00",
    });
    expect(balanceOn(sig, "2026-10-08")).toBe("1880.00");
  });

  it("T7 (F1) an Amex payment of less than owed pays that much: last week's other $20 stays on the curve, listed paid in part (before F1: the whole $120 stayed on top of the $100 already out of cash — 1,780 on 10/8)", async () => {
    const paid = await txn({ on: "2026-10-06", amount: "-100.00", desc: "AMERICAN EXPRESS ACH PMT", account: CHASE, source: "plaid:chase" });
    const sig = await signal();
    expect(hookEvents(sig)[0]).toEqual(["2026-10-08", "-20.00", "2026-10-03", "overdue_remainder_assumed_unpaid"]);
    expect(sig.overdueAssumedPaid?.find((p) => p.planKey === `${weeklySpendId}|2026-10-03`)).toMatchObject({
      txnId: paid,
      planAmount: "-120.00",
      txnAmount: "-100.00",
      unpaidRemainder: "-20.00",
    });
    expect(balanceOn(sig, "2026-10-08")).toBe("1880.00");
  });

  it("T7b (round 2) an Amex payment covering MORE than owed (the statement in full) pays last week: off the curve, listed — (F5 round 2) and its other $30 pays this week's 10/5 purchase made before it: Saturday holds 10 still owed + 260 left (300 − 40 spent) = 270 (before: the $30 counted twice)", async () => {
    const paid = await txn({ on: "2026-10-06", amount: "-150.00", desc: "AMERICAN EXPRESS ACH PMT", account: CHASE, source: "plaid:chase" });
    const sig = await signal();
    expect(sig.bankToday).toBe("1850.00");
    // own 40 → left 300 − 40 = 260; owed 40 − 30 paid = 10; 10 + 260 = 270.
    expect(hookEvents(sig)[0]).toEqual(["2026-10-10", "-270.00", "2026-10-10", null]);
    expect(sig.overdueAssumedPaid?.find((p) => p.planKey === `${weeklySpendId}|2026-10-03`)).toMatchObject({
      txnId: paid,
      planAmount: "-120.00",
      txnAmount: "-150.00",
      confidence: "card_payment",
    });
  });

  it("T8 (F5 round 2) confirming last week in Review with a $100 row pays $100 of its $120 of purchases: the other $20 stays owed and drags on Thu 10/8 (before F5: the answer erased the whole week)", async () => {
    const paid = await txn({ on: "2026-10-06", amount: "-100.00", desc: "AMEX EPAYMENT", account: CHASE, source: "plaid:chase" });
    await db.insert(forecastResolutionsTable).values({
      userId: TEST_USER,
      householdId: HH,
      recurringItemId: weeklySpendId,
      occurrenceDate: "2026-10-03",
      status: "matched",
      matchedTxnId: paid,
    });
    const sig = await signal();
    expect(hookEvents(sig).slice(0, 2)).toEqual([
      ["2026-10-08", "-20.00", "2026-10-03", "overdue_remainder_assumed_unpaid"],
      ["2026-10-10", "-300.00", "2026-10-10", null],
    ]);
  });

  it("T9 (Stage 9) an allowance plan, a settings amount ($200) and a per-week override ($0) are NOT READ: the open week keeps the stored $300 (40 charged + 260 left), a closed week owes its card purchases", async () => {
    // Plans and overrides that, before Stage 9, would have capped or zeroed the week.
    await db.insert(allowancePlansTable).values({ householdId: HH, memberUserId: null, period: "weekly", amount: "250.00", effectiveFrom: "2026-05-01", source: "owner" });
    await setHooks(
      { weekly: { recurringItemId: weeklySpendId }, monthly: null },
      { weeklyAllowanceAmount: "200", preferences: { everydayHooks: { weekly: { recurringItemId: weeklySpendId }, monthly: null }, weeklyAllowanceOverrides: { "2026-10-04": "0" } } },
    );
    const sig = await signal();
    expect(hookEvents(sig).slice(0, 4)).toEqual([
      ["2026-10-08", "-120.00", "2026-10-03", "overdue_assumed_unpaid"],
      ["2026-10-10", "-300.00", "2026-10-10", null],
      ["2026-10-17", "-300.00", "2026-10-17", null],
      ["2026-10-24", "-300.00", "2026-10-24", null],
    ]);
    expect(sig.hookAmountIgnored).toBeUndefined();
    // ...and the reserve says what it is: the stored amount.
    expect(sig.hookReserves?.find((r) => r.occurrenceDate === "2026-10-10")).toEqual({
      hook: "weekly",
      recurringItemId: weeklySpendId,
      planKey: `${weeklySpendId}|2026-10-10`,
      occurrenceDate: "2026-10-10",
      label: "Weekly Spend",
      amount: "300.00",
      basis: "stored_amount",
      // (F1) The split: 40 charged on the card so far + 260 of the stored reserve left.
      storedAmount: "300.00",
      incurred: "40.00",
      paid: "0.00",
      carried: "0.00",
      carriedFrom: [],
      carriedTo: null,
      allowanceLeft: "260.00",
      cards: [{ accountId: PLAT, name: "Amex Platinum", mask: "1001", mode: "in_full", amount: "40.00" }],
    });
  });

  it("T9d (Stage 9) category spend beyond the stored amount changes nothing: the weekly reserve reads no category, so the week stays 300 (40 owed + 260 left)", async () => {
    // Groceries spent 320 (≥ 300) is NOT read; own = 40 → left 300 − 40 = 260.
    await txn({ on: "2026-10-06", amount: "-280.00", desc: "COSTCO", account: CHASE, source: "plaid:chase", cat: true });
    const sig = await signal();
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
    expect(sig.hookReserves?.find((r) => r.occurrenceDate === "2026-10-10")).toMatchObject({ amount: "300.00", allowanceLeft: "260.00", incurred: "40.00" });
    // Later weeks are untouched.
    expect(hookEvents(sig)[2]).toEqual(["2026-10-17", "-300.00", "2026-10-17", null]);
  });

  it("T9e (Stage 9) the weekly/monthly tags on rows change nothing: charges tagged weekly or unplanned are just own: 100 + 200 = 300", async () => {
    await txn({ on: "2026-10-06", amount: "-25.00", desc: "A", account: PLAT, source: "plaid:amex", weekly: true });
    await txn({ on: "2026-10-06", amount: "-35.00", desc: "B", account: PLAT, source: "plaid:amex", unplanned: true });
    const sig = await signal();
    // own = 40 + 25 + 35 = 100 → left 300 − 100 = 200; 100 + 200 = 300.
    expect(hookEvents(sig)[1]).toEqual(["2026-10-10", "-300.00", "2026-10-10", null]);
  });

  it("T10 no hooks: the Weekly Spend bill is a plain bill — $300 on Saturdays, no payoff, no banner (no funding bill = no reserve event)", async () => {
    await setHooks(undefined);
    const sig = await signal();
    expect(hookEvents(sig).slice(0, 2)).toEqual([
      ["2026-10-10", "-300.00", "2026-10-10", null],
      ["2026-10-17", "-300.00", "2026-10-17", null],
    ]);
    expect(sig.hookAmountIgnored).toBeUndefined();
  });

  it("T11 a paused hook item puts nothing on the curve and raises no banner", async () => {
    await db.update(recurringItemsTable).set({ active: "false" }).where(eq(recurringItemsTable.id, weeklySpendId));
    const sig = await signal();
    expect(hookEvents(sig)).toEqual([]);
    expect(sig.hookAmountIgnored).toBeUndefined();
  });
});

describe("(F1) the kill switch — HOOK_OBLIGATIONS=off puts the pre-F1 card-band model back", () => {
  afterEach(() => {
    delete process.env.HOOK_OBLIGATIONS;
  });

  it("T1 off: the pre-F1 curve with no plan to read (Stage 9) — sized from the drag floor, every period the flat stored $300: 9/26 and 10/3 both closed unpaid land Thu 10/8, this week 300", async () => {
    process.env.HOOK_OBLIGATIONS = "off";
    const sig = await signal();
    // Drag floor = today − 14 = 9/23 → occurrences 9/26, 10/3 (closed, unpaid: 300 each, next business day 10/8) and 10/10 (open: the stored 300).
    expect(hookEvents(sig).slice(0, 3)).toEqual([
      ["2026-10-08", "-300.00", "2026-09-26", "overdue_assumed_unpaid"],
      ["2026-10-08", "-300.00", "2026-10-03", "overdue_assumed_unpaid"],
      ["2026-10-10", "-300.00", "2026-10-10", null],
    ]);
    expect(sig.hookReserves?.map((r) => r.occurrenceDate)[0]).toBe("2026-09-26");
  });

  it("T7 off: an Amex payment of less than owed proves nothing, as before F1 (the two closed stored $300 stay: 2,000 − 100 − 600 = 1,300 on 10/8)", async () => {
    await txn({ on: "2026-10-06", amount: "-100.00", desc: "AMERICAN EXPRESS ACH PMT", account: CHASE, source: "plaid:chase" });
    process.env.HOOK_OBLIGATIONS = "off";
    const sig = await signal();
    expect(hookEvents(sig).slice(0, 2)).toEqual([
      ["2026-10-08", "-300.00", "2026-09-26", "overdue_assumed_unpaid"],
      ["2026-10-08", "-300.00", "2026-10-03", "overdue_assumed_unpaid"],
    ]);
    expect(balanceOn(sig, "2026-10-08")).toBe("1300.00");
  });
});

describe("(PR-B2) everydayHooks is server-owned", () => {
  it("a settings PUT can neither write nor clear it", () => {
    expect(SERVER_OWNED_PREFERENCE_KEYS).toContain("everydayHooks");
    const stored = { everydayHooks: { weekly: { recurringItemId: "a" }, monthly: null }, theme: "dark" };
    expect(keepServerOwnedPreferences(stored, { everydayHooks: { weekly: { recurringItemId: "b" } }, theme: "light" })).toEqual({
      theme: "light",
      everydayHooks: { weekly: { recurringItemId: "a" }, monthly: null },
    });
    expect(keepServerOwnedPreferences({ theme: "dark" }, { everydayHooks: { weekly: { recurringItemId: "b" } } })).toEqual({});
  });
});

// The backfill is the REAL file, run against this database.
const MIGRATIONS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../lib/db/migrations");
describe("0042_everyday_hooks.sql — the one-time backfill", () => {
  const owners = ["a", "b", "c", "d"].map((k) => `${TEST_USER}-bf-${k}`);
  const ids: Record<string, string> = {};
  const hhOf: Record<string, string> = {};
  afterAll(async () => {
    for (const o of owners) await cleanup(o);
    await db.delete(householdsTable).where(inArray(householdsTable.ownerUserId, owners));
  });

  it("hooks the active items named exactly 'Weekly Spend' / 'Monthly Spend', leaves everyone else alone, and is idempotent", async () => {
    for (const o of owners) hhOf[o] = (await createTestHousehold(o)).householdId;
    const [a, b, c, d] = owners as [string, string, string, string];
    const item = async (owner: string, name: string, active = "true") => {
      const [r] = await db
        .insert(recurringItemsTable)
        .values({ userId: owner, householdId: hhOf[owner]!, name, kind: "bill", amount: "300", frequency: "weekly", anchorDate: "2026-10-10", active })
        .returning();
      return r!.id;
    };
    ids.aw = await item(a, "Weekly Spend");
    ids.am = await item(a, "Monthly Spend");
    await item(b, "weekly spend"); // not the exact name
    await item(b, "Weekly Spend", "false"); // paused
    ids.cw = await item(c, "Weekly Spend");
    ids.dw = await item(d, "Weekly Spend");
    await db.insert(settingsTable).values([
      { userId: a, householdId: hhOf[a]!, preferences: { theme: "dark" } },
      { userId: b, householdId: hhOf[b]!, preferences: null },
      // The owner (or a later package) already chose: never overwritten.
      { userId: c, householdId: hhOf[c]!, preferences: { everydayHooks: { weekly: null, monthly: null } } },
      // Preferences that are not an object read as {}.
      { userId: d, householdId: hhOf[d]!, preferences: [] as unknown as Record<string, unknown> },
    ]);
    const prefsOf = async () =>
      Object.fromEntries(
        (await db.select().from(settingsTable).where(inArray(settingsTable.userId, owners))).map((r) => [r.userId, r.preferences]),
      );

    const sql = readFileSync(join(MIGRATIONS, "0042_everyday_hooks.sql"), "utf8");
    await pool.query(sql);
    const first = await prefsOf();
    expect(first[a]).toEqual({ theme: "dark", everydayHooks: { weekly: { recurringItemId: ids.aw }, monthly: { recurringItemId: ids.am } } });
    expect(first[b]).toBeNull();
    expect(first[c]).toEqual({ everydayHooks: { weekly: null, monthly: null } });
    expect(first[d]).toEqual({ everydayHooks: { weekly: { recurringItemId: ids.dw }, monthly: null } });

    await pool.query(sql);
    expect(await prefsOf()).toEqual(first);
    void and;
  });
});
