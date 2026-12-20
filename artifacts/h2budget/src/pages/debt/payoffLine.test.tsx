// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import PayoffLine from "./PayoffLine";

const DATA = [
  { month: "2027-01-01", balance: 1000 },
  { month: "2027-02-01", balance: 600 },
  { month: "2027-03-01", balance: 0 },
];

describe("PayoffLine with no payoff date", () => {
  it("a point with no balance is never drawn: no NaN anywhere, and fewer than two real points is the empty state", () => {
    const bad = [
      { month: "2027-01-01", balance: 1000 },
      { month: "2027-02-01", balance: Number.NaN },
      { month: "2027-03-01", balance: 0 },
    ];
    const some = render(<PayoffLine data={bad} />);
    expect(some.container.innerHTML).not.toMatch(/NaN/);
    expect(some.container.querySelector("g.line-draw path")).not.toBeNull();
    some.unmount();
    const none = render(<PayoffLine data={[{ month: "2027-01-01", balance: Number.NaN }, { month: "2027-02-01", balance: Number.NaN }]} />);
    expect(none.container.innerHTML).not.toMatch(/NaN/);
    expect(none.container.querySelector("path")).toBeNull();
    expect(none.container.querySelector('[data-testid="payoff-line-empty"]')).not.toBeNull();
  });
});

describe("PayoffLine", () => {
  it("draws one smooth line inside the draw clip, a fill and four-or-fewer date labels, with no chart library", () => {
    const { container } = render(<PayoffLine data={DATA} />);
    expect(container.querySelector("g.line-draw path")?.getAttribute("d")).toMatch(/^M[\d.,]+ C/);
    expect(container.querySelector("path.fill-fade")).not.toBeNull();
    expect(container.querySelector(".recharts-surface")).toBeNull();
    expect(container.querySelectorAll("text").length).toBe(3);
  });
  it("on the hero tile the line takes the hero ink", () => {
    const { container } = render(<PayoffLine data={DATA} hero />);
    expect(container.querySelector("g.line-draw path")?.getAttribute("class")).toContain("stroke-hero-line");
  });

  describe("reading a point", () => {
    const pick = (c: HTMLElement) => c.querySelector('[data-testid="payoff-line-pick"] text')?.textContent ?? null;
    // jsdom lays nothing out: the chart is 640 wide with 22 px padding, so x = 22 / 320 / 618 are the three data points.
    const at = (x: number, pointerType: string) => ({ clientX: x, pointerType });
    it("a tap reads the nearest month and figure, and the reading stays after the finger lifts", () => {
      const { container } = render(<PayoffLine data={DATA} />);
      const svg = container.querySelector("svg")!;
      fireEvent.pointerDown(svg, at(320, "touch"));
      expect(pick(container)).toBe("Feb 1, 2027 · $600 left");
      fireEvent.pointerUp(svg, at(320, "touch"));
      fireEvent.pointerLeave(svg, at(320, "touch"));
      expect(pick(container)).toBe("Feb 1, 2027 · $600 left");
      fireEvent.pointerDown(svg, at(618, "touch"));
      expect(pick(container)).toBe("Mar 1, 2027 · $0 left");
      fireEvent.pointerDown(svg, at(22, "touch"));
      expect(pick(container)).toBe("Jan 1, 2027 · $1,000 left");
    });
    it("a touch reading clears on a tap outside the chart", () => {
      const { container } = render(<PayoffLine data={DATA} />);
      fireEvent.pointerDown(container.querySelector("svg")!, at(320, "touch"));
      expect(pick(container)).not.toBeNull();
      fireEvent.pointerDown(document.body, at(0, "touch"));
      expect(pick(container)).toBeNull();
    });
    it("the mouse reads while over the chart and clears when it leaves", () => {
      const { container } = render(<PayoffLine data={DATA} />);
      const svg = container.querySelector("svg")!;
      fireEvent.pointerMove(svg, at(618, "mouse"));
      expect(pick(container)).toBe("Mar 1, 2027 · $0 left");
      fireEvent.pointerLeave(svg, at(618, "mouse"));
      expect(pick(container)).toBeNull();
    });
    it("the chart lets the page scroll vertically (touch-action pan-y)", () => {
      const { container } = render(<PayoffLine data={DATA} />);
      expect(container.querySelector("svg")!.style.touchAction).toBe("pan-y");
    });
    it("the reading is keyed by its date: a refetch that adds an earlier row keeps the same month", () => {
      const { container, rerender } = render(<PayoffLine data={DATA} />);
      fireEvent.pointerDown(container.querySelector("svg")!, at(320, "touch"));
      rerender(<PayoffLine data={[{ month: "2026-12-01", balance: 1400 }, ...DATA]} />);
      expect(pick(container)).toBe("Feb 1, 2027 · $600 left");
    });
  });
});
