// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ⭐ "The bank says" prints the bank's exact words, and only for a bank row whose words differ from its title. A hand-entered
// payment to a renamed card has no such line (its words are ours, and its title is the renamed copy of its own text).
const state = vi.hoisted(() => ({ txs: [] as Array<Record<string, unknown>> }));
vi.mock("@workspace/api-client-react", () => ({
  getListCategorizationReviewQueryKey: () => ["review"],
  getListCategoriesQueryKey: () => ["cats"],
  getListTransactionsQueryKey: (p?: unknown) => ["tx", p],
  useListCategories: () => ({ data: [] }),
  useListTransactions: () => ({ data: state.txs }),
  useUpdateTransaction: () => ({ mutateAsync: async () => ({}) }),
  useGetSettings: () => ({ data: { preferences: {} } }),
  useListDebts: () => ({ data: [{ id: "d1", name: "Maple Rewards Saved 1234", type: "credit_card", plaidAccountId: "row-1", plaidAccount: { id: "row-1", name: "Cedar Hollow Card", mask: "1234", institutionName: "Cedar Hollow", institutionSlug: "ch" } }] }),
  useListPlaidItems: () => ({ data: [{ institutionName: "Cedar Hollow", institutionSlug: "ch", accounts: [{ id: "row-1", accountId: "ext-1", name: "Cedar Hollow Card", officialName: null, mask: "1234" }] }] }),
}));
vi.mock("./needsYouApi", () => ({ getNeedsYouQueryKey: () => ["ny"] }));

import { TxDrawer, type DrawerRow } from "./TxDrawer";

afterEach(cleanup);
const row = (name: string): DrawerRow => ({ id: "t1", date: "2026-12-01", name, amount: "-35.00", pending: false, accountLabel: "Checking ••4321" });
const show = (tx: Record<string, unknown>, name: string) => {
  state.txs = [{ id: "t1", categoryId: null, ...tx }];
  render(<QueryClientProvider client={new QueryClient()}><TxDrawer row={row(name)} onOpenChange={() => {}} /></QueryClientProvider>);
};

describe("TxDrawer: the bank's words", () => {
  it("a hand-entered payment to a renamed card has no 'The bank says' line", () => {
    show({ source: "manual", description: "Payment — Maple Rewards Saved 1234", displayName: "Payment — Cedar Hollow Card ••1234" }, "Payment — Cedar Hollow Card ••1234");
    expect(screen.queryByTestId("tx-drawer-bank-words")).toBeNull();
  });
  it("a real bank row whose words match a card's saved name still shows the bank's exact words", () => {
    show({ source: "plaid", description: "MAPLE REWARDS SAVED 1234 ONLINE", displayName: "Maple Rewards Saved 1234" }, "Maple Rewards Saved 1234");
    expect(screen.getByTestId("tx-drawer-bank-words").textContent).toBe("The bank says: MAPLE REWARDS SAVED 1234 ONLINE");
  });
  it("a bank row whose words ARE a saved card name prints those words unchanged (never the card's new name)", () => {
    show({ source: "plaid", description: "Maple Rewards Saved 1234", displayName: "Cedar Hollow Payment" }, "Cedar Hollow Payment");
    expect(screen.getByTestId("tx-drawer-bank-words").textContent).toBe("The bank says: Maple Rewards Saved 1234");
  });
});
