// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import PayoffLine from "./PayoffLine";

const DATA = [
  { month: "2027-01-01", balance: 1000 },
  { month: "2027-02-01", balance: 600 },
  { month: "2027-03-01", balance: 0 },
];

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
});
