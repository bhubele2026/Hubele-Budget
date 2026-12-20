import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

// Stage 8: Settings is ONE page (mockup 12), no tabs. Pins the parts, the bank rows with what opens under each, the
// confirm in front of the paid refresh, and that every old `?tab=` link lands on /settings scrolled to its part.

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/owner-invitations", () => ({
  OwnerInvitationsSection: () => <div data-testid="stub-owner-invitations" />,
}));
vi.mock("@/components/owner-bank-health-sweep", () => ({
  OwnerBankHealthSweepSection: () => <div data-testid="stub-bank-health-sweep" />,
}));
vi.mock("@/components/plaid-link-button", () => ({
  PlaidLinkButton: () => <button type="button" data-testid="button-link-bank">Link</button>,
}));
vi.mock("@/components/plaid-sync-history", () => ({
  PlaidSyncHistory: ({ itemId }: { itemId: string }) => <div data-testid={`stub-sync-history-${itemId}`} />,
}));
vi.mock("react-plaid-link", () => ({ usePlaidLink: () => ({ open: vi.fn(), ready: false }) }));
const runSync = vi.hoisted(() => vi.fn(async (_opts?: unknown) => undefined));
vi.mock("@/hooks/use-plaid-sync", () => ({
  usePlaidSync: () => ({ runSync, isPending: false }),
  formatPlaidErrorForDisplay: (s: string) => s,
}));
// Money has its own test (MoneyCard.test.tsx); here it is a stub.
vi.mock("./settings/MoneyCard", () => ({ MoneyCard: () => <div data-testid="stub-money" /> }));

const updateSettings = vi.hoisted(() => vi.fn());
// The bank environment the mocked `GET /plaid/environment` answers; a test sets it, `beforeEach` puts it back.
const plaidEnvName = vi.hoisted(() => ({ value: "production" }));
vi.mock("@workspace/api-client-react", () => {
  const noop = () => {};
  const asyncNoop = async () => undefined;
  const mutation = { mutate: noop, mutateAsync: asyncNoop, isPending: false };
  const SETTINGS = {
    primaryAccount: "",
    preferences: {},
  };
  const SETTINGS_RESULT = { data: SETTINGS, isLoading: false };
  const PLAID_ITEMS_RESULT = {
    data: [
      {
        id: "item-chase",
        itemId: "i1",
        institutionName: "Chase",
        institutionSlug: "chase",
        lastSyncedAt: "2026-10-07T12:00:00Z",
        accounts: [
          { id: "acc-chk", accountId: "p-chk", name: "Total Checking", mask: "4321", type: "depository", subtype: "checking", firstSyncCompletedAt: "2026-01-01T00:00:00Z" },
        ],
      },
      {
        id: "item-amex",
        itemId: "i2",
        institutionName: "American Express",
        institutionSlug: "amex",
        lastSyncedAt: "2026-10-07T12:00:00Z",
        accounts: [
          { id: "acc-amex", accountId: "p-amex", name: "Blue Cash Everyday", mask: "1009", type: "credit", subtype: "credit card", firstSyncCompletedAt: null },
        ],
      },
    ],
  };
  const plaidEnvResult = () => ({ data: { env: plaidEnvName.value, configured: true, nonProdItemCount: 0, nonProdItems: [] } });
  const CATEGORIES_RESULT = { data: [] as unknown[] };
  return {
    // (new bank) The Main bank choice and the add-an-account button read these.
    useGetMainBank: () => ({ data: undefined }),
    useSetForecastBankSnapshot: () => mutation,
    usePullPlaidAccountsAdded: () => mutation,
    useCreatePlaidUpdateLinkToken: () => mutation,
    useGetSettings: () => SETTINGS_RESULT,
    useUpdateSettings: () => ({ mutate: updateSettings, isPending: false }),
    useImportWorkbook: () => mutation,
    useListPlaidItems: () => PLAID_ITEMS_RESULT,
    useDeletePlaidItem: () => mutation,
    useGetPlaidEnvironment: () => plaidEnvResult(),
    useCleanupNonProdPlaidItems: () => mutation,
    useRefreshPlaidConsentExpirations: () => mutation,
    useListCategories: () => CATEGORIES_RESULT,
    getGetSettingsQueryKey: () => ["settings"],
    getListDashboardBudgetsQueryKey: () => ["dashboard-budgets"],
    getGetPlaidEnvironmentQueryKey: () => ["plaid-env"],
    getListPlaidItemsQueryKey: () => ["plaid-items"],
    getListTransactionsQueryKey: () => ["transactions"],
    getGetForecastQueryKey: () => ["forecast"],
    useClearPlaidItemRefreshDisabled: () => mutation,
    useUpdatePlaidImportCutoffDate: () => mutation,
    useDedupeTransactions: () => mutation,
    useGetDuplicateTransactionCount: () => ({ data: undefined }),
    getGetDuplicateTransactionCountQueryKey: () => ["duplicate-count"],
    useGetMe: () => ({ data: { isOwner: true }, isLoading: false }),
  };
});

import SettingsPage from "./settings";
import { SETTINGS_TABS } from "./settings/settingsTabList";
import { partOf } from "./settings/settingsTabList";

function open(path: string) {
  window.history.replaceState(null, "", path);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SettingsPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
  runSync.mockClear();
  plaidEnvName.value = "production";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("(Stage 8) old tab links map to a part of the page", () => {
  it("each remaining old tab has a name and maps to its part; the sunset ones open at the top", () => {
    expect(SETTINGS_TABS).toHaveLength(5);
    expect(partOf("")).toBeNull();
    expect(partOf("?tab=banks")).toBeNull();
    expect(partOf("?tab=household")).toBe("household");
    expect(partOf("tab=data&x=1")).toBe("data");
    expect(partOf("?tab=privacy")).toBe("privacy");
    expect(partOf("?tab=automation")).toBe("money");
    for (const gone of ["morning-text", "ai", "memory", "nope"]) expect(partOf(`?tab=${gone}`)).toBeNull();
  });
});

describe("(Stage 8) Settings — one page", () => {
  it("shows every part at once, with no tab bar; the page's name is for screen readers only", () => {
    open("/settings");
    expect(screen.queryByTestId("settings-tabs")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Settings" }).className).toContain("sr-only");
    for (const id of ["panel-banks", "stub-owner-invitations", "stub-money", "panel-appearance", "panel-workbook-import", "settings-whats-new", "settings-privacy"]) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
    // The old allowance, bucket and tracker panels are not on the page.
    for (const id of ["panel-allowances", "panel-bucket-names", "panel-trackers"]) expect(screen.queryByTestId(id)).toBeNull();
  });

  it("Banks: a test environment still shows its chip (sandbox)", () => {
    plaidEnvName.value = "sandbox";
    open("/settings");
    expect(screen.getByTestId("badge-plaid-env").textContent).toBe("sandbox");
  });

  it("Banks: a row per bank with its accounts and Sync; the bank opens in place for the rest", () => {
    open("/settings");
    const banks = screen.getByTestId("panel-banks");
    expect(within(banks).getByTestId("button-link-bank")).toBeTruthy();
    // (Owner, 2026-12-18) "production" is the normal state: no chip. Only a test environment shows one.
    expect(screen.queryByTestId("badge-plaid-env")).toBeNull();
    const chase = screen.getByTestId("plaid-item-item-chase");
    expect(chase.textContent).toContain("Chase");
    expect(chase.textContent).toContain("Total Checking ••4321");
    expect(screen.getByTestId("button-sync-item-chase")).toBeTruthy();
    expect(screen.getByTestId("button-sync-item-amex")).toBeTruthy();
    // Rarely used controls sit under the bank, not in its row.
    expect(screen.queryByTestId("button-force-refresh-item-chase")).toBeNull();
    fireEvent.click(screen.getByTestId("button-bank-open-item-chase"));
    expect(screen.getByTestId("button-force-refresh-item-chase")).toBeTruthy();
    expect(screen.getByTestId("button-unlink-item-chase")).toBeTruthy();
    expect(screen.getByTestId("stub-sync-history-item-chase")).toBeTruthy();
    expect(screen.getByTestId("stub-bank-health-sweep")).toBeTruthy();
    // The import-start picker shows only until the account's first sync.
    expect(within(screen.getByTestId("bank-open-item-chase")).queryByLabelText("Import after")).toBeNull();
    fireEvent.click(screen.getByTestId("button-bank-open-item-amex"));
    expect(within(screen.getByTestId("bank-open-item-amex")).getByLabelText("Import after")).toBeTruthy();
  });

  it("Force refresh (the paid pull) asks first, in words about the cost; Sync does not", () => {
    open("/settings");
    fireEvent.click(screen.getByTestId("button-sync-item-chase"));
    expect(runSync).toHaveBeenLastCalledWith({ itemId: "item-chase" });
    fireEvent.click(screen.getByTestId("button-bank-open-item-chase"));

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByTestId("button-force-refresh-item-chase"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(String(confirm.mock.calls[0]![0])).toMatch(/paid Plaid refresh/);
    expect(runSync).toHaveBeenCalledTimes(1); // only the plain Sync

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByTestId("button-force-refresh-item-chase"));
    expect(runSync).toHaveBeenLastCalledWith({ itemId: "item-chase", force: true });
  });

  it("Unlink keeps its confirm and does nothing when it is declined", () => {
    open("/settings");
    fireEvent.click(screen.getByTestId("button-bank-open-item-chase"));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByTestId("button-unlink-item-chase"));
    expect(String(confirm.mock.calls[0]![0])).toMatch(/Unlink Chase\?/);
  });

  it("Data holds the workbook import; Privacy opens its words in a dialog", () => {
    open("/settings");
    expect(within(screen.getByTestId("panel-workbook-import")).getByLabelText("Upload workbook")).toBeTruthy();
    expect(screen.queryByText(/Plaid brokers the bank connection/)).toBeNull();
    fireEvent.click(screen.getByTestId("settings-privacy"));
    expect(screen.getByTestId("panel-privacy").textContent).toContain("Plaid brokers the bank connection.");
  });
});

describe("(Polish Q2) the two columns", () => {
  it("the left holds Banks, Household, Appearance, Data in that order; the right holds Money, then Texts", () => {
    open("/settings");
    const [left, right] = Array.from(screen.getByTestId("settings-page").children).filter((c) => c.tagName === "DIV") as HTMLElement[];
    const ids = (col: HTMLElement) => Array.from(col.children).map((c) => c.id);
    expect(ids(left!)).toEqual(["settings-part-banks", "settings-part-household", "settings-part-appearance", "settings-part-data"]);
    expect(ids(right!)).toEqual(["settings-part-money", "settings-part-texts"]);
  });
});

describe("(Stage 8) old /settings?tab= links land on the one page, never blank", () => {
  const scrolled: string[] = [];
  beforeEach(() => {
    scrolled.length = 0;
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["household", "settings-part-household"],
    ["data", "settings-part-data"],
    ["privacy", "settings-part-privacy"],
    ["automation", "settings-part-money"],
  ])("?tab=%s scrolls to its part", (tab, id) => {
    open(`/settings?tab=${tab}`);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(scrolled).toEqual([id]);
    expect(screen.getByTestId("panel-banks")).toBeTruthy();
  });

  it.each(["morning-text", "ai", "memory", "wat"])("?tab=%s opens the page at the top", (tab) => {
    open(`/settings?tab=${tab}`);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(scrolled).toEqual([]);
    expect(screen.getByTestId("panel-banks")).toBeTruthy();
  });
});
