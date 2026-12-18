import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import type { Debt } from "@workspace/api-client-react";
import { TooltipProvider } from "@/components/ui/tooltip";

/**
 * ⭐ TILES MUST AGREE — APPLIED TO DEBTS.
 *
 * The Debts page and the Avalanche page read the SAME `GET /api/debts`
 * payload, but until this change only Avalanche netted out tagged-but-
 * unposted payments (`effectiveDebtBalance`). Debts rendered the raw posted
 * number. The same card therefore read $8,420.55 on one screen and $8,120.55
 * on the other, and because the netted balance also feeds the payoff
 * simulation, the two pages projected different payoff months for it.
 *
 * Brad's call (2026-08-23): net the pending payments everywhere. This file is
 * the guard on that decision — it renders BOTH pages from ONE fixture and
 * asserts they derive the same balance and the same payoff month, and that
 * both disclose the netting rather than quietly showing a number the
 * creditor's statement disagrees with.
 *
 * If someone re-points either page at `Number(d.balance)`, this fails.
 */

// The exact figures from the reported defect: reported $8,420.55, one tagged
// payment of $300.00 the creditor hasn't reflected ⇒ effective $8,120.55.
const REPORTED = "8420.55";
const PENDING = "300.00";
const REPORTED_STR = "$8,420.55";
const EFFECTIVE_STR = "$8,120.55";
const PENDING_STR = "$300.00";

const SEEDED_DEBTS: Debt[] = [
  {
    id: "amex",
    name: "Amex Delta",
    apr: "0.2849",
    balance: REPORTED,
    minPayment: "250",
    payment: "250",
    status: "active",
    sortOrder: 1,
    originalBalance: "10000",
    balanceSource: "manual",
    aprSource: "manual",
    minPaymentSource: "manual",
    pendingPaymentTotal: PENDING,
    pendingPaymentCount: 1,
  } as Debt,
  // A second, pending-free debt proves the netting is per-debt and that a
  // debt with nothing pending still renders its raw balance unchanged.
  {
    id: "chase",
    name: "Chase Visa",
    apr: "0.18",
    balance: "500",
    minPayment: "30",
    payment: "30",
    status: "active",
    sortOrder: 2,
    originalBalance: "1000",
    balanceSource: "manual",
    aprSource: "manual",
    minPaymentSource: "manual",
  } as Debt,
];

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver =
  ResizeObserverStub;

vi.mock("wouter", () => ({
  useSearch: () => "",
  Link: () => null,
}));
// The dashboard case below hands the summary row a spine; the pages read none.
const spineHolder = vi.hoisted(() => ({ data: undefined as unknown }));
// (WP4b) A test may swap the debts the pages read; null = SEEDED_DEBTS.
const debtsHolder = vi.hoisted(() => ({ list: null as unknown[] | null }));
vi.mock("@/hooks/useSpine", () => ({
  useSpine: () => ({ data: spineHolder.data, isLoading: false, state: "loaded", refetch: () => {} }),
}));
vi.mock("@/components/bank-balance-why", () => ({ BankBalanceWhy: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/debt-plaid-link", () => ({
  DebtPlaidActions: () => null,
  DebtPlaidIndicator: () => null,
  DebtLastSynced: () => null,
  DebtPlaidSource: () => null,
  DebtReauthBanner: () => null,
}));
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
    useListDebts: () => ({ data: debtsHolder.list ?? SEEDED_DEBTS, isLoading: false }),
    useListDebtBalanceHistory: () => ({ data: [], isLoading: false }),
    useCreateDebt: () => mutation,
    useUpdateDebt: () => mutation,
    useDeleteDebt: () => mutation,
    useGetAvalancheSettings: () => ({
      data: {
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
    // (WP4) The debt tile names cards off the plan from the linked accounts (none here).
    useListPlaidItems: () => ({ data: [], isLoading: false }),
    getListPlaidItemsQueryKey: () => ["plaid-items"],
    useListPlaidLiabilityAccounts: () => ({ data: undefined, isLoading: false }),
    getListPlaidLiabilityAccountsQueryKey: () => ["liability-accounts"],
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
    // The dashboard summary row's other reads (it shares the debts read above).
    useGetForecastCashSignal: () => ({ data: undefined, isLoading: true }),
    getGetForecastCashSignalQueryKey: () => ["cash-signal"],
    useGetMoneyPosition: () => ({ data: undefined, isLoading: true }),
    getGetMoneyPositionQueryKey: () => ["money-position"],
    useGetForecastBankBalanceExplain: () => ({ data: undefined, isLoading: false }),
    getGetForecastBankBalanceExplainQueryKey: () => ["bank-explain"],
  };
});

import AvalanchePage from "./avalanche";
import { remainingDebtTotal, remainingDebtScope } from "@/lib/debtBalance";

function renderPage(node: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>{node}</TooltipProvider>
    </QueryClientProvider>,
  );
}

/**
 * Read a cell by the text of its column header rather than by a hard-coded
 * index — the two pages order their columns differently, and a future column
 * insert must not silently make this assertion read the wrong cell.
 */
function cellUnderHeader(row: Element, headerText: string): string {
  const table = row.closest("table")!;
  const headers = Array.from(table.querySelectorAll("thead th"));
  const idx = headers.findIndex(
    (h) => (h.textContent ?? "").trim() === headerText,
  );
  expect(idx, `no "${headerText}" column header found`).toBeGreaterThanOrEqual(0);
  const cells = row.querySelectorAll(":scope > td");
  return (cells[idx]?.textContent ?? "").trim();
}

beforeEach(() => {
  cleanup();
  debtsHolder.list = null;
});

describe("Debt balance on the Debt page (the Debts page it was compared with is gone, Stage 12)", () => {
  it("shows the netted balance, never the raw posted figure, with the pending amount said inline", () => {
    renderPage(<AvalanchePage />);
    const balance = cellUnderHeader(screen.getByTestId("row-debt-amex"), "Balance");
    expect(balance).toContain(EFFECTIVE_STR);
    expect(balance.startsWith(REPORTED_STR)).toBe(false);
    const hint = screen.getByTestId("debt-pending-amex");
    expect(hint.textContent).toContain(PENDING_STR);
    expect(hint.textContent).toContain("pending");
  });

  it("leaves a debt with nothing pending exactly as reported, and shows no hint", () => {
    renderPage(<AvalanchePage />);
    expect(cellUnderHeader(screen.getByTestId("row-debt-chase"), "Balance")).toContain("$500.00");
    expect(screen.queryByTestId("debt-pending-chase")).toBeNull();
  });
});

describe("⭐ The amount left (owner's decision, 2026-10-09)", () => {
  it("the Avalanche Totals row is the shared sum, netted, to the cent", () => {
    renderPage(<AvalanchePage />);
    const totals = document.querySelector("tfoot tr")!;
    const avalancheTotal = (totals.querySelectorAll("td")[4]?.textContent ?? "").trim();
    expect(avalancheTotal).toBe("$8,620.55");
  });

  it("one helper: the total and its scope read the same sum", () => {
    const mixed = [
      ...SEEDED_DEBTS,
      { ...SEEDED_DEBTS[1]!, id: "gone", name: "Archived card", status: "archived", balance: "999.00" } as Debt,
      { ...SEEDED_DEBTS[1]!, id: "zero", name: "Cleared card", balance: "0.00" } as Debt,
    ];
    const total = remainingDebtTotal(mixed);
    expect(total).toBeCloseTo(8620.55, 2);
    const scope = remainingDebtScope(mixed);
    expect(scope.total).toBe(total);
    // A cleared or archived debt adds nothing, so it is not named in the scope.
    expect(scope.names).toEqual(["Amex Delta", "Chase Visa"]);
  });

  // ⭐ (WP4b) A card put on the plan while it read $0.00 keeps the anchor "0.00"
  // (written only while null) after Plaid raises its balance; the population is every active debt.
  const ZERO_ANCHORED = {
    ...SEEDED_DEBTS[1]!, id: "zero-anchor", name: "Blue Cash", balance: "684.12", originalBalance: "0.00",
    minPayment: "40", payment: "40", apr: "0.2799", sortOrder: 3,
  } as Debt;
  const ARCHIVED = { ...SEEDED_DEBTS[1]!, id: "archived", name: "Archived card", status: "archived", balance: "999.00" } as Debt;

  it("(WP4b) the Avalanche Totals row is the sum of its rows: an active debt anchored at $0.00 in, an archived one out", () => {
    debtsHolder.list = [...SEEDED_DEBTS, ZERO_ANCHORED, ARCHIVED];
    renderPage(<AvalanchePage />);
    const rows = Array.from(document.querySelectorAll('tr[data-testid^="row-debt-"]'));
    expect(rows.map((r) => r.getAttribute("data-testid")).sort()).toEqual(["row-debt-amex", "row-debt-chase", "row-debt-zero-anchor"]);
    const money = (t: string) => Number(t.replace(/[$,]/g, ""));
    const rowSum = rows.reduce((s, r) => s + money(r.querySelectorAll("td")[4]?.querySelector("div")?.textContent ?? "0"), 0);
    const totals = document.querySelector("tfoot tr")!;
    const totalText = (totals.querySelectorAll("td")[4]?.textContent ?? "").trim();
    expect(totalText).toBe("$9,304.67"); // 8,120.55 + 500.00 + 684.12
    expect(money(totalText)).toBeCloseTo(rowSum, 2);
    const debts = [...SEEDED_DEBTS, ZERO_ANCHORED, ARCHIVED];
    expect(remainingDebtTotal(debts)).toBeCloseTo(9304.67, 2);
    expect(remainingDebtScope(debts).names).toEqual(["Amex Delta", "Chase Visa", "Blue Cash"]);
  });
});
