import { describe, it, expect } from "vitest";
import type { Debt } from "@workspace/api-client-react";
import { remainingDebtTotal } from "@/lib/debtBalance";
import { envelopesFromLines, summarizeEnvelopes } from "@/lib/envelopeOver";
import { debtToSim } from "@/lib/debtBalance";
import { forecastItems, balancePieces, inOutPieces } from "@/pages/forecast/forecastPieces";
import { piecesCents, toCents, fromCents } from "@/components/details/piecesSource";
import { checkingPieces } from "./checking";
import { debtBalancePieces, monthlyPayPieces, payoffOrderPieces, weekTargetPieces } from "./debt";
import { cardsOwedPieces, overLineBreakdown } from "./spending";
import { recordSpentPieces } from "./watch";

// Invented names and figures only. Each test proves: the pieces add up to the figure the owning function gives, to the cent.

const debt = (o: Partial<Debt> & { id: string; name: string; balance: string }): Debt =>
  ({ apr: "0.2", minPayment: "25", status: "active", type: "credit_card", pendingPaymentTotal: "0", ...o }) as unknown as Debt;
const DEBTS = [
  debt({ id: "d1", name: "Cedar Card", balance: "1204.55" }),
  debt({ id: "d2", name: "Oak Loan", balance: "5000.10", apr: "0.07" }),
  debt({ id: "d3", name: "Maple Card", balance: "310.00", pendingPaymentTotal: "110.25" }), // a pending payment nets off
  debt({ id: "d4", name: "Paid Card", balance: "0.00", status: "paid" }), // a paid-off debt
  debt({ id: "d5", name: "Old Loan", balance: "900.00", status: "archived" }),
];
const nameOf = (d: Debt) => d.name;
const total = (p: ReadonlyArray<{ value: string }>) => piecesCents(p as never);

describe("debt pieces", () => {
  it("each debt's balance adds up to remainingDebtTotal, a paid-off one is not a line", () => {
    const p = debtBalancePieces(DEBTS, nameOf);
    expect(total(p)).toBe(toCents(remainingDebtTotal(DEBTS)));
    expect(p.map((x) => x.key)).not.toContain("d4");
    expect(p.find((x) => x.key === "d3")!.value).toBe("199.75");
  });
  it("empty case: nothing left is no pieces and a zero total", () => {
    expect(debtBalancePieces([], nameOf)).toEqual([]);
    expect(debtBalancePieces([DEBTS[3]!], nameOf)).toEqual([]);
  });
  it("the payoff order lists the same debts and the same total", () => {
    const p = payoffOrderPieces(DEBTS, (id) => (id === "d2" ? null : "2028-03-15"), nameOf);
    // d1 and d3 go the same day at the same rate, so the name decides (Cedar, Maple); d2 never goes, last.
    expect(p.map((x) => x.key)).toEqual(["d1", "d3", "d2"]);
    expect(total(p)).toBe(toCents(remainingDebtTotal(DEBTS)));
    expect(p[0]!.sub).toBe("Gone Mar 2028");
    expect(p[1]!.sub).toBe("Gone Mar 2028");
    expect(p[2]!.sub).toBe("No payoff date");
  });
  it("a week's targets add up to the figure; a cent the plan did not place is one line", () => {
    const targets = [
      { debtId: "d1", name: "Cedar Card", amount: 60.4, paidOff: false },
      { debtId: "d3", name: "Maple Card", amount: 19.6, paidOff: true },
    ];
    expect(total(weekTargetPieces(targets, 80, (s) => s))).toBe(8000);
    const off = weekTargetPieces(targets, 80.01, (s) => s);
    expect(total(off)).toBe(8001);
    expect(off.at(-1)!.label).toBe("Not placed");
    expect(weekTargetPieces([], 0, (s) => s)).toEqual([]);
  });
  it("this month: minimums and extra add up to the page's own formula, one target and several", () => {
    const one = [{ id: "d1", name: "Cedar Card", minPayment: 25, extraForTarget: 0 }];
    expect(total(monthlyPayPieces(one, 150, (s) => s))).toBe(toCents(25 + 150));
    const many = [
      { id: "d1", name: "Cedar Card", minPayment: 25, extraForTarget: 90.5 },
      { id: "d3", name: "Maple Card", minPayment: 35, extraForTarget: 59.5 },
    ];
    expect(total(monthlyPayPieces(many, 150, (s) => s))).toBe(toCents(many.reduce((s, t) => s + t.minPayment + t.extraForTarget, 0)));
  });
});

describe("checking pieces", () => {
  const bank = (balance: string, snapshot: string | null, since: string | null) =>
    ({
      source: "plaid",
      asOfDate: "2030-01-09",
      balance,
      snapshot: snapshot ? { balance: snapshot, at: "2030-01-09T15:00:00Z", source: "plaid" } : null,
      sinceSnapshot: since ? { net: since, count: 2, through: "2030-01-10" } : null,
      account: null,
    }) as never;
  it("the reading, what rolled since, and what savings holds add up to the figure shown", () => {
    const r = checkingPieces({ bank: bank("2400.00", "2500.00", "-100.00"), savings: { name: "Roof", held: "300.00", spendable: "2100.00" } as never });
    expect(r.figure).toBe("2100.00");
    expect(total(r.pieces)).toBe(210000);
    expect(r.pieces.map((p) => p.key)).toEqual(["reading", "since", "held"]);
  });
  it("parts that do not add up fall back to one piece; no balance is no pieces", () => {
    const r = checkingPieces({ bank: bank("2400.00", "2500.00", "-50.00"), savings: null });
    expect(r.pieces).toHaveLength(1);
    expect(total(r.pieces)).toBe(240000);
    expect(checkingPieces({ bank: { ...(bank("1.00", null, null) as object), source: null, asOfDate: null } as never, savings: null }).pieces).toEqual([]);
  });
});

describe("spending pieces", () => {
  const lines = [
    { id: "l1", categoryId: "l1", categoryName: "Dining", plannedAmount: "100", actualAmount: "160.40" },
    { id: "l2", categoryId: "l2", categoryName: "Fuel", plannedAmount: "0", actualAmount: "35.00" }, // no budget
    { id: "l3", categoryId: "l3", categoryName: "Books", plannedAmount: "80", actualAmount: "20" },
  ];
  it("each line's over is its spent less its plan; the list is the card's own overRows", () => {
    const rows = summarizeEnvelopes(
      lines.map((l) => ({ id: l.id, name: l.categoryName, group: "everyday" as const, plan: Number(l.plannedAmount), spent: Number(l.actualAmount) })),
    ).overRows;
    expect(rows.map((r) => r.name)).toEqual(["Dining", "Fuel"]);
    for (const r of rows) expect(total(overLineBreakdown(r))).toBe(toCents(r.over));
    expect(envelopesFromLines).toBeTypeOf("function");
  });
  it("what is left and the month's pay carry an honest line for a gap, only when there is one", () => {
    const base = total(debtBalancePieces(DEBTS, nameOf));
    expect(debtBalancePieces(DEBTS, nameOf, base / 100).some((p) => p.key === "unplaced")).toBe(false);
    const off = debtBalancePieces(DEBTS, nameOf, base / 100 + 12.34);
    expect(off.find((p) => p.key === "unplaced")!.value).toBe("12.34");
    expect(total(off)).toBe(base + 1234);
    const t = [{ id: "d1", name: "A", minPayment: 25, extraForTarget: 100 }, { id: "d2", name: "B", minPayment: 40, extraForTarget: 0 }];
    expect(monthlyPayPieces(t, 100, (s) => s, 165).some((p) => p.key === "unplaced")).toBe(false);
    const gap = monthlyPayPieces(t, 100, (s) => s, 170.5);
    expect(gap.find((p) => p.key === "unplaced")!.value).toBe("5.50");
    expect(total(gap)).toBe(17050);
  });
  it("cards owed add up to the summary's total; a gap is one line", () => {
    const cards = [
      { accountId: "k1", name: "Blue", mask: "7731", owed: "4462.00" },
      { accountId: "k2", name: "Plat", mask: "4410", owed: "8741.00" },
      { accountId: "k3", name: "Gold", mask: "1000", owed: null },
    ];
    const label = (c: { name: string; mask: string | null }) => `${c.name} ••${c.mask}`;
    expect(total(cardsOwedPieces(cards as never, "13203.00", label))).toBe(1320300);
    expect(total(cardsOwedPieces(cards as never, "13250.00", label))).toBe(1325000);
    expect(cardsOwedPieces([], null, label)).toEqual([]);
  });
});

describe("forecast pieces", () => {
  const kinded = [
    { date: "2030-01-12", label: "Paycheck", amount: 2100, kind: "payday", dragged: false, occurrenceDate: "2030-01-12" },
    { date: "2030-01-11", label: "Rent", amount: -1200, kind: "bill", dragged: false, occurrenceDate: "2030-01-11" },
    { date: "2030-01-14", label: "Power", amount: -88.4, kind: "bill", dragged: false, occurrenceDate: "2030-01-14" },
  ] as never;
  const bank = [{ date: "2030-01-10", amount: -45.2, label: "Corner Cafe", txnId: "t1", matched: false }] as never;
  const items = forecastItems(kinded, bank);
  const start = 1000;
  const proj = { startingBalance: "1000.00", fromDate: "2030-01-10" };
  it("In and Out add up to the figures; the lowest and the end are the walk read back", () => {
    expect(total(inOutPieces(items, "in"))).toBe(210000);
    expect(total(inOutPieces(items, "out"))).toBe(toCents(1200 + 88.4 + 45.2));
    // closes: 1/10 954.80, 1/11 -245.20, 1/12 1854.80, 1/14 1766.40
    expect(total(balancePieces(proj, items, "2030-01-11"))).toBe(toCents(start - 45.2 - 1200));
    expect(total(balancePieces(proj, items, "9999-12-31"))).toBe(toCents(start + 2100 - 1200 - 88.4 - 45.2));
  });
  it("an item reads as the page's own list reads it: the avalanche payment is short, nothing is cut", () => {
    const five = { date: "2030-01-13", label: "Avalanche payment \u2192 Harbor Card + Maple Card + Cedar Loan + Birch Loan + Atlas Card", amount: -620, kind: "bill", itemId: "avalanche:extra", dragged: false, occurrenceDate: "2030-01-13" } as never;
    const out = inOutPieces(forecastItems([five], []), "out");
    expect(out[0]!.label).toBe("Avalanche \u2192 5 debts");
  });
  it("empty case: no items is only the starting balance", () => {
    expect(balancePieces(proj, [], "9999-12-31")).toHaveLength(1);
    expect(inOutPieces([], "out")).toEqual([]);
  });
});

describe("record pieces", () => {
  const lines = [
    { categoryId: "c1", name: "Dining", spent: 61.5, amount: 80 },
    { categoryId: "c2", name: "Fuel", spent: 30.25, amount: 40 },
  ];
  it("the stored lines add up to the day's figure; otherwise the cell stays plain", () => {
    expect(total(recordSpentPieces(lines, 91.75)!)).toBe(9175);
    expect(recordSpentPieces(lines, 92)).toBeNull();
    expect(recordSpentPieces(null, 0)).toBeNull();
  });
  it("cents helpers round trip", () => {
    expect(fromCents(toCents("12.30"))).toBe("12.30");
  });
});
