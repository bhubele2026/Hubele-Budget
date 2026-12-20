// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import ForecastLine from "./ForecastLine";

// ⭐ The Overview checking chart draws "Cushion $750" only where the balance line clears it by 6 px: the right end, else the left
// end, else not at all. Invented balances; the chart is 640 px wide in jsdom (its default), so the plot runs x 44 to 634.
afterEach(cleanup);
const N = 31;
const day = (i: number) => `2026-12-${String(i + 1).padStart(2, "0")}`;
const line = (low: Array<[number, number]>) =>
  Array.from({ length: N }, (_, i) => ({ date: day(i), balance: low.some(([a, b]) => i >= a && i <= b) ? 750 : 3200 }));
const label = (points: ReturnType<typeof line>) => {
  const { container } = render(<ForecastLine points={points} cushion={750} low={null} />);
  return container.querySelector('[data-testid="overview-cushion-label"]');
};

describe("ForecastLine cushion label", () => {
  it("the line clear of both ends: the label sits at the right end", () => {
    const el = label(line([[12, 16]]));
    expect(el?.textContent).toBe("Cushion $750");
    expect(el?.getAttribute("text-anchor")).toBe("end");
  });
  it("the line runs through the right end: the label moves to the left end", () => {
    const el = label(line([[24, 30]]));
    expect(el?.getAttribute("text-anchor")).toBe("start");
  });
  it("the line runs through both ends: no label is drawn", () => {
    expect(label(line([[0, 5], [24, 30]]))).toBeNull();
  });
});
