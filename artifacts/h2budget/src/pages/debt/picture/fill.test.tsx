// The picture FILLS its frame: on a book of 20 debts (nine split into 4 to 9 pieces, three Paid, eight singles under $1,000, long names) the scale is the
// largest at which every cluster box fits (a bisection, not a climb that stops at the first miss), and the "Next" tag has a place reserved in its box so it
// never limits the scale. Made-up names and figures only.
import { describe, expect, it } from "vitest";
import type { PictureData } from "./pictureData";
import { withPaidDebts } from "./pictureData";
import { bubbleLayout, bubbleDebts, piecePlan, nextToPop, EDGE, GAP, shortName, type Box, type BubbleLayout } from "./bubbleLayout";
import { weeklyPicture } from "./household";

const SPLIT = [20000, 12500, 8200, 6400, 3000, 2600, 9000, 45000, 16000];
const SINGLES = [940, 880, 720, 640, 510, 430, 330, 215];
const NAMES = ["Harbor Freight Account", "Maple Street Rewards", "Cedar Hollow Visa Signature", "Pine Ridge Auto Loan", "Northwind Store Card", "Willow Creek Credit", "Summit Student Loan", "Evergreen Equipment", "Lakeside Term Loan", "Sofa financing plan", "Fridge plan 2026", "Camera lens plan", "Standing desk plan", "Speaker plan 2025", "Orchard Rewards Card", "Dental plan family", "Phone installment plan"];
export function bookPlan(paidNames = ["Willow Store Card", "Fernbank Personal Loan", "Rewards Visa Retired"], names?: string[]): PictureData {
  const base = weeklyPicture();
  const n = base.xs.length;
  const bals = [...SPLIT, ...SINGLES];
  const debts = bals.map((b, i) => ({
    ...base.debts[0]!,
    id: `b${i}`,
    name: names?.[i] ?? NAMES[i % NAMES.length]!,
    apr: 0.3 * ((i * 3) % 7) / 6,
    balance: b,
    basis: b,
    // each runs down at its own pace and is gone at its own point
    series: base.xs.map((_, j) => Math.max(0, b * (1 - j / Math.max(2, n - 1 - ((i * 5) % 20))))),
    payoffIndex: Math.min(n - 1, Math.max(2, n - 1 - ((i * 5) % 20))),
    firstExtraX: null,
  }));
  const p: PictureData = { ...base, real: base.xs.map(() => true), debts, total: bals.reduce((s, v) => s + v, 0), totals: base.xs.map((_, j) => debts.reduce((t, d) => t + d.series[j]!, 0)) };
  const done = paidNames.map((name, i) => ({ id: `paid${i}`, name, balance: "0", originalBalance: String(3000 + i * 1500), status: "archived", lastBalanceUpdate: `2026-0${i + 1}-01` }));
  return withPaidDebts(p, done as never);
}

const hitsCircle = (r: Box, cx: number, cy: number, rad: number) => {
  const qx = Math.max(r.x - r.w / 2, Math.min(cx, r.x + r.w / 2));
  const qy = Math.max(r.y - r.h / 2, Math.min(cy, r.y + r.h / 2));
  return Math.hypot(cx - qx, cy - qy) < rad - 1e-6;
};
const hitsRect = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1e-6 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1e-6;

// What the same book gave BEFORE (rows of pill-wide boxes, a scale held down by the Next tag): the biggest piece radius at point 0.
const BEFORE: Record<number, number> = { 1120: 25.1, 1280: 25.2, 1512: 35.8 };

describe("the book: 20 debts, nine split, three paid, eight singles", () => {
  const p = bookPlan();
  const pl = piecePlan(p);
  it("is the shape asked for", () => {
    expect(p.debts.length).toBe(17);
    expect(p.paidDebts.length).toBe(3);
    expect(pl.count.slice(0, 9).every((c) => c >= 4 && c <= 10)).toBe(true);
    expect(pl.count.slice(9, 17).every((c) => c === 1)).toBe(true);
  });
  for (const W of [1120, 1280, 1512]) {
    const H = 500;
    describe(`frame ${W}x${H}`, () => {
      it("the biggest piece is at least 1.5x what the row layout gave (printed)", () => {
        const maxR = Math.max(...bubbleLayout(p, p.xs[0]!, W, H).circles.map((c) => c.r));
        console.log(`BIGGEST ${W}x${H}: before ${BEFORE[W]} px, after ${maxR.toFixed(1)} px`);
        expect(maxR).toBeGreaterThanOrEqual(BEFORE[W]! * 1.5);
      });
      it("at every plan point nothing overlaps (circles, rings, pills, the tag) and everything is inside the frame", () => {
        p.xs.forEach((x, i) => {
          const a: BubbleLayout = bubbleLayout(p, x, W, H);
          const live = a.circles.filter((c) => c.r > 0);
          for (const c of live) {
            expect(c.cx - c.r).toBeGreaterThanOrEqual(EDGE - 1e-6);
            expect(c.cx + c.r).toBeLessThanOrEqual(W - EDGE + 1e-6);
            expect(c.cy - c.r).toBeGreaterThanOrEqual(EDGE - 1e-6);
            expect(c.cy + c.r).toBeLessThanOrEqual(H - EDGE + 1e-6);
          }
          for (let u = 0; u < live.length; u++) for (let v = u + 1; v < live.length; v++) expect(Math.hypot(live[u]!.cx - live[v]!.cx, live[u]!.cy - live[v]!.cy), `circles at ${i}`).toBeGreaterThanOrEqual(live[u]!.r + live[v]!.r + GAP - 1e-6);
          const boxes: Array<{ b: Box; id: string }> = [];
          for (const c of a.clusters) if (c.pill) boxes.push({ b: c.pill, id: c.id });
          if (a.tag) boxes.push({ b: a.tag, id: a.circles[a.tag.circle]!.debt });
          for (const { b, id } of boxes) {
            expect(b.x - b.w / 2).toBeGreaterThanOrEqual(EDGE - 1e-6);
            expect(b.x + b.w / 2).toBeLessThanOrEqual(W - EDGE + 1e-6);
            expect(b.y - b.h / 2).toBeGreaterThanOrEqual(EDGE - 1e-6);
            expect(b.y + b.h / 2).toBeLessThanOrEqual(H - EDGE + 1e-6);
            for (const c of a.circles) {
              if (c.r > 0) expect(hitsCircle(b, c.cx, c.cy, c.r), `label over a circle at ${i}`).toBe(false);
              if (c.debt !== id && c.cap > 0) expect(hitsCircle(b, c.cx, c.cy, c.cap), `label over another debt's ring at ${i}`).toBe(false);
            }
          }
          for (let u = 0; u < boxes.length; u++) for (let v = u + 1; v < boxes.length; v++) expect(hitsRect(boxes[u]!.b, boxes[v]!.b), `labels overlap at ${i}`).toBe(false);
        });
      });
      it("every pill belongs to its cluster's shape: nearest cluster is its own, directly above (else below), centred on it, within 8 px of its circle", () => {
        p.xs.forEach((x, i) => {
          const a = bubbleLayout(p, x, W, H);
          for (const c of a.clusters) {
            if (!c.pill) continue;
            const b = c.pill;
            const gapTo = (o: (typeof a.clusters)[number]) => Math.max(0, Math.hypot(o.cx - Math.max(b.x - b.w / 2, Math.min(o.cx, b.x + b.w / 2)), o.cy - Math.max(b.y - b.h / 2, Math.min(o.cy, b.y + b.h / 2))) - o.r);
            const own = gapTo(c);
            for (const o of a.clusters) if (o !== c && o.r > 0) expect(gapTo(o), `${c.id} pill is nearer to ${o.id} at ${i}`).toBeGreaterThan(own);
            const above = b.y < c.cy;
            const vgap = above ? c.cy - c.r - (b.y + b.h / 2) : b.y - b.h / 2 - (c.cy + c.r);
            expect(vgap, `vertical gap ${c.id} at ${i}`).toBeGreaterThanOrEqual(-1e-6);
            expect(vgap, `vertical gap ${c.id} at ${i}`).toBeLessThanOrEqual(8);
            const clamped = b.x - b.w / 2 <= EDGE + 1e-6 || b.x + b.w / 2 >= W - EDGE - 1e-6;
            if (!clamped) expect(Math.abs(b.x - c.cx), `pill centred on ${c.id}`).toBeLessThanOrEqual(1e-6);
            else expect(b.x, `clamped pill still over ${c.id}`).toBeGreaterThanOrEqual(c.cx - c.r - b.w / 2);
            if (!above) expect(c.cy - c.r - b.h - 4 - 0, "below only when no room above").toBeLessThan(EDGE + 1e-6);
          }
        });
      });
      it("the Next tag at EVERY plan point: within 10 px of the marked circle, which is the nearest circle to it, and nearer to it than to any pill", () => {
        let marked = 0;
        p.xs.forEach((x, i) => {
          const a = bubbleLayout(p, x, W, H);
          if (!nextToPop(p, x)) return;
          marked++;
          expect(a.tag, `tag at ${i}`).not.toBeNull();
          const t = a.tag!;
          const gapC = (c: { cx: number; cy: number }, r: number) => {
            const qx = Math.max(t.x - t.w / 2, Math.min(c.cx, t.x + t.w / 2));
            const qy = Math.max(t.y - t.h / 2, Math.min(c.cy, t.y + t.h / 2));
            return Math.hypot(c.cx - qx, c.cy - qy) - r;
          };
          const own = gapC(a.circles[t.circle]!, a.circles[t.circle]!.r);
          expect(own, `gap to the marked circle at ${i}`).toBeLessThanOrEqual(10 + 1e-6);
          a.circles.forEach((c, ci) => {
            if (ci !== t.circle && c.r > 0) expect(gapC(c, c.r), `another circle is nearer the tag at ${i}`).toBeGreaterThan(own);
          });
          for (const c of a.clusters) if (c.pill) expect(Math.max(Math.abs(t.x - c.pill.x) - (t.w + c.pill.w) / 2, Math.abs(t.y - c.pill.y) - (t.h + c.pill.h) / 2), `a pill is nearer the tag at ${i}`).toBeGreaterThan(own);
        });
        expect(marked).toBeGreaterThan(5);
      });
      it("two pills of different clusters are never within 12 px vertically while overlapping sideways, and no two pills read the same unless the names are the same", () => {
        const a = bubbleLayout(p, p.xs[0]!, W, H);
        const cs = a.clusters.filter((c) => c.pill);
        for (let u = 0; u < cs.length; u++) {
          for (let v = u + 1; v < cs.length; v++) {
            const b1 = cs[u]!.pill!;
            const b2 = cs[v]!.pill!;
            const dx = Math.abs(b1.x - b2.x) - (b1.w + b2.w) / 2;
            const dy = Math.abs(b1.y - b2.y) - (b1.h + b2.h) / 2;
            if (dx < 0) expect(dy, `${cs[u]!.id} and ${cs[v]!.id} read as one label`).toBeGreaterThanOrEqual(12 - 1e-6);
          }
        }
        const byLabel = new Map<string, Set<string>>();
        const all = bubbleDebts(p);
        for (const c of cs) {
          const nm = all.find((d) => d.id === c.id)!.name;
          byLabel.set(c.label, (byLabel.get(c.label) ?? new Set()).add(nm));
        }
        for (const [l, names] of byLabel) expect(names.size, `pills read "${l}"`).toBe(1);
        for (const c of cs) if (c.label.length < all.find((d) => d.id === c.id)!.name.length) expect(c.label.replace(/ [\u00b7\u2022]{2}\d+$/, "").replace(/\u2026$/, "").length, c.label).toBeGreaterThanOrEqual(4);
      });
      it("the arrangement uses the frame: at least 80% of its height or 90% of its width, (the scale is the largest at which the labels and circles fit)", () => {
        const a = bubbleLayout(p, p.xs[0]!, W, H);
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        const grow = (x: number, y: number, rx: number, ry: number) => ((x0 = Math.min(x0, x - rx)), (x1 = Math.max(x1, x + rx)), (y0 = Math.min(y0, y - ry)), (y1 = Math.max(y1, y + ry)));
        for (const c of a.circles) if (c.cap > 0) grow(c.cx, c.cy, c.cap, c.cap);
        for (const c of a.clusters) if (c.pill) grow(c.pill.x, c.pill.y, c.pill.w / 2, c.pill.h / 2);
        const max = Math.max(...a.circles.map((c) => c.cap));
        expect((y1 - y0 >= 0.8 * H) || (x1 - x0 >= 0.9 * W), `extent ${(x1 - x0).toFixed(0)}x${(y1 - y0).toFixed(0)} of ${W}x${H} (biggest ring ${max.toFixed(0)})`).toBe(true);
      });
    });
  }
});

describe("names cut per pill, never losing what tells debts apart", () => {
  const SIM = ["Harbor Bank Silverline \u00b7\u00b71234", "Harbor Bank Platinum \u00b7\u00b75678", "Harbor Bank Hardware \u00b7\u00b79012"];
  for (const W of [1120, 1280, 1512]) {
    it(`three paid debts sharing their first 11 letters read three different pills at ${W}`, () => {
      const p = bookPlan(SIM);
      const a = bubbleLayout(p, p.xs[0]!, W, 500);
      const cs = a.clusters.filter((c) => c.id.startsWith("paid"));
      const labels = cs.map((c) => c.label);
      expect(labels).toHaveLength(3);
      expect(new Set(labels).size).toBe(3);
      cs.forEach((c) => expect(c.label.endsWith(SIM[Number(c.id.slice(4))]!.slice(-6))).toBe(true));
    });
  }
  it("the cut: the mask stays, a word boundary is used, never ends on a space, comma or opening bracket, floor 18 means 18 letters at most before the ellipsis", () => {
    expect(shortName("Harbor Bank Silverline \u00b7\u00b71234", 20)).toBe("Harbor Bank Silverl\u2026 \u00b7\u00b71234");
    expect(shortName("Harbor Bank Silverline Extra \u00b7\u00b71234", 26)).toBe("Harbor Bank Silverline\u2026 \u00b7\u00b71234");
    expect(shortName("Harbor Bank Silverline Extra", 18)).toBe("Harbor Bank Silverline\u2026");
    expect(shortName("Harbor Bank Silverline Extra", 18).replace("\u2026", "").length).toBeGreaterThanOrEqual(18);
    expect(shortName("Cedar Hollow Bank (joint), account", 18)).toMatch(/[^ ,(]\u2026$/);
    expect(shortName("Short name", 18)).toBe("Short name");
    expect(shortName("Card A \u2022\u20221007", 18)).toBe("Card A \u2022\u20221007");
  });
});
