import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildWeeklyPicture, type WeeklyPictureInput } from "./pictureData";
import { Bubbles } from "./Bubbles";
import { Race } from "./Race";
import { Mountain } from "./Mountain";
import { PictureTable } from "./PicturePanel";
import { useClock, type Clock } from "./useClock";
import { weeklyPicture } from "./household";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Made up: a higher-rate card and a lower-rate card are both gone on the first payment day; the lower one is listed first.
const INPUT: WeeklyPictureInput = {
  today: "2026-11-10",
  weeks: ["2026-11-13", "2026-11-20", "2026-11-27"],
  debts: [
    { debtId: "v1", name: "Birch card", apr: 0.2624, balance: 700, owed: [0, 0, 0], firstExtraWeek: 0, payoffDate: "2026-11-13" },
    { debtId: "v2", name: "Orchard Rewards Card", apr: 0.2949, balance: 640, owed: [0, 0, 0], firstExtraWeek: 0, payoffDate: "2026-11-13" },
    { debtId: "v3", name: "Alder card", apr: 0.2949, balance: 500, owed: [0, 0, 0], firstExtraWeek: 0, payoffDate: "2026-11-13" },
    { debtId: "v4", name: "Slow loan", apr: 0.05, balance: 3000, owed: [2000, 1000, 0], firstExtraWeek: 1, payoffDate: "2026-11-27" },
  ],
  debtFreeDate: "2026-11-27",
  ranOutOfTime: false,
};
const info = new Map(INPUT.debts.map((d) => [d.debtId, { name: d.name, apr: d.apr }]));

describe("victim order", () => {
  const p = buildWeeklyPicture(INPUT, info)!;
  it("debts gone the same day go higher rate first, then by name; the slower loan is last", () => {
    expect(p.debts.map((d) => d.name)).toEqual(["Alder card", "Orchard Rewards Card", "Birch card", "Slow loan"]);
    expect(p.debts[0]!.apr).toBeGreaterThan(p.debts[2]!.apr);
  });
  it("the higher-rate card is victim #1 in the tooltip, on the Race lane and in the table's first column", () => {
    let clock!: Clock;
    function Both() {
      clock = useClock(p);
      return (
        <>
          <Race p={p} clock={clock} label="race" />
          <PictureTable p={p} view="bubbles" />
        </>
      );
    }
    render(<Both />);
    const lanes = document.querySelectorAll(".dp-lane");
    fireEvent.focus(lanes[0]!);
    expect(screen.getByTestId("picture-tip").textContent).toContain("Victim #1 · Alder card");
    const rows = [...screen.getByTestId("picture-table-grid").querySelectorAll("tbody tr")];
    expect(rows.map((r) => r.querySelector("td")!.textContent)).toEqual(["1", "2", "3", "4"]);
    expect(screen.getByTestId("picture-table-grid").querySelector("thead th")!.textContent).toBe("#");
    const nums = [...document.querySelectorAll("[data-testid=picture-race] svg > g > text")].map((t) => t.textContent);
    void nums;
    expect(document.querySelector('[data-testid="picture-race"]')!.textContent).toContain("1Alder card");
  });
});

describe("the other tooltips", () => {
  it("a bubble's tooltip title is Victim #n · name, and a Mountain layer's too", () => {
    const p = weeklyPicture();
    let clock!: Clock;
    function B() {
      clock = useClock(p);
      return (
        <>
          <Bubbles p={p} clock={clock} label="b" />
        </>
      );
    }
    render(<B />);
    fireEvent.focus(document.querySelector('.dp-bub[data-b="1"]')!);
    expect(screen.getByTestId("picture-tip").textContent).toContain(`Victim #2 · ${p.debts[1]!.name}`);
    cleanup();
    function M() {
      clock = useClock(p);
      return <Mountain p={p} clock={clock} label="m" />;
    }
    render(<M />);
    void act;
    const layer = [...document.querySelectorAll("path[aria-label]")].find((e) => e.getAttribute("aria-label")!.startsWith(p.debts[2]!.name))!;
    fireEvent.focus(layer);
    expect(screen.getByTestId("picture-tip").textContent).toContain(`Victim #3 · ${p.debts[2]!.name}`);
  });
});
