import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pickCategoryValue, pickerValue, pickerText } from "@/pages/__test-helpers__/pickCategory";
import { render, screen, cleanup, waitFor, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

/**
 * (Stage 4) The Cards page, with invented figures: owed and each card (balance, APR, statement or minimum, pay mode),
 * the charges of both cards with the Both / each-card filter, the per-day figure from the server, a category pick, a
 * bulk category pick, and a balance's history. The clock is Thursday 2026-12-17 (the week is 12-13 to 12-19).
 */

const state = vi.hoisted(() => ({
  updated: [] as unknown[],
  bulk: [] as unknown[],
  listParams: [] as Array<Record<string, unknown>>,
  summaryParams: [] as Array<Record<string, unknown>>,
  needs: 3 as number | null,
  counted: new Set<string>(["t2"]),
  rows: null as unknown[] | null,
}));

vi.mock("@/hooks/use-category-picker-data", () => ({ useCategoryPickerData: () => ({ meta: new Map(), ctx: {}, candidates: [] }) }));
vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useLocation: () => ["/amex", vi.fn()] as const,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => ({ id: "t", update: () => {} }) }) }));
vi.mock("@/hooks/useReviewInboxCount", () => ({ useReviewInboxCount: () => state.needs, useReviewInboxSplit: () => { const v = (state.needs) as number | null; return v == null ? null : { card: v, other: v }; }}));
vi.mock("@/hooks/useNeedsYouMark", () => ({ useNeedsYouMark: () => (id: string) => state.counted.has(id) }));
vi.mock("@/components/plaid-link-button", () => ({ PlaidLinkButton: ({ label }: { label: string }) => <button>{label}</button> }));
vi.mock("@/components/post-link-progress", () => ({ PostLinkProgressBanner: () => null }));
vi.mock("@/components/plaid-reauth-banner", () => ({ PlaidReauthBannerView: () => null }));
vi.mock("@/components/splits/SplitByCategoryHost", () => ({ SplitByCategoryHost: () => null }));
vi.mock("@/components/merchant-rename-popover", () => ({ MerchantRenamePopover: () => <button>Rename</button> }));
vi.mock("@/components/add-card-to-avalanche", () => ({ AddToAvalanche: () => <span>add</span> }));
vi.mock("@/hooks/use-bulk-recategorize-prompt", () => ({
  useBulkRecategorizePrompt: () => ({ offerBulkRecategorize: vi.fn(), previewDialog: null }),
  bulkRuleFromRepointed: () => null,
  bulkRuleFromRuleAction: () => null,
}));
vi.mock("@/lib/useRuleActionUndo", () => ({ useRuleActionUndo: () => () => null }));
vi.mock("@/hooks/useOwner", () => ({ useOwner: () => true }));
vi.mock("@/hooks/use-card-names", () => ({ useCardNames: () => ({ inLabel: (l: string) => l }) }));

const card = (id: string, name: string, mask: string, owed: string, debtId: string | null) => ({
  accountId: id, name, mask, institution: "Issuer", brand: "silver", cadence: "weekly", debtLinked: !!debtId, debtId, owed,
  payoffMode: { mode: "in_full", source: "explicit", reason: "ok" },
  paidAs: { effectiveMode: "in_full_weekly", source: "explicit" },
  payDown: { available: true, reason: null }, defaultMode: { mode: "in_full", reason: "ok" },
  purchases: { amount: "10.00", count: 1 },
});
const days = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"];
const summary = (p: { accountId: string; from: string; to: string }) => ({
  scope: {
    kind: p.accountId === "all" ? "all" : "card",
    accountId: p.accountId === "all" ? null : p.accountId,
    name: null, mask: null, institution: null,
    cards: [card("c-big", "Gold", "1111", "9000.00", "d1"), card("c-small", "Teal", "2222", "1500.00", null)],
  },
  period: { from: p.from, to: p.to, timezone: "America/Chicago" },
  owed: { current: "10500.00", statement: null, asOf: "2026-12-17T15:00:00Z", source: "plaid", tracked: null },
  purchases: { amount: p.accountId === "c-small" ? "30.00" : "120.00", count: 4, reimbursable: { amount: "0.00", count: 0 } },
  purchasesByDay: days.map((d, i) => ({ date: d, amount: i === 1 ? "90.00" : "5.00", count: 1 })),
  refunds: { amount: "7.00", count: 1 }, payments: { amount: "0.00", count: 0 }, otherCredits: { amount: "0.00", count: 0 },
  otherCharges: { amount: "0.00", count: 0 }, notMine: { amount: "0.00", count: 0 },
});
vi.mock("@workspace/api-client-react/features", () => ({
  getGetAmexSummaryQueryKey: (p: unknown) => ["/api/amex/summary", p],
  useGetAmexSummary: (p: { accountId: string; from: string; to: string }, o?: { query?: { enabled?: boolean } }) => {
    if (o?.query?.enabled !== false) state.summaryParams.push(p);
    return { data: o?.query?.enabled === false ? undefined : summary(p), isPlaceholderData: false, isError: false };
  },
  useSetAmexCardPayoffMode: () => ({ mutate: vi.fn(), isPending: false }),
}));

const tx = (id: string, merchant: string, acct: string, cat: string | null, amount: string, extra = {}) => ({
  id, occurredOn: "2026-12-16", description: merchant, displayName: merchant, amount, categoryId: cat, plaidAccountId: acct,
  source: "plaid:amex", pending: false, reviewed: !!cat, isTransfer: false, isExternalCardPayment: false, ...extra,
});
const ROWS = [
  tx("t1", "Corner Cafe", "c-big", "cat-dining", "-12.00"),
  tx("t2", "Mystery Shop", "c-small", null, "-30.00", { pending: true }),
  tx("t3", "Green Grocer", "c-big", "cat-groc", "-45.00"),
];
vi.mock("@workspace/api-client-react", () => ({
  getListTransactionsQueryKey: (p?: unknown) => ["/api/transactions", p],
  getGetBudgetMonthQueryKey: (m: string) => ["/api/budget", m],
  listTransactions: async () => [],
  getListDebtsQueryKey: () => ["/api/debts"],
  getGetAmexWeeklyPayoffQueryKey: () => ["/api/amex/weekly-payoff"],
  useListTransactions: (p: Record<string, unknown>) => {
    state.listParams.push(p);
    const base = (state.rows ?? ROWS) as typeof ROWS;
    const rows = p.plaidAccountId ? base.filter((r) => r.plaidAccountId === p.plaidAccountId) : base;
    return { data: rows, isLoading: false, isSuccess: true, isFetching: false, isPlaceholderData: false };
  },
  useListCategories: () => ({ data: [{ id: "cat-dining", name: "Dining" }, { id: "cat-groc", name: "Groceries" }, { id: "cat-ent", name: "Entertainment" }] }),
  useListDebts: () => ({
    data: [{ id: "d1", name: "Gold", apr: "0.2499", minPayment: "135.00", statement: { date: "2026-12-09", balance: "4988.00", minPayment: "135.00", dueDate: null }, plaidAccountId: "row-1" }],
  }),
  useGetAmexWeeklyPayoff: () => ({ data: { cards: [] } }),
  useListPlaidItems: () => ({ data: [] }),
  useListDebtBalanceHistory: () => ({
    data: [
      { debtId: "d1", recordedOn: "2026-10-05", balance: "7000.00" },
      { debtId: "d1", recordedOn: "2026-11-05", balance: "8000.00" },
      { debtId: "d1", recordedOn: "2026-12-05", balance: "9000.00" },
    ],
  }),
  useUpdateTransaction: () => ({
    isPending: false,
    mutateAsync: async (v: unknown) => {
      state.updated.push(v);
      return { occurredOn: "2026-12-16" };
    },
    mutate: vi.fn(),
  }),
  useBulkUpdateTransactions: () => ({
    mutateAsync: async (v: { data: { ids: string[] } }) => {
      state.bulk.push(v);
      return { results: v.data.ids.map((id) => ({ id, ok: true })) };
    },
  }),
}));

import CardsPage from "./amexCards";

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CardsPage />
    </QueryClientProvider>,
  );
}

describe("Cards page (Stage 4)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z"));
    window.history.replaceState(null, "", "/amex");
    state.updated.length = 0;
    state.bulk.length = 0;
    state.listParams.length = 0;
    state.summaryParams.length = 0;
    state.needs = 3;
    state.rows = null;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("owed, each card (largest first) with APR, statement or minimum, and how it is paid", () => {
    renderPage();
    expect(screen.getByTestId("cards-owed-total").textContent).toContain("$10,500");
    const cards = screen.getAllByTestId(/^cards-owed-c-/);
    expect(cards.map((c) => c.getAttribute("data-testid"))).toEqual(["cards-owed-c-big", "cards-owed-c-small"]);
    const gold = within(cards[0]!);
    expect(gold.getByText("24.99%")).toBeTruthy();
    expect(gold.getByText("Statement $4,988")).toBeTruthy();
    expect(gold.getByTestId("amex-paymode-chip-c-big").textContent).toContain("Paid in full weekly");
    // A card with no debt row has no APR, statement or minimum: blank, never $0.
    const teal = within(cards[1]!);
    expect(teal.queryByText(/Minimum|Statement/)).toBeNull();
    expect(teal.queryByText("$0")).toBeNull();
  });

  it("the per-day figure comes from the server: the week's bars, the total and the paid and refunds chips", () => {
    renderPage();
    const charged = screen.getByTestId("cards-charged");
    expect(charged.textContent).toContain("$120");
    expect(charged.textContent).toContain("4 charges");
    expect(charged.textContent).toContain("Refunds $7");
    expect(within(charged).getByTestId("cards-day-bars").children).toHaveLength(7);
    expect(state.summaryParams[0]).toMatchObject({ accountId: "all", from: "2026-12-13", to: "2026-12-19" });
  });

  it("one list for both cards; a card chip narrows it (and asks the server for that card), Both undoes it", () => {
    renderPage();
    expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Teal" }));
    expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(1);
    expect(state.listParams.at(-1)).toMatchObject({ plaidAccountId: "c-small", limit: 100, from: "2026-12-13", to: "2026-12-19" });
    expect(window.location.search).toContain("card=c-small");
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(3);
  });

  it("the list is a bounded read; no tag appears on a row", () => {
    renderPage();
    expect(state.listParams.every((p) => Number(p.limit) <= 100)).toBe(true);
    const text = screen.getByTestId("cards-list").textContent ?? "";
    expect(text).not.toMatch(/Weekly|Monthly|Unplanned|Reimbursable|Owed by/);
  });

  it("needs you reads this page's own count of the inbox (card rows), one wording; unknown or zero shows no chip", () => {
    renderPage();
    expect(screen.getByTestId("cards-needs-you").textContent).toBe("3 need you");
    cleanup();
    state.needs = null;
    renderPage();
    expect(screen.queryByTestId("cards-needs-you")).toBeNull();
  });

  it("(F2 item 3) the orange is the count's own set: a counted row is unsure, an uncounted one never is", () => {
    // Mystery Shop (t2) has no category and is counted; Corner Cafe (t1) is not counted.
    renderPage();
    expect(screen.getByLabelText("Category for Mystery Shop").hasAttribute("data-unsure")).toBe(true);
    expect(screen.getByLabelText("Category for Corner Cafe").hasAttribute("data-unsure")).toBe(false);
    cleanup();
    // Counted wins over the row's own fields both ways: an uncounted blank row is not orange, a counted filed row is.
    state.counted = new Set(["t1"]);
    renderPage();
    expect(screen.getByLabelText("Category for Mystery Shop").hasAttribute("data-unsure")).toBe(false);
    expect(screen.getByLabelText("Category for Corner Cafe").hasAttribute("data-unsure")).toBe(true);
    state.counted = new Set(["t2"]);
  });

  it("a row without a category is marked unsure; picking one uses the update", async () => {
    renderPage();
    const select = screen.getByLabelText("Category for Mystery Shop");
    expect(select.hasAttribute("data-unsure")).toBe(true);
    await pickCategoryValue(select, "cat-groc");
    await waitFor(() => expect(state.updated).toEqual([{ id: "t2", data: { categoryId: "cat-groc" } }]));
  });

  it("bulk: select rows, pick one category, one bulk update", async () => {
    renderPage();
    fireEvent.click(screen.getByLabelText("Select Corner Cafe"));
    fireEvent.click(screen.getByLabelText("Select Green Grocer"));
    const bar = screen.getByTestId("amex-bulk-bar");
    expect(bar.textContent).toContain("2 selected");
    await pickCategoryValue(within(bar).getByLabelText("Set category for the selected charges"), "cat-ent");
    await waitFor(() => expect(state.bulk).toEqual([{ data: { ids: ["t1", "t3"], patch: { categoryId: "cat-ent" } } }]));
  });

  it("a balance opens its history in place; a card with no debt row has none", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("cards-balance-c-big"));
    const h = screen.getByTestId("cards-balance-history");
    expect(within(h).getByText("Dec")).toBeTruthy();
    expect(within(h).getByText("Oct")).toBeTruthy();
    fireEvent.click(screen.getByTestId("cards-balance-c-big"));
    fireEvent.click(screen.getByTestId("cards-balance-c-small"));
    expect(screen.getByTestId("cards-balance-history").textContent).toContain("No history yet");
  });

  it("the old per-card link /amex?card=… opens that card; Month and Year re-ask for their period", () => {
    window.history.replaceState(null, "", "/amex?card=c-big");
    renderPage();
    expect(state.listParams.at(-1)).toMatchObject({ plaidAccountId: "c-big" });
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    expect(state.summaryParams.at(-1)).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    fireEvent.click(screen.getByRole("button", { name: "Year" }));
    expect(state.summaryParams.at(-1)).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
  });

  describe("a link to one row (?tx=)", () => {
    const many = Array.from({ length: 20 }, (_, i) => tx(`r${i + 1}`, `Shop ${i + 1}`, "c-big", "cat-dining", "-5.00"));
    beforeEach(() => {
      Element.prototype.scrollIntoView = vi.fn();
    });

    it("a row in the first 13: its card and month open, it is marked, the link is stripped", async () => {
      state.rows = many;
      window.history.replaceState(null, "", "/amex?card=c-big&month=2026-12-01&tx=r4");
      renderPage();
      expect(state.listParams.at(-1)).toMatchObject({ plaidAccountId: "c-big", from: "2026-12-01", to: "2026-12-31" });
      await waitFor(() => expect(screen.getByTestId("row-amex-r4").getAttribute("data-focused")).toBe("true"));
      expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(13);
      await waitFor(() => expect(window.location.search).not.toContain("tx="));
      expect(window.location.search).toContain("card=c-big");
    });

    it("a row beyond the 13 opens Show all, then is scrolled to and marked", async () => {
      state.rows = many;
      window.history.replaceState(null, "", "/amex?month=2026-12-01&tx=r18");
      renderPage();
      await waitFor(() => expect(screen.getByTestId("row-amex-r18").getAttribute("data-focused")).toBe("true"));
      expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(20);
      await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    });

    it("a tx that does not exist: the page renders, nothing is marked, and the link is dropped", async () => {
      state.rows = many;
      window.history.replaceState(null, "", "/amex?month=2026-12-01&tx=nope");
      renderPage();
      expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(13);
      expect(document.querySelector("[data-focused]")).toBeNull();
      await waitFor(() => expect(window.location.search).not.toContain("tx="), { timeout: 4000 });
      expect(document.querySelector("[data-focused]")).toBeNull();
    });
  });

  it("the Earlier arrow stops at the first period the summary can answer", () => {
    window.history.replaceState(null, "", "/amex?mode=month&month=2026-05-01");
    renderPage();
    expect((screen.getByRole("button", { name: "Earlier" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    window.history.replaceState(null, "", "/amex?mode=month&month=2026-06-01");
    renderPage();
    expect((screen.getByRole("button", { name: "Earlier" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
