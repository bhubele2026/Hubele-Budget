import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

// (F2 item 4) The Bills chip is the server's `billsExWeekly`; the weekly withdrawals have their own "Weekly" chip.
// Both are the server's figures (the page adds nothing up), and no weekly item means no empty chip.

let monthly = { income: "5000", bills: "4000", weekly: "1400", billsExWeekly: "2600", debtMin: "300", totalOutflow: "4300", net: "700", active: 3, monthStart: "2026-12-01", monthEnd: "2026-12-31" };

vi.mock("wouter", () => ({
  useSearch: () => "month=2026-12-01",
  useLocation: () => ["/bills", vi.fn()],
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetBillsSummary: () => ({ data: { income: [], bills: [], debtMins: [], monthly }, isLoading: false }),
  useListDebts: () => ({ data: [] }),
  useListTransactions: () => ({ data: [] }),
  useListCategories: () => ({ data: [] }),
  useGetAvalancheSettings: () => ({ data: undefined }),
  useGetAvalancheExtra: () => ({ data: undefined }),
  useCreateRecurringItem: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateRecurringItem: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteRecurringItem: () => ({ mutate: vi.fn(), isPending: false }),
  getListRecurringItemsQueryKey: () => ["/api/recurring-items"],
  getGetBillsSummaryQueryKey: (m: string) => ["/api/bills/summary", m],
  getGetForecastQueryKey: () => ["/api/forecast"],
  getGetDashboardQueryKey: () => ["/api/dashboard"],
}));

import BillsPage from "./bills";

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BillsPage />
    </QueryClientProvider>,
  );

beforeEach(cleanup);

describe("Bills page chips: Bills and Weekly are two figures", () => {
  it("Bills shows the server's bills without the weekly item; Weekly shows the weekly withdrawals", () => {
    renderPage();
    expect(screen.getByTestId("chip-bills").textContent).toBe("Bills $2,600");
    expect(screen.getByTestId("chip-weekly").textContent).toBe("Weekly $1,400");
  });

  it("no weekly withdrawals, no Weekly chip", () => {
    monthly = { ...monthly, weekly: "0", billsExWeekly: "4000" };
    renderPage();
    expect(screen.getByTestId("chip-bills").textContent).toBe("Bills $4,000");
    expect(screen.queryByTestId("chip-weekly")).toBeNull();
  });
});
