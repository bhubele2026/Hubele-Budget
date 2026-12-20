import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { DEBTS, planFor, EXTRA } from "./household";

const state: { weekly: boolean } = { weekly: false };
vi.mock("@workspace/api-client-react/features", () => ({ useGetAvalancheWeeklyPicture: () => ({ data: undefined, isLoading: false }) }));
vi.mock("../usePayoffPlan", () => ({
  usePayoffPlan: () => {
    const { sim } = planFor();
    return { debts: DEBTS, sim, extra: EXTRA, settings: { extraCadence: state.weekly ? "weekly" : "monthly" } };
  },
}));
vi.mock("@/hooks/use-card-names", () => ({ useCardNames: () => ({ debtName: (d: { name: string }) => d.name }) }));

import PicturePanel, { VIEW_KEY, headline } from "./PicturePanel";
import { buildPicture, longMonth } from "./pictureData";

const picture = () => buildPicture(planFor().sim, new Map(DEBTS.map((d) => [d.id, { name: d.name, apr: Number(d.apr) }])))!;

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  state.weekly = false;
});

describe("the Picture card", () => {
  it("opens on the Bubbles with a computed one-line headline that matches the page's total and date", () => {
    render(<PicturePanel />);
    const { sim, total } = planFor();
    const head = screen.getByTestId("picture-headline").textContent!;
    expect(head).toContain(`$${Math.round(total).toLocaleString("en-US")} today, gone by ${longMonth(sim.debtFreeDate!)}`);
    expect(screen.getByRole("button", { name: "Bubbles" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Race" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "Mountain" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("picture-bubbles")).toBeTruthy();
    expect(screen.queryByTestId("picture-sub")).toBeNull();
    expect(screen.getByRole("img", { name: /^Bubbles, one for each debt: 6 debts/ })).toBeTruthy();
  });

  it("a saved Mountain or Race still opens that view; any other saved value opens the Bubbles", () => {
    for (const [saved, testid] of [["mountain", "picture-mountain"], ["race", "picture-race"], ["bubbles", "picture-bubbles"], ["glass", "picture-bubbles"], ["", "picture-bubbles"]] as const) {
      cleanup();
      window.localStorage.setItem(VIEW_KEY, saved);
      render(<PicturePanel />);
      expect(screen.getByTestId(testid), saved).toBeTruthy();
    }
    cleanup();
    window.localStorage.removeItem(VIEW_KEY);
    render(<PicturePanel />);
    expect(screen.getByTestId("picture-bubbles")).toBeTruthy();
  });

  it("the live page opens on Bubbles for a browser that saved Mountain or Race under the old key; after that the person's own choice is remembered", () => {
    for (const old of ["mountain", "race"]) {
      cleanup();
      window.localStorage.clear();
      window.localStorage.setItem("h2.debt.picture.view", old);
      render(<PicturePanel />);
      expect(screen.getByTestId("picture-bubbles"), old).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Mountain" }));
      cleanup();
      render(<PicturePanel />);
      expect(screen.getByTestId("picture-mountain")).toBeTruthy();
    }
    expect(VIEW_KEY).not.toBe("h2.debt.picture.view");
  });

  it("mountain: the fixed sentence under the headline is cut", () => {
    render(<PicturePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Mountain" }));
    expect(document.body.textContent).not.toContain("Every card and loan is a layer");
  });

  it("the three views are Bubbles, Race, Mountain, in that order", () => {
    render(<PicturePanel />);
    const names = screen.getAllByRole("button").map((b) => b.textContent).filter((t) => ["Bubbles", "Race", "Mountain"].includes(t ?? ""));
    expect(names).toEqual(["Bubbles", "Race", "Mountain"]);
  });

  it("switches to the Race, one view at a time, and remembers the choice", () => {
    const { unmount } = render(<PicturePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Race" }));
    expect(screen.queryByTestId("picture-bubbles")).toBeNull();
    expect(screen.getByTestId("picture-race")).toBeTruthy();
    expect(window.localStorage.getItem(VIEW_KEY)).toBe("race");
    expect(screen.getByTestId("picture-headline").textContent).toBe(headline("race", picture()));
    expect(screen.getByTestId("picture-headline").textContent).toMatch(/finishes first, .* last: \d+ months in all/);
    unmount();
    render(<PicturePanel />);
    expect(screen.getByRole("button", { name: "Race" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("every debt has a mark with a name for assistive tech, and the table carries all of them", () => {
    render(<PicturePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Mountain" }));
    for (const d of DEBTS) expect(screen.getByRole("img", { name: new RegExp(`^${d.name}: \\$`) })).toBeTruthy();
    const rows = screen.getByTestId("picture-table-grid").querySelectorAll("tbody tr");
    expect(rows).toHaveLength(DEBTS.length);
    expect(screen.getByText("View as table")).toBeTruthy();
  });

  it("race: the one legend (0%, the ramp, 30% APR, Extra payment) and a lane line are there", () => {
    render(<PicturePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Race" }));
    const legend = screen.getByTestId("picture-legend").textContent!;
    expect(legend).toContain("0%");
    expect(legend).toContain("30% APR");
    expect(legend).toContain("Extra payment");
    // item 12: the sub-line "One lane for each debt." is cut
    expect(screen.queryByTestId("picture-sub")).toBeNull();
    expect(document.body.textContent).not.toContain("One lane for each debt.");
    const svg = screen.getByTestId("picture-race").querySelector("svg")!;
    expect(svg.textContent).toContain("Today");
    expect(svg.textContent).toContain("$0");
  });

  it("a weekly household with no weekly plan yet draws nothing rather than a date the page does not print", () => {
    state.weekly = true;
    const { container } = render(<PicturePanel />);
    expect(container.textContent).toBe("");
  });
});
