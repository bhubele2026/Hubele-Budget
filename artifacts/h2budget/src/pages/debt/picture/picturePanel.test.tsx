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
  it("opens on the Mountain with a computed one-line headline that matches the page's total and date", () => {
    render(<PicturePanel />);
    const { sim, total } = planFor();
    const head = screen.getByTestId("picture-headline").textContent!;
    expect(head).toContain(`$${Math.round(total).toLocaleString("en-US")} today, gone by ${longMonth(sim.debtFreeDate!)}`);
    expect(screen.getByRole("button", { name: "Mountain" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Race" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("picture-mountain")).toBeTruthy();
    expect(screen.getByRole("img", { name: /Stacked area of 6 debts/ })).toBeTruthy();
  });

  it("switches to the Race, one view at a time, and remembers the choice", () => {
    const { unmount } = render(<PicturePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Race" }));
    expect(screen.queryByTestId("picture-mountain")).toBeNull();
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
    for (const d of DEBTS) expect(screen.getByRole("img", { name: new RegExp(`^${d.name}: \\$`) })).toBeTruthy();
    const rows = screen.getByTestId("picture-table-grid").querySelectorAll("tbody tr");
    expect(rows).toHaveLength(DEBTS.length);
    expect(screen.getByText("View as table")).toBeTruthy();
  });

  it("race: the legend and the debt-free label are there", () => {
    render(<PicturePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Race" }));
    expect(screen.getAllByText("Minimum payment only").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Debt-free, /).length).toBeGreaterThan(0);
  });

  it("a weekly household with no weekly plan yet draws nothing rather than a date the page does not print", () => {
    state.weekly = true;
    const { container } = render(<PicturePanel />);
    expect(container.textContent).toBe("");
  });
});
