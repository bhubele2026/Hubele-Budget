import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, cleanup, within, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// (Watch: card plan) The "Card plan" card from a mocked hook: the four lists, a broken line's rows open, the empty and
// no-rules states. Invented household.

let data: unknown;
vi.mock("@workspace/api-client-react/features", () => ({
  useGetWatchCardPlan: () => ({ data, isLoading: false, isError: false }),
  getGetWatchCardPlanRowsQueryKey: (p: unknown) => ["/api/watch/card-plan/rows", p],
  getWatchCardPlanRows: async () => ({ total: "42.50", count: 1, capped: false, rows: [] }),
}));

import CardPlan from "./CardPlan";

const line = (over: Record<string, unknown>) => ({ check: "wrong_account", key: "k", text: "", ruleRef: null, txnIds: [], flag: false, severity: "info", ...over });
const report = {
  date: "2026-12-20",
  broken: [line({ key: "wrong:groceries", text: "Corner Grocer: 1 charge, $43, on Harbor Bank Everyday ··1234. The plan says Lakeside Rewards Card ··5678.", txnIds: ["00000000-0000-4000-8000-000000000001"], flag: true })],
  comingUp: [line({ check: "credit", key: "credit:dining", text: "Dining credit: $10 credit not used this month. Ends Dec 31, 11 days left." })],
  followed: [line({ check: "cap", key: "cap:g", text: "Grocery rewards cap: $300 of the $1,000 cap so far this year (30%)." })],
  cannotSee: [line({ check: "not_linked", key: "not_linked:ghost", text: "Ghost credit: Ghost Card ··0000 is not linked: cannot see." })],
};

beforeEach(() => {
  data = { hasRules: true, report, text: "" };
});
afterEach(cleanup);

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> });

describe("Card plan card", () => {
  it("draws the four lists from the report, with the broken count beside the title", () => {
    render(<CardPlan />);
    const card = screen.getByTestId("watch-card-plan");
    expect(within(card).getByText("Card plan")).toBeTruthy();
    expect(card.textContent).toContain("1 broken");
    expect(screen.getByTestId("card-plan-broken").textContent).toContain("Corner Grocer: 1 charge");
    expect(screen.getByTestId("card-plan-coming").textContent).toContain("Dining credit");
    expect(screen.getByTestId("card-plan-followed").textContent).toContain("30%");
    expect(screen.getByTestId("card-plan-cannot").textContent).toContain("not linked: cannot see");
  });

  it("a line with rows behind it has a button that opens them; one without has none", () => {
    render(<CardPlan />);
    const open = screen.getByTestId("card-plan-open-wrong:groceries");
    expect(open.textContent).toContain("1 row");
    expect(screen.queryByTestId("card-plan-open-credit:dining")).toBeNull();
    fireEvent.click(open);
  });

  it("says None for an empty list, On plan with nothing broken, and draws nothing without rules", () => {
    data = { hasRules: true, report: { ...report, broken: [], comingUp: [] }, text: "" };
    render(<CardPlan />);
    expect(screen.getByTestId("watch-card-plan").textContent).toContain("On plan");
    expect(screen.getByTestId("card-plan-broken").textContent).toContain("None.");
    cleanup();
    data = { hasRules: false, report, text: "" };
    render(<CardPlan />);
    expect(screen.queryByTestId("watch-card-plan")).toBeNull();
  });
});
