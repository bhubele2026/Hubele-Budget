import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

// (W) The import now runs preview → confirm: the upload previews (writing
// nothing), and the toast comes after "Replace". The toast keeps its
// rule-attribution line and the View link to the touched rules.
type RuleAttr = { ruleId: string; pattern: string; count: number };
type ImportResponse = {
  counts: Record<string, number>;
  ruleAttributions?: RuleAttr[];
};

const PREVIEW = {
  fileName: "budget.xlsx",
  confirmToken: "token-1",
  adds: { transactions: 3, from: "2026-10-01", to: "2026-10-02", categories: 1, budgetLines: 1, debts: 0, rules: 1, recurring: 0, monthlySnapshots: 0 },
  replaces: { transactions: 2, bankTransactions: 1, bankFrom: "2026-10-01", bankTo: "2026-10-01", categories: 1, budgetLines: 1, debts: 0, rules: 0, recurring: 0, monthlySnapshots: 0, decisions: 0, splits: 0 },
  rulesKept: 0,
};
let importResponse: ImportResponse = { counts: { transactions: 0 } };
const toastFn = vi.fn();
const navigateFn = vi.fn();
const previewMutate = vi.hoisted(() =>
  vi.fn((_vars: { data: { file: File } }, opts: { onSuccess?: (r: unknown) => void }) => {
    opts.onSuccess?.(PREVIEW);
  }),
);
const importMutate = vi.hoisted(() =>
  vi.fn(
    (
      _vars: { data: { file: File; confirm?: string } },
      opts: { onSuccess?: (r: ImportResponse) => void },
    ) => {
      opts.onSuccess?.(importResponse);
    },
  ),
);

vi.mock("@workspace/api-client-react/features", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workspace/api-client-react/features")>();
  return {
    ...actual,
    usePreviewWorkbookImport: () => ({ mutate: previewMutate, isPending: false }),
    useImportWorkbook: () => ({ mutate: importMutate, isPending: false }),
    useRestoreImportSnapshot: () => ({ mutate: vi.fn(), isPending: false }),
    useListImportHistory: () => ({ data: { items: [] }, isLoading: false, isError: false }),
  };
});

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastFn }) }));
vi.mock("./settings/MoneyCard", () => ({ MoneyCard: () => <div data-testid="stub-money" /> }));
vi.mock("@/components/owner-bank-health-sweep", () => ({ OwnerBankHealthSweepSection: () => null }));
vi.mock("@/components/owner-invitations", () => ({
  OwnerInvitationsSection: () => null,
}));
vi.mock("@/components/plaid-link-button", () => ({
  PlaidLinkButton: () => null,
}));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false }),
}));
vi.mock("@/hooks/use-plaid-sync", () => ({
  usePlaidSync: () => ({ runSync: vi.fn(), isPending: false }),
  formatPlaidErrorForDisplay: (s: string) => s,
}));

vi.mock("wouter", () => ({
  useLocation: () => ["/settings", navigateFn] as const,
  // (C8) Workbook import lives on the Data tab (`/settings?tab=data`).
  useSearch: () => "tab=data",
  Link: ({ children }: { children?: unknown }) => children ?? null,
}));

vi.mock("@workspace/api-client-react", () => {
  const noop = () => {};
  const asyncNoop = async () => undefined;
  const mutation = { mutate: noop, mutateAsync: asyncNoop, isPending: false };
  const SETTINGS = {
    weeklyAllowanceAmount: "0",
    monthlyAllowanceAmount: "0",
    unplannedAllowanceAmount: "0",
    primaryAccount: "",
    preferences: { daysSinceTrackers: [] as unknown[] },
  };
  return {
    useGetSettings: () => ({ data: SETTINGS, isLoading: false }),
    useUpdateSettings: () => mutation,
    useListPlaidItems: () => ({ data: [] }),
    useDeletePlaidItem: () => mutation,
    useSyncPlaidTransactions: () => mutation,
    useGetPlaidEnvironment: () => ({
      data: {
        env: "production",
        configured: true,
        nonProdItemCount: 0,
        nonProdItems: [] as unknown[],
      },
    }),
    useCleanupNonProdPlaidItems: () => mutation,
    useRefreshPlaidConsentExpirations: () => mutation,
    useListCategories: () => ({ data: [] }),
    useCreatePlaidUpdateLinkToken: () => mutation,
    getGetSettingsQueryKey: () => ["settings"],
    getListDashboardBudgetsQueryKey: () => ["dashboard-budgets"],
    getGetPlaidEnvironmentQueryKey: () => ["plaid-env"],
    getListPlaidItemsQueryKey: () => ["plaid-items"],
    getListTransactionsQueryKey: () => ["transactions"],
    getGetForecastQueryKey: () => ["forecast"],
    // Hooks SettingsPage (and its unconditionally-rendered children) call at
    // render time that were added after this test was first written.
    useClearPlaidItemRefreshDisabled: () => mutation,
    useUpdatePlaidImportCutoffDate: () => mutation,
    useDedupeTransactions: () => mutation,
    useGetDuplicateTransactionCount: () => ({ data: undefined }),
    getGetDuplicateTransactionCountQueryKey: () => ["duplicate-count"],
    // OwnerBankHealthSweepSection renders unconditionally in SettingsPage.
    useGetMe: () => ({ data: { isOwner: false }, isLoading: false }),
    useRunPlaidMalformedTokenSweep: () => mutation,
    // PlaidSyncHistory renders once per linked Plaid item.
    useListPlaidSyncAttempts: () => ({ data: undefined, isLoading: false, isError: false }),
    getListPlaidSyncAttemptsQueryKey: (id: string) => ["plaid-sync-attempts", id],
    // PlaidReconnectButton is imported (and conditionally rendered) by
    // SettingsPage — both on a "Needs reconnect" bank tile and inside the
    // #707 disconnect-guard dialog. Its module-level imports from
    // @workspace/api-client-react must all resolve at render time or the
    // mock throws "No <hook>/<key> export is defined".
    useCreatePlaidLinkToken: () => mutation,
    useExchangePlaidPublicToken: () => mutation,
    getGetBillsSummaryQueryKey: () => ["bills-summary"],
    getGetDashboardQueryKey: () => ["dashboard"],
    getListDebtsQueryKey: () => ["debts"],
    // MerchantRenamePopover's usePutMerchantAlias — exported here for
    // mock completeness so this module-level name always resolves.
    usePutMerchantAlias: () => mutation,
  };
});

import SettingsPage from "./settings";

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <SettingsPage />
    </QueryClientProvider>,
  );
}

function uploadWorkbook() {
  // The Upload .xlsx button has a hidden <input type="file"> sibling.
  // Grab it directly off the document since there's no testid on it.
  const input = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement | null;
  if (!input) throw new Error("file input not found");
  const file = new File(["x"], "budget.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  fireEvent.change(input, { target: { files: [file] } });
  // The preview asks first; Replace runs the import with its confirmation.
  fireEvent.click(screen.getByTestId("button-confirm-import"));
  expect(importMutate).toHaveBeenCalledWith(
    { data: { file, confirm: "token-1" } },
    expect.anything(),
  );
}

beforeEach(() => {
  cleanup();
  toastFn.mockClear();
  navigateFn.mockClear();
  importMutate.mockClear();
  previewMutate.mockClear();
  importResponse = { counts: { transactions: 0 } };
});

describe("Settings — workbook-import rule-attribution toast", () => {
  it("includes the per-rule attribution line in the Import complete toast", async () => {
    importResponse = {
      counts: { transactions: 100 },
      ruleAttributions: [
        { ruleId: "rule-1", pattern: "STARBUCKS", count: 7 },
        { ruleId: "rule-2", pattern: "AMAZON", count: 3 },
      ],
    };
    renderPage();
    uploadWorkbook();

    await waitFor(() => {
      // The first toast is "Importing workbook..."; we want the success one.
      const completeCalls = toastFn.mock.calls.filter(
        ([a]) => (a as { title: string }).title === "Import complete",
      );
      expect(completeCalls.length).toBe(1);
    });
    const completeArg = toastFn.mock.calls.find(
      ([a]) => (a as { title: string }).title === "Import complete",
    )![0] as { description: string; action?: React.ReactElement };
    expect(completeArg.description).toContain("Imported 100 rows · Restore available in History.");
    expect(completeArg.description).toContain(
      "Auto-categorized 10 transactions: 7 via 'STARBUCKS', 3 via 'AMAZON'.",
    );
  });

  it("renders a 'View' ToastAction whose click navigates to /mapping-rules?focus=<ids>", async () => {
    importResponse = {
      counts: { transactions: 50 },
      ruleAttributions: [
        { ruleId: "rule-a", pattern: "STARBUCKS", count: 4 },
        { ruleId: "rule-b", pattern: "AMAZON", count: 2 },
      ],
    };
    renderPage();
    uploadWorkbook();

    await waitFor(() => {
      expect(
        toastFn.mock.calls.some(
          ([a]) => (a as { title: string }).title === "Import complete",
        ),
      ).toBe(true);
    });
    const completeArg = toastFn.mock.calls.find(
      ([a]) => (a as { title: string }).title === "Import complete",
    )![0] as { action?: React.ReactElement };
    expect(completeArg.action).toBeTruthy();

    render(<>{completeArg.action}</>);
    fireEvent.click(screen.getByTestId("button-toast-view-import-matched-rules"));
    expect(navigateFn).toHaveBeenCalledTimes(1);
    expect(navigateFn).toHaveBeenCalledWith("/mapping-rules?focus=rule-a,rule-b");
  });

  it("omits the View ToastAction when the workbook produced no rule attributions", async () => {
    importResponse = {
      counts: { transactions: 5 },
      ruleAttributions: [],
    };
    renderPage();
    uploadWorkbook();

    await waitFor(() => {
      expect(
        toastFn.mock.calls.some(
          ([a]) => (a as { title: string }).title === "Import complete",
        ),
      ).toBe(true);
    });
    const completeArg = toastFn.mock.calls.find(
      ([a]) => (a as { title: string }).title === "Import complete",
    )![0] as { description: string; action?: React.ReactElement };
    expect(completeArg.action).toBeUndefined();
    expect(completeArg.description).not.toContain("Auto-categorized");
  });
});
