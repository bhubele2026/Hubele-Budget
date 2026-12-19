import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

/**
 * ⭐ STAGE 2: the Overview's "Over budget" card and the Budget page, rendered from ONE fixture, say the same thing:
 * the same envelopes over (same order), the same count and total, the same "spent of plan" pair. Made-up figures.
 */
const MONTH = "2030-05-01";
let monthData: ReturnType<typeof month>;
const split = { weeklyItemId: "wk", weeklyAmount: "350.00", effectiveFrom: "2030-05-01", valid: true, lines: [
  { categoryId: "c-dine", categoryName: "Dining", amount: "150.00" },
  { categoryId: "c-groc", categoryName: "Groceries", amount: "200.00" },
] };

vi.mock("wouter", () => ({
  useSearch: () => `month=${MONTH}`,
  useLocation: () => ["/budget", vi.fn()],
  Link: (p: { children?: React.ReactNode; href?: string; className?: string }) => <a href={p.href} className={p.className}>{p.children}</a>,
}));
// The card's one name is pinned in lib/cardName.test.ts and cardNamesOneName.test.tsx; this file is about something else.
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ prefs: { names: {}, brands: {} }, debtName: (d: { name: string }) => d.name, savedName: (n: string) => n }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetBudgetMonth: () => ({ data: monthData, isLoading: false, isFetching: false, isLoadingError: false, isRefetchError: false, dataUpdatedAt: 1_700_000_000_000, refetch: vi.fn() }),
  useGetWeeklySplit: () => ({ data: split }),
  useListCategories: () => ({ data: [{ id: "c-x", name: "X" }], isLoading: false }),
  useUpsertBudgetLine: () => ({ mutate: vi.fn(), isPending: false }),
  usePinBudgetLine: () => ({ mutate: vi.fn(), isPending: false }),
  usePinBudgetMonth: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useSeedDefaultBudget: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useListTransactions: () => ({ data: [], isLoading: false, isPlaceholderData: false }),
  getBudgetMonth: vi.fn(async () => monthData),
  getGetBudgetMonthQueryKey: (m: string) => [`/api/budget/months/${m}`],
  getListCategoriesQueryKey: () => ["/api/categories"],
  getListTransactionsQueryKey: (p?: unknown) => ["/api/transactions", p],
}));

import BudgetPage from "../budget";
import OverBudgetCard from "./dashboard/OverBudgetCard";
import { makeBudgetMonth, makeLine } from "../__test-helpers__/budget-month";

const L = (o: Parameters<typeof makeLine>[0]) => makeLine({ id: `l-${o?.categoryId}`, ...o });
function month() {
  return makeBudgetMonth({
    monthStart: MONTH,
    lines: [
      L({ categoryId: "pay", categoryName: "Paycheck", kind: "income", planSource: "income", plannedAmount: "3000", actualAmount: "1500" }),
      L({ categoryId: "c-rent", categoryName: "Rent", planSource: "bills", plannedAmount: "1000", actualAmount: "1000" }),
      L({ categoryId: "c-dine", categoryName: "Dining", planSource: "bills", plannedAmount: "200", actualAmount: "260", plannedSource: { kind: "bills", bills: [{ id: "wk", name: "Weekly spend", amount: "200", frequency: "weekly", eventCount: 4 }] } }),
      L({ categoryId: "c-groc", categoryName: "Groceries", planSource: "bills", plannedAmount: "800", actualAmount: "0", plannedSource: { kind: "bills", bills: [{ id: "wk", name: "Weekly spend", amount: "800", frequency: "weekly", eventCount: 4 }] } }),
      L({ categoryId: "c-shop", categoryName: "Shopping", planSource: "unbacked", plannedAmount: "0", actualAmount: "300" }),
      L({ categoryId: "c-fun", categoryName: "Fun", planSource: "unbacked", plannedAmount: "50", actualAmount: "20" }),
      L({ categoryId: "c-card", categoryName: "Card A", planSource: "debts", sourceKind: "auto_debts", plannedAmount: "100", actualAmount: "130", plannedSource: { kind: "derived", bills: [] } }),
      L({ categoryId: "c-extra", categoryName: "Avalanche payment", planSource: "debts", plannedAmount: "500", actualAmount: "900" }),
    ],
  });
}
const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

beforeEach(() => {
  cleanup();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-05-17T18:00:00Z"));
  monthData = month();
});
afterEach(() => vi.useRealTimers());

describe("Over budget card = the Budget page, on one fixture", () => {
  it("same envelopes, same order, same count and total, same spent of plan", () => {
    render(<QueryClientProvider client={qc()}><BudgetPage /></QueryClientProvider>);
    const budgetRows = within(screen.getByTestId("over-list")).getAllByRole("button").filter((r) => r.getAttribute("data-testid")).map((r) => r.getAttribute("data-testid")!.replace(/^row-/, ""));
    const budgetChip = screen.getByTestId("over-chip").textContent!; // "$390 over · 3 envelopes"
    const budgetHead = screen.getByTestId("headline").textContent!; // "$2,610of $2,650 plan"
    cleanup();

    render(<QueryClientProvider client={qc()}><OverBudgetCard /></QueryClientProvider>);
    const cardRows = within(screen.getByTestId("overview-over-list")).getAllByTestId(/^overview-over-/).map((r) => r.getAttribute("data-testid")!.replace(/^overview-over-/, "")).filter((id) => id !== "more");
    expect(cardRows).toEqual(budgetRows);
    expect(cardRows).toEqual(["c-shop", "c-dine", "c-card"]);

    // count and total, read from the rows the card draws
    const card = screen.getByTestId("overview-over");
    const cardTotal = within(screen.getByTestId("overview-over-list"))
      .getAllByTestId(/^overview-over-c-/)
      .reduce((t, r) => t + Number((r.textContent!.match(/\$([\d,]+)$/) ?? [])[1]!.replace(/,/g, "")), 0);
    const m = budgetChip.match(/^\$([\d,]+) over · (\d+) envelopes$/)!;
    expect(cardTotal).toBe(Number(m[1]!.replace(/,/g, "")));
    expect(cardRows.length).toBe(Number(m[2]));

    // the header pair is the Budget headline's: "$2,610" of "$2,650"
    const pair = budgetHead.match(/^(\$[\d,]+)of (\$[\d,]+) plan$/)!;
    expect(card.textContent).toContain(`${pair[1]} of ${pair[2]}`);
    expect(card.textContent).toContain("May");
  });
});
