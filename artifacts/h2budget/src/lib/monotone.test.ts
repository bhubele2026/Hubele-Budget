import { describe, expect, it } from "vitest";
import { monotonePath, monotoneSlopes, type Pt } from "./monotone";

// Made-up balances: a paycheck step up, a slide down, a flat stretch and a low point.
const PTS: Pt[] = [
  [0, 100],
  [10, 100],
  [20, 40],
  [30, 40],
  [40, 90],
  [50, 90],
  [60, 20],
  [70, 60],
];

/** Evaluate segment k of the cubic Hermite curve at t in 0..1 (the same maths the path's Béziers encode). */
function at(pts: readonly Pt[], m: number[], k: number, t: number): number {
  const [x0, y0] = pts[k]!;
  const [x1, y1] = pts[k + 1]!;
  const h = x1 - x0;
  const h00 = 2 * t ** 3 - 3 * t ** 2 + 1;
  const h10 = t ** 3 - 2 * t ** 2 + t;
  const h01 = -2 * t ** 3 + 3 * t ** 2;
  const h11 = t ** 3 - t ** 2;
  return h00 * y0 + h10 * h * m[k]! + h01 * y1 + h11 * h * m[k + 1]!;
}

describe("monotone cubic path", () => {
  it("never leaves the band between two neighbouring points (no overshoot)", () => {
    const m = monotoneSlopes(PTS);
    for (let k = 0; k < PTS.length - 1; k++) {
      const lo = Math.min(PTS[k]![1], PTS[k + 1]![1]) - 1e-9;
      const hi = Math.max(PTS[k]![1], PTS[k + 1]![1]) + 1e-9;
      for (let i = 0; i <= 50; i++) {
        const y = at(PTS, m, k, i / 50);
        expect(y).toBeGreaterThanOrEqual(lo);
        expect(y).toBeLessThanOrEqual(hi);
      }
    }
  });

  it("keeps the lowest point exact and flat stretches flat", () => {
    const m = monotoneSlopes(PTS);
    const all: number[] = [];
    for (let k = 0; k < PTS.length - 1; k++) for (let i = 0; i <= 20; i++) all.push(at(PTS, m, k, i / 20));
    expect(Math.min(...all)).toBeCloseTo(20, 9);
    expect(Math.max(...all)).toBeCloseTo(100, 9);
    // 0..10 is flat at 100: both ends have zero slope.
    expect(m[0]).toBe(0);
    expect(m[1]).toBe(0);
  });

  it("passes through every point and writes a path of one curve per gap", () => {
    const path = monotonePath(PTS);
    expect(path.startsWith("M0,100 C")).toBe(true);
    expect(path.match(/C/g)).toHaveLength(PTS.length - 1);
    for (const [x, y] of PTS) expect(path).toContain(`${x},${y}`);
  });

  it("handles none, one and two points", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([[3, 4]])).toBe("M3,4");
    expect(monotonePath([[0, 0], [3, 3]])).toBe("M0,0 C1,1 2,2 3,3");
  });
});
