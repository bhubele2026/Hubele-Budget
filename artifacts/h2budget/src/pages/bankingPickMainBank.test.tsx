import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// (New bank, item B) Banking with two bank accounts and none chosen: it says Pick your main bank, offers the choice,
// asks the server for no balance, and shows none.
const h = vi.hoisted(() => ({
  main: undefined as unknown,
  reviewEnabled: [] as unknown[],
  chosen: [] as string[],
}));
vi.mock("@/lib/newBankApi", () => ({
  useMainBank: () => ({ data: h.main }),
  useChooseMainBank: () => ({ choose: (id: string) => void h.chosen.push(id), isPending: false }),
}));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react")>()),
  useListPlaidItems: () => ({ data: [], isError: false, isLoading: false }),
}));
vi.mock("@workspace/api-client-react/features", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react/features")>()),
  useGetBankingReview: (_p: unknown, o: { query?: { enabled?: boolean } }) => {
    h.reviewEnabled.push(o?.query?.enabled);
    return { data: undefined, isError: false, isLoading: true, isFetching: false, isPlaceholderData: false, refetch: vi.fn() };
  },
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }), toast: vi.fn() }));
vi.mock("@/hooks/useSpine", () => ({ useSpine: () => ({ data: undefined }) }));
vi.mock("./banking/NeedsYou", () => ({ NeedsYou: () => <div data-testid="stub-needs-you" /> }));
vi.mock("@/components/details/useDetails", () => ({ useDetails: () => ({ open: vi.fn(), warm: vi.fn(), node: null }) }));

import BankingReconcilePage from "./command-center";

const acct = (id: string, name: string, mask: string, isMain = false) => ({ id, accountId: `ext-${id}`, name, mask, subtype: "checking", institutionName: "x", isMain });
const renderPage = () => render(<QueryClientProvider client={new QueryClient()}><BankingReconcilePage /></QueryClientProvider>);
afterEach(() => {
  cleanup();
  h.reviewEnabled = [];
  h.chosen = [];
});

describe("Banking — Pick your main bank", () => {
  it("shows the choice and no balance, and does not ask for a review", () => {
    h.main = { state: "pick", mainBankId: null, accounts: [acct("a1", "Everyday Checking", "1111"), acct("b1", "Issuer Checking", "3301")] };
    renderPage();
    expect(screen.getByTestId("br-pick-main-bank")).toBeTruthy();
    expect(screen.getByText("Pick your main bank")).toBeTruthy();
    expect(screen.queryByTestId("br-summary")).toBeNull();
    expect(screen.queryByTestId("br-bank")).toBeNull();
    expect(screen.queryByTestId("br-planned")).toBeNull();
    expect(screen.queryByTestId("stub-needs-you")).toBeNull();
    expect(h.reviewEnabled.every((e) => e === false)).toBe(true);
  });

  it("choosing an account sends it to the server", () => {
    h.main = { state: "pick", mainBankId: null, accounts: [acct("a1", "Everyday Checking", "1111"), acct("b1", "Issuer Checking", "3301")] };
    renderPage();
    fireEvent.click(screen.getByLabelText("Main bank: Issuer Checking ••3301"));
    expect(h.chosen).toEqual(["b1"]);
  });

  it("with a main bank chosen the page asks for its review as before", () => {
    h.main = { state: "ok", mainBankId: "a1", accounts: [acct("a1", "Everyday Checking", "1111", true), acct("b1", "Issuer Checking", "3301")] };
    renderPage();
    expect(screen.queryByTestId("br-pick-main-bank")).toBeNull();
    expect(h.reviewEnabled.every((e) => e === true)).toBe(true);
  });
});
