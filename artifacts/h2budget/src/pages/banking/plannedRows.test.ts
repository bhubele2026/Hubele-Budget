import { describe, it, expect } from "vitest";
import type { PlanLine } from "@/lib/forecastMatch";
import type { BankLine } from "@/lib/forecastMatch";
import { buildPlannedRows, hookRowClosed, matchBankRowsFor, planOccurrenceKey, STATE_WORD } from "./plannedRows";

/**
 * (Fix 2, item 3) One definition of Late. Invented household, today 2026-12-18. The card ("Planned · December") counts an
 * occurrence late when the server's ledger says so and it is due before today (`plannedMonth.lateItems`); the list marks a
 * row "Late" exactly then, never by its own rule.
 */
const TODAY = "2026-12-18";
const plan = (itemId: string, date: string, over: Partial<PlanLine> = {}): PlanLine =>
  ({ kind: "plan", itemId, date, label: itemId, amount: -100, status: date > TODAY ? "future" : "pending_plan", ...over }) as PlanLine;

const OPEN: PlanLine[] = [
  plan("power", "2026-12-10"), // an ordinary bill, late
  plan("wages", "2026-12-09", { amount: 900 }), // income that has not arrived, late
  plan("gym", "2026-12-11", { status: "partial", plannedAmount: -100, paidAmount: -40, amount: -60 }), // a part payment, late
  plan("spend", "2026-12-05", { hookCurve: { itemAmount: -350, onCurve: false }, amount: 0 }), // a past weekly hook, nothing on the curve
  plan("spend", "2026-12-12", { hookCurve: { itemAmount: -350, onCurve: false }, amount: 0 }),
  plan("spend", "2026-12-19", { hookCurve: { itemAmount: -350, onCurve: true }, amount: -350 }), // this week, on the curve
  plan("water", "2026-12-03", { originalDate: "2026-11-28" }), // moved into December, late
  plan("rent", "2026-11-30"), // from the month before
  plan("loan", "2026-12-18"), // due today
  plan("cable", "2026-12-02"), // in December, past, not on the ledger's plan
  plan("rent", "2027-01-01"), // a later month's row
];
const CARD = {
  late: 4,
  lateItems: [
    { itemId: "power", occurrenceDate: "2026-12-10" },
    { itemId: "wages", occurrenceDate: "2026-12-09" },
    { itemId: "gym", occurrenceDate: "2026-12-11" },
    { itemId: "water", occurrenceDate: "2026-11-28" },
  ],
};
const build = (month = "2026-12") =>
  buildPlannedRows({
    open: OPEN,
    bucket: [],
    resolved: [],
    skipped: [],
    hookPayoffs: null,
    month,
    today: TODAY,
    lateKeys: new Set(CARD.lateItems.map((l) => `${l.itemId}|${l.occurrenceDate}`)),
    hookCadence: new Map([["spend", "weekly" as const]]),
  });

describe("planned rows: Late is the card's count", () => {
  it("the month's rows marked Late are exactly the card's late items, same item and date", () => {
    const rows = build();
    const late = rows.filter((r) => r.state === "late");
    expect(late.length).toBe(CARD.late);
    expect(new Set(late.map((r) => planOccurrenceKey(r.plan!)))).toEqual(new Set(CARD.lateItems.map((l) => `${l.itemId}|${l.occurrenceDate}`)));
    // They all sit in the month's own group, with the word the chip shows.
    expect(late.every((r) => r.group === 0 && STATE_WORD[r.state] === "Late")).toBe(true);
  });

  it("a row due today is not Late, and a past row the card does not count is not Late either", () => {
    const rows = build();
    expect(rows.find((r) => r.plan?.itemId === "loan")!.state).toBe("planned");
    expect(rows.find((r) => r.plan?.itemId === "cable")!.state).toBe("planned");
  });

  it("a moved row is late by its own occurrence key, listed on the day it was moved to", () => {
    const r = build().find((x) => x.plan?.itemId === "water")!;
    expect(r.date).toBe("2026-12-03");
    expect(r.state).toBe("late");
  });
});

describe("planned rows: a month shows its own rows, older open rows go under Earlier", () => {
  it("a row from the month before sits in the Earlier group with the word Earlier, and Earlier is last", () => {
    const rows = build();
    const e = rows.filter((r) => r.group === 2);
    expect(e.map((r) => [r.plan!.itemId, r.state])).toEqual([["rent", "earlier"]]);
    expect(STATE_WORD.earlier).toBe("Earlier");
    expect(rows[rows.length - 1]!.group).toBe(2);
  });

  it("a later month's open rows do not show under an earlier month", () => {
    expect(build().some((r) => r.date.startsWith("2027-01"))).toBe(false);
    // Picking November: December's rows are not November's; the October-and-before rows would be Earlier.
    const nov = build("2026-11");
    expect(nov.map((r) => r.plan!.itemId)).toEqual(["rent"]);
    expect(nov[0]!.group).toBe(0);
  });

  it("the Late count never exceeds the card's, in either month", () => {
    for (const m of ["2026-12", "2026-11"]) expect(build(m).filter((r) => r.state === "late").length).toBeLessThanOrEqual(m === "2026-12" ? CARD.late : 0);
  });
});

describe("planned rows: a past Weekly Spend row with nothing on the forecast closes itself when its week ends", () => {
  it("is gone once its Sunday-to-Saturday week is over; the current week's row stays", () => {
    const hooks = build().filter((r) => r.plan?.itemId === "spend");
    expect(hooks.map((r) => r.date)).toEqual(["2026-12-19"]);
  });

  it("stays inside its own week, through the Saturday, and while the forecast takes something", () => {
    const row = plan("spend", "2026-12-19", { hookCurve: { itemAmount: -350, onCurve: false }, amount: 0 });
    expect(hookRowClosed(row, undefined, "weekly", "2026-12-19")).toBe(false); // Saturday, the week's last day
    expect(hookRowClosed(row, undefined, "weekly", "2026-12-20")).toBe(true);
    const past = plan("spend", "2026-12-05", { hookCurve: { itemAmount: -350, onCurve: true }, amount: -50 });
    expect(hookRowClosed(past, undefined, "weekly", TODAY)).toBe(false);
  });

  it("a monthly hook row never closes, however long ago it was", () => {
    const row = plan("spend", "2026-05-05", { hookCurve: { itemAmount: -350, onCurve: false }, amount: 0 });
    expect(hookRowClosed(row, undefined, "monthly", "2027-06-01")).toBe(false);
  });

  it("an unknown cadence never closes", () => {
    const row = plan("spend", "2026-12-05", { hookCurve: { itemAmount: -350, onCurve: false }, amount: 0 });
    expect(hookRowClosed(row, undefined, undefined, "2027-06-01")).toBe(false);
  });

  it("a weekly row the server marks carried stays listed", () => {
    const row = plan("spend", "2026-12-05", { hookCurve: { itemAmount: -350, onCurve: false }, amount: 0 });
    const carried = { carriedTo: "2026-12-12", cadence: "weekly" } as never;
    expect(hookRowClosed(row, carried, "weekly", TODAY)).toBe(false);
    expect(hookRowClosed(row, undefined, "weekly", TODAY)).toBe(true);
  });

  it("the cadence on the hook line counts when the item's own is not named", () => {
    const row = plan("spend", "2026-12-05", { hookCurve: { itemAmount: -350, onCurve: false }, amount: 0 });
    expect(hookRowClosed(row, { cadence: "weekly" } as never, undefined, TODAY)).toBe(true);
  });
});

/**
 * (Fix 2, review) "Match" on an open plan row: the picker's order. The likeliest bank row leads: the exact amount, then a row
 * that shares a word with the plan's name, then rows within two weeks, then the rest; inside a group the closest amount.
 */
describe("matchBankRowsFor: the likeliest bank row first", () => {
  const bank = (id: string, date: string, amount: number, description: string): BankLine =>
    ({ kind: "bank", status: "pending_bank", date, amount, txn: { id, description, source: "manual", plaidAccountId: null } }) as unknown as BankLine;
  const internet = plan("internet", "2026-12-08", { label: "Internet", amount: -70 });

  it("puts the row named like the plan ahead of nearer dates, and the exact amount ahead of everything", () => {
    const rows = [
      bank("pizza", "2026-12-17", -34.75, "PIZZA CORNER"),
      bank("grocer", "2026-12-09", -69.1, "GROCER NORTHWIND"),
      bank("isp", "2026-12-09", -81.9, "INTERNET PROVIDER"),
      bank("exact", "2026-11-02", -70, "CORNER SHOP"),
      bank("old", "2026-10-01", -71, "LANTERN STORAGE"),
      bank("refund", "2026-12-09", 70, "INTERNET PROVIDER REFUND"),
    ];
    expect(matchBankRowsFor(rows, internet, new Set()).map((b) => b.txn.id)).toEqual(["exact", "isp", "grocer", "pizza", "old"]);
  });
});
