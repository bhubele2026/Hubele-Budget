import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// (New bank, items A to C) Settings → Banks: the Main bank choice, its "Pick your main bank" state, and an
// "Add another account" on each bank's row. Invented banks only. The adapter and Plaid are mocked.
const h = vi.hoisted(() => ({
  main: undefined as unknown,
  chosen: [] as string[],
}));
vi.mock("@/lib/newBankApi", () => ({
  useMainBank: () => ({ data: h.main }),
  useChooseMainBank: () => ({ choose: (id: string) => void h.chosen.push(id), isPending: false }),
  useAddAccountsToken: () => ({ mutate: () => {}, isPending: false }),
  useAccountsAdded: () => ({ mutateAsync: async () => undefined, isPending: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/owner-bank-health-sweep", () => ({ OwnerBankHealthSweepSection: () => null }));
vi.mock("@/components/plaid-link-button", () => ({ PlaidLinkButton: ({ label }: { label: string }) => <button>{label}</button> }));
vi.mock("@/components/plaid-sync-history", () => ({ PlaidSyncHistory: () => null }));
vi.mock("react-plaid-link", () => ({ usePlaidLink: () => ({ open: vi.fn(), ready: false }) }));
vi.mock("@/hooks/use-plaid-sync", () => ({ usePlaidSync: () => ({ runSync: vi.fn(), isPending: false }), formatPlaidErrorForDisplay: (s: string) => s }));
vi.mock("@workspace/api-client-react", () => {
  const mutation = { mutate: () => {}, mutateAsync: async () => undefined, isPending: false };
  const acct = (id: string, name: string, mask: string, type: string, subtype: string) => ({ id, accountId: `ext-${id}`, name, officialName: name, mask, type, subtype, importCutoffDate: null, firstSyncCompletedAt: "2026-01-01T00:00:00.000Z" });
  const item = (id: string, name: string, accounts: unknown[]) => ({ id, itemId: `ext-${id}`, institutionName: name, institutionSlug: name.toLowerCase().replace(/\s/g, "-"), lastSyncedAt: "2026-12-01T10:00:00.000Z", lastSyncError: null, lastSyncErrorCode: null, stillPreparing: false, stillPreparingSince: null, accounts });
  const ITEMS = {
    data: [
      item("item-old", "Old Bank", [acct("a1", "Everyday Checking", "1111", "depository", "checking")]),
      item("item-new", "Juniper Issuer", [acct("b1", "Issuer Checking", "3301", "depository", "checking"), acct("c1", "Gold Card", "2044", "credit", "credit card")]),
    ],
  };
  return {
    useListPlaidItems: () => ITEMS,
    useDeletePlaidItem: () => mutation,
    useClearPlaidItemRefreshDisabled: () => mutation,
    useGetPlaidEnvironment: () => ({ data: { env: "production", configured: true } }),
    useRefreshPlaidConsentExpirations: () => mutation,
    useUpdatePlaidImportCutoffDate: () => mutation,
    useDedupeTransactions: () => mutation,
    useGetDuplicateTransactionCount: () => ({ data: { duplicateCount: 0 } }),
    getListPlaidItemsQueryKey: () => ["/api/plaid/items"],
    getGetDuplicateTransactionCountQueryKey: () => ["dup"],
    getListTransactionsQueryKey: () => ["/api/transactions"],
    getListDebtsQueryKey: () => ["/api/debts"],
    getGetAmexWeeklyPayoffQueryKey: () => ["/api/amex/weekly-payoff"],
    getGetBillsSummaryQueryKey: () => ["bills"],
    getGetForecastQueryKey: () => ["/api/forecast"],
    getGetDashboardQueryKey: () => ["dash"],
    useCreatePlaidUpdateLinkToken: () => mutation,
    useCreatePlaidLinkToken: () => mutation,
    useExchangePlaidPublicToken: () => mutation,
  };
});

import { BanksCard } from "./BanksCard";

const acct = (id: string, name: string, mask: string, isMain = false) => ({ id, accountId: `ext-${id}`, name, mask, subtype: "checking", institutionName: "x", isMain });
const renderCard = () => render(<QueryClientProvider client={new QueryClient()}><BanksCard /></QueryClientProvider>);
afterEach(() => {
  cleanup();
  h.chosen = [];
});

describe("Settings → Banks: main bank", () => {
  it("offers each linked bank account once, never the card, with exactly one on", () => {
    h.main = { state: "ok", mainBankId: "b1", accounts: [acct("a1", "Everyday Checking", "1111"), acct("b1", "Issuer Checking", "3301", true)] };
    renderCard();
    const group = screen.getByTestId("main-bank");
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => r.checked)).toEqual([false, true]);
    expect(within(group).queryByText(/Gold Card/)).toBeNull();
  });

  it("picking the other account sends that account to the server (through the adapter)", () => {
    h.main = { state: "ok", mainBankId: "b1", accounts: [acct("a1", "Everyday Checking", "1111"), acct("b1", "Issuer Checking", "3301", true)] };
    renderCard();
    fireEvent.click(screen.getByLabelText("Main bank: Everyday Checking ••1111"));
    expect(h.chosen).toEqual(["a1"]);
  });

  it("two checking accounts and no valid pointer: the card says Pick your main bank and nothing is on", () => {
    h.main = { state: "pick", mainBankId: null, accounts: [acct("a1", "Everyday Checking", "1111"), acct("b1", "Issuer Checking", "3301")] };
    renderCard();
    expect(screen.getByTestId("main-bank-pick").textContent).toBe("Pick your main bank");
    expect((screen.getAllByRole("radio") as HTMLInputElement[]).some((r) => r.checked)).toBe(false);
  });
});

describe("Settings → Banks: add another account", () => {
  it("each bank's row has its own Add another account, for its own item", () => {
    h.main = { state: "ok", mainBankId: "a1", accounts: [acct("a1", "Everyday Checking", "1111", true)] };
    renderCard();
    expect(screen.getByTestId("button-add-account-item-old").textContent).toBe("Add another account");
    expect(screen.getByTestId("button-add-account-item-new")).toBeTruthy();
    expect(screen.getAllByText("Add another account")).toHaveLength(2);
  });

  it("a brand-new bank keeps its own Link a bank button", () => {
    h.main = { state: "ok", mainBankId: "a1", accounts: [acct("a1", "Everyday Checking", "1111", true)] };
    renderCard();
    expect(screen.getByText("Link a bank")).toBeTruthy();
  });
});
