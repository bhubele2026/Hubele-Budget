// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({
  spineSavings: null as unknown,
  needsYou: 7 as number | null,
  txCalls: [] as Array<Record<string, unknown>>,
  txRows: [] as unknown[],
  counted: new Set<string>(),
}));

const mkEntry = (rowId: string, view: "bank" | "card", label: string, mask4: string) => ({
  plaidAccountId: `ext-${rowId}`, rowId, itemId: "i1", state: "synced", lastSyncedAt: null, dataThrough: null,
  institutionName: "Cedar Hollow Bank", depository: view === "bank",
  identity: { kind: view === "bank" ? "checking" : "credit", isCard: view === "card", mask4, label, view },
});
const entries = [mkEntry("chk", "bank", "Cedar Hollow Bank Everyday Checking", "4821"), mkEntry("crd", "card", "Maple Rewards", "1177")];

vi.mock("@workspace/api-client-react", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@workspace/api-client-react");
  const idle = { mutate: () => {}, mutateAsync: async () => ({}) };
  return {
    ...actual,
    useListPlaidItems: () => ({ data: [], isLoading: false }),
    useListTransactions: (params: Record<string, unknown>) => {
      h.txCalls.push(params);
      return { data: h.txRows, isLoading: false };
    },
    getListTransactionsQueryKey: (p?: unknown) => ["/api/transactions", p],
    useListCategories: () => ({ data: [{ id: "c1", name: "Dining" }] }),
    useUpdateTransaction: () => idle,
    useBulkUpdateTransactions: () => idle,
  };
});
vi.mock("@/pages/next/accounts/entries", () => ({
  buildEntries: () => entries,
  accountViewOf: (e: { identity: { view: string } }) => e.identity.view,
}));
vi.mock("@/lib/accountBalances", () => ({
  useAccountBalances: () => ({
    balances: { chk: { label: "Balance", figure: "$2,275.33" }, crd: { label: "Owed", figure: "$412.10" } },
    bankFor: (e: { rowId: string }) => (e.rowId === "chk" ? {} : null),
  }),
}));
vi.mock("@/hooks/useSpine", () => ({ useSpine: () => ({ data: { savings: h.spineSavings, reviewCount: h.needsYou } }) }));
vi.mock("@/hooks/useReviewInboxCount", () => ({ useReviewInboxCount: () => h.needsYou, useReviewInboxSplit: () => { const v = (h.needsYou) as number | null; return v == null ? null : { card: v, other: v }; }}));
vi.mock("@/hooks/useNeedsYouMark", () => ({ useNeedsYouMark: () => (id: string) => h.counted.has(id) }));
vi.mock("@/pages/transactions", () => ({
  default: (p: { accountKey: string }) => <div data-testid="bank-ledger">{p.accountKey}</div>,
}));
vi.mock("@/components/splits/SplitByCategoryHost", () => ({ SplitByCategoryHost: () => null }));

import RegisterPage from "./Register";
import { CardRegister } from "./CardRegister";

const row = (over: Record<string, unknown>) => ({
  id: "t1", occurredOn: "2026-12-16T12:00:00Z", name: "Taco House", displayName: "Taco House", description: "TACO", amount: "-15.94",
  pending: false, categoryId: null, category: null, plaidAccountId: "ext-crd", reviewed: false, isTransfer: false,
  isExternalCardPayment: false, source: "plaid:chase", ...over,
});

function mount(path = "/banking/register") {
  window.history.replaceState(null, "", path);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><RegisterPage /></QueryClientProvider>);
}

beforeEach(() => {
  h.spineSavings = null; h.needsYou = 7; h.txCalls = []; h.txRows = [row({})]; h.counted = new Set();
});
afterEach(cleanup);

describe("Register: tiles", () => {
  it("one tile per bank account and card, each with its own figure; the bank opens first", async () => {
    mount();
    expect(screen.getByTestId("register-tile-ext-chk").textContent).toContain("$2,275");
    expect(screen.getByTestId("register-tile-ext-chk").textContent).toContain("Everyday Checking ••4821");
    expect(screen.getByTestId("register-tile-ext-crd").textContent).toContain("$412.10");
    await waitFor(() => expect(screen.getByTestId("bank-ledger").textContent).toBe("chk"));
  });

  it("picking the card swaps the rows for the card's flat table", async () => {
    mount();
    fireEvent.click(screen.getByTestId("register-tile-ext-crd"));
    await waitFor(() => expect(screen.getByTestId("card-register")).toBeTruthy());
    expect(screen.queryByTestId("bank-ledger")).toBeNull();
    expect(screen.getByTestId("row-card-t1")).toBeTruthy();
    expect(window.location.search).toContain("account=crd");
  });

  it("a Savings tile appears from the spine's savings, and only then", () => {
    mount();
    expect(screen.queryByTestId("register-tile-savings")).toBeNull();
    cleanup();
    h.spineSavings = { name: "Savings", held: "450.00", spendable: "0", short: "0", perPaycheck: "450.00", nextOn: "2026-12-25" };
    mount();
    const t = screen.getByTestId("register-tile-savings");
    expect(t.textContent).toContain("$450");
    expect(screen.getByTestId("register-savings-next").textContent).toContain("+$450");
  });

  it("no tag words anywhere on the page", async () => {
    h.spineSavings = { name: "Savings", held: "450.00", spendable: "0", short: "0", perPaycheck: "450.00", nextOn: "2026-12-25" };
    mount("/banking/register?account=crd");
    await waitFor(() => screen.getByTestId("card-register"));
    expect(document.body.textContent).not.toMatch(/Weekly|Monthly|Unplanned|Reimbursable|In Review/);
  });
});

describe("CardRegister", () => {
  const card = entries[1] as never;
  it("is the flat table: date, merchant, category, amount; a pending row says Pending; no balance column", () => {
    h.txRows = [row({}), row({ id: "t2", pending: true, name: "Coffee Roasters", displayName: "Coffee Roasters", amount: "-6.50" })];
    render(<QueryClientProvider client={new QueryClient()}><CardRegister entry={card} /></QueryClientProvider>);
    expect(screen.getAllByTestId(/^row-card-/)).toHaveLength(2);
    expect(within(screen.getByTestId("row-card-t2")).getByText("Pending")).toBeTruthy();
    expect(screen.queryByText(/Balance/)).toBeNull();
    expect(screen.getByTestId("register-rows").textContent).toBe("2 rows");
  });

  it("asks the server for this card's window only, bounded, and sends the search to the server", async () => {
    render(<QueryClientProvider client={new QueryClient()}><CardRegister entry={card} /></QueryClientProvider>);
    const first = h.txCalls[0]!;
    expect(first).toMatchObject({ plaidAccountId: "ext-crd", limit: 100 });
    expect(first["from"]).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(first).not.toHaveProperty("search");
    fireEvent.change(screen.getByTestId("register-search"), { target: { value: "taco" } });
    await waitFor(() => expect(h.txCalls.some((c) => c["search"] === "taco")).toBe(true));
  });

  it("Week / Month / Year and the arrows move the window", async () => {
    render(<QueryClientProvider client={new QueryClient()}><CardRegister entry={card} /></QueryClientProvider>);
    const label0 = screen.getByTestId("register-range-label").textContent;
    expect((screen.getByTestId("register-next") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("register-prev"));
    expect(screen.getByTestId("register-range-label").textContent).not.toBe(label0);
    expect((screen.getByTestId("register-next") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText("Month"));
    await waitFor(() => expect(screen.getByTestId("register-range-label").textContent).not.toBe(label0));
    const monthCall = h.txCalls[h.txCalls.length - 1]!;
    expect(String(monthCall["from"]).endsWith("-01")).toBe(true);
  });

  it("(F2 item 3) orange is the count's own set: only a counted row is unsure, whatever its own category says", () => {
    h.txRows = [
      row({ id: "a" }), // no category, not counted: not orange
      row({ id: "b", categoryId: "c1" }), // filed, counted: orange
      row({ id: "c", categoryId: "c1" }), // filed, not counted: not orange
    ];
    h.counted = new Set(["b"]);
    render(<QueryClientProvider client={new QueryClient()}><CardRegister entry={card} /></QueryClientProvider>);
    const orange = (id: string) => within(screen.getByTestId(`row-card-${id}`)).queryAllByRole("combobox").some((e) => e.hasAttribute("data-unsure")) || screen.getByTestId(`row-card-${id}`).querySelector("[data-unsure]") !== null;
    expect(["a", "b", "c"].map(orange)).toEqual([false, true, false]);
  });

  it("the need-you chip is the one inbox count", () => {
    render(<QueryClientProvider client={new QueryClient()}><CardRegister entry={card} /></QueryClientProvider>);
    expect(screen.getByTestId("register-needs-you").textContent).toBe("7 need you");
    cleanup();
    h.needsYou = 0;
    render(<QueryClientProvider client={new QueryClient()}><CardRegister entry={card} /></QueryClientProvider>);
    expect(screen.queryByTestId("register-needs-you")).toBeNull();
  });
});
