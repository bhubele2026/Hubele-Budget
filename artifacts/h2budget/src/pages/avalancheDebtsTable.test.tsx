import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("@/components/plan/DebtRangePanel", () => ({ DebtRangePanel: () => null }));
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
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

// dueDay === today's date so daysUntilDue() resolves to 0 ⇒ the compact
// "today" pill, deterministically, regardless of when the suite runs.
const TODAY_DAY = new Date().getDate();

// Three debts: two manual + one Plaid-linked, so the per-row source chip
// has both states to assert. APRs are spread so the avalanche sort order
// (highest APR first) is unambiguous: Mattress → Amex → Chase.
const SEEDED_DEBTS: Debt[] = [
  {
    id: "amex",
    name: "Amex Delta",
    apr: "0.2849",
    balance: "1000",
    originalBalance: "1000", // every debt GET /debts returns carries its anchor
    minPayment: "50",
    payment: "50",
    status: "active",
    sortOrder: 1,
    dueDay: TODAY_DAY,
    balanceSource: "manual",
    aprSource: "manual",
    minPaymentSource: "manual",
  } as Debt,
  {
    id: "chase",
    name: "Chase Visa",
    apr: "0.18",
    balance: "500",
    originalBalance: "500", // every debt GET /debts returns carries its anchor
    minPayment: "30",
    payment: "30",
    status: "active",
    sortOrder: 2,
    plaidAccountId: "plaid-chase-123",
    balanceSource: "plaid",
    aprSource: "manual",
    minPaymentSource: "manual",
  } as Debt,
  {
    id: "mattress",
    name: "Mattress Firm",
    apr: "0.3499",
    balance: "5000",
    originalBalance: "5000", // every debt GET /debts returns carries its anchor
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

function getRow(id: string) {
  return screen.getByTestId(`row-debt-${id}`);
}

beforeEach(() => {
  cleanup();
});

const CELL = { n: 0, debt: 1, apr: 2, bar: 3, balance: 4, min: 5, due: 6, day: 7, gone: 8 } as const;

describe("Debt page — the payoff-order table (Stage 6)", () => {
  it("has the mockup's columns and no Plaid/Manual source chip or Actions column", () => {
    renderPage();
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(headers).toEqual(
      expect.arrayContaining(["#", "Debt", "APR", "Balance", "Minimum", "Due", "A day", "Gone"]),
    );
    expect(headers).not.toContain("Actions");
    expect(screen.queryByText(/^(Plaid|Manual)$/)).toBeNull();
  });

  it("shows the due day as '{n} d', blank when the debt has none", () => {
    renderPage();
    // Amex has dueDay === today ⇒ 0 days; Chase has no due day ⇒ blank, never 0.
    expect(getRow("amex").querySelectorAll(":scope > td")[CELL.due]!.textContent?.trim()).toBe("0 d");
    expect(getRow("chase").querySelectorAll(":scope > td")[CELL.due]!.textContent?.trim()).toBe("—");
    expect(screen.queryByText(/Due in/i)).toBeNull();
  });

  it("lists every debt in payoff order: the month each is gone, soonest first, one 'Now' on the target", () => {
    renderPage();
    const rows = screen.getAllByTestId(/^row-debt-/);
    expect(rows).toHaveLength(3);
    const gone = rows.map((r) => {
      const t = r.querySelectorAll(":scope > td")[CELL.gone]!.textContent!.trim();
      return new Date(`1 ${t}`).getTime();
    });
    expect(gone).toEqual([...gone].sort((x, y) => x - y));
    // The extra goes to the highest APR the plan can actually clear (Amex; Mattress is underwater), and only that row is marked.
    const nows = screen.getAllByTestId("chip-now");
    expect(nows).toHaveLength(1);
    expect(getRow("amex").contains(nows[0]!)).toBe(true);
  });

  it("keeps per-row APR / Balance / Minimum values unchanged (balance and minimum to the cent)", () => {
    renderPage();
    const expectations: Record<string, { apr: string; balance: string; min: string }> = {
      mattress: { apr: "34.99%", balance: "$5,000.00", min: "$33.00" },
      amex: { apr: "28.49%", balance: "$1,000.00", min: "$50.00" },
      chase: { apr: "18.00%", balance: "$500.00", min: "$30.00" },
    };
    for (const [id, v] of Object.entries(expectations)) {
      const cells = getRow(id).querySelectorAll(":scope > td");
      expect(cells[CELL.apr]!.textContent).toContain(v.apr);
      expect(cells[CELL.balance]!.textContent).toContain(v.balance);
      expect(cells[CELL.min]!.textContent).toContain(v.min);
    }
  });

  it("a missing minimum or APR is blank, never $0.00 or 0.00%", () => {
    SEEDED_DEBTS.push({
      id: "blank",
      name: "No Figures Card",
      apr: "",
      balance: "800",
      originalBalance: "800",
      minPayment: "",
      payment: "",
      status: "active",
      sortOrder: 4,
      balanceSource: "manual",
      aprSource: "manual",
      minPaymentSource: "manual",
    } as Debt);
    try {
      renderPage();
      const cells = getRow("blank").querySelectorAll(":scope > td");
      expect(cells[CELL.apr]!.textContent?.trim()).toBe("—");
      expect(cells[CELL.min]!.textContent?.trim()).toBe("—");
    } finally {
      SEEDED_DEBTS.pop();
    }
  });

  it("keeps the footer totals (the debt count, the sum of balances and of minimums)", () => {
    renderPage();
    const foot = document.querySelector("tfoot tr")!;
    expect(foot.textContent).toContain("3 debts");
    const text = foot.textContent ?? "";
    // 5000 + 1000 + 500 = 6500; 33 + 50 + 30 = 113.
    expect(text).toContain("$6,500.00");
    expect(text).toContain("$113.00");
  });

  it("opens a debt in place: its schedule and its actions, no new route", () => {
    renderPage();
    fireEvent.click(getRow("amex"));
    const detail = screen.getByTestId("detail-debt-amex");
    expect(within(detail).getByText("Pay")).toBeTruthy();
    expect(within(detail).getByText("Edit")).toBeTruthy();
    expect(within(detail).getByText("Archive")).toBeTruthy();
    expect(within(detail).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual(
      expect.arrayContaining(["Month", "Start", "Interest", "Min", "Extra", "End"]),
    );
  });
});
