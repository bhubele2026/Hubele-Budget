import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

type Item = {
  id: string;
  institutionName: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  lastSyncErrorCode?: string | null;
};

let plaidItems: Item[] | undefined = [];
let syncResponse: {
  items: Array<{
    added: number;
    modified: number;
    removed: number;
    error: string | null;
    stillPreparing?: boolean;
  }>;
} = {
  items: [],
};
let syncShouldError = false;
const toastFn = vi.fn();
const mutateMock = vi.fn(
  (
    _vars: { data: { itemId?: string } },
    opts: { onSuccess?: (r: typeof syncResponse) => void; onError?: (e: Error) => void },
  ) => {
    if (syncShouldError) opts.onError?.(new Error("nope"));
    else opts.onSuccess?.(syncResponse);
  },
);

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastFn }),
}));

vi.mock("@workspace/api-client-react", () => ({
  useListPlaidItems: () => ({ data: plaidItems }),
  useSyncPlaidTransactions: () => ({ mutate: mutateMock, isPending: false }),
  getListPlaidItemsQueryKey: () => ["/api/plaid/items"],
  getListTransactionsQueryKey: () => ["/api/transactions"],
  // usePlaidSync (real, unmocked here) and PlaidReconnectButton invalidate
  // these query keys after a sync/reconnect, so the mock must expose them.
  getListDebtsQueryKey: () => ["/api/debts"],
  getGetBillsSummaryQueryKey: () => ["/api/bills/summary"],
  getGetForecastQueryKey: () => ["/api/forecast"],
  getGetForecastCashSignalQueryKey: () => ["/api/forecast/cash-signal"],
  getGetForecastBankBalanceExplainQueryKey: () => ["/api/forecast/bank-balance-explain"],
  getGetDashboardQueryKey: () => ["/api/dashboard"],
  // Stub the update-link-token mutation used by PlaidReconnectButton so we
  // don't need to mount real react-plaid-link in these unit tests.
  useCreatePlaidUpdateLinkToken: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
  // (#654) The plaid-reconnect-listener wired into the Reconnect popover
  // calls both useCreatePlaidUpdateLinkToken AND useCreatePlaidLinkToken
  // (the latter for the fresh-link fallback when the server returns
  // 409 + action:"relink"). The mock has to expose both or render fails
  // with "No 'useCreatePlaidLinkToken' export is defined".
  useCreatePlaidLinkToken: () => ({ mutate: vi.fn(), isPending: false }),
  useExchangePlaidPublicToken: () => ({ mutate: vi.fn(), isPending: false }),
}));

// Stub react-plaid-link so PlaidReconnectButton can render without trying to
// load the real Plaid Link script.
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false }),
}));

import { SyncButton } from "./sync-button";

function setPhone(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes("max-width: 639"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

function renderRow() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <SyncButton row />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
  document.getElementById("shell-sync-note")?.remove();
  plaidItems = [
    { id: "i-1", institutionName: "Bank", lastSyncedAt: new Date().toISOString(), lastSyncError: "login changed" },
  ];
});

describe("SyncButton row: a failed sync is never hidden", () => {
  it("wider than a phone: inline in the row, not carrying a hidden-only class", () => {
    setPhone(false);
    renderRow();
    const chip = screen.getByTestId("text-sync-error");
    expect(chip.textContent).toBe("Plaid: login changed");
    expect(chip.className.split(/\s+/)).not.toContain("hidden");
    expect(screen.getByTestId("shell-sync").contains(chip)).toBe(true);
  });

  it("on a phone: on its own line in the shell's slot, once, same words, not hidden", () => {
    setPhone(true);
    const slot = document.createElement("div");
    slot.id = "shell-sync-note";
    document.body.appendChild(slot);
    renderRow();
    const chips = screen.getAllByTestId("text-sync-error");
    expect(chips).toHaveLength(1);
    expect(slot.contains(chips[0])).toBe(true);
    expect(screen.getByTestId("shell-sync").contains(chips[0])).toBe(false);
    expect(chips[0].textContent).toBe("Plaid: login changed");
    expect(chips[0].className.split(/\s+/)).not.toContain("hidden");
  });

  it("on a phone with no slot: falls back inline rather than vanishing", () => {
    setPhone(true);
    renderRow();
    expect(screen.getAllByTestId("text-sync-error")).toHaveLength(1);
  });
});

describe("SyncButton row: the stamp is the OLDEST bank's sync and the tooltip lists each bank", () => {
  const at = (h: number, m: number) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  beforeEach(() => setPhone(false));

  it("two banks: the stamp shows the older time; the tooltip lists both, one per line", () => {
    plaidItems = [
      { id: "a", institutionName: "Harbor Card", lastSyncedAt: at(16, 37), lastSyncError: null },
      { id: "b", institutionName: "Cedar Bank", lastSyncedAt: at(7, 58), lastSyncError: null },
    ];
    renderRow();
    const el = screen.getByTestId("shell-synced");
    expect(el.textContent).toBe("Synced 7:58 AM");
    expect(el.getAttribute("title")).toBe("Harbor Card 4:37 PM\nCedar Bank 7:58 AM");
  });

  it("a bank never synced is the oldest: the stamp says so and the tooltip names it", () => {
    plaidItems = [
      { id: "a", institutionName: "Harbor Card", lastSyncedAt: at(16, 37), lastSyncError: null },
      { id: "b", institutionName: "Cedar Bank", lastSyncedAt: null, lastSyncError: null },
    ];
    renderRow();
    const el = screen.getByTestId("shell-synced");
    expect(el.textContent).toBe("Not synced");
    expect(el.getAttribute("title")).toBe("Harbor Card 4:37 PM\nCedar Bank Not synced");
  });
});
