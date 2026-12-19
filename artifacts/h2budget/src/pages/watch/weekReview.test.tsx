import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, cleanup, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// (Watch W7) The "Last week" card from a mocked hook: the lines, the total, the debt, the wins (or "No wins"), the plan
// line; hidden with no review; calm wording; every figure the server's.

let data: unknown;
let seenOpts: { query?: { staleTime?: number; gcTime?: number } } | undefined;
vi.mock("@workspace/api-client-react/features", () => ({
  useGetWatchReview: (opts?: { query?: { staleTime?: number; gcTime?: number } }) => {
    seenOpts = opts;
    return { data, isLoading: false, isError: false };
  },
}));

import WeekReview from "./WeekReview";

const review = {
  weekStart: "2026-12-06",
  weekEnd: "2026-12-12",
  lines: [
    { name: "Groceries", amount: 90, spent: 85 },
    { name: "Dining", amount: 60, spent: 75 },
    { name: "Fun", amount: 40, spent: 40 },
    { name: "Gas", amount: 50, spent: 51 },
    { name: "Home", amount: 30, spent: 20 },
  ],
  total: { spent: 271, amount: 270 },
  debtChange: 700,
  debtPaid: 350,
  wins: [
    { kind: "debt_down", amount: 700 },
    { kind: "line_under", names: ["Groceries", "Fun", "Home"] },
  ],
  plan: { kind: "repeat_charge", name: "Streamly", monthly: 18, daysSooner: 31, monthsSooner: 1, getsOutOfDebt: false },
};

beforeEach(() => {
  data = { review };
  seenOpts = undefined;
});
afterEach(cleanup);


// The pop-ups use the page's query client, as in the app.
const render = (ui: React.ReactElement, opts?: Parameters<typeof rtlRender>[1]) =>
  rtlRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>, ...opts });

describe("Last week card", () => {
  it("draws the lines, the total, the debt, the wins and the plan from the stored review", () => {
    render(<WeekReview />);
    const card = screen.getByTestId("watch-review");
    expect(within(card).getByText("Last week")).toBeTruthy();
    expect((card.textContent ?? "").replace(/\s+/g, " ")).toContain("of $270");
    expect(screen.getByTestId("watch-review-range").textContent).toBe("Dec 6 to Dec 12 · $1 over");
    expect(screen.getByTestId("watch-review-line-1").textContent).toContain("$75");
    expect(screen.getByTestId("watch-review-line-1").textContent).toContain("of $60");
    expect(screen.getByTestId("watch-review-line-3").textContent).toContain("$51");
    expect(screen.getByTestId("watch-review-line-3").textContent).toContain("of $50");
    expect(screen.getAllByRole("img").map((e) => e.getAttribute("aria-label"))).toEqual(["Within", "Over", "Within", "Over", "Within"]);
    expect(screen.getByTestId("watch-review-debt").textContent).toBe("$700 lower than a week before, $350 paid");
    const wins = screen.getByTestId("watch-review-wins").textContent!;
    expect(wins).toContain("Debt is $700 lower than a week before.");
    expect(wins).toContain("Groceries, Fun, Home finished at or under their amount.");
    expect(wins).not.toContain("Gas");
    expect(wins).not.toContain("Dining");
    expect(screen.getByTestId("watch-review-plan").textContent).toBe("Cut Streamly: $18 a month. Debt-free 1 month sooner.");
  });

  it("says plainly when there was no win, and names none", () => {
    data = { review: { ...review, wins: [], debtChange: -120, debtPaid: null } };
    render(<WeekReview />);
    expect(screen.getByTestId("watch-review-wins").textContent).toBe("No wins last week.");
    expect(screen.getByTestId("watch-review-debt").textContent).toBe("$120 higher than a week before");
  });

  it("is hidden with no review, and the plan, debt and total rows are left out when the review has none", () => {
    data = { review: null };
    const { container, rerender } = render(<WeekReview />);
    expect(container.innerHTML).toBe("");
    data = { review: { ...review, total: null, plan: null, debtChange: null, debtPaid: null, lines: [] } };
    rerender(<WeekReview />);
    expect(screen.queryByTestId("watch-review-plan")).toBeNull();
    expect(screen.queryByTestId("watch-review-debt")).toBeNull();
    expect(screen.getByTestId("watch-review-range").textContent).toBe("Dec 6 to Dec 12");
  });

  it("sets a staleTime, shows no ISO date and none of the Sunday text's teasing", () => {
    render(<WeekReview />);
    expect(seenOpts?.query?.staleTime).toBeGreaterThan(0);
    const text = screen.getByTestId("watch-review").textContent!;
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(text).not.toMatch(/The card|Suspicious|checked twice|noticed/);
  });
});
