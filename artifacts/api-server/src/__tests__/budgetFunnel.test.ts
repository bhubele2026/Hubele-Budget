// The Picture funnel's month: every in-plan line takes max(plan, paid); the chain foots to the spout; the layers' overs are the
// Boxes' line-by-line figure. Pure (no database). Invented lines and figures only.
import { describe, it, expect } from "vitest";
import { envelopeRow } from "@workspace/avalanche-core";
import { buildFunnel, type PictureLine } from "../lib/budgetPicture";

const mk = (name: string, group: PictureLine["group"], plan: number, paid: number, o: Partial<PictureLine> = {}): PictureLine => {
  const extraToDebt = o.extraToDebt === true;
  const row = envelopeRow({ id: name, name, group: group === "cards" ? "debt" : group === "bills" ? "bills" : "everyday", plan, spent: paid, extraToDebt });
  return {
    categoryId: `c-${name}`, name, kind: "expense", groupName: name, sourceKind: "manual", planSource: "bills", group,
    plan: plan.toFixed(2), actual: paid.toFixed(2), cardPaid: "0.00", over: row.over.toFixed(2), noBudget: row.noBudget,
    weekly: false, extraToDebt, inPlan: true, ...o,
  } as PictureLine;
};
const C = (s: string) => Math.round(Number(s) * 100);

// (a) Rent under plan, (b) Gas over plan, (c) Sitter has spend and no plan, (d) the extra line paid above its plan,
// (e) the minimums layer is empty.
const LINES: PictureLine[] = [
  mk("Rent", "bills", 1000, 900),
  mk("Gas", "bills", 200, 260),
  mk("Sitter", "everyday", 0, 45),
  mk("Food", "everyday", 300, 250),
  mk("Extra", "cards", 400, 450, { extraToDebt: true }),
];

describe("funnel: the month takes max(plan, paid) per line", () => {
  const f = buildFunnel(2500_00, LINES);
  const by = (k: string) => f.layers.find((l) => l.key === k)!;
  it("each layer's take shows in the chain; plan and paid stay as they were", () => {
    // bills take 1000 + 260 = 1260; minimums empty; everyday 45 + 300 = 345; extra 450 (paid above plan counts on the debt layer too)
    expect(by("bills")).toMatchObject({ plan: "1200.00", paid: "1160.00", leftAfter: "1240.00" });
    expect(by("minimums")).toMatchObject({ lineCount: 0, plan: "0.00", paid: "0.00", over: "0.00", leftAfter: "1240.00" });
    expect(by("everyday")).toMatchObject({ plan: "300.00", paid: "295.00", leftAfter: "895.00" });
    expect(by("extra")).toMatchObject({ plan: "400.00", paid: "450.00", over: "0.00", leftAfter: "445.00" });
  });
  it("the spout is take-home less every take, and the chain foots to it to the cent", () => {
    expect(f.takeHome).toBe("2500.00");
    expect(f.planTotal).toBe("1900.00");
    expect(f.leftOver).toBe("445.00");
    expect(by("extra").leftAfter).toBe(f.leftOver);
    const takes = [1260, 0, 345, 450].reduce((t, x) => t + x, 0) * 100;
    expect(C(f.leftOver)).toBe(2500_00 - takes);
  });
  it("over is line by line: bills 60, everyday 45 (no plan: all of it), never netted; minimums and extra stay 0", () => {
    expect(by("bills").over).toBe("60.00");
    expect(by("everyday").over).toBe("45.00");
    expect(by("minimums").over).toBe("0.00");
    expect(by("extra").over).toBe("0.00");
  });
  it("⭐ the layers' overs add up to the headline's over total (the Boxes' own line-by-line sum)", () => {
    const boxes = LINES.filter((l) => C(l.actual) > 0 && C(l.over) > 0).reduce((t, l) => t + C(l.over), 0);
    expect(f.layers.reduce((t, l) => t + C(l.over), 0)).toBe(boxes);
    expect(boxes).toBe(105_00); // 60 + 45
  });
  it("a month that runs short is negative, to the cent", () => {
    const g = buildFunnel(1200_00, LINES);
    expect(g.leftOver).toBe("-855.00");
    expect(g.layers[3]!.leftAfter).toBe(g.leftOver);
  });
  it("a month with room is positive; a line at its plan takes the plan", () => {
    const h = buildFunnel(5000_00, [mk("Rent", "bills", 1000, 1000)]);
    expect(h.leftOver).toBe("4000.00");
    expect(h.layers[0]!.over).toBe("0.00");
  });
  it("a layer with no plan and nothing paid draws nothing: its take is 0 and the chain skips it", () => {
    const h = buildFunnel(1000_00, [mk("Rent", "bills", 100, 0)]);
    expect(h.layers.map((l) => l.leftAfter)).toEqual(["900.00", "900.00", "900.00", "900.00"]);
    expect(h.layers[2]).toMatchObject({ lineCount: 0, plan: "0.00", paid: "0.00" });
  });
});

// Hand-worked figures (cents written out by hand, not recomputed with the formula).
describe("funnel: edge months", () => {
  const D = (f: ReturnType<typeof buildFunnel>) => ({ left: f.leftOver, chain: f.layers.map((l) => l.leftAfter) });
  it("a refund (negative paid) with a plan takes the plan; without a plan it takes nothing", () => {
    // Rent plan 100, paid -20: takes 100.  Gift plan 0, paid -15: takes 0.
    const f = buildFunnel(500_00, [mk("Rent", "bills", 100, -20), mk("Gift", "bills", 0, -15)]);
    expect(f.layers[0]!.leftAfter).toBe("400.00");
    expect(f.leftOver).toBe("400.00");
    expect(f.layers[0]!.over).toBe("0.00");
  });
  it("ended month: a refund takes nothing, even with a plan", () => {
    const f = buildFunnel(500_00, [mk("Rent", "bills", 100, -20)], true);
    expect(f.leftOver).toBe("500.00");
  });
  it("take-home 0: everything is short, the chain still foots", () => {
    const f = buildFunnel(0, [mk("Rent", "bills", 100, 40), mk("Food", "everyday", 50, 70)]);
    // takes 100 and 70
    expect(D(f)).toEqual({ left: "-170.00", chain: ["-100.00", "-100.00", "-170.00", "-170.00"] });
  });
  it("odd cents foot exactly", () => {
    // takes: 10.10 (plan), 20.20 (paid over 20.05 plan), 0.07 (paid, no plan)  => 30.37 ; 100.00 - 30.37 = 69.63
    const f = buildFunnel(100_00, [mk("A", "bills", 10.1, 3.33), mk("B", "bills", 20.05, 20.2), mk("C", "everyday", 0, 0.07)]);
    expect(f.layers[0]!.leftAfter).toBe("69.70");
    expect(f.leftOver).toBe("69.63");
    expect(f.layers[0]!.over).toBe("0.15");
    expect(f.layers[2]!.over).toBe("0.07");
  });
  it("a minimums line paid above its plan counts what was paid, next to one not paid at all", () => {
    // Card A plan 50 paid 80 -> 80; Card B plan 30 paid 0 -> 30; total 110; over stays 0.
    const f = buildFunnel(300_00, [mk("Card A", "cards", 50, 80), mk("Card B", "cards", 30, 0)]);
    expect(f.layers[1]).toMatchObject({ plan: "80.00", paid: "80.00", over: "0.00", leftAfter: "190.00" });
    expect(f.leftOver).toBe("190.00");
  });
  it("an ended month takes only what was paid; the same lines in a current month take max(plan, paid)", () => {
    const lines = [mk("Rent", "bills", 1000, 900), mk("Gas", "bills", 200, 260), mk("Food", "everyday", 300, 250)];
    // current: 1000 + 260 + 300 = 1560 -> 440 ; ended: 900 + 260 + 250 = 1410 -> 590
    expect(buildFunnel(2000_00, lines).leftOver).toBe("440.00");
    expect(buildFunnel(2000_00, lines, true).leftOver).toBe("590.00");
    expect(buildFunnel(2000_00, lines, true).layers[0]!.over).toBe("60.00");
  });
});

describe("funnel: a card's planned minimum is met once the card shows payments that cover it", () => {
  // Hand-worked. Take-home 1,000.00.
  //   Rent   bills  plan 400  paid 400                  takes 400
  //   Maple  card   plan 100  paid 0   card paid 500    met: takes 0
  //   Birch  card   plan 100  paid 0   card paid 60     not met: takes 100
  //   Oak    card   plan 100  paid 30  card paid 100    met at exactly the plan: takes the 30 filed to it
  //   Pine   card   plan 0    paid 0   card paid 200    no plan: takes 0
  const lines: PictureLine[] = [
    mk("Rent", "bills", 400, 400),
    mk("Maple", "cards", 100, 0, { cardPaid: "500.00" }),
    mk("Birch", "cards", 100, 0, { cardPaid: "60.00" }),
    mk("Oak", "cards", 100, 30, { cardPaid: "100.00" }),
    mk("Pine", "cards", 0, 0, { cardPaid: "200.00" }),
  ];
  it("⭐ a met minimum takes only what was filed to it; an unmet one still takes its plan", () => {
    const f = buildFunnel(1000_00, lines);
    const by = (k: string) => f.layers.find((l) => l.key === k)!;
    expect(by("bills").leftAfter).toBe("600.00");
    expect(by("minimums").leftAfter).toBe("470.00");
    expect(f.leftOver).toBe("470.00");
    // the plan and paid columns do not move, and the card's own payments are in no total
    expect(by("minimums").plan).toBe("300.00");
    expect(by("minimums").paid).toBe("30.00");
    expect(f.planTotal).toBe("700.00");
    expect(by("minimums").over).toBe("0.00");
  });
  it("an ended month is unchanged by it: every line takes what was paid", () => {
    expect(buildFunnel(1000_00, lines, true).leftOver).toBe("570.00");
  });
});
