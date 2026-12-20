import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// (New bank, item C) "Add another account from this bank" opens Plaid Link in UPDATE mode for THAT bank's item. No Plaid call.
const h = vi.hoisted(() => ({
  tokenAsks: [] as string[],
  added: [] as string[],
  linkArgs: [] as Array<{ token: string | null }>,
  onSuccess: null as null | (() => Promise<void>),
  open: vi.fn(),
  toasts: [] as Array<{ title: string }>,
}));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: (a: { token: string | null; onSuccess: () => Promise<void> }) => {
    h.linkArgs.push({ token: a.token });
    h.onSuccess = a.onSuccess;
    return { open: h.open, ready: a.token != null };
  },
}));
vi.mock("@/lib/newBankApi", () => ({
  useAddAccountsToken: () => ({
    mutate: (itemId: string, o: { onSuccess: (t: string) => void }) => {
      h.tokenAsks.push(itemId);
      o.onSuccess(`link-token-for-${itemId}`);
    },
    isPending: false,
  }),
  useAccountsAdded: () => ({ mutateAsync: async (id: string) => void h.added.push(id), isPending: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: (t: { title: string }) => h.toasts.push(t) }) }));

import { PlaidAddAccountButton } from "./plaid-add-account-button";

afterEach(() => {
  cleanup();
  h.tokenAsks = [];
  h.added = [];
  h.linkArgs = [];
  h.toasts = [];
  h.open.mockClear();
});

const wrap = (ui: React.ReactElement) => {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  return { spy, ...render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>) };
};

describe("PlaidAddAccountButton", () => {
  it("asks for an update-mode token for the right item and opens Link with it", async () => {
    wrap(
      <>
        <PlaidAddAccountButton itemId="item-one" institutionName="Bank One" />
        <PlaidAddAccountButton itemId="item-two" institutionName="Bank Two" />
      </>,
    );
    fireEvent.click(screen.getByTestId("button-add-account-item-two"));
    expect(h.tokenAsks).toEqual(["item-two"]);
    await waitFor(() => expect(h.linkArgs.some((a) => a.token === "link-token-for-item-two")).toBe(true));
    await waitFor(() => expect(h.open).toHaveBeenCalledTimes(1));
    expect(h.linkArgs.some((a) => a.token === "link-token-for-item-one")).toBe(false);
  });

  it("when Link succeeds, the server pulls THAT item's new accounts and the account lists go stale", async () => {
    const { spy } = wrap(<PlaidAddAccountButton itemId="item-one" institutionName="Bank One" />);
    await act(async () => {
      await h.onSuccess!();
    });
    expect(h.added).toEqual(["item-one"]);
    const keys = spy.mock.calls.map((c) => (c[0] as { queryKey?: readonly unknown[] }).queryKey?.[0]);
    expect(keys).toContain("/api/plaid/items");
    expect(keys).toContain("/api/debts");
    expect(h.toasts.map((t) => t.title)).toContain("Accounts added");
  });

  it("names the bank in its hover text and says few words", () => {
    wrap(<PlaidAddAccountButton itemId="item-one" institutionName="Bank One" />);
    const b = screen.getByTestId("button-add-account-item-one");
    expect(b.textContent).toBe("Add another account");
    expect(b.getAttribute("title")).toContain("Bank One");
  });
});
