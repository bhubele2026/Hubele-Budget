// F4 (items 8 to 13): every split debt has its pill at rest, nothing sits on anything, "Next" is said once, a single circle's words are fitted to the
// radius drawn at that point, the Race's lanes and the Mountain's pill / Debt-free place.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { PictureData } from "./pictureData";
import { bubbleLayout, bubbleFrameHeight, bubbleK, EDGE, piecePlan, pieceDollars, slotCaps, nextToPop, type Box, type BubbleLayout } from "./bubbleLayout";
import { fitSingle, cutName } from "./fitText";
import { Bubbles } from "./Bubbles";
import { Race } from "./Race";
import { Mountain, mountainLayout, ridgeAt } from "./Mountain";
import { useClock, type Clock } from "./useClock";
import { monthlyPicture, weeklyPicture } from "./household";
import { textWidth } from "./chartKit";
import { PictureCard } from "./PicturePanel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const motion = () => vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as unknown as MediaQueryList);

function withBalances(bals: number[], names?: string[]): PictureData {
  const base = weeklyPicture();
  const n = base.xs.length;
  const debts = bals.map((b, i) => ({
    ...base.debts[0]!,
    id: `t${i}`,
    name: names?.[i] ?? `Test debt ${i}`,
    apr: 0.3 * ((i % 5) / 4),
    balance: b,
    basis: b,
    series: base.xs.map((_, j) => (j === n - 1 ? 0 : b * (1 - j / (n - 1)))),
    payoffIndex: n - 1,
    firstExtraX: null,
  }));
  return { ...base, real: base.xs.map(() => true), debts, total: bals.reduce((s, v) => s + v, 0), totals: base.xs.map((_, j) => debts.reduce((t, d) => t + d.series[j]!, 0)) };
}
const crowded = () => withBalances(Array.from({ length: 14 }, (_, i) => 3000 + ((i * 7919) % 9) * 2500), Array.from({ length: 14 }, (_, i) => `Household card number ${i}`));
const heavy = () => withBalances(Array.from({ length: 16 }, (_, i) => 60000 + i * 16000));
const plans: Array<[string, () => PictureData]> = [
  ["monthly", monthlyPicture],
  ["weekly", weeklyPicture],
  ["crowded", crowded],
  ["heavy", heavy],
];

const hitsCircle = (r: Box, cx: number, cy: number, rad: number) => {
  const qx = Math.max(r.x - r.w / 2, Math.min(cx, r.x + r.w / 2));
  const qy = Math.max(r.y - r.h / 2, Math.min(cy, r.y + r.h / 2));
  return Math.hypot(cx - qx, cy - qy) < rad - 1e-6;
};
const hitsRect = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1e-6 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1e-6;

describe.each(plans)("item 9: nothing sits on anything (%s plan)", (_n, make) => {
  const p = make();
  for (const W of [1280, 1440]) {
    it(`at ${W}: at every plan point no pill or tag touches a filled circle, another debt's ring, another pill or tag, or the frame's edge`, () => {
      const H = bubbleFrameHeight(W);
      const stride = Math.max(1, Math.floor(p.xs.length / 40));
      p.xs.forEach((x, i) => {
        if (i % stride && i !== p.xs.length - 1) return;
        const a: BubbleLayout = bubbleLayout(p, x, W, H);
        const boxes: Array<{ b: Box; id: string; tag: boolean }> = [];
        for (const c of a.clusters) if (c.pill) boxes.push({ b: c.pill, id: c.id, tag: false });
        if (a.tag) boxes.push({ b: a.tag, id: a.circles[a.tag.circle]!.debt, tag: true });
        for (const { b, id, tag } of boxes) {
          expect(b.x - b.w / 2, `${i}`).toBeGreaterThanOrEqual(EDGE - 1e-6);
          expect(b.x + b.w / 2, `${i}`).toBeLessThanOrEqual(W - EDGE + 1e-6);
          expect(b.y - b.h / 2, `${i}`).toBeGreaterThanOrEqual(EDGE - 1e-6);
          expect(b.y + b.h / 2, `${i}`).toBeLessThanOrEqual(H - EDGE + 1e-6);
          a.circles.forEach((c, ci) => {
            if (c.r > 0) expect(hitsCircle(b, c.cx, c.cy, c.r), `pill/tag over a filled circle at ${i}`).toBe(false);
            if (c.debt !== id && c.cap > 0) expect(hitsCircle(b, c.cx, c.cy, c.cap), `over another debt's ring at ${i}`).toBe(false);
            if (tag && a.tag!.circle === ci) expect(hitsCircle(b, c.cx, c.cy, c.r), "the tag stands off its own circle").toBe(false);
          });
        }
        for (let u = 0; u < boxes.length; u++) for (let v = u + 1; v < boxes.length; v++) expect(hitsRect(boxes[u]!.b, boxes[v]!.b), `two boxes overlap at ${i}`).toBe(false);
      });
    });
  }
  it("every cluster of more than one circle has its pill reserved at every point, and a single circle has none", () => {
    const pl = piecePlan(p);
    const H = bubbleFrameHeight(1280);
    p.xs.forEach((x, i) => {
      if (i % Math.max(1, Math.floor(p.xs.length / 12)) && i !== p.xs.length - 1) return;
      bubbleLayout(p, x, 1280, H).clusters.forEach((c, j) => expect(!!c.pill, `${c.id} at ${i}`).toBe(pl.count[j]! > 1));
    });
  });
  it("the one k shrinks to make room (areas stay proportional): radius squared over dollars is the same k for every circle", () => {
    const H = bubbleFrameHeight(1280);
    const k = bubbleK(p, 1280, H);
    for (const c of bubbleLayout(p, 0, 1280, H).circles) if (c.r > 4.01) expect((c.r * c.r) / c.dollars).toBeCloseTo(k * k, 6);
  });
});

describe("item 8: every split debt shows its pill at rest", () => {
  it("an untouched split debt reads name, balance and 'n of n left' before anything is played", () => {
    motion();
    for (const [, make] of plans.slice(0, 2)) {
      cleanup();
      const p = make();
      let clock!: Clock;
      const H = ({ q }: { q: PictureData }) => ((clock = useClock(q)), (<Bubbles p={q} clock={clock} label="b" />));
      render(<H q={p} />);
      const pl = piecePlan(p);
      const pills = [...document.querySelectorAll('[data-testid="picture-cluster-pill"]')];
      expect(pills).toHaveLength(pl.count.filter((c) => c > 1).length);
      for (const el of pills) expect(el.getAttribute("opacity")).toBe("1");
      p.debts.forEach((d, j) => {
        if (pl.count[j]! < 2) return;
        const el = pills.find((e) => e.textContent?.startsWith(d.name))!;
        expect(el.textContent).toMatch(/\$[\d,]+\s+·\s+\d+ of \d+ left$/);
      });
      act(() => clock.seek(p.xMax));
      for (const el of document.querySelectorAll('[data-testid="picture-cluster-pill"]')) expect(el.getAttribute("opacity")).toBe("1");
    }
  });
});

describe("item 11: a single circle shows its name when it fits, fitted at the drawn radius", () => {
  it("the whole name at 15 px when it fits, stepping down to 9 px, never more than two lines", () => {
    const big = fitSingle("Pine loan", "$1,200", 80);
    expect(big.mode).toBe("name");
    expect(big.fs).toBe(15);
    let last = 99;
    for (const r of [80, 60, 48, 40, 34, 30, 27]) {
      const f = fitSingle("Household card number seven", "$1,200", r);
      if (f.mode === "name") {
        expect(f.lines.length).toBeLessThanOrEqual(2);
        expect(f.fs).toBeGreaterThanOrEqual(9);
        expect(f.fs).toBeLessThanOrEqual(15);
        expect(f.needName).toBeLessThanOrEqual(r + 1e-9);
        expect(f.fs).toBeLessThanOrEqual(last);
        last = f.fs;
      }
    }
  });
  it("a cut ends with an ellipsis at a word, never after a comma or other mark", () => {
    const lines = cutName("Bright Horizon Credit, Rewards Plus Card Platinum", textWidth("Bright Horizon Credit,", 9, 500) + 1, 9, 2)!;
    expect(lines).not.toBeNull();
    const last = lines[lines.length - 1]!;
    expect(last.endsWith("\u2026")).toBe(true);
    expect(last).not.toMatch(/[,;:.\-(]\u2026$/);
    expect(lines.length).toBeLessThanOrEqual(2);
    for (let r = 20; r < 70; r += 2) {
      const f = fitSingle("Bright Horizon Credit, Rewards Plus Card Platinum", "$900", r);
      if (f.cut) {
        expect(f.lines[f.lines.length - 1]).toMatch(/[^,;:.\-(\s]\u2026$/);
        expect(f.fs).toBe(9);
      }
    }
  });
  it("the balance alone when only that fits, nothing when not even that", () => {
    let sawAmount = false;
    let sawNone = false;
    for (let r = 4; r < 40; r += 1) {
      const f = fitSingle("A very long name for a card", "$1,200", r);
      if (f.mode === "amount") {
        sawAmount = true;
        expect(f.lines).toEqual([]);
        expect(f.needAmt).toBeLessThanOrEqual(r + 1e-9);
      }
      if (f.mode === "none") {
        sawNone = true;
        expect(sawAmount).toBe(false);
      }
    }
    expect(sawAmount && sawNone).toBe(true);
  });
  it("the card draws exactly the fitted words for each single circle at the clock's point, not today's", () => {
    motion();
    const p = withBalances([1800, 1500, 900, 400], ["Maple card", "Northwind store card", "Harbor", "Summit rewards card account"]);
    let clock!: Clock;
    const H = () => ((clock = useClock(p)), (<Bubbles p={p} clock={clock} label="b" />));
    render(<H />);
    for (const i of [0, Math.floor(p.xs.length / 2), p.xs.length - 2]) {
      act(() => clock.seek(p.xs[i]!));
      const lay = bubbleLayout(p, p.xs[i]!, 640, bubbleFrameHeight(640));
      p.debts.forEach((d, j) => {
        const c = lay.circles[j]!;
        const g = document.querySelector(`[data-c="${j}"]`)!;
        const f = fitSingle(d.name, `$${Math.round(c.dollars).toLocaleString("en-US")}`, c.r);
        const names = [...g.querySelectorAll('[data-r="nm"]')].map((e) => e.textContent);
        expect(names, `${d.name} at ${i}`).toEqual(f.mode === "name" ? f.lines : []);
      });
    }
  });
});

describe("item 12: Race lanes", () => {
  it("past ten debts a one-line lane is 34 px; a wrapped name makes only its own lane taller", () => {
    motion();
    const names = Array.from({ length: 12 }, (_, i) => `Card ${i}`);
    names[4] = "A very long household credit card name that has to wrap across several lines in the name column of the race";
    const p = withBalances(Array.from({ length: 12 }, (_, i) => 1000 + i * 300), names);
    let clock!: Clock;
    const H = () => ((clock = useClock(p)), (<Race p={p} clock={clock} label="r" />));
    render(<H />);
    const hs = [...document.querySelectorAll(".dp-focusbox")].map((e) => Number(e.getAttribute("height")));
    expect(hs).toHaveLength(12);
    hs.forEach((h, i) => (i === 4 ? expect(h).toBeGreaterThan(34) : expect(h).toBe(34)));
    expect(document.body.textContent).not.toContain("One lane for each debt");
  });
});

describe("item 13: Mountain", () => {
  it("the playhead's pill never covers a pin, at every plan point", () => {
    motion();
    for (const make of [monthlyPicture, weeklyPicture, crowded]) {
      cleanup();
      const p = make();
      let clock!: Clock;
      const H = () => ((clock = useClock(p)), (<Mountain p={p} clock={clock} label="m" />));
      render(<H />);
      p.xs.forEach((x) => {
        act(() => clock.seek(x));
        const head = document.querySelector('[data-testid="picture-playhead"]')!;
        const tf = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(head.getAttribute("transform") ?? "");
        if (!tf) return;
        const [px, py] = [Number(tf[1]), Number(tf[2])];
        const pillG = head.querySelector("g")!;
        const off = Number(/translate\(0 ([-\d.]+)\)/.exec(pillG.getAttribute("transform") ?? "")![1]);
        const rect = pillG.querySelector("rect")!;
        const w = Number(rect.getAttribute("width"));
        const box: Box = { x: px, y: py + off, w, h: 24 };
        const pinEls = document.querySelectorAll('g.dp-lane[aria-label*=": gone"]');
        expect(pinEls.length).toBeGreaterThan(0);
        for (const pin of pinEls) {
          const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(pin.getAttribute("transform") ?? "");
          if (!m) continue;
          const r = pin.querySelector("circle")!.getAttribute("r");
          expect(hitsCircle(box, Number(m[1]), Number(m[2]), Number(r)), `pill over a pin at ${x}`).toBe(false);
        }
      });
    }
  });
  it("'Debt-free' and the month stand above the ridge under them, never on the fill; no fixed sentence under the headline", () => {
    motion();
    const p = monthlyPicture();
    let clock!: Clock;
    const H = () => ((clock = useClock(p)), (<Mountain p={p} clock={clock} label="m" />));
    const { container } = render(<H />);
    const svg = container.querySelector("svg")!;
    const g = mountainLayout(p, Number(svg.getAttribute("width")), Number(svg.getAttribute("height")));
    const grp = container.querySelector('[data-testid="picture-debtfree"]')!;
    const [t1, t2] = [...grp.querySelectorAll("text")];
    const baseline = Number(t2!.getAttribute("y"));
    expect(t1!.textContent).toBe("Debt-free");
    const endX = Number(t2!.getAttribute("x"));
    const w = Math.max(textWidth("Debt-free", 13, 500), textWidth(t2!.textContent!, 12, 400));
    for (let s = 0; s <= 10; s++) {
      const px = endX - (s / 10) * w;
      const xv = ((px - g.X(0)) / (g.X(p.xMax) - g.X(0))) * p.xMax;
      expect(g.Y(ridgeAt(p, Math.max(0, xv)))).toBeGreaterThanOrEqual(baseline - 1e-6);
    }
    expect(container.textContent).not.toContain("Every card and loan is a layer");
  });
});

const mk10000 = () => withBalances([10000.37]);
describe("review fixes", () => {
  it("5: a heat fill is never faded to highlight it (no opacity on a heat colour: it turns the warm stop brown in dark); brightness instead", async () => {
    const src = (await import("node:fs")).readFileSync("src/pages/debt/picture/Mountain.tsx", "utf8");
    expect(src).not.toMatch(/(hover|focus-visible):opacity/);
    expect(src).toContain("hover:brightness-110");
  });
  it("2: a remainder under $1.00 folds into the first slot; $1.00 and over stays its own piece", () => {
    const mk = (b: number) => withBalances([b]);
    const tot = (p: PictureData) => piecePlan(p);
    for (const [b, count, first] of [[10000.37, 4, 2500.37], [5000.99, 5, 1000.99], [5001, 6, 1]] as const) {
      const p = mk(b);
      const pl = tot(p);
      expect(pl.count[0], `${b}`).toBe(count);
      const caps = slotCaps(b, pl.piece[0]!, pl.count[0]!);
      expect(caps[0]).toBeCloseTo(first, 6);
      expect(caps.reduce((s, v) => s + v, 0)).toBeCloseTo(b, 6);
      expect(pieceDollars(b, pl.piece[0]!, pl.count[0]!).reduce((s, v) => s + v, 0)).toBeCloseTo(b, 9);
      expect(Math.min(...caps)).toBeGreaterThanOrEqual(1 - 1e-9);
    }
    expect(piecePlan(mk(0.5)).count[0]).toBe(1);
    expect(slotCaps(0.5, 0.5, 1)).toEqual([0.5]);
  });
  it("2: no circle is ever worth under $1 while it is marked Next", () => {
    const p = mk10000();
    for (let i = 0; i < p.xs.length; i++) {
      const n = nextToPop(p, p.xs[i]!);
      if (n) expect(n.dollars).toBeGreaterThanOrEqual(1);
    }
  });
  it("3: a plan figure above the starting basis does not overflow its reserved slot, and nothing sits on anything", () => {
    const base = withBalances([4000, 9000, 2600]);
    const d0 = base.debts[0]!;
    const series = d0.series.map((v, j) => (j === 1 ? 4600 : v));
    const p = { ...base, debts: [{ ...d0, series, basis: Math.max(d0.basis, ...series) }, ...base.debts.slice(1)] };
    for (const W of [1280, 1440]) {
      const H = bubbleFrameHeight(W);
      p.xs.forEach((x) => {
        const a = bubbleLayout(p, x, W, H);
        for (const c of a.circles) expect(c.r).toBeLessThanOrEqual(c.cap + 1e-6);
        const boxes = a.clusters.flatMap((c) => (c.pill ? [c.pill] : []));
        for (const b of boxes) for (const c of a.circles) if (c.r > 0) expect(hitsCircle(b, c.cx, c.cy, c.r)).toBe(false);
      });
    }
  });
});

describe("4: debts outside the plan are said once under the Bubbles headline too", () => {
  it("the existing sentence shows on Bubbles when something is outside, and not otherwise", () => {
    motion();
    const p = monthlyPicture();
    render(<PictureCard p={p} paid={1000} outside={true} />);
    expect(document.querySelector('[data-testid="picture-sub"]')?.textContent).toBe("Cards paid in full each month are not in it.");
    cleanup();
    render(<PictureCard p={p} paid={1000} outside={false} />);
    expect(document.querySelector('[data-testid="picture-sub"]')).toBeNull();
  });
});
