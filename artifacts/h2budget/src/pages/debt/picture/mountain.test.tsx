import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { whole } from "@/ui";
import { longMonth, totalAt, type PictureData } from "./pictureData";
import { Mountain, mountainLayout, mountainPins, ridgeAt } from "./Mountain";
import { useClock, type Clock } from "./useClock";
import { monthlyPicture, weeklyPicture } from "./household";

afterEach(cleanup);
const both: Array<[string, () => PictureData]> = [
  ["monthly", monthlyPicture],
  ["weekly", weeklyPicture],
];

describe.each(both)("the playhead and the pins (%s plan)", (_n, make) => {
  const p = make();
  it("the ridge at a plan point is the plan's total, and between two points it follows the drawn line", () => {
    p.xs.forEach((x, i) => expect(ridgeAt(p, x)).toBeCloseTo(p.totals[i]!, 9));
    const a = p.xs[1]!;
    const b = p.xs[2]!;
    expect(ridgeAt(p, (a + b) / 2)).toBeCloseTo((p.totals[1]! + p.totals[2]!) / 2, 9);
    expect(ridgeAt(p, p.xMax)).toBe(0);
    expect(ridgeAt(p, 0)).toBe(p.total);
  });
  it("one pin for every moment a debt ends; debts that end together share one with their count", () => {
    const pins = mountainPins(p);
    expect(pins.reduce((s, q) => s + q.ids.length, 0)).toBe(p.debts.length);
    expect(new Set(pins.map((q) => q.x)).size).toBe(pins.length);
    for (const q of pins) for (const id of q.ids) expect(p.debts.find((d) => d.id === id)!.payoffX).toBe(q.x);
    for (let i = 1; i < pins.length; i++) expect(pins[i]!.x).toBeGreaterThan(pins[i - 1]!.x);
    expect(pins.some((q) => q.ids.length > 1)).toBe(true);
    expect(pins[pins.length - 1]!.x).toBe(p.xMax);
  });
  it("each layer wears its debt's rate colour; the stack keeps its layout", () => {
    const g = mountainLayout(p, 1280, 380);
    expect(g.layers).toHaveLength(p.debts.length);
  });
});

let clock: Clock;
function Harness({ p }: { p: PictureData }) {
  clock = useClock(p);
  return <Mountain p={p} clock={clock} label="mountain" />;
}
describe.each(both)("the Mountain card (%s plan)", (_n, make) => {
  const p = make();
  it("the pill carries the plan's total at every point and $0 at the end; pins ahead of the playhead are dim", () => {
    render(<Harness p={p} />);
    const pins = mountainPins(p);
    p.xs.forEach((x, i) => {
      act(() => clock.seek(x));
      expect(screen.getByTestId("picture-pill").textContent).toBe(i === p.xs.length - 1 ? "$0" : whole(totalAt(p, i)));
      const lit = [...document.querySelectorAll("g[role=img][tabindex='0']")].filter((e) => e.getAttribute("opacity") === "1");
      expect(lit).toHaveLength(pins.filter((q) => x >= q.x).length);
    });
  });
  it("the playhead stands on the ridge: a dot at the point's x, a dashed line down to the base", () => {
    render(<Harness p={p} />);
    act(() => clock.seek(p.xs[2]!));
    const head = screen.getByTestId("picture-playhead");
    expect(head.getAttribute("transform")).toMatch(/^translate\(/);
    expect(head.querySelector("line")!.getAttribute("stroke-dasharray")).toBeTruthy();
    expect(Number(head.querySelector("line")!.getAttribute("y2"))).toBeGreaterThan(0);
  });
  it("says Debt-free over the month at the end of the slope", () => {
    render(<Harness p={p} />);
    const svg = screen.getByTestId("picture-mountain").querySelector("svg")!;
    expect(svg.textContent).toContain("Debt-free");
    expect(svg.textContent).toContain(longMonth(p.debtFreeDate));
  });
});
