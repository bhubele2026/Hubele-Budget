import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pickCategoryValue, pickerValue, pickerText } from "@/pages/__test-helpers__/pickCategory";
import { render, screen, cleanup, waitFor, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

/**
 * ⭐ (Click-in 1) The Cards page's "Charged this week" card opens the rows behind each of its figures: the total, a
 * weekday bar (a $0 day too), Paid and Refunds. The pop-up's footer is the figure clicked; a capped answer says so;
 * a row opens the transaction editor; Esc closes and focus goes back to the figure. Invented figures; the clock is
 * Thursday 2026-12-17 (the week is 12-13 to 12-19).
 */

const state = vi.hoisted(() => ({
  updated: [] as unknown[],
  bulk: [] as unknown[],
  listParams: [] as Array<Record<string, unknown>>,
  summaryParams: [] as Array<Record<string, unknown>>,
  needs: 3 as number | null,
  rows: null as unknown[] | null,
  asked: [] as Array<Record<string, unknown>>,
  capped: false,
}));

vi.mock("@/hooks/use-category-picker-data", () => ({ useCategoryPickerData: () => ({ meta: new Map(), ctx: {}, candidates: [] }) }));
vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useLocation: () => ["/amex", vi.fn()] as const,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => ({ id: "t", update: () => {} }) }) }));
vi.mock("@/hooks/useReviewInboxCount", () => ({ useReviewInboxCount: () => state.needs, useReviewInboxSplit: () => { const v = (state.needs) as number | null; return v == null ? null : { card: v, other: v }; }}));
vi.mock("@/hooks/useNeedsYouMark", () => ({ useNeedsYouMark: () => () => false }));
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
  purchasesByDay: days.map((d, i) => ({ date: d, amount: i === 6 ? "0.00" : i === 1 ? "90.00" : "5.00", count: i === 6 ? 0 : 1 })),
  refunds: { amount: "7.00", count: 1 }, payments: { amount: "200.00", count: 1 }, otherCredits: { amount: "0.00", count: 0 },
  otherCharges: { amount: "0.00", count: 0 }, notMine: { amount: "0.00", count: 0 },
});
vi.mock("@workspace/api-client-react/features", () => ({
  getGetAmexSummaryQueryKey: (p: unknown) => ["/api/amex/summary", p],
  useGetAmexSummary: (p: { accountId: string; from: string; to: string }, o?: { query?: { enabled?: boolean } }) => {
    if (o?.query?.enabled !== false) state.summaryParams.push(p);
    return { data: o?.query?.enabled === false ? undefined : summary(p), isPlaceholderData: false, isError: false };
  },
  useSetAmexCardPayoffMode: () => ({ mutate: vi.fn(), isPending: false }),
  getGetAmexNeedsYouRowsQueryKey: () => ["/api/amex/needs-you-rows"],
  getAmexNeedsYouRows: async () => {
    state.asked.push({ needsYou: true });
    const row = (id: string, name: string, amount: string) => ({ id, key: id, date: "2026-12-16", name, description: name, accountName: "Gold", mask: "1111", categoryId: null, categoryName: null, pending: false, amount });
    return { total: "75.00", count: 3, capped: false, rows: [row("n1", "Corner Cafe", "40.00"), row("n2", "Green Grocer", "25.00"), row("n3", "Pharmacy", "10.00")] };
  },
  getGetAmexSummaryRowsQueryKey: (p: unknown) => ["/api/amex/summary/rows", p],
  getAmexSummaryRows: async (p: { bucket: string; day?: string }) => {
    state.asked.push(p);
    const row = (id: string, date: string, name: string, amount: string, o: Record<string, unknown> = {}) => ({
      id, date, name, description: name.toUpperCase(), accountId: "c-big", accountName: "Gold", mask: "1111", categoryId: null, categoryName: "Dining", pending: false, amount, ...o,
    });
    const base = { bucket: p.bucket, period: { from: "2026-12-13", to: "2026-12-19", day: p.day ?? null }, limit: 100 };
    if (p.bucket === "payments") return { ...base, total: "200.00", count: 1, capped: false, rows: [row("p1", "2026-12-16", "Online payment", "200.00", { categoryName: null })] };
    if (p.bucket === "refunds") return { ...base, total: "7.00", count: 1, capped: false, rows: [row("r1", "2026-12-15", "Corner Cafe", "7.00")] };
    if (p.day === "2026-12-19") return { ...base, total: "0.00", count: 0, capped: false, rows: [] };
    if (p.day === "2026-12-14") return { ...base, total: "90.00", count: 1, capped: false, rows: [row("t9", "2026-12-14", "Hardware Barn", "90.00")] };
    const rows = [row("t9", "2026-12-14", "Hardware Barn", "90.00"), row("t1", "2026-12-16", "Corner Cafe", "12.00", { pending: true }), row("t3", "2026-12-16", "Green Grocer", "10.00", { categoryName: null }), row("t7", "2026-12-15", "Pharmacy", "8.00")];
    if (state.capped) return { ...base, total: "1234.56", count: 140, capped: true, rows };
    return { ...base, total: "120.00", count: 4, capped: false, rows };
  },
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
  getListCategoriesQueryKey: () => ["/api/categories"],
  getListCategorizationReviewQueryKey: () => ["/api/categorization-review"],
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


const dialog = () => screen.getByTestId("details-popup");
const amountsIn = (el: HTMLElement) => within(el).getAllByTestId(/^details-amount-/).map((c) => Math.round(Number((c.textContent ?? "").replace(/[$,]/g, "")) * 100));

describe("Cards page: click into every figure (click-in 1)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z"));
    window.history.replaceState(null, "", "/amex");
    state.summaryParams.length = 0;
    state.asked.length = 0;
    state.capped = false;
    state.rows = null;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("the total and the count open the week's charges; the footer is the figure clicked, and the rows add up to it", async () => {
    renderPage();
    const open = screen.getByTestId("cards-charged-open");
    expect(open.tagName).toBe("BUTTON");
    expect(open.textContent ?? "").toContain("Show the 4 charges this week"); // the name is the visible figure, then what opens it (WCAG 2.5.3)
    expect(open.textContent).toContain("$120");
    expect(open.textContent).toContain("4 charges");
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Charged this week");
    expect(screen.getByTestId("details-figure").textContent).toBe("$120");
    expect(screen.getByTestId("details-count").textContent).toBe("4 charges");
    expect(screen.getByTestId("details-total").textContent).toBe("4 rows · $120.00");
    expect(amountsIn(dialog()).reduce((a, b) => a + b, 0)).toBe(12_000);
    expect(state.asked[0]).toMatchObject({ accountId: "all", from: "2026-12-13", to: "2026-12-19", bucket: "purchases" });
    expect(state.asked[0]).not.toHaveProperty("day");
    // A pending row is marked; an unfiled row says so.
    expect(within(screen.getByTestId("details-row-t1")).getByText("Pending")).toBeTruthy();
    expect(within(screen.getByTestId("details-row-t3")).getByText("Not filed")).toBeTruthy();
    // Largest first; "By date" puts the newest first.
    const order = () => screen.getAllByTestId(/^details-row-/).map((r) => r.getAttribute("data-testid"));
    expect(order()).toEqual(["details-row-t9", "details-row-t1", "details-row-t3", "details-row-t7"]);
    fireEvent.click(screen.getByRole("button", { name: "By date" }));
    expect(order()[order().length - 1]).toBe("details-row-t9");
  });

  it("a weekday bar opens that day, with its figure; the hover tooltip stays", async () => {
    renderPage();
    const bars = screen.getByTestId("cards-day-bars");
    const monday = within(bars).getByTestId("cards-day-2026-12-14");
    expect(monday.tagName).toBe("BUTTON");
    expect(monday.getAttribute("title")).toBe("2026-12-14: $90");
    expect(monday.textContent ?? "").toContain("Show the charges on Monday, Dec 14");
    fireEvent.click(monday);
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Charged Monday, Dec 14");
    expect(state.asked[0]).toMatchObject({ bucket: "purchases", day: "2026-12-14" });
    // The bar's own figure is the footer's.
    expect(screen.getByTestId("details-figure").textContent).toBe("$90");
    expect(screen.getByTestId("details-total").textContent).toBe("1 row · $90.00");
  });

  it("a $0 day still opens, and says so", async () => {
    renderPage();
    const saturday = screen.getByTestId("cards-day-2026-12-19");
    expect(saturday.getAttribute("title")).toBe("2026-12-19: $0");
    fireEvent.click(saturday);
    await waitFor(() => expect(screen.getByTestId("details-empty")).toBeTruthy());
    expect(screen.getByTestId("details-empty").textContent).toBe("Nothing on this day.");
    expect(screen.getByTestId("details-title").textContent).toBe("Charged Saturday, Dec 19");
    expect(screen.getByTestId("details-total").textContent).toBe("0 rows · $0.00");
  });

  it("Paid and Refunds open their own rows", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("cards-payments-open"));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Paid this week");
    expect(screen.getByTestId("details-total").textContent).toBe("1 row · $200.00");
    expect(state.asked[0]).toMatchObject({ bucket: "payments" });
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    fireEvent.click(screen.getByTestId("cards-refunds-open"));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Refunds this week");
    expect(screen.getByTestId("details-total").textContent).toBe("1 row · $7.00");
  });

  it("a capped answer says what it shows, and the footer is still the whole figure", async () => {
    state.capped = true;
    renderPage();
    fireEvent.click(screen.getByTestId("cards-charged-open"));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-cap").textContent).toBe("Showing the largest 4 of 140");
    expect(screen.getByTestId("details-total").textContent).toBe("140 rows · $1,234.56");
    expect(screen.getByTestId("details-figure").textContent).toBe("$1,235");
  });

  it("a row opens the transaction editor", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("cards-charged-open"));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    fireEvent.click(within(screen.getByTestId("details-row-t9")).getByRole("button", { name: /Open Hardware Barn/ }));
    await waitFor(() => expect(screen.getByTestId("tx-drawer")).toBeTruthy());
    expect(screen.getByTestId("tx-drawer-name").textContent).toBe("Hardware Barn");
    expect(screen.getByTestId("tx-drawer-meta").textContent).toContain("Gold ••1111");
    expect(screen.getByTestId("tx-drawer-amount").textContent).toContain("90.00");
  });

  it("keyboard: the figure is a real button; Esc closes and focus goes back to it", async () => {
    renderPage();
    const open = screen.getByTestId("cards-charged-open");
    open.focus();
    expect(document.activeElement).toBe(open);
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it("the frame is there before the rows: title, figure slot and footer on a still-loading answer", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("cards-charged-open"));
    // Right after the click the pop-up chunk may still be loading; once it is up, the body reserves its rows' height.
    await waitFor(() => expect(screen.getByTestId("details-popup")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Charged this week");
    const body = screen.getByTestId("details-body");
    const reserved = body.style.height;
    expect(reserved).not.toBe("");
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    // 4 rows said by the figure → 4 rows landed → the same height.
    expect(body.style.height).toBe(reserved);
  });
});


describe("Cards page: owed and needs-you click in (click-in 2)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z"));
    window.history.replaceState(null, "", "/amex");
    state.asked.length = 0;
    state.needs = 3;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("the owed figure opens the cards it is made of; they add up to it; Escape closes and focus returns", async () => {
    renderPage();
    const open = screen.getByTestId("cards-owed-open");
    open.focus();
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-figure").textContent).toBe("$10,500");
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $10,500.00");
    const sum = within(dialog()).getAllByTestId(/^details-piece-amount-/).reduce((t, c) => t + Math.round(Number((c.textContent ?? "").replace(/[$,]/g, "")) * 100), 0);
    expect(sum).toBe(1_050_000);
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    expect(document.activeElement).toBe(open);
  });

  it("the needs-you chip opens the charges that need you; the count is the chip's", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("cards-needs-you-open"));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(state.asked.some((a) => "needsYou" in a)).toBe(true);
    expect(screen.getByTestId("details-figure").textContent).toBe("3");
    expect(screen.getByTestId("details-total").textContent).toBe("3 charges");
    expect(screen.getAllByTestId(/^details-row-/)).toHaveLength(3);
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
  });
});
