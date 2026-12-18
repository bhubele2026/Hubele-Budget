import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("@/components/plan/DebtRangePanel", () => ({ DebtRangePanel: () => null }));
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import type { Debt } from "@workspace/api-client-react";

// Radix Slider relies on ResizeObserver, which jsdom does not implement.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver =
  ResizeObserverStub;

// Seeded debt list mirroring the real Family Budget situation: a couple of
// solvable cards plus one underwater (34.99% APR vs $33 min on a balance
// large enough that minimums never catch up).
const SEEDED_DEBTS: Debt[] = [
  {
    id: "amex",
    name: "Amex Delta",
    apr: "0.2849",
    balance: "1000",
    minPayment: "50",
    payment: "50",
    status: "active",
    sortOrder: 1,
    balanceSource: "manual",
    aprSource: "manual",
    minPaymentSource: "manual",
  } as Debt,
  {
    id: "chase",
    name: "Chase Visa",
    apr: "0.18",
    balance: "500",
    minPayment: "30",
    payment: "30",
    status: "active",
    sortOrder: 2,
    balanceSource: "manual",
    aprSource: "manual",
    minPaymentSource: "manual",
  } as Debt,
  {
    id: "mattress",
    name: "Mattress Firm",
    apr: "0.3499",
    balance: "5000",
    minPayment: "33",
    payment: "33",
    status: "active",
    sortOrder: 3,
    balanceSource: "manual",
    aprSource: "manual",
    minPaymentSource: "manual",
  } as Debt,
];

vi.mock("wouter", () => ({
  useSearch: () => "",
  // The shared kit (`@/ui`) imports Link for its breadcrumb trail. This page
  // never renders one, but the named import still has to resolve or vi.mock
  // throws on the missing export.
  Link: () => null,
}));
// The hero's "% paid" is read from the shared spine snapshot, never recomputed
// on the page. These tests assert the plan and the table, not the headline, so
// the snapshot is simply absent — the hero renders its em-dash placeholder.
// avalancheHeroPayoff.test.tsx is where the number itself is pinned.
vi.mock("@/hooks/useSpine", () => ({
  useSpine: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/debt-plaid-link", () => ({
  DebtPlaidActions: () => null,
  DebtPlaidIndicator: () => null,
  DebtLastSynced: () => null,
  DebtPlaidSource: () => null,
  DebtReauthBanner: () => null,
}));
// One shared stub, so a page picking up another recharts primitive does not
// break four test files at once. See src/test-recharts-stub.tsx.
vi.mock("recharts", () => import("@/test-recharts-stub"));
// Stage 6: the Debt page's weekly plan and pay mutations come from the lazy features module.
vi.mock("@workspace/api-client-react/features", () => ({
  useGetAvalancheWeekly: () => ({ data: undefined, isLoading: false, isError: false }),
  usePayAvalancheWeek: () => ({ mutate: () => {}, isPending: false }),
  useUndoAvalancheWeekPay: () => ({ mutate: () => {}, isPending: false }),
  getGetAvalancheWeeklyQueryKey: () => ["avalanche-weekly"],
}));
vi.mock("@workspace/api-client-react", () => {
  const noop = () => {};
  const asyncNoop = async () => undefined;
  const mutation = { mutate: noop, mutateAsync: asyncNoop, isPending: false };
  const mutation2 = () => mutation;
  return {
    useListDebts: () => ({ data: SEEDED_DEBTS, isLoading: false }),
    useListDebtBalanceHistory: () => ({ data: [] }),
    useListPlaidLiabilityAccounts: () => ({ data: undefined, isError: false }),
    getListPlaidLiabilityAccountsQueryKey: () => ["liabs"],
    useCreateDebt: () => mutation,
    useUpdateDebt: () => mutation,
    useDeleteDebt: () => mutation,
    useGetAvalancheSettings: () => ({
      data: {
        strategy: "avalanche",
        manualExtra: "0",
        extraSource: "manual",
        budgetMode: "budgeted",
        extraBudgetCategoryId: null,
      },
    }),
    useUpdateAvalancheSettings: () => mutation,
    useSyncDebtMinimums: () => mutation,
    useGetAvalancheExtra: () => ({
      data: { amount: "0", source: "manual", availableMoney: 1000 },
    }),
    useCreateDebtPayment: () => mutation,
    useListCategories: () => ({ data: [] }),
    useGetSettings: () => ({ data: undefined }),
    useGetForecastAvalancheSchedule: () => ({ data: undefined, isLoading: false }),
    useGetMe: () => ({ data: { isOwner: true } }),
    useGetAmexWeeklyPayoff: () => ({ data: undefined, isLoading: false }),
    useUpdateSettings: mutation2,
    useBulkCreateDebtsFromPlaidAccounts: mutation2,
    getGetSettingsQueryKey: () => ["settings"],
    getGetAmexWeeklyPayoffQueryKey: () => ["amex-weekly-payoff"],
    getListDebtsQueryKey: () => ["debts"],
    getGetAvalancheSettingsQueryKey: () => ["av-settings"],
    getGetAvalancheExtraQueryKey: () => ["av-extra"],
    getGetBillsSummaryQueryKey: () => ["bills-summary"],
    getGetForecastQueryKey: () => ["forecast"],
    getGetBudgetMonthQueryKey: () => ["budget-month"],
  };
});

import AvalanchePage from "./avalanche";

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <AvalanchePage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
});

describe("Debt page — seeded plan with mixed solvable + underwater debts", () => {
  it("lists the underwater debt last with no payoff month (blank), and never first", () => {
    renderPage();
    const rows = screen.getAllByTestId(/^row-debt-/);
    expect(rows).toHaveLength(3);
    // The naive APR sort puts Mattress Firm @ 34.99% first, but it is underwater and never dies under this plan.
    expect(rows[0]!.textContent).not.toContain("Mattress");
    const last = rows[rows.length - 1]!;
    expect(last.textContent).toContain("Mattress");
    expect(last.querySelectorAll(":scope > td")[8]!.textContent?.trim()).toBe("—");
    // No infinity anywhere: the footer's debt-free month falls back to the solvable plan.
    expect(document.body.textContent).not.toContain("∞");
  });

  it("'Pay this month' names the strategy target and its payment to the cent", () => {
    renderPage();
    const card = screen.getByTestId("pay-friday-card");
    // Avalanche target on the solvable subset = highest APR of {0.2849, 0.18} = Amex Delta: its $50 minimum + $0 extra.
    expect(card.textContent).toContain("Pay this month");
    expect(screen.getByTestId("pay-friday-debt").textContent).toContain("Amex Delta");
    expect(screen.getByTestId("pay-friday-amount").textContent).toContain("$50.00");
  });

  it("'Pay' points at the strategy target (avalanche → highest solvable APR), not the first debt to die", () => {
    renderPage();
    const button = screen.getByTestId("btn-pay-target");
    // First-to-die under minimums-only is Chase (smaller balance), but the avalanche target is Amex.
    fireEvent.click(button);
    expect(document.body.textContent).toContain("Pay Amex Delta");
    const amountInput = document.querySelector('input[type="number"]') as HTMLInputElement | null;
    expect(amountInput).not.toBeNull();
    // Amex min $50 + $0 extra = $50.00.
    expect(amountInput!.value).toBe("50.00");
  });
});

describe("Debt page — one page, three parts", () => {
  it("draws Debt paid off, Pay this month and Payoff order, and no sidebar of old panels", () => {
    renderPage();
    expect(screen.getByTestId("avalanche-hero")).toBeTruthy();
    expect(screen.getByTestId("pay-friday-card")).toBeTruthy();
    expect(screen.getByTestId("payoff-order")).toBeTruthy();
    // The order choice, the comparison and the what-if are not on screen.
    expect(screen.queryByText(/Snowball/i)).toBeNull();
    expect(screen.queryByText(/What-if/i)).toBeNull();
    expect(screen.queryByText("Your next 3 moves")).toBeNull();
  });
});
