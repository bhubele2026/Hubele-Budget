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
