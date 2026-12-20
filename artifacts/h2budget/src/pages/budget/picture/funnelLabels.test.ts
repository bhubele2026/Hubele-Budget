import { describe, expect, it } from "vitest";
import { bandBottom, bandTop, dollarsAt, halfAt, shapeFor, surfaceY } from "./funnelGeometry";

// A layer's figure never has the liquid's surface cutting through it (where the band has room to move it), at any width.
describe("the funnel's figure labels clear the liquid", () => {
  for (const width of [808, 968]) {
    const s = shapeFor(width - 384, 3, false);
    it(`at ${width} px wide, no figure straddles the surface when it can stand clear`, () => {
      for (let i = 0; i < 3; i++) {
        for (let n = 0; n <= 20; n++) {
          const level = n / 20;
          const { y, size } = dollarsAt(s, i, 6, level);
          expect(y - size * 0.5).toBeGreaterThanOrEqual(bandTop(s, i));
          expect(y + size * 0.5).toBeLessThanOrEqual(bandBottom(s, i) + 4);
          if (level < 0.002) continue;
          const surf = surfaceY(s, i, level);
          const ry = (s.ry * halfAt(s, surf)) / halfAt(s, bandTop(s, i));
          const moved = Math.abs(y - ((bandTop(s, i) + bandBottom(s, i)) / 2 + 3)) > 0.5;
          const straddles = Math.abs(y - surf) < ry + size * 0.5;
          // a 70 px band has no clear place for a 22 px figure only while the surface is in its middle third (about 0.3 to 0.6)
          if (level <= 0.28 || level >= 0.66) expect(straddles).toBe(false);
          if (moved) expect(straddles).toBe(false);
        }
      }
    });
  }
  it("an empty glass keeps its figure in the middle", () => {
    const s = shapeFor(500, 3, false);
    expect(dollarsAt(s, 1, 5, 0).y).toBeCloseTo((bandTop(s, 1) + bandBottom(s, 1)) / 2 + 3, 5);
  });
});
