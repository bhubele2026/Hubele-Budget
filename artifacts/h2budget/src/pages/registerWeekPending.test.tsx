import React from "react";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, keepPreviousData } from "@tanstack/react-query";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeLedgerServer,
  type FakeLedgerOptions,
  type FakeLedgerServer,
} from "./__test-helpers__/fakeLedgerServer";

/**
 * (Small truths T4-7) The Register's week: that week's rows only, and the header counts the pending rows it shows.
 * (Header kept from the month-edge suite it was cut from.) Month mode on the HOUSEHOLD calendar, at a month edge.
 *
 * The clock is pinned to 2026-10-01T02:00Z: October 1 in UTC and in the browser
 * of anyone east of Chicago, but still Wednesday September 30 in Chicago, the
 * household's day. Main's `currentMonthRange(ref)` reads `ref` as an instant, so
 * a browser-local midnight on the 1st is still the previous month in Chicago for
 * a UTC or Eastern browser, and `monthKeyOf(new Date())` is the browser's month.
 * Run the suite under TZ=UTC, America/New_York, America/Chicago and
 * America/Los_Angeles: every assertion must hold in all four.
 */

const state = vi.hoisted(() => ({
  empty: [] as any[],
  toast: vi.fn(),
  forecast: undefined as unknown,
}));

vi.mock("@workspace/api-client-react", async (original) => {
  const actual = await original<Record<string, unknown>>();
  const real = new Set(["useBulkUpdateTransactions"]);
  const hooks = Object.fromEntries(
    Object.keys(actual)
      .filter((k) => /^use[A-Z]/.test(k) && !real.has(k))
      .map((k) => [
        k,
        () => ({
          data: undefined,
          isLoading: false,
          isPending: false,
          mutate: vi.fn(),
          mutateAsync: vi.fn(),
        }),
      ]),
  );
  return {
    ...actual,
    ...hooks,
    useListCategories: () => ({ data: state.empty }),
    useListMappingRules: () => ({ data: state.empty }),
    useListPlaidItems: () => ({ data: state.empty }),
    useGetForecast: () => ({ data: state.forecast }),
  };
});
vi.mock("wouter", () => ({
  Link: ({ children }: any) => <a>{children}</a>,
  useLocation: () => ["/transactions", vi.fn()],
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock("@/hooks/useReviewInboxCount", () => ({ useReviewInboxCount: () => 0, useReviewInboxSplit: () => { const v = (0) as number | null; return v == null ? null : { card: v, other: v }; }}));
vi.mock("@/hooks/use-bulk-recategorize-prompt", () => ({
  useBulkRecategorizePrompt: () => ({ offerBulkRecategorize: vi.fn(), previewDialog: null }),
}));
vi.mock("@/lib/useRuleActionUndo", () => ({ useRuleActionUndo: () => vi.fn() }));
vi.mock("@/components/plaid-reauth-banner", () => ({ PlaidReauthBanner: () => null }));
vi.mock("@/components/sync-button", () => ({ SyncButton: () => null }));
vi.mock("@/components/plaid-link-button", () => ({ PlaidLinkButton: () => null }));
vi.mock("@/components/post-link-progress", () => ({ PostLinkProgressBanner: () => null }));
vi.mock("@/components/chase-insight-strip", () => ({ ChaseInsightStrip: () => null }));
vi.mock("@/components/account-page/balance-trend-chart", () => ({ BalanceTrendChart: () => null }));
vi.mock("./transactions/InlineAmountEditor", () => ({
  InlineAmountEditor: ({ tx }: any) => <span>{tx.amount}</span>,
}));
vi.mock("@/components/account-page/transaction-row", () => ({
  LEDGER_GRID: "",
  AccountTransactionRow: ({ tx, testId }: any) => <div data-testid={testId}>{tx.description}</div>,
}));
import TransactionsPage from "./transactions";

vi.useFakeTimers({ toFake: ["Date"] });
// Monday December 21 2026, noon in Chicago. The week is Dec 20 to Dec 26; last week is Dec 13 to Dec 19.
vi.setSystemTime(new Date("2026-12-21T18:00:00Z"));
afterAll(() => {
  vi.useRealTimers();
});

const pend = (id: string, occurredOn: string) => ({ id, occurredOn, description: `HOLD ${id}`, pending: true, amount: "-10.00" });
const LAST_WEEK_PENDING = ["a", "b", "c", "d", "e"].map((k, i) => pend(`last-${k}`, `2026-12-${14 + i}`));

let qc: QueryClient;
let server: FakeLedgerServer;
function show(rows: any[]) {
  server = createFakeLedgerServer({ today: "2026-12-21", rows });
  vi.stubGlobal("fetch", server.fetch);
  window.history.replaceState(null, "", "/banking/register");
  return render(
    <QueryClientProvider client={qc}>
      <TransactionsPage embedded presentation="register" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
  state.forecast = { bankSnapshot: null, accountSnapshots: {}, resolutions: [], plaidCheckingAccounts: [], today: "2026-12-21" };
});
afterEach(() => {
  cleanup();
  qc.clear();
  vi.unstubAllGlobals();
});

describe("(small truths T4-7) the Register's week", () => {
  it("last week's five pending rows do not show in this week, and the header says 0 rows", async () => {
    show(LAST_WEEK_PENDING);
    await waitFor(() => expect(screen.getByTestId("register-rows").textContent).toBe("0 rows"));
    expect(screen.queryByTestId("group-pending")).toBeNull();
    for (const r of LAST_WEEK_PENDING) expect(screen.queryByTestId(`row-tx-${r.id}`)).toBeNull();
    // They are still one week back, where they belong.
    fireEvent.click(screen.getByTestId("register-prev"));
    await waitFor(() => expect(screen.getByTestId("register-rows").textContent).toBe("5 rows"));
    expect(screen.getAllByTestId(/^row-tx-last-/)).toHaveLength(5);
  });

  it("this week's pending rows show and are counted: one dated today, one dated after today", async () => {
    show([...LAST_WEEK_PENDING, pend("today", "2026-12-21"), pend("ahead", "2026-12-23")]);
    await waitFor(() => expect(screen.getByTestId("row-tx-today")).toBeTruthy());
    expect(screen.getByTestId("row-tx-ahead")).toBeTruthy();
    expect(screen.queryByTestId("row-tx-last-a")).toBeNull();
    expect(screen.getByTestId("register-rows").textContent).toBe("2 rows");
  });
});
