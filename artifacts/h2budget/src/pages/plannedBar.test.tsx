// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PlannedBar } from "./command-center";

// jsdom lays nothing out, so this pins the rule the browser lays out: every non-empty segment shares the row by
// flex-grow (never a fixed percentage plus gaps), may shrink, and keeps a 3 px floor. Real widths were measured headless.
const segs = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>("[data-seg]"));
const flexOf = (e: HTMLElement) => e.style.flex.replace(/\s+/g, " ");

afterEach(cleanup);

describe("PlannedBar", () => {
  it.each([
    [95, 4, 1, 100, ["done", "upcoming", "late"]],
    [0, 0, 1, 1, ["late"]],
    [1, 0, 0, 1, ["done"]],
    [33, 33, 34, 100, ["done", "upcoming", "late"]],
    [0, 0, 0, 0, []],
  ])("%i/%i/%i of %i: one segment per non-zero count, sized by that count, none fixed-width, a 3 px floor", (d, u, l, t, want) => {
    const { container } = render(<PlannedBar done={d} upcoming={u} late={l} total={t} />);
    const s = segs(container);
    expect(s.map((e) => e.dataset.seg)).toEqual(want);
    for (const e of s) {
      const n = Number(e.dataset.seg === "done" ? d : e.dataset.seg === "upcoming" ? u : l);
      expect(flexOf(e)).toBe(`${n} 1 0%`);
      expect(e.style.width).toBe("");
      expect(e.className).toContain("min-w-[3px]");
      expect(e.className).not.toContain("shrink-0");
    }
  });
  it("what the three segments do not cover stays empty track, so the bar still reads against the whole", () => {
    const { container } = render(<PlannedBar done={95} upcoming={4} late={1} total={120} />);
    const spacer = container.querySelector<HTMLElement>('[data-testid="br-planned-bar"] > span[aria-hidden]');
    expect(spacer && flexOf(spacer)).toBe("20 1 0%");
  });
  it("the track clips nothing it should show and keeps its label", () => {
    const { getByTestId } = render(<PlannedBar done={3} upcoming={1} late={0} total={4} />);
    expect(getByTestId("br-planned-bar").getAttribute("aria-label")).toBe("3 of 4 done");
  });
});
