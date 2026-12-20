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
  rows: null as unknown[] | null,
}));

vi.mock("@/hooks/use-category-picker-data", () => ({ useCategoryPickerData: () => ({ meta: new Map(), ctx: {}, candidates: [] }) }));
vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useLocation: () => ["/amex", vi.fn()] as const,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => ({ id: "t", update: () => {} }) }) }));
vi.mock("@/hooks/useReviewInboxCount", () => ({ useReviewInboxCount: () => state.needs, useReviewInboxSplit: () => { const v = (state.needs) as number | null; return v == null ? null : { card: v, other: v }; }}));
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
vi.mock("@/hooks/useNeedsYouMark", () => ({ useNeedsYouMark: () => () => false }));

const opened = vi.hoisted(() => ({ sources: [] as Array<{ title: string; pieces?: boolean; query: { initialData?: { pieces?: Array<{ label: string; key: string }> } } }> }));
vi.mock("@/components/details/useDetails", () => ({
  useDetails: () => ({ open: (s: never) => void opened.sources.push(s), warm: () => {}, node: null }),
}));
vi.mock("@/components/plaid-add-account-button", () => ({
  PlaidAddAccountButton: ({ itemId, label }: { itemId: string; label: string }) => <button data-testid={`add-account-${itemId}`}>{label}</button>,
}));

// Four cards at one issuer; the second and third share a last four and are told apart by NAME.
const CARDS4 = [
  { id: "c-a", name: "Card A", mask: "1007", owed: "4000.00" },
  { id: "c-b", name: "Platinum", mask: "2044", owed: "3000.00" },
  { id: "c-c", name: "Gold", mask: "2044", owed: "2000.00" },
  { id: "c-d", name: "Delta", mask: "9015", owed: "1000.00" },
];
const card = (c: (typeof CARDS4)[number]) => ({
  accountId: c.id, name: c.name, mask: c.mask, institution: "Issuer", brand: "silver", cadence: "weekly", debtLinked: false, debtId: null, owed: c.owed,
  payoffMode: { mode: "in_full", source: "explicit", reason: "ok" },
  paidAs: { effectiveMode: "in_full_weekly", source: "explicit" },
  payDown: { available: true, reason: null }, defaultMode: { mode: "in_full", reason: "ok" },
  purchases: { amount: "10.00", count: 1 },
});
const days = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"];
const summary = (p: { accountId: string; from: string; to: string }) => ({
  scope: { kind: "all", accountId: null, name: null, mask: null, institution: null, cards: CARDS4.map(card) },
  period: { from: p.from, to: p.to, timezone: "America/Chicago" },
  owed: { current: "10000.00", statement: null, asOf: "2026-12-17T15:00:00Z", source: "plaid", tracked: null },
  purchases: { amount: "40.00", count: 4, reimbursable: { amount: "0.00", count: 0 } },
  purchasesByDay: days.map((d) => ({ date: d, amount: "5.00", count: 1 })),
  refunds: { amount: "0.00", count: 0 }, payments: { amount: "0.00", count: 0 }, otherCredits: { amount: "0.00", count: 0 },
  otherCharges: { amount: "0.00", count: 0 }, notMine: { amount: "0.00", count: 0 },
});
vi.mock("@workspace/api-client-react/features", () => ({
  getGetAmexSummaryQueryKey: (p: unknown) => ["/api/amex/summary", p],
  useGetAmexSummary: (p: { accountId: string; from: string; to: string }, o?: { query?: { enabled?: boolean } }) => ({ data: o?.query?.enabled === false ? undefined : summary(p), isPlaceholderData: false, isError: false }),
  useSetAmexCardPayoffMode: () => ({ mutate: vi.fn(), isPending: false }),
}));
const tx = (id: string, merchant: string, acct: string) => ({
  id, occurredOn: "2026-12-16", description: merchant, displayName: merchant, amount: "-12.00", categoryId: "cat-x", plaidAccountId: acct,
  source: "plaid:amex", pending: false, reviewed: true, isTransfer: false, isExternalCardPayment: false,
});
const ROWS = [tx("t1", "Corner Cafe", "c-b"), tx("t2", "Grocer", "c-c"), tx("t3", "Fuel", "c-d")];
vi.mock("@workspace/api-client-react", () => ({
  getListTransactionsQueryKey: (p?: unknown) => ["/api/transactions", p],
  getGetBudgetMonthQueryKey: (m: string) => ["/api/budget", m],
  listTransactions: async () => [],
  getListDebtsQueryKey: () => ["/api/debts"],
  getGetAmexWeeklyPayoffQueryKey: () => ["/api/amex/weekly-payoff"],
  useListTransactions: (p: Record<string, unknown>) => ({ data: p.plaidAccountId ? ROWS.filter((r) => r.plaidAccountId === p.plaidAccountId) : ROWS, isLoading: false, isSuccess: true, isFetching: false, isPlaceholderData: false }),
  useListCategories: () => ({ data: [{ id: "cat-x", name: "Dining" }] }),
  useListDebts: () => ({ data: [] }),
  useGetAmexWeeklyPayoff: () => ({ data: { cards: [] } }),
  useListPlaidItems: () => ({
    data: [{ id: "item-issuer", institutionName: "Juniper Issuer", accounts: CARDS4.map((c) => ({ id: `row-${c.id}`, accountId: c.id, mask: c.mask })) }],
  }),
  useListDebtBalanceHistory: () => ({ data: [] }),
  useUpdateTransaction: () => ({ isPending: false, mutateAsync: async () => ({ occurredOn: "2026-12-16" }), mutate: vi.fn() }),
  useBulkUpdateTransactions: () => ({ mutateAsync: async () => ({ results: [] }) }),
}));

import CardsPage from "./amexCards";

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><CardsPage /></QueryClientProvider>);
}

describe("Cards page with four cards (new bank, item E)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z"));
    window.history.replaceState(null, "", "/amex");
    state.needs = 0;
    opened.sources.length = 0;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("the everything chip reads All, then one chip per card by name", () => {
    renderPage();
    const group = screen.getByRole("group", { name: "Card" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Card A", "Platinum", "Gold", "Delta"]);
    expect(within(group).queryByText("Both")).toBeNull();
  });

  it("the owed hero has one row per card, largest first, each named; the two sharing a last four differ by name", () => {
    renderPage();
    const rows = screen.getAllByTestId(/^cards-owed-c-/);
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["cards-owed-c-a", "cards-owed-c-b", "cards-owed-c-c", "cards-owed-c-d"]);
    const heads = rows.map((r) => within(r).getByRole("heading").textContent);
    expect(heads).toEqual(["Card A ••1007", "Platinum ••2044", "Gold ••2044", "Delta ••9015"]);
    expect(new Set(heads).size).toBe(4);
  });

  it("the owed pop-up lists every card by name, none merged, none missing", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("cards-owed-open"));
    const src = opened.sources.at(-1)!;
    const labels = src.query.initialData!.pieces!.map((p) => p.label);
    expect(labels).toEqual(["Card A ••1007", "Platinum ••2044", "Gold ••2044", "Delta ••9015"]);
  });

  it("a card chip narrows the list to that card alone, even when another shares its last four", () => {
    renderPage();
    expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Gold" }));
    expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(1);
    expect(window.location.search).toContain("card=c-c");
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getAllByTestId(/^row-amex-/)).toHaveLength(3);
  });

  it("the Card column names each charge's card by name", () => {
    renderPage();
    expect(within(screen.getByTestId("row-amex-t2")).getByText("Gold")).toBeTruthy();
    expect(within(screen.getByTestId("row-amex-t1")).getByText("Platinum")).toBeTruthy();
  });

  it("in the table a card name is ONE line cut with an ellipsis (full name in title); a short-named household keeps the small column", () => {
    renderPage();
    const cell = screen.getByTestId("card-cell-t2");
    expect(cell.className).toContain("whitespace-nowrap");
    expect(cell.className).toContain("text-ellipsis");
    expect(cell.className).toContain("overflow-hidden");
    expect(cell.getAttribute("title")).toBe("Gold");
    const th = screen.getByText("Card", { selector: "th" });
    expect(th.className).toContain("md:w-28");
  });

  it("in the owed card a long name takes two lines at most, with the full name on hover", () => {
    renderPage();
    const h3 = document.querySelector('[data-testid^="cards-owed-c-"] h3') as HTMLElement;
    expect(h3.className).toContain("line-clamp-2");
    expect(h3.getAttribute("title")).toBeTruthy();
  });

  it("the filter chips cut a long name to one line", () => {
    renderPage();
    const chip = screen.getByRole("button", { name: "Gold" });
    expect(chip.querySelector("span.truncate")).toBeTruthy();
  });

  it("Connect a card stays for a new bank, and the linked bank gets Add another account for its own item", () => {
    renderPage();
    expect(screen.getByText("Connect a card")).toBeTruthy();
    expect(screen.getByTestId("add-account-item-issuer").textContent).toBe("Add another account from this bank");
  });
});
