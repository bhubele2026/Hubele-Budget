import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

/**
 * Click-in 2b, Over budget: the month's "spent of planned" is plain text (no pop-up sums to it, and a footer must equal the
 * figure clicked); each bar opens its own line, whose footer is the bar's amount, and focus returns to the bar. Made-up figures.
 */
const MONTH = "2030-05-01";
vi.mock("wouter", () => ({
  useLocation: () => ["/home", vi.fn()],
  Link: (p: { children?: React.ReactNode; href?: string; className?: string }) => <a href={p.href} className={p.className}>{p.children}</a>,
}));
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ prefs: { names: {}, brands: {} }, debtName: (d: { name: string }) => d.name, savedName: (n: string) => n }),
}));
let monthData: unknown;
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react")>()),
  useGetBudgetMonth: () => ({ data: monthData, isLoading: false, isFetching: false, isError: false }),
  useGetWeeklySplit: () => ({ data: { weeklyItemId: "wk", weeklyAmount: "350.00", effectiveFrom: MONTH, valid: true, lines: [] } }),
}));

import OverBudgetCard from "./dashboard/OverBudgetCard";
import { makeBudgetMonth, makeLine } from "../__test-helpers__/budget-month";

const L = (o: Parameters<typeof makeLine>[0]) => makeLine({ id: `l-${o?.categoryId}`, ...o });

beforeEach(() => {
  cleanup();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-05-17T18:00:00Z"));
  monthData = makeBudgetMonth({
    monthStart: MONTH,
    lines: [
      L({ categoryId: "c-dine", categoryName: "Dining", planSource: "unbacked", plannedAmount: "200", actualAmount: "260.50" }),
      L({ categoryId: "c-shop", categoryName: "Shopping", planSource: "unbacked", plannedAmount: "0", actualAmount: "300" }),
    ],
  });
});
afterEach(() => vi.useRealTimers());

describe("Over budget click-in", () => {
  it("the month's figure is plain text; a bar opens its line, the footer is the bar's amount, and focus returns to the bar", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <OverBudgetCard />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("overview-over-open")).toBeNull();
    expect(screen.getByTestId("overview-over").querySelectorAll("button").length).toBe(2); // the two bars, nothing else
    const bar = screen.getByTestId("overview-over-c-dine") as HTMLElement;
    expect(bar.textContent).toContain("$61"); // 260.50 spent less 200 planned, shown whole
    bar.focus();
    fireEvent.click(bar);
    await waitFor(() => expect(screen.getByTestId("details-total")).toBeTruthy());
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $60.50");
    fireEvent.keyDown(screen.getByTestId("details-popup"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(bar)); // the trigger element is passed, so focus returns
  });
});
