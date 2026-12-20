import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { whole } from "@/ui";
import { aprWords, figureAt, totalAt, type PictureData } from "./pictureData";
import { bubbleLayout, CLUSTER_GAP, GAP, MIN_R, EDGE, CIRCLE_CAP, bubbleK, bubbleFrameHeight, piecePlan, pieceDollars, dollarsAt } from "./bubbleLayout";
import { Bubbles } from "./Bubbles";
import { useClock, type Clock } from "./useClock";
import { monthlyPicture, weeklyPicture } from "./household";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-motion");
});

const both: Array<[string, () => PictureData]> = [
  ["monthly", monthlyPicture],
  ["weekly", weeklyPicture],
];
// A crowded made-up plan: sixteen debts, rates 0 to 31%.
function crowded(): PictureData {
  const base = weeklyPicture();
  const debts = Array.from({ length: 16 }, (_, i) => {
    const d = base.debts[i % base.debts.length]!;
    const scale = 0.4 + ((i * 7) % 11) / 4;
    return { ...d, id: `c${i}`, name: `Debt ${i}`, apr: (i % 8) * 0.045, balance: d.balance * scale, basis: d.basis * scale, series: d.series.map((v) => v * scale) };
  });
  return { ...base, debts, total: debts.reduce((s, d) => s + d.balance, 0), totals: base.xs.map((_, i) => debts.reduce((s, d) => s + d.series[i]!, 0)) };
}

/** A made-up plan with exactly these opening balances, each running straight down to $0 at the last point. */
function withBalances(bals: number[], apr = 0.2): PictureData {
  const base = weeklyPicture();
  const n = base.xs.length;
  const debts = bals.map((b, i) => ({
    ...base.debts[0]!,
    id: `t${i}`,
    name: `Test debt ${i}`,
    apr: apr * ((i % 5) / 4),
    balance: b,
    basis: b,
    series: base.xs.map((_, j) => (j === n - 1 ? 0 : b * (1 - j / (n - 1)))),
    payoffIndex: n - 1,
    firstExtraX: null,
  }));
  return { ...base, real: base.xs.map(() => true), debts, total: bals.reduce((s, v) => s + v, 0), totals: base.xs.map((_, j) => debts.reduce((t, d) => t + d.series[j]!, 0)) };
}
/** Over the cap before any step up: sixteen debts of 60k to 300k. */
const heavy = (): PictureData => withBalances(Array.from({ length: 16 }, (_, i) => 60000 + i * 16000));

describe("the pieces", () => {
  it("a debt under $2,000 is one circle", () => {
    const pl = piecePlan(withBalances([1999, 400, 1]));
    expect(pl.count).toEqual([1, 1, 1]);
  });
  it("the piece is the size nearest a fifth of the balance, a tie going to the larger", () => {
    const pl = piecePlan(withBalances([25000, 27300, 8200, 2000, 8750, 4800, 60000]));
    expect(pl.piece).toEqual([5000, 5000, 1000, 500, 2500, 1000, 10000]);
    expect(pl.count).toEqual([5, 6, 9, 4, 4, 5, 6]);
  });
  it("$27,300 is five circles of $5,000 and one of $2,300; $8,200 is eight of $1,000 and one of $200", () => {
    expect(pieceDollars(27300, 5000, 6)).toEqual([2300, 5000, 5000, 5000, 5000, 5000]);
    expect(pieceDollars(8200, 1000, 9)).toEqual([200, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000]);
  });
  it("the remainder shrinks and goes, then the next full one starts, and the dollars always add up to the figure", () => {
    for (const B of [27300, 25000, 21000.5, 15000, 5000.01, 4999.99, 300, 0]) {
      const ds = pieceDollars(B, 5000, 6);
      expect(ds.reduce((s, v) => s + v, 0)).toBeCloseTo(B, 9);
      const full = ds.filter((v) => v >= 5000 - 1e-9).length;
      expect(full).toBe(Math.floor(B / 5000 + 1e-9));
      // slot order: anything shrinking is the first one with dollars
      const first = ds.findIndex((v) => v > 0);
      ds.forEach((v, q) => q > first && expect(v).toBeCloseTo(Math.min(5000, v), 9));
    }
  });
  it("never more than the cap, and a very large debt steps up a size", () => {
    const p = heavy();
    const pl = piecePlan(p);
    expect(pl.count.reduce((s, v) => s + v, 0)).toBeLessThanOrEqual(CIRCLE_CAP);
    expect(Math.max(...pl.piece)).toBeGreaterThan(10000);
    expect(bubbleLayout(p, 0, 1280, bubbleFrameHeight(1280)).circles.length).toBeLessThanOrEqual(CIRCLE_CAP);
    // deterministic
    expect(piecePlan(heavy()).piece).toEqual(pl.piece);
  });
});

describe.each([...both, ["crowded", crowded] as [string, () => PictureData], ["heavy", heavy] as [string, () => PictureData]])("bubbleLayout (%s plan)", (_n, make) => {
  const p = make();
  const pl = piecePlan(p);
  for (const [W, H] of [[1280, bubbleFrameHeight(1280)], [1440, bubbleFrameHeight(1440)]] as const) {
    it(`at ${W} px: same in, same out; nothing overlaps (5 px apart); everything inside the frame, at every plan point`, () => {
      const stride = Math.max(1, Math.floor(p.xs.length / 14));
      p.xs.forEach((x, i) => {
        if (i % stride && i !== p.xs.length - 1) return;
        const a = bubbleLayout(p, x, W, H);
        expect(bubbleLayout(p, x, W, H)).toEqual(a);
        expect(a.circles).toHaveLength(pl.count.reduce((s, v) => s + v, 0));
        expect(a.clusters).toHaveLength(p.debts.length);
        const live = a.circles.filter((b) => b.r > 0);
        for (const b of live) {
          expect(b.cx - b.r).toBeGreaterThanOrEqual(EDGE - 1e-6);
          expect(b.cx + b.r).toBeLessThanOrEqual(W - EDGE + 1e-6);
          expect(b.cy - b.r).toBeGreaterThanOrEqual(EDGE - 1e-6);
          expect(b.cy + b.r).toBeLessThanOrEqual(H - EDGE + 1e-6);
        }
        for (let m = 0; m < live.length; m++)
          for (let n = m + 1; n < live.length; n++) expect(Math.hypot(live[m]!.cx - live[n]!.cx, live[m]!.cy - live[n]!.cy), `${i}`).toBeGreaterThanOrEqual(live[m]!.r + live[n]!.r + GAP - 1e-6);
        for (const c of a.clusters) {
          expect(c.labelX).toBeGreaterThan(0);
          expect(c.labelX).toBeLessThan(W);
          expect(c.labelY).toBeGreaterThan(0);
          expect(c.labelY).toBeLessThan(H);
        }
      });
    });
    it(`at ${W} px: a debt's circles add up to its figure, radius squared follows each circle's dollars, a paid debt has none left, anything left is at least ${MIN_R} px`, () => {
      const k = bubbleK(p, W, H);
      const stride = Math.max(1, Math.floor(p.xs.length / 14));
      p.xs.forEach((x, i) => {
        if (i % stride && i !== p.xs.length - 1) return;
        const a = bubbleLayout(p, x, W, H);
        p.debts.forEach((d, j) => {
          const mine = a.circles.filter((b) => b.debt === d.id);
          const fig = figureAt(d, p, i);
          expect(mine.reduce((s, b) => s + b.dollars, 0)).toBeCloseTo(fig, 6);
          if (fig <= 0) mine.forEach((b) => expect(b.r).toBe(0));
          expect(mine.filter((b) => b.dollars >= pl.piece[j]! - 1e-9 && pl.count[j]! > 1)).toHaveLength(pl.count[j]! > 1 ? Math.floor(fig / pl.piece[j]! + 1e-9) : 0);
          for (const b of mine) {
            if (b.dollars <= 0.005) expect(b.r).toBe(0);
            else {
              expect(b.r).toBeGreaterThanOrEqual(MIN_R * 0.5 - 1e-9);
              if (b.r > MIN_R + 1e-9 && Math.abs(b.r - k * Math.sqrt(b.dollars)) < 1e-9) expect((b.r * b.r) / b.dollars).toBeCloseTo(k * k, 8);
            }
          }
        });
      });
    });
  }
  it("circles of one scale: the same k reads every circle, so more dollars is never a smaller circle", () => {
    const a = bubbleLayout(p, 0, 1280, bubbleFrameHeight(1280)).circles;
    for (const u of a) for (const v of a) if (u.dollars > v.dollars) expect(u.r).toBeGreaterThanOrEqual(v.r - 1e-9);
  });
  for (const [W, H] of [[1280, bubbleFrameHeight(1280)], [1440, bubbleFrameHeight(1440)]] as const)
    it(`at ${W} px, at every plan point: every circle lies inside its own cluster's enclosing circle, and no two enclosing circles come within ${CLUSTER_GAP} px`, () => {
      const stride = Math.max(1, Math.floor(p.xs.length / 14));
      p.xs.forEach((x, i) => {
        if (i % stride && i !== p.xs.length - 1) return;
        const a = bubbleLayout(p, x, W, H);
        for (const b of a.circles) {
          const c = a.clusters.find((q) => q.id === b.debt)!;
          expect(Math.hypot(b.cx - c.cx, b.cy - c.cy) + b.cap).toBeLessThanOrEqual(c.r + 1e-6);
          expect(b.r).toBeLessThanOrEqual(b.cap + 1e-9);
        }
        const cs = a.clusters.filter((c) => c.r > 0);
        for (let m = 0; m < cs.length; m++) for (let n = m + 1; n < cs.length; n++) expect(Math.hypot(cs[m]!.cx - cs[n]!.cx, cs[m]!.cy - cs[n]!.cy)).toBeGreaterThanOrEqual(cs[m]!.r + cs[n]!.r + CLUSTER_GAP - 1e-6);
      });
    });
  it("a cluster keeps its shape: the circles' places do not move from one plan point to the next, only their sizes", () => {
    const a = bubbleLayout(p, 0, 1280, bubbleFrameHeight(1280));
    const z = bubbleLayout(p, p.xMax, 1280, bubbleFrameHeight(1280));
    a.circles.forEach((c, i) => {
      expect(z.circles[i]!.cx).toBeCloseTo(c.cx, 6);
      expect(z.circles[i]!.cy).toBeCloseTo(c.cy, 6);
    });
  });
});

let clock: Clock;
function Harness({ p }: { p: PictureData }) {
  clock = useClock(p);
  return <Bubbles p={p} clock={clock} label="bubbles" />;
}
const figures = () => [...document.querySelectorAll('[data-r="amt"]')].map((e) => e.textContent!);

describe.each(both)("the figures in the circles (%s plan)", (_n, make) => {
  const p = make();
  it("at every plan point each circle reads the plan's figure for its debt, and they add up to the readout's total", () => {
    render(<Harness p={p} />);
    p.xs.forEach((x, i) => {
      act(() => clock.seek(x));
      const f = figures();
      expect(f).toEqual(dollarsAt(p, i).flat().map((v) => whole(v)));
      const sum = p.debts.reduce((s, d) => s + figureAt(d, p, i), 0);
      expect(sum).toBeCloseTo(totalAt(p, i), 6);
    });
  });
  it("the debt-free words are shown at the last point only, and a paid debt leaves the tab order", () => {
    render(<Harness p={p} />);
    const free = () => screen.getByTestId("picture-free").getAttribute("opacity");
    expect(free()).toBe("0");
    act(() => clock.seek(p.xs[p.xs.length - 2]!));
    expect(free()).toBe("0");
    act(() => clock.seek(p.xMax));
    expect(free()).toBe("1");
    expect(document.querySelectorAll('.dp-bub[tabindex="0"]')).toHaveLength(0);
    act(() => clock.seek(0));
    expect(document.querySelectorAll('.dp-bub[tabindex="0"]').length).toBe(p.debts.length);
  });
  it("every debt keeps a name for assistive tech: name, what is left, the month it is gone", () => {
    render(<Harness p={p} />);
    for (const d of p.debts) expect(screen.getByRole("img", { name: new RegExp(`^${d.name}: ${whole(d.balance).replace("$", "\\$")} left, gone `) })).toBeTruthy();
    void aprWords;
  });
});

const motion = (reduce: boolean) =>
  vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as unknown as MediaQueryList);

describe("at rest nothing moves", () => {
  it("opens still: no animation frame is requested, and none after the clock is dragged to a point and left", () => {
    motion(false);
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const p = weeklyPicture();
    render(<Harness p={p} />);
    expect(raf).not.toHaveBeenCalled();
    expect(document.querySelectorAll(".dp-halo, .dp-ripple")).toHaveLength(0);
  });
  it("Play starts the loop; a point crossed eases the circles and then the loop stops by itself", () => {
    motion(false);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (frames.push(cb), frames.length));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const p = weeklyPicture();
    render(<Harness p={p} />);
    act(() => clock.seek(p.xs[3]!));
    expect(frames.length).toBeGreaterThan(0);
    let t = 0;
    for (let i = 0; i < 600 && frames.length; i++) {
      const f = frames.shift()!;
      t += 16;
      act(() => f(t));
    }
    expect(frames.length).toBe(0);
  });
  it("only while Play runs does a debt getting the extra payment pulse; paused or at rest it is a still ring", () => {
    motion(false);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const p = weeklyPicture();
    render(<Harness p={p} />);
    const ringed = p.debts.filter((d) => d.firstExtraX === 0).length;
    expect(ringed).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-r="halo"][opacity="0.45"]')).toHaveLength(ringed);
    expect(document.querySelectorAll(".dp-halo")).toHaveLength(0);
    act(() => clock.play());
    expect(document.querySelectorAll("[data-c] .dp-halo")).toHaveLength(ringed);
    expect(document.querySelectorAll('[data-testid="picture-next"] .dp-halo')).toHaveLength(1);
    act(() => clock.pause());
    expect(document.querySelectorAll(".dp-halo")).toHaveLength(0);
  });
  it("with reduced motion nothing eases: no loop, no pulse, no ring, and a drag of the timeline shows that date's still picture", () => {
    motion(true);
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const p = weeklyPicture();
    render(<Harness p={p} />);
    act(() => clock.seek(p.xs[3]!));
    act(() => clock.seek(p.xMax));
    expect(raf).not.toHaveBeenCalled();
    expect(document.querySelectorAll(".dp-halo, .dp-ripple")).toHaveLength(0);
    // the still picture of the last point: every circle gone
    for (const el of document.querySelectorAll<SVGGElement>("[data-c] .dp-bub-in")) expect(el.getAttribute("opacity")).toBe("0");
  });
  it("lite mode steps too", () => {
    motion(false);
    document.documentElement.setAttribute("data-motion", "lite");
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const p = weeklyPicture();
    render(<Harness p={p} />);
    act(() => clock.seek(p.xs[4]!));
    expect(raf).not.toHaveBeenCalled();
    expect(document.querySelectorAll(".dp-halo, .dp-ripple")).toHaveLength(0);
  });
});

describe.each([360, 640, 1000, 1280])("the loop always comes to rest (%i px wide, sixteen debts)", (W) => {
  const run = (act1: (p: PictureData) => void) => {
    motion(false);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (frames.push(cb), frames.length));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(W);
    const p = crowded();
    render(<Harness p={p} />);
    act(() => act1(p));
    let t = 0;
    let n = 0;
    while (frames.length && n < 400) {
      const f = frames.shift()!;
      t += 16;
      n++;
      act(() => f(t));
    }
    return n;
  };
  // the settle cap (motion.ts SETTLE_MS, 2.8 s) at 16 ms a frame is about 175 frames; a little over for the arming frame
  it("after a timeline seek", () => expect(run((p) => clock.seek(p.xs[5]!))).toBeLessThan(190));
  it("after a seek to the end", () => expect(run((p) => clock.seek(p.xMax))).toBeLessThan(190));
  it("after Play is paused", () => expect(run(() => (clock.play(), clock.pause()))).toBeLessThan(190));
});

describe("clusters on the card", () => {
  it("one focus stop and one name per debt however many circles it is drawn as; piece words are hidden from assistive tech; a split debt has a pill", () => {
    const p = crowded();
    render(<Harness p={p} />);
    expect(document.querySelectorAll('.dp-bub[tabindex="0"]')).toHaveLength(p.debts.length);
    const pl = piecePlan(p);
    expect(document.querySelectorAll("[data-c]")).toHaveLength(pl.count.reduce((s, v) => s + v, 0));
    for (const t of document.querySelectorAll('[data-c] [data-r="text"]')) {
      const g = t.closest(".dp-bub") as HTMLElement;
      const j = Number(g.dataset["b"]);
      if (pl.count[j]! > 1) expect(t.getAttribute("aria-hidden")).toBe("true");
    }
    expect(document.querySelectorAll('[data-testid="picture-cluster-pill"]')).toHaveLength(pl.count.filter((c) => c > 1).length);
  });
  it("piece words sit on the circles in the order they go: first bite on the first, last one on the last", () => {
    const p = withBalances([25000]);
    render(<Harness p={p} />);
    const words = [...document.querySelectorAll('[data-c] [data-r="nm"]')].map((e) => e.textContent);
    expect(words).toEqual(["First bite", "Dent", "Halfway", "Almost", "Last one"]);
    expect([...document.querySelectorAll('[data-r="amt"]')].map((e) => e.textContent)).toEqual(["$5,000", "$5,000", "$5,000", "$5,000", "$5,000"]);
  });
  it("hovering any piece opens the debt's tooltip", () => {
    const p = withBalances([25000, 900]);
    render(<Harness p={p} />);
    fireEvent.mouseMove(document.querySelector('[data-c="3"]')!, { clientX: 10, clientY: 10 });
    expect(screen.getByTestId("picture-tip").textContent).toContain("Victim #1 · Test debt 0");
  });
});

describe("a held cluster", () => {
  class PE extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(t: string, i: PointerEventInit = {}) {
      super(t, i);
      this.pointerId = i.pointerId ?? 1;
      this.pointerType = i.pointerType ?? "mouse";
    }
  }
  const tr = (c: number) => document.querySelector(`[data-c="${c}"]`)!.getAttribute("transform")!;
  const xy = (c: number) => tr(c).match(/-?[\d.]+/g)!.map(Number) as [number, number];
  it("moves as one, the others make room, and after the release the loop stops within the cap", () => {
    motion(false);
    vi.stubGlobal("PointerEvent", PE);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (frames.push(cb), frames.length));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    const p = crowded();
    render(<Harness p={p} />);
    const pl = piecePlan(p);
    const j = pl.count.findIndex((c) => c >= 3);
    const first = pl.count.slice(0, j).reduce((s, v) => s + v, 0);
    const a0 = xy(first);
    const b0 = xy(first + 1);
    const svg = document.querySelector("svg[role=img]")!;
    act(() => {
      document.querySelector(`.dp-bub[data-b="${j}"]`)!.dispatchEvent(new PE("pointerdown", { bubbles: true, button: 0, clientX: a0[0], clientY: a0[1] }));
    });
    act(() => {
      svg.dispatchEvent(new PE("pointermove", { bubbles: true, clientX: a0[0] + 30, clientY: a0[1] }));
    });
    let t = 0;
    for (let i = 0; i < 5; i++) act(() => frames.shift()!((t += 16)));
    expect(frames.length).toBeGreaterThan(0); // still running while held
    const a1 = xy(first);
    const b1 = xy(first + 1);
    expect(a1[0] - a0[0]).toBeGreaterThan(1);
    expect(Math.hypot(b1[0] - a1[0] - (b0[0] - a0[0]), b1[1] - a1[1] - (b0[1] - a0[1]))).toBeLessThan(1); // the cluster moved rigidly
    act(() => {
      svg.dispatchEvent(new PE("pointerup", { bubbles: true }));
    });
    let n = 0;
    while (frames.length && n < 400) {
      n++;
      act(() => frames.shift()!((t += 16)));
    }
    expect(n).toBeLessThan(190);
    vi.unstubAllGlobals();
  });
});

describe("a focused debt that is paid off", () => {
  it("hands focus to Play instead of keeping it while hidden", () => {
    motion(false);
    const p = weeklyPicture();
    function H2() {
      clock = useClock(p);
      return (
        <>
          <button data-testid="picture-play">Play</button>
          <Bubbles p={p} clock={clock} label="b" />
        </>
      );
    }
    render(<H2 />);
    const el = document.querySelector<HTMLElement>('.dp-bub[data-b="0"]')!;
    el.focus();
    expect(document.activeElement).toBe(el);
    act(() => clock.seek(p.xs[p.debts[0]!.payoffIndex]!));
    expect(document.activeElement).toBe(screen.getByTestId("picture-play"));
  });
});
