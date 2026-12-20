import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wholePercent, wholePercentChange } from "@workspace/avalanche-core";

describe("wholePercent", () => {
  it("rounds to the nearest whole number, it does not drop", () => {
    expect(wholePercent(50.93)).toBe(51);
    expect(wholePercent(49.5)).toBe(50);
    expect(wholePercent(49.49)).toBe(49);
  });
  it("below 100 never reads 100; above 0 never reads 0", () => {
    expect(wholePercent(99.6)).toBe(99);
    expect(wholePercent(99.99)).toBe(99);
    expect(wholePercent(0.3)).toBe(1);
    expect(wholePercent(0.001)).toBe(1);
  });
  it("0 reads 0; 100 or more reads as rounded", () => {
    expect(wholePercent(0)).toBe(0);
    expect(Object.is(wholePercent(0), 0)).toBe(true);
    expect(wholePercent(100)).toBe(100);
    expect(wholePercent(100.4)).toBe(100);
    expect(wholePercent(137.6)).toBe(138);
  });
  it("a negative rounds plainly, with no clamps and no negative zero", () => {
    expect(wholePercent(-50.93)).toBe(-51);
    expect(Object.is(wholePercent(-0.3), 0)).toBe(true);
    expect(wholePercent(-0.6)).toBe(-1);
    expect(wholePercent(-99.6)).toBe(-100);
  });
  it("not a number comes back NaN, so each call site keeps its own guard", () => {
    expect(wholePercent(NaN)).toBeNaN();
    expect(wholePercent(Infinity)).toBeNaN();
  });
});

describe("wholePercentChange (a signed change, no clamps)", () => {
  it("plain rounding: +0.3 and -0.3 read 0, never a negative zero", () => {
    expect(wholePercentChange(0.3)).toBe(0);
    expect(Object.is(wholePercentChange(-0.3), 0)).toBe(true);
  });
  it("0.5 reads 1; -0.5 reads 0 (Math.round(-0.5) is -0, so the chip was 'flat' before and still is)", () => {
    expect(wholePercentChange(0.5)).toBe(1);
    expect(Object.is(wholePercentChange(-0.5), 0)).toBe(true);
    expect(wholePercentChange(-0.6)).toBe(-1);
  });
  it("99.6 reads 100, the sign is kept, not a number is NaN", () => {
    expect(wholePercentChange(99.6)).toBe(100);
    expect(wholePercentChange(-12.4)).toBe(-12);
    expect(wholePercentChange(NaN)).toBeNaN();
  });
});

// Every whole percent on screen goes through the helper: none of these display sites floors a percentage.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const SITES = [
  "artifacts/h2budget/src/pages/debt/DebtPaidOffCard.tsx",
  "artifacts/h2budget/src/pages/budget/monthMath.ts",
  "artifacts/h2budget/src/components/viz/StackBar.tsx",
  "artifacts/h2budget/src/components/viz/RingStat.tsx",
  "artifacts/h2budget/src/pages/budget/picture/calendarModel.ts",
  "artifacts/h2budget/src/pages/budget/picture/funnelModel.ts",
  "artifacts/api-server/src/monitor/cardPlan/checks.ts",
  "artifacts/api-server/src/watch/brain/derive.ts",
];
describe("the display sites", () => {
  for (const f of SITES) {
    it(`${f.split("/").slice(-2).join("/")} reads wholePercent and never floors or rounds a percentage itself`, () => {
      const src = readFileSync(path.join(root, f), "utf8");
      expect(src).toContain("wholePercent(");
      expect(src).not.toMatch(/Math\.(floor|trunc)\([^)]*(pct|percent|\* ?100|100 ?\*)/i);
      expect(src).not.toMatch(/Math\.round\([^)]*(pct|percent|\* ?100|100 ?\*)[^)]*\)\s*\}?%/i);
      expect(src).not.toMatch(/Math\.round\([^\n]*100[^\n]*\)\}?%/);
    });
  }
});

describe("the change chip", () => {
  it("chase-insight-strip reads wholePercentChange, not the share helper", () => {
    const src = readFileSync(path.join(root, "artifacts/h2budget/src/components/chase-insight-strip.tsx"), "utf8");
    expect(src).toContain("wholePercentChange(");
    expect(src).not.toMatch(/[^e]wholePercent\(/);
  });
});
