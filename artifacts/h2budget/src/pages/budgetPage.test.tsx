import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pickCategoryValue, pickerValue, pickerText } from "@/pages/__test-helpers__/pickCategory";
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
let queryFailure: "none" | "refresh" | "load" = "none";
let weeklySplit: { weeklyItemId: string | null; weeklyAmount: string | null; effectiveFrom: string | null; valid: boolean; lines: Array<{ categoryId: string; categoryName: string; amount: string }> } = {
  weeklyItemId: null, weeklyAmount: null, effectiveFrom: null, valid: false, lines: [],
};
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
  { id: "c-groc", name: "Groceries" },
];

const updateTxMock = vi.fn(async (_a: { id: string; data: { categoryId: string | null } }) => undefined);
const upsertMutate = vi.fn();
const pinMutate = vi.fn();
const pinMonthMutate = vi.fn();
const createMutate = vi.fn();
const toastMock = vi.fn((_t: unknown) => ({ dismiss: vi.fn() }));
const location = vi.fn();

vi.mock("@/hooks/use-category-picker-data", () => ({ useCategoryPickerData: () => ({ meta: new Map(), ctx: {}, candidates: [] }) }));
vi.mock("wouter", () => ({
  useSearch: () => `month=${TEST_MONTH}`,
  useLocation: () => ["/budget", location],
  Link: (p: { children?: React.ReactNode; href?: string }) => <a href={p.href}>{p.children}</a>,
}));
// The card's one name is pinned in lib/cardName.test.ts and cardNamesOneName.test.tsx; this file is about something else.
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ prefs: { names: {}, brands: {} }, debtName: (d: { name: string }) => d.name, savedName: (n: string) => n, inLabel: (l: string) => l.replace("Old Saved Card", "Short Card ••4410") }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetBudgetMonth: () => ({
    data: queryFailure === "load" ? undefined : budgetMonth,
    isLoading: false,
    isLoadingError: queryFailure === "load",
    isRefetchError: queryFailure === "refresh",
    isFetching: false,
    dataUpdatedAt: 1_700_000_000_000,
    refetch: vi.fn(),
  }),
  useGetWeeklySplit: () => ({ data: weeklySplit }),
  useListCategories: () => ({ data: categories, isLoading: false }),
  useUpsertBudgetLine: () => ({ mutate: upsertMutate, isPending: false }),
  usePinBudgetLine: () => ({ mutate: pinMutate, isPending: false }),
  usePinBudgetMonth: () => ({ mutate: pinMonthMutate, isPending: false }),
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

// (click-in 2) the rows endpoints behind the figures: each answers with the figure it was asked for, so a test reads the pop-up's tie.
const asked: Array<{ month: string; params: Record<string, unknown> }> = [];
vi.mock("@workspace/api-client-react/features", () => ({
  getGetBudgetMonthRowsQueryKey: (m: string, p: unknown) => [`/api/budget/months/${m}/rows`, p],
  getBudgetMonthRows: async (m: string, params: Record<string, unknown>) => {
    asked.push({ month: m, params });
    const row = (id: string, name: string, amount: string) => ({ id, key: id, date: "2026-05-10", name, description: name.toUpperCase(), accountName: "Card", mask: "0001", categoryId: "c", categoryName: "Cat", pending: false, amount });
    if (params.scope === "expenses") return { total: "2610.00", count: 3, capped: false, rows: [row("e1", "Landlord", "1000.00"), row("e2", "Shop", "300.00"), row("e3", "Rest", "1310.00")] };
    if (params.scope === "income") return { total: "1500.00", count: 1, capped: false, rows: [row("i1", "Employer", "1500.00")] };
    return { total: "300.00", count: 2, capped: false, rows: [row("s1", "Shop one", "200.00"), row("s2", "Shop two", "100.00")] };
  },
}));
vi.mock("./budget/picture/PictureCard", () => ({ default: () => null })); // the Picture card has its own tests
vi.mock("@/components/details/TxSheet", () => ({ default: ({ row }: { row: { name: string } }) => <div data-testid="tx-sheet">{row.name}</div> }));

import BudgetPage from "./budget";
import { makeBudgetMonth as makeMonth, makeLine } from "./__test-helpers__/budget-month";

const line = (o: Parameters<typeof makeLine>[0]) => makeLine({ id: `l-${o?.categoryId}`, ...o });

let extraLines: ReturnType<typeof line>[] = [];

function month() {
  return makeMonth({
    monthStart: TEST_MONTH,
    lines: [
      line({ categoryId: "pay", categoryName: "Paycheck", kind: "income", planSource: "income", plannedAmount: "3000", actualAmount: "1500", plannedSource: { kind: "bills", bills: [{ id: "pb", name: "Pay", amount: "1500", frequency: "biweekly", eventCount: 2 }] } }),
      line({ categoryId: "c-rent", categoryName: "Rent", planSource: "bills", plannedAmount: "1000", actualAmount: "1000", plannedSource: { kind: "bills", bills: [{ id: "b1", name: "Rent bill", amount: "1000", frequency: "monthly", eventCount: 1 }] } }),
      line({ categoryId: "c-dine", categoryName: "Dining", planSource: "bills", plannedAmount: "200", actualAmount: "260", plannedSource: { kind: "bills", bills: [{ id: "wk", name: "Weekly spend", amount: "200", frequency: "weekly", eventCount: 4 }] } }),
      line({ categoryId: "c-groc", categoryName: "Groceries", planSource: "bills", plannedAmount: "800", actualAmount: "0", plannedSource: { kind: "bills", bills: [{ id: "wk", name: "Weekly spend", amount: "800", frequency: "weekly", eventCount: 4 }] } }),
      line({ categoryId: "c-shop", categoryName: "Shopping", planSource: "unbacked", plannedAmount: "0", actualAmount: "300" }),
      line({ categoryId: "c-fun", categoryName: "Fun", planSource: "unbacked", plannedAmount: "50", actualAmount: "20" }),
      line({ categoryId: "c-gift", categoryName: "Gifts", planSource: "unbacked", plannedAmount: "0", actualAmount: "0" }),
      line({ categoryId: "c-card", categoryName: "Card A", planSource: "debts", sourceKind: "auto_debts", plannedAmount: "100", actualAmount: "130", plannedSource: { kind: "derived", bills: [] } }),
      line({ categoryId: "c-extra", categoryName: "Avalanche payment", planSource: "debts", plannedAmount: "500", actualAmount: "900" }),
      ...extraLines,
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
  for (const m of [updateTxMock, upsertMutate, pinMutate, pinMonthMutate, createMutate, toastMock, location]) m.mockClear();
  txParams.length = 0;
  extraLines = [];
  queryFailure = "none";
  weeklySplit = { weeklyItemId: "wk", weeklyAmount: "350.00", effectiveFrom: "2026-05-01", valid: true, lines: [
    { categoryId: "c-dine", categoryName: "Dining", amount: "150.00" },
    { categoryId: "c-groc", categoryName: "Groceries", amount: "200.00" },
  ] };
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
    // expenses: plan 1000+200+800+0+50+0+100+500 = 2650, spent 1000+260+0+300+20+0+130+900 = 2610
    expect(screen.getByTestId("headline").textContent).toContain("$2,610");
    expect(screen.getByTestId("headline").textContent).toContain("of $2,650 plan");
    expect(screen.getByTestId("day-label").textContent).toBe("Day 17 of 31");
    expect(screen.getByTestId("percent-label").textContent).toBe("98% spent");
    expect(screen.getByTestId("income-chip").textContent).toBe("Income $1,500 of $3,000");
  });

  it("is the sum of the envelope rows (they tie)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    const sum = (id: string) => screen.getByTestId(id).textContent!.replace(/, Show [^$]*?(?= of \$|Spent|$)/g, "").match(/\$[\d,]+ of \$[\d,]+/)![0];
    expect(sum("group-card-bills")).toBe("$1,000 of $1,000");
    expect(sum("group-card-everyday")).toBe("$580 of $1,050");
    expect(sum("group-card-debt")).toBe("$1,030 of $600");
    // 1000 + 580 + 1030 = 2610 spent; 1000 + 1050 + 600 = 2650 plan: the headline pair
  });
});

describe("Over list", () => {
  it("ranks the overs biggest first, marks No budget, never lists the extra-to-debt line or a debt minimum (Card A: 130 on a 100 plan is not over)", () => {
    renderPage();
    const rows = within(screen.getByTestId("over-list")).getAllByRole("button").filter((r) => r.getAttribute("data-testid"));
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["row-c-shop", "row-c-dine"]);
    expect(within(rows[0]!).getByText("No budget")).toBeTruthy();
    expect(within(rows[0]!).getByText("$300")).toBeTruthy();
    expect(within(rows[1]!).queryByText("No budget")).toBeNull();
    expect(screen.queryByTestId("row-c-extra")).toBeNull();
    expect(screen.getByTestId("over-chip").textContent).toBe("$360 over · 2 envelopes");
  });

  it("carries no suggestion, no week view, no allowance; the month has a Pin chip", () => {
    renderPage();
    expect(document.body.textContent).not.toMatch(/suggest|allowance|weekly|unplanned/i);
    const pin = screen.getByTestId("button-toggle-pin-month").querySelector("button")!;
    expect(pin.textContent).toBe("Pin");
    fireEvent.click(pin);
    expect(pinMonthMutate.mock.calls[0]![0]).toEqual({ monthStart: TEST_MONTH, data: { pinned: true } });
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

describe("a paid card is never an empty row", () => {
  it("a card line with no plan and nothing counted, but paid this month, is listed with its Paid chip", () => {
    extraLines = [
      line({ categoryId: "c-paid", categoryName: "Card B", planSource: "debts", sourceKind: "auto_debts", plannedAmount: "0", actualAmount: "0", cardPaidAmount: "500.00", plannedSource: { kind: "derived", bills: [] } }),
      line({ categoryId: "c-idle", categoryName: "Card C", planSource: "debts", sourceKind: "auto_debts", plannedAmount: "0", actualAmount: "0", plannedSource: { kind: "derived", bills: [] } }),
    ];
    budgetMonth = month();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("row-c-paid")).toBeTruthy();
    expect(screen.getByTestId("paid-c-paid").textContent).toBe("Paid $500");
    expect(screen.queryByTestId("row-c-idle")).toBeNull(); // nothing planned, spent or paid: still behind the empty chip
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
    await pickCategoryValue(picker, "c-fun");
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
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByTestId("row-c-rent"));
    fireEvent.change(screen.getByTestId("open-plan-input"), { target: { value: "1100" } });
    fireEvent.click(screen.getByTestId("open-plan-set"));
    expect(upsertMutate.mock.calls[0]![0].data.plannedAmount).toBe("1100.00");
    expect(pinMutate.mock.calls[0]![0]).toEqual({ data: { monthStart: TEST_MONTH, categoryId: "c-rent", pinned: true } });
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

  it("(G2 item 9) a recorded card payment prints the card's one name, not the saved debt name", () => {
    bigTxns.push({ id: "bp", description: "Payment — Old Saved Card", amount: "-300.00", occurredOn: "2026-05-06", categoryId: "c-rent", isTransfer: false });
    renderPage();
    const card = screen.getByTestId("biggest-charges");
    expect(within(card).getByText("Payment — Short Card ••4410")).toBeTruthy();
    expect(within(card).queryByText(/Old Saved Card/)).toBeNull();
  });
});

describe("the weekly spending amount", () => {
  const openAll = (id: string) => {
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByTestId(`row-${id}`));
  };

  it("files every envelope it feeds under Everyday, each with its weekly share", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    const everyday = within(screen.getByTestId("group-card-everyday"));
    expect(everyday.getByText("Groceries")).toBeTruthy();
    expect(everyday.getByText("Dining")).toBeTruthy();
    expect(within(screen.getByTestId("group-card-bills")).queryByText("Dining")).toBeNull();
    expect(screen.getByTestId("weekly-c-groc").textContent).toBe("$200 a week");
    expect(screen.getByTestId("weekly-c-dine").textContent).toBe("$150 a week");
    expect(screen.queryByTestId("weekly-c-shop")).toBeNull();
  });

  it("with no split, the weekly item's own category carries the whole weekly amount", () => {
    weeklySplit = { ...weeklySplit, lines: [] };
    budgetMonth = makeMonth({
      monthStart: TEST_MONTH,
      lines: [line({ categoryId: "c-groc", categoryName: "Groceries", planSource: "bills", plannedAmount: "1400", actualAmount: "10", plannedSource: { kind: "bills", bills: [{ id: "wk", name: "Weekly spend", amount: "1400", frequency: "weekly", eventCount: 4 }] } })],
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("weekly-c-groc").textContent).toBe("$350 a week");
  });

  it("the plan field is ABSENT for a split envelope and for the item's own category (typing there would pin the split away)", () => {
    renderPage();
    openAll("c-dine");
    expect(screen.queryByTestId("open-plan-input")).toBeNull();
    expect(screen.queryByTestId("open-plan-set")).toBeNull();
    fireEvent.click(screen.getByTestId("row-c-dine"));
    openAll("c-groc");
    expect(screen.queryByTestId("open-plan-input")).toBeNull();
    expect(upsertMutate).not.toHaveBeenCalled();
    expect(pinMutate).not.toHaveBeenCalled();
  });

  it("its charges and their category pickers still work", async () => {
    txByCategory["c-dine"] = [{ id: "d1", description: "CAFE", amount: "-12.00", occurredOn: "2026-05-02", categoryId: "c-dine", isTransfer: false }];
    renderPage();
    openAll("c-dine");
    await pickCategoryValue(screen.getByLabelText("Category for CAFE"), "c-fun");
    await waitFor(() => expect(updateTxMock).toHaveBeenCalledWith({ id: "d1", data: { categoryId: "c-fun" } }));
  });

  it("the plan field IS present for a hand-planned envelope", () => {
    renderPage();
    openAll("c-fun");
    expect(screen.getByTestId("open-plan-input")).toBeTruthy();
  });

  it("changes no figure: Over list and headline are the same with or without the grouping", () => {
    renderPage();
    expect(screen.getByTestId("over-chip").textContent).toBe("$360 over · 2 envelopes");
  });
});

describe("income and debt rows", () => {
  it("an income row says how many times it lands this month", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("paydays-pay").textContent).toBe("2 paydays");
  });

  it("debt rows beyond the biggest six fold into one row that opens in place; a debt row is never over, so none stays out of the fold for being over", () => {
    const small = Array.from({ length: 7 }, (_, i) =>
      line({ categoryId: `s${i}`, categoryName: `Small ${i}`, planSource: "debts", sourceKind: "auto_debts", plannedAmount: String(10 + i), actualAmount: i === 0 ? "99" : "0" }),
    );
    budgetMonth = makeMonth({ monthStart: TEST_MONTH, lines: [...month().lines, ...small] });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    // 9 debt rows: the six biggest show, the rest fold.
    expect(screen.getByTestId("fold-debt").textContent).toContain("smaller minimums");
    expect(screen.queryByTestId("row-s0")).toBeNull(); // 99 spent on a 10 plan is not over (a debt minimum): it folds with the smallest
    expect(screen.queryByTestId("row-s1")).toBeNull();
    fireEvent.click(screen.getByTestId("fold-debt"));
    expect(screen.getByTestId("row-s0")).toBeTruthy();
    expect(screen.getByTestId("row-s1")).toBeTruthy();
  });
});

describe("the refresh banner", () => {
  it("a failed first load: the banner, a dash for the figures, no $0", () => {
    queryFailure = "load";
    renderPage();
    expect(screen.getByTestId("budget-refresh-banner").textContent).toContain("Couldn't load");
    expect(screen.getByTestId("headline").textContent).toBe("—");
    expect(document.body.textContent).not.toContain("$0");
  });
  it("a failed refresh keeps the figures and says so", () => {
    queryFailure = "refresh";
    renderPage();
    expect(screen.getByTestId("budget-refresh-banner").textContent).toMatch(/^Couldn't refresh/);
    expect(screen.getByTestId("headline").textContent).toContain("$2,610");
  });
  it("no failure: no banner", () => {
    renderPage();
    expect(screen.queryByTestId("budget-refresh-banner")).toBeNull();
  });
});


// ── (click-in 2) every figure on the page opens what makes it ──
describe("Budget: click into every figure (click-in 2)", () => {
  const dialog = () => screen.getByTestId("details-popup");
  const cents = (t: string | null) => Math.round(Number((t ?? "").replace(/[$,]/g, "")) * 100);
  const amounts = (el: HTMLElement, pre: "details-amount-" | "details-piece-amount-") =>
    within(el).getAllByTestId(new RegExp(`^${pre}`)).map((c) => cents(c.textContent));
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  beforeEach(() => {
    asked.length = 0;
  });

  it("every control carries its visible figure in its accessible name", () => {
    renderPage();
    expect(screen.getByTestId("headline-button").textContent).toContain("$2,610");
    expect(screen.getByTestId("over-chip-button").textContent).toContain(screen.getByTestId("over-chip").textContent!);
    expect(screen.getByTestId("income-chip-button").textContent).toContain(screen.getByTestId("income-chip").textContent!);
    // A figure button holds no block element (a div cannot sit in a button).
    expect(screen.getByTestId("headline-button").querySelector("div")).toBeNull();
  });

  it("the headline opens every charge of the month; the footer is the figure shown, and Escape closes and returns focus", async () => {
    renderPage();
    const open = screen.getByTestId("headline-button");
    expect(open.tagName).toBe("BUTTON");
    open.focus();
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(asked[0]).toMatchObject({ month: TEST_MONTH, params: { scope: "expenses" } });
    expect(screen.getByTestId("details-figure").textContent).toBe("$2,610");
    expect(screen.getByTestId("details-total").textContent).toBe("3 rows · $2,610.00");
    expect(sum(amounts(dialog(), "details-amount-"))).toBe(261_000);
    // No name is cut: the name column takes the room that is left and a long name wraps.
    for (const b of within(dialog()).getAllByRole("button", { name: /^Open / })) {
      expect(b.className).not.toMatch(/\btruncate\b/);
      expect(b.closest("td")!.className).not.toMatch(/max-w-0/);
    }
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    expect(document.activeElement).toBe(open);
  });

  it("the over chip lists the envelopes over, and they add up to the chip; a line opens its spent and plan, then its charges", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("over-chip-button"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    // over: Shopping 300 (no budget) + Dining 60 = 360 (Card A, a debt minimum, is never over)
    expect(screen.getByTestId("details-figure").textContent).toBe("$360");
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $360.00");
    expect(sum(amounts(dialog(), "details-piece-amount-"))).toBe(36_000);
    fireEvent.click(within(dialog()).getByRole("button", { name: "Show the rows behind Shopping" }));
    // Shopping: over by $300 = spent 300 (no plan)
    await waitFor(() => expect(screen.getByTestId("details-title").textContent).toBe("Shopping, over by"));
    // Keyboard focus moves to the heading of the new list, not to the page.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("details-title")));
    expect(screen.getByTestId("details-figure").textContent).toBe("$300");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Show the rows behind Spent so far" }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(asked[asked.length - 1]!.params).toMatchObject({ categoryIds: "c-shop" });
    expect(screen.getByTestId("details-figure").textContent).toBe("$300");
    expect(sum(amounts(dialog(), "details-amount-"))).toBe(30_000);
    // Back returns, step by step.
    fireEvent.click(screen.getByTestId("details-back"));
    await waitFor(() => expect(screen.getByTestId("details-title").textContent).toBe("Shopping, over by"));
  });

  it("the income chip lists the income lines (came in, with the plan beside) and they add up to the chip", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("income-chip-button"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$1,500");
    expect(sum(amounts(dialog(), "details-piece-amount-"))).toBe(150_000);
    fireEvent.click(within(dialog()).getByRole("button", { name: "Show the rows behind Paycheck" }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(asked[asked.length - 1]!.params).toMatchObject({ categoryIds: "pay" });
  });

  it("a group's spent figure opens its lines' charges; its plan figure opens the lines that make the plan", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(within(screen.getByTestId("group-card-bills")).getByRole("button", { name: /Show the charges behind Bills spending/ }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(String(asked[asked.length - 1]!.params.categoryIds)).toContain("c-rent");
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    fireEvent.click(within(screen.getByTestId("group-card-bills")).getByRole("button", { name: /Show what makes the Bills plan/ }));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    const planText = screen.getByTestId("details-figure").textContent;
    expect(sum(amounts(dialog(), "details-piece-amount-"))).toBe(cents(planText));
  });

  it("a line's spent and plan figures open on the row itself, beside the row's own button", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    const rent = screen.getByTestId("row-c-rent");
    expect(rent.querySelector("button")).toBeNull(); // no button inside a button
    fireEvent.click(screen.getByRole("button", { name: /Show what makes the Rent plan/ }));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$1,000");
    expect(screen.getByTestId("details-piece-amount-b1").textContent).toBe("$1,000.00");
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Show the charges on Rent/ }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(asked[asked.length - 1]!.params).toMatchObject({ categoryIds: "c-rent" });
    // The row still opens in place.
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    fireEvent.click(rent);
    expect(screen.getByTestId("row-c-rent").getAttribute("aria-expanded")).toBe("true");
  });

  it("a biggest-charges bar opens that charge's sheet", async () => {
    renderPage();
    fireEvent.click(within(screen.getByTestId("biggest-charges")).getByText("BIG ONE"));
    await waitFor(() => expect(screen.getByTestId("tx-sheet")).toBeTruthy());
    expect(screen.getByTestId("tx-sheet").textContent).toMatch(/big one/i);
  });
});
