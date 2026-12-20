import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { payoffPct } from "@workspace/avalanche-core";
import { paidSoFar, withPaidDebts, buildWeeklyPicture, type PictureData, type WeeklyPictureInput } from "./pictureData";
import { Bubbles } from "./Bubbles";
import { headline } from "./PicturePanel";
import { piecePlan, dollarsAt, ringCaps, slotCaps } from "./bubbleLayout";
import { useClock, type Clock } from "./useClock";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const motion = (reduce = false) => vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as unknown as MediaQueryList);

// Made up: a $25,000 loan started at $25,000 and now owes $15,000, plus a plain card with no starting balance on record.
const INPUT: WeeklyPictureInput = {
  today: "2026-11-10",
  weeks: ["2026-11-13", "2026-11-20", "2026-11-27", "2026-12-04"],
  debts: [
    { debtId: "b1", name: "Pine loan", apr: 0.05, balance: 15000, owed: [14000, 11000, 6000, 0], firstExtraWeek: 0, payoffDate: "2026-12-04" },
    { debtId: "b2", name: "Plain card", apr: 0.2, balance: 8200, owed: [8200, 8000, 7000, 0], firstExtraWeek: null, payoffDate: "2026-12-04" },
  ],
  debtFreeDate: "2026-12-04",
  ranOutOfTime: false,
};
const withBasis = (b1?: number, b2?: number): PictureData =>
  buildWeeklyPicture(INPUT, new Map([["b1", { name: "Pine loan", apr: 0.05, basis: b1 }], ["b2", { name: "Plain card", apr: 0.2, basis: b2 }]]))!;

let clock: Clock;
function H({ p }: { p: PictureData }) {
  clock = useClock(p);
  return <Bubbles p={p} clock={clock} label="b" />;
}

describe("pieces cut from the starting balance", () => {
  it("a debt that started at $25,000 and owes $15,000 is five pieces with two already paid; no starting balance on record is today's rule", () => {
    const p = withBasis(25000, undefined);
    const pl = piecePlan(p);
    const a = p.debts.findIndex((d) => d.id === "b1");
    const b = p.debts.findIndex((d) => d.id === "b2");
    expect(pl.piece[a]).toBe(5000);
    expect(pl.count[a]).toBe(5);
    expect(dollarsAt(p, 0)[a]).toEqual([0, 0, 5000, 5000, 5000]);
    // the other debt: its basis is its balance, so the cut is the same as before
    expect(pl.piece[b]).toBe(1000);
    expect(pl.count[b]).toBe(9);
  });
  it("the first one drawn is named from its original position, two faint rings stand where the paid pieces were, and the pill and tip read 3 of 5 left", () => {
    motion();
    const p = withBasis(25000, undefined);
    render(<H p={p} />);
    const a = p.debts.findIndex((d) => d.id === "b1");
    const shown = [...document.querySelectorAll("[data-c]")].filter((g) => g.querySelector(".dp-bub-in")!.getAttribute("opacity") === "1" && g.closest(`.dp-bub[data-b="${a}"]`));
    expect(shown.map((g) => g.querySelector('[data-r="nm"]')!.textContent)).toEqual(["Halfway", "Almost", "Last one"]);
    const rings = [...document.querySelectorAll(`.dp-bub[data-b="${a}"] [data-r="slot"]`)].filter((r) => r.getAttribute("opacity") !== "0");
    expect(rings).toHaveLength(2);
    expect(document.querySelector(`[data-pill="${a}"]`)!.textContent).toContain("3 of 5 left");
    fireEvent.focus(document.querySelector(`.dp-bub[data-b="${a}"]`)!);
    expect(screen.getByTestId("picture-tip").textContent).toContain("3 of 5 left");
  });
  it("a ring has no text, no focus stop and no figure; a single-circle debt shows no count", () => {
    motion();
    const p = withBasis(25000, 8200);
    render(<H p={p} />);
    for (const r of document.querySelectorAll('[data-r="slot"]')) {
      expect(r.textContent).toBe("");
      expect(r.getAttribute("tabindex")).toBeNull();
      expect(r.getAttribute("aria-hidden")).toBe("true");
    }
    expect(document.querySelectorAll('.dp-bub[tabindex="0"]')).toHaveLength(2);
    const small = withBasis(undefined, undefined);
    cleanup();
    render(<H p={{ ...small, debts: small.debts.map((d) => ({ ...d, basis: 900, balance: 900 })) }} />);
    expect(document.body.textContent).not.toMatch(/ of \d+ left/);
  });
  it("the circles still add up to the figure at every plan point, and a piece that goes leaves its ring instead of vanishing", () => {
    motion(true);
    const p = withBasis(25000, 8200);
    render(<H p={p} />);
    p.xs.forEach((x, i) => {
      act(() => clock.seek(x));
      dollarsAt(p, i).forEach((ds, j) => expect(ds.reduce((s, v) => s + v, 0)).toBeCloseTo(i >= p.debts[j]!.payoffIndex ? 0 : p.debts[j]!.series[p.real.lastIndexOf(true, i)]!, 6));
    });
    act(() => clock.seek(p.xMax));
    const rings = [...document.querySelectorAll('[data-r="slot"]')].filter((r) => r.getAttribute("opacity") !== "0");
    expect(rings).toHaveLength(piecePlan(p).count.reduce((s, v) => s + v, 0));
    cleanup();
  });
});

// Small truths T4.4: an empty ring means paid, nothing else. A debt with no minimum GROWS; it is drawn bigger, never as a ring.
describe("a ring means paid, nothing else", () => {
  // Made up: one card grows (1,000 → 1,200 → 1,500) before the extra lands and clears it; one is paid down as usual.
  const GROW: WeeklyPictureInput = {
    today: "2026-11-10",
    weeks: ["2026-11-13", "2026-11-20", "2026-11-27", "2026-12-04"],
    debts: [
      { debtId: "g1", name: "Elm card", apr: 0.25, balance: 1000, owed: [1200, 1500, 1500, 0], firstExtraWeek: 3, payoffDate: "2026-12-04" },
      { debtId: "g2", name: "Oak card", apr: 0.1, balance: 1000, owed: [800, 600, 300, 0], firstExtraWeek: 0, payoffDate: "2026-12-04" },
    ],
    debtFreeDate: "2026-12-04",
    ranOutOfTime: false,
  };
  const grown = (): PictureData => buildWeeklyPicture(GROW, new Map([["g1", { name: "Elm card", apr: 0.25 }], ["g2", { name: "Oak card", apr: 0.1 }]]))!;
  const ringsOf = (id: string, p: PictureData) =>
    [...document.querySelectorAll(`.dp-bub[data-b="${p.debts.findIndex((d) => d.id === id)}"] [data-r="slot"]`)].filter((r) => r.getAttribute("opacity") !== "0");

  it("a debt that grows is bigger and has no ring, today or while it grows; a debt that is paid down leaves its ring", () => {
    motion(true);
    const p = grown();
    expect(p.debts.find((d) => d.id === "g1")!.basis).toBe(1500);
    expect(p.debts.find((d) => d.id === "g1")!.ringBasis).toBe(1000);
    render(<H p={p} />);
    const peak = p.xs.findIndex((_, i) => p.debts.find((d) => d.id === "g1")!.series[i] === 1500);
    for (const i of [0, peak]) {
      act(() => clock.seek(p.xs[i]!));
      expect(ringsOf("g1", p)).toHaveLength(0);
    }
    // the other card has paid down by the last real point before it is gone: its ring stands
    act(() => clock.seek(p.xs[peak]!));
    expect(ringsOf("g2", p).length).toBeGreaterThan(0);
    // and the grown card, once paid off, leaves its ring: paid
    act(() => clock.seek(p.xMax));
    expect(ringsOf("g1", p).length).toBeGreaterThan(0);
    cleanup();
  });

  it("a debt that does not grow keeps the rings it always had (ring caps equal the slot caps)", () => {
    const p = withBasis(25000, 8200);
    for (const d of p.debts) expect(ringCaps(d, piecePlan(p).piece[p.debts.indexOf(d)]!, piecePlan(p).count[p.debts.indexOf(d)]!)).toEqual(slotCaps(d.basis, piecePlan(p).piece[p.debts.indexOf(d)]!, piecePlan(p).count[p.debts.indexOf(d)]!));
  });
});

describe("the paid figure ties to the % paid", () => {
  const rows = [
    { balance: "9850", originalBalance: "12400", status: "active", pendingPaymentTotal: "0" },
    { balance: "2310", originalBalance: "3800", status: "active", pendingPaymentTotal: "100" },
    { balance: "700", originalBalance: null, status: "active" },
    { balance: "0", originalBalance: "1800", status: "active" },
    { balance: "0", originalBalance: "5000", status: "archived" },
    { balance: "5200", originalBalance: "4000", status: "active" },
  ];
  it("is the same sum over the same debts, so the share reproduces payoffPct", () => {
    const r = paidSoFar(rows);
    expect(r.pct).toBeCloseTo(payoffPct(rows)!, 9);
    expect(Math.round(r.pct!)).toBe(Math.round(payoffPct(rows)!));
    // 12400-9850 + 3800-2210 + 0 + 1800 + 5000 (a finished archived debt counts whole) + 0 (a debt that grew is 0 paid)
    expect(r.paid).toBeCloseTo(2550 + 1590 + 1800 + 5000, 6);
  });
  it("says it on the Bubbles headline only, and only when something is paid", () => {
    const p = withBasis(25000, undefined);
    expect(headline("bubbles", p, 5940)).toMatch(/^\$5,940 paid so far\. \$[\d,]+ left, gone by \w+ \d{4}\.$/);
    expect(headline("bubbles", p, 0)).toMatch(/today, gone by/);
    expect(headline("mountain", p, 5940)).toMatch(/today, gone by/);
  });
});

describe("finished debts are Paid clusters", () => {
  const done = (id: string, at: string, anchor = "5000", status = "archived", balance = "0") => ({ id, name: `Done ${id}`, balance, originalBalance: anchor, status, lastBalanceUpdate: at });
  it("keeps the six newest finished debts, newest first, and none that are not finished", () => {
    const ds = [done("a", "2026-01-01"), done("b", "2026-03-01"), done("c", "2026-02-01"), done("d", "2026-04-01"), done("e", "2026-05-01"), done("f", "2026-06-01"), done("g", "2026-07-01"), done("h", "2026-08-01", "5000", "archived", "40"), done("i", "2026-09-01", "0")];
    const p = withPaidDebts(withBasis(25000, undefined), ds);
    expect(p.paidDebts.map((d) => d.id)).toEqual(["g", "f", "e", "d", "b", "c"]);
    expect(p.paidDebts.every((d) => d.paid && d.basis === 5000 && d.balance === 0)).toBe(true);
    expect(p.debts.some((d) => d.paid)).toBe(false);
  });
  it("draws rings only: no victim number, no disc, a Paid pill, a tooltip that says Paid; nothing else in the card changes", () => {
    motion();
    const p = withPaidDebts(withBasis(25000, undefined), [done("w", "2026-06-01", "1800")]);
    render(<H p={p} />);
    const g = document.querySelector('[data-b="2"]')!;
    expect(g.getAttribute("aria-label")).toBe("Done w: paid");
    expect(g.getAttribute("aria-hidden")).toBeNull();
    expect(g.getAttribute("tabindex")).toBe("0");
    expect(document.body.textContent).not.toMatch(/Victim #3/);
    const pill = [...document.querySelectorAll('[data-testid="picture-cluster-pill"]')].find((e) => e.textContent?.includes("Done w"));
    expect(pill?.textContent).toMatch(/Paid/);
    // its own ring stands at rest, every circle in it is at radius 0
    expect(g.querySelectorAll('[data-r="slot"]')).toHaveLength(1);
    cleanup();
  });
  it("does not change the live debts' circles", () => {
    motion();
    const base = withBasis(25000, undefined);
    const withDone = withPaidDebts(base, [done("w", "2026-06-01")]);
    expect(dollarsAt(withDone, 1).slice(0, base.debts.length)).toEqual(dollarsAt(base, 1));
  });
});
