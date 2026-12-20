// The layout's cost is bounded: on the shape of a real weekly book (20 debts, 60 plan points) the scale search spends a small fixed number of packing
// attempts, visits no plan point, and everything per point is read lazily. Made-up names and figures only.
import { describe, expect, it } from "vitest";
import { weeklyBook } from "./fillFixture";
import { bubbleK, bubbleLayout, nextToPop, PACK_CAP, perf, EDGE, GAP, type Box } from "./bubbleLayout";

const FRAMES: Array<[number, number]> = [[1120, 500], [1192, 477], [1280, 500], [1512, 500]];

describe("the layout's operations budget (20 debts, 60 weekly points)", () => {
  for (const [W, H] of FRAMES) {
    it(`${W}x${H}: at most ${PACK_CAP} packing attempts, no plan point visited by the search, then the same answer from the cache`, () => {
      const p = weeklyBook(60);
      expect(p.xs.length).toBe(60);
      perf.packs = 0;
      perf.points = 0;
      const t0 = performance.now();
      const k = bubbleK(p, W, H);
      const ms = performance.now() - t0;
      console.log(`SEARCH ${W}x${H}: ${perf.packs} packs, ${ms.toFixed(0)} ms, k ${k.toFixed(3)}`);
      expect(perf.packs).toBeLessThanOrEqual(PACK_CAP);
      expect(perf.points).toBe(0);
      const again = perf.packs;
      expect(bubbleK(p, W, H)).toBe(k);
      bubbleLayout(p, p.xs[0]!, W, H);
      bubbleLayout(p, p.xs[0]!, W, H);
      expect(perf.packs).toBe(again);
      expect(perf.points).toBe(1);
    });
  }

  for (const [W, H] of FRAMES) {
    it(`${W}x${H}: at every one of the 60 points the tag has its place (within 10 px of the marked circle, nearest to it), nothing overlaps and all is inside the frame`, () => {
      const p = weeklyBook(60);
      const gap = (b: Box, x: number, y: number, r: number) => Math.hypot(x - Math.max(b.x - b.w / 2, Math.min(x, b.x + b.w / 2)), y - Math.max(b.y - b.h / 2, Math.min(y, b.y + b.h / 2))) - r;
      p.xs.forEach((x, i) => {
        const a = bubbleLayout(p, x, W, H);
        const live = a.circles.filter((c) => c.r > 0);
        for (const c of live) {
          expect(c.cx - c.r).toBeGreaterThanOrEqual(EDGE - 1e-6);
          expect(c.cx + c.r).toBeLessThanOrEqual(W - EDGE + 1e-6);
          expect(c.cy - c.r).toBeGreaterThanOrEqual(EDGE - 1e-6);
          expect(c.cy + c.r).toBeLessThanOrEqual(H - EDGE + 1e-6);
        }
        for (let u = 0; u < live.length; u++) for (let v = u + 1; v < live.length; v++) expect(Math.hypot(live[u]!.cx - live[v]!.cx, live[u]!.cy - live[v]!.cy), `circles at ${i}`).toBeGreaterThanOrEqual(live[u]!.r + live[v]!.r + GAP - 1e-6);
        const mk = nextToPop(p, x);
        if (!mk) return void expect(a.tag).toBeNull();
        expect(a.tag, `tag at ${i}`).not.toBeNull();
        const t = a.tag!;
        const m = a.circles[t.circle]!;
        const own = gap(t, m.cx, m.cy, m.r);
        expect(own).toBeLessThanOrEqual(10 + 1e-6);
        expect(own).toBeGreaterThanOrEqual(2 - 1e-6);
        for (const c of live) if (c !== m) expect(gap(t, c.cx, c.cy, c.r), `tag at ${i}`).toBeGreaterThan(own);
        for (const c of a.clusters) if (c.pill) expect(Math.max(Math.abs(t.x - c.pill.x) - (t.w + c.pill.w) / 2, Math.abs(t.y - c.pill.y) - (t.h + c.pill.h) / 2), `tag at ${i}`).toBeGreaterThan(own);
      });
    });
  }
});
