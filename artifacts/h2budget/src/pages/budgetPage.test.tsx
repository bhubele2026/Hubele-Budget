import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

/**
 * Stage 5 — the Budget page: one headline (the server's household pair), an Over list and an All view built from the
 * same envelope rule, rows that open in place (plan edit + this month's charges, scoped by category).
 * All names and figures here are made up.
 */
const TEST_MONTH = "2026-05-01";

type Tx = {
  id: string;
  description: string;
  amount: string;
  occurredOn: string;
  categoryId: string | null;
  isTransfer: boolean;
  pending?: boolean;
  account?: string;
};

let budgetMonth: ReturnType<typeof makeMonth> | undefined;
let txByCategory: Record<string, Tx[]> = {};
let bigTxns: Tx[] = [];
const txParams: Array<Record<string, unknown>> = [];
const categories = [
  { id: "c-rent", name: "Rent" },
  { id: "c-dine", name: "Dining" },
  { id: "c-shop", name: "Shopping" },
  { id: "c-fun", name: "Fun" },
  { id: "c-card", name: "Card A" },
  { id: "c-extra", name: "Avalanche payment" },
  { id: "c-gift", name: "Gifts" },
];

const updateTxMock = vi.fn(async (_a: { id: string; data: { categoryId: string | null } }) => undefined);
const upsertMutate = vi.fn();
const pinMutate = vi.fn();
const createMutate = vi.fn();
const toastMock = vi.fn((_t: unknown) => ({ dismiss: vi.fn() }));
const location = vi.fn();

vi.mock("wouter", () => ({
  useSearch: () => `month=${TEST_MONTH}`,
  useLocation: () => ["/budget", location],
  Link: (p: { children?: React.ReactNode; href?: string }) => <a href={p.href}>{p.children}</a>,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetBudgetMonth: () => ({ data: budgetMonth, isLoading: false }),
  useListCategories: () => ({ data: categories, isLoading: false }),
  useUpsertBudgetLine: () => ({ mutate: upsertMutate, isPending: false }),
  usePinBudgetLine: () => ({ mutate: pinMutate, isPending: false }),
  useCreateCategory: () => ({ mutate: createMutate, isPending: false }),
  useDeleteCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useSeedDefaultBudget: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateTransaction: () => ({ mutateAsync: updateTxMock, isPending: false }),
  useListTransactions: (params: Record<string, unknown>) => {
    txParams.push(params);
    const data = params.categoryId ? (txByCategory[params.categoryId as string] ?? []) : bigTxns;
    return { data, isLoading: false, isPlaceholderData: false };
  },
  getBudgetMonth: vi.fn(async () => budgetMonth),
  getGetBudgetMonthQueryKey: (m: string) => [`/api/budget/months/${m}`],
  getListCategoriesQueryKey: () => ["/api/categories"],
  getListTransactionsQueryKey: (p?: unknown) => ["/api/transactions", p],
}));

import BudgetPage from "./budget";
import { makeBudgetMonth as makeMonth, makeLine } from "./__test-helpers__/budget-month";

const line = (o: Parameters<typeof makeLine>[0]) => makeLine({ id: `l-${o?.categoryId}`, ...o });

function month() {
  return makeMonth({
    monthStart: TEST_MONTH,
    lines: [
      line({ categoryId: "pay", categoryName: "Paycheck", kind: "income", planSource: "income", plannedAmount: "3000", actualAmount: "1500" }),
      line({ categoryId: "c-rent", categoryName: "Rent", planSource: "bills", plannedAmount: "1000", actualAmount: "1000", plannedSource: { kind: "bills", bills: [{ id: "b1", name: "Rent bill", amount: "1000", frequency: "monthly", eventCount: 1 }] } }),
      line({ categoryId: "c-dine", categoryName: "Dining", planSource: "bills", plannedAmount: "200", actualAmount: "260", plannedSource: { kind: "bills", bills: [] } }),
      line({ categoryId: "c-shop", categoryName: "Shopping", planSource: "unbacked", plannedAmount: "0", actualAmount: "300" }),
      line({ categoryId: "c-fun", categoryName: "Fun", planSource: "unbacked", plannedAmount: "50", actualAmount: "20" }),
      line({ categoryId: "c-gift", categoryName: "Gifts", planSource: "unbacked", plannedAmount: "0", actualAmount: "0" }),
      line({ categoryId: "c-card", categoryName: "Card A", planSource: "debts", sourceKind: "auto_debts", plannedAmount: "100", actualAmount: "130", plannedSource: { kind: "derived", bills: [] } }),
      line({ categoryId: "c-extra", categoryName: "Avalanche payment", planSource: "debts", plannedAmount: "500", actualAmount: "900" }),
    ],
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BudgetPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-17T18:00:00Z"));
  for (const m of [updateTxMock, upsertMutate, pinMutate, createMutate, toastMock, location]) m.mockClear();
  txParams.length = 0;
  budgetMonth = month();
  txByCategory = {
    "c-shop": [
      { id: "t1", description: "SHOP ONE", amount: "-200.00", occurredOn: "2026-05-10", categoryId: "c-shop", isTransfer: false, account: "Card" },
      { id: "t2", description: "SHOP TWO", amount: "-100.00", occurredOn: "2026-05-04", categoryId: "c-shop", isTransfer: false, pending: true },
    ],
  };
  bigTxns = [
    { id: "b1", description: "BIG ONE", amount: "-900.00", occurredOn: "2026-05-03", categoryId: "c-rent", isTransfer: false },
    { id: "b2", description: "BIG TWO", amount: "-120.00", occurredOn: "2026-05-05", categoryId: "c-rent", isTransfer: false },
    { id: "bx", description: "A PAYCHECK", amount: "1500.00", occurredOn: "2026-05-08", categoryId: "pay", isTransfer: false },
  ];
});
afterEach(() => vi.useRealTimers());

describe("headline", () => {
  it("shows the server's household pair, the month bar and the plan bar", () => {
    renderPage();
    // expenses: plan 1000+200+0+50+0+100+500 = 1850, spent 1000+260+300+20+0+130+900 = 2610
    expect(screen.getByTestId("headline").textContent).toContain("$2,610");
    expect(screen.getByTestId("headline").textContent).toContain("of $1,850 plan");
    expect(screen.getByTestId("day-label").textContent).toBe("Day 17 of 31");
    expect(screen.getByTestId("percent-label").textContent).toBe("141% spent");
    expect(screen.getByTestId("income-chip").textContent).toBe("Income $1,500 of $3,000");
  });

  it("is the sum of the envelope rows (they tie)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    const sum = (id: string) => within(screen.getByTestId(id)).getByText(/of \$/).parentElement!.textContent!.replace(/^[A-Za-z ]+/, "");
    expect(sum("group-card-bills")).toBe("$1,260 of $1,200");
    expect(sum("group-card-everyday")).toBe("$320 of $50");
    expect(sum("group-card-debt")).toBe("$1,030 of $600");
    // 1260 + 320 + 1030 = 2610 spent; 1200 + 50 + 600 = 1850 plan
  });
});

describe("Over list", () => {
  it("ranks the overs biggest first, marks No budget, never lists the extra-to-debt line", () => {
    renderPage();
    const rows = within(screen.getByTestId("over-list")).getAllByRole("button");
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["row-c-shop", "row-c-dine", "row-c-card"]);
    expect(within(rows[0]!).getByText("No budget")).toBeTruthy();
    expect(within(rows[0]!).getByText("$300")).toBeTruthy();
    expect(within(rows[1]!).queryByText("No budget")).toBeNull();
    expect(screen.queryByTestId("row-c-extra")).toBeNull();
    expect(screen.getByTestId("over-chip").textContent).toBe("$390 over · 3 envelopes");
  });

  it("carries no suggestion, no week view, no allowance, no pin", () => {
    renderPage();
    expect(document.body.textContent).not.toMatch(/suggest|allowance|weekly|unplanned|\bpin(ned)?\b/i);
  });
});

describe("All view", () => {
  it("lists the three groups with spent and plan side by side, income apart, empty envelopes behind a chip", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    for (const t of ["group-card-bills", "group-card-everyday", "group-card-debt", "group-card-income"]) expect(screen.getByTestId(t)).toBeTruthy();
    expect(within(screen.getByTestId("group-card-bills")).getByText("Rent")).toBeTruthy();
    expect(screen.queryByTestId("row-c-gift")).toBeNull();
    fireEvent.click(screen.getByTestId("empty-everyday"));
    expect(screen.getByTestId("row-c-gift")).toBeTruthy();
    expect(screen.getByTestId("day-chip").textContent).toBe("Day 17 of 31");
  });
});

describe("a row opens in place", () => {
  it("fetches only that category's charges for the month, with a small limit", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("row-c-shop"));
    const p = txParams.find((x) => x.categoryId === "c-shop")!;
    expect(p).toMatchObject({ categoryId: "c-shop", from: "2026-05-01", to: "2026-05-31", excludeTransfers: true, limit: 26 });
    const open = screen.getByTestId("open-c-shop");
    expect(within(open).getByText("SHOP ONE")).toBeTruthy();
    expect(within(open).getByText("Pending")).toBeTruthy();
    expect(screen.getByTestId("open-count").textContent).toBe("2 charges");
    expect(within(open).getByText("Spent $300")).toBeTruthy();
  });

  it("says so when the list is cut at the cap", () => {
    txByCategory["c-shop"] = Array.from({ length: 26 }, (_, i) => ({
      id: `m${i}`, description: `MANY ${i}`, amount: "-1.00", occurredOn: "2026-05-02", categoryId: "c-shop", isTransfer: false,
    }));
    renderPage();
    fireEvent.click(screen.getByTestId("row-c-shop"));
    expect(screen.getByTestId("open-count").textContent).toBe("Newest 25 shown");
    expect(screen.queryByText("MANY 25")).toBeNull();
  });

  it("re-categorizes a charge, and Undo puts it back", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("row-c-shop"));
    const picker = screen.getByLabelText("Category for SHOP ONE");
    fireEvent.change(picker, { target: { value: "c-fun" } });
    await waitFor(() => expect(updateTxMock).toHaveBeenCalledWith({ id: "t1", data: { categoryId: "c-fun" } }));
    const toastArg = toastMock.mock.calls[0]![0] as { title: string; action: React.ReactElement };
    expect(toastArg.title).toBe("Categorized");
    // The toast host draws the action in the app; here only its handler matters.
    const onClick = (toastArg.action.props as { onClick: () => Promise<void> }).onClick;
    await act(async () => {
      await onClick();
    });
    expect(updateTxMock).toHaveBeenLastCalledWith({ id: "t1", data: { categoryId: "c-shop" } });
  });

  it("sets a plan on an envelope with none", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("row-c-shop"));
    const input = screen.getByTestId("open-plan-input") as HTMLInputElement;
    expect((screen.getByTestId("open-plan-set") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "150" } });
    fireEvent.click(screen.getByTestId("open-plan-set"));
    expect(upsertMutate).toHaveBeenCalledTimes(1);
    expect(upsertMutate.mock.calls[0]![0]).toEqual({ data: { monthStart: TEST_MONTH, categoryId: "c-shop", plannedAmount: "150.00" } });
    // A hand-planned envelope is not pinned.
    expect(pinMutate).not.toHaveBeenCalled();
  });

  it("a plan typed on a bill-backed row also pins that line (as the page always did); a debt minimum too", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("row-c-dine"));
    fireEvent.change(screen.getByTestId("open-plan-input"), { target: { value: "300" } });
    fireEvent.click(screen.getByTestId("open-plan-set"));
    expect(upsertMutate.mock.calls[0]![0].data.plannedAmount).toBe("300.00");
    expect(pinMutate.mock.calls[0]![0]).toEqual({ data: { monthStart: TEST_MONTH, categoryId: "c-dine", pinned: true } });
  });

  it("the extra-to-debt plan is read-only (the Debt page owns it)", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByTestId("row-c-extra"));
    expect(screen.queryByTestId("open-plan-input")).toBeNull();
  });

  it("an envelope with bills behind it names them", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByTestId("row-c-rent"));
    expect(screen.getByTestId("open-sources").textContent).toContain("Rent bill · $1,000");
  });
});

describe("add envelope and month arrows", () => {
  it("adds an envelope to My budget as an expense", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByTestId("button-add-envelope"));
    fireEvent.change(screen.getByTestId("input-new-envelope"), { target: { value: "Birthdays" } });
    fireEvent.click(screen.getByTestId("button-confirm-add-envelope"));
    expect(createMutate.mock.calls[0]![0]).toEqual({
      data: { name: "Birthdays", kind: "expense", groupName: "My budget", sourceKind: "manual", sortOrder: 9999 },
    });
  });

  it("the arrows move the month and keep ?month= in the address", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("button-next-month"));
    expect(location).toHaveBeenCalledWith("/budget?month=2026-06-01", { replace: true });
  });
});

describe("biggest charges", () => {
  it("asks for the month with a floor and a small limit, shows spending only, biggest first", () => {
    renderPage();
    const p = txParams.find((x) => x.minAmount)!;
    expect(p).toMatchObject({ from: "2026-05-01", to: "2026-05-31", excludeTransfers: true, minAmount: "50", limit: 100 });
    const card = screen.getByTestId("biggest-charges");
    const names = within(card).getAllByText(/BIG/).map((e) => e.textContent);
    expect(names).toEqual(["BIG ONE", "BIG TWO"]);
    expect(within(card).queryByText("A PAYCHECK")).toBeNull();
  });
});
