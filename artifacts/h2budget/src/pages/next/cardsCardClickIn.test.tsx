import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/**
 * ⭐ (Click-in 1) The Overview's Cards card: the week total opens the same pop-up as the Cards page (its rows are the
 * figure), each of the top charges opens that transaction, and a click on a figure never also navigates to Cards. The
 * card's title row and its blank space still do. Invented names and numbers.
 */

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  amex: { data: undefined as unknown, isError: false },
  txns: [] as unknown[],
  asked: [] as Array<Record<string, unknown>>,
}));

vi.mock("wouter", () => ({
  useLocation: () => ["/home", h.navigate],
  Link: (p: { href: string; children?: ReactNode }) => <a href={p.href}>{p.children}</a>,
}));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useListTransactions: () => ({ data: h.txns }),
}));
vi.mock("@workspace/api-client-react/features", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGetAmexSummary: () => h.amex,
  getAmexSummaryRows: async (p: Record<string, unknown>) => {
    h.asked.push(p);
    return {
      bucket: "purchases", period: { from: "2030-01-06", to: "2030-01-12", day: null }, limit: 100, total: "1604.00", count: 2, capped: false,
      rows: [
        { id: "a1", date: "2030-01-09", name: "Hardware Barn", description: "HARDWARE BARN", accountId: "k1", accountName: "Blue", mask: "7731", categoryId: null, categoryName: "Home", pending: false, amount: "1204.00" },
        { id: "a2", date: "2030-01-10", name: "Corner Cafe", description: "CORNER CAFE", accountId: "k2", accountName: "Plat", mask: "4410", categoryId: null, categoryName: null, pending: true, amount: "400.00" },
      ],
    };
  },
}));

import CardsCard from "./dashboard/CardsCard";

const wrap = (n: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{n}</QueryClientProvider>);
};

const amexSummary = () => ({
  scope: {
    kind: "all", accountId: null, name: null, mask: null, institution: null,
    cards: [
      { accountId: "k1", name: "Blue Card", mask: "7731", owed: "4462.00" },
      { accountId: "k2", name: "Plat Card", mask: "4410", owed: "8741.00" },
    ],
  },
  period: { from: "2030-01-06", to: "2030-01-12", timezone: "America/Chicago" },
  owed: { current: "13203.00", statement: null, asOf: "2030-01-10T12:00:00Z", source: "plaid", tracked: null },
  purchases: { amount: "1604.00", count: 2 },
  purchasesByDay: [],
});
const tx = (id: string, description: string, amount: string, o: Record<string, unknown> = {}) => ({
  id, description, displayName: null, amount, occurredOn: "2030-01-09", isTransfer: false, source: "plaid:amex", plaidAccountId: "k1", pending: false, ...o,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-10T18:00:00Z"));
  h.navigate.mockClear();
  h.asked.length = 0;
  h.amex = { data: amexSummary(), isError: false };
  h.txns = [tx("a1", "Hardware Barn", "-1204.00"), tx("a2", "Corner Cafe", "-400.00", { plaidAccountId: "k2", pending: true })];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Overview Cards card: click-in", () => {
  it("the week total opens the rows without navigating; the footer is the total", async () => {
    wrap(<CardsCard />);
    const open = screen.getByTestId("overview-cards-week-open");
    expect(open.textContent ?? "").toContain("Show the 2 charges this week"); // the name is the visible figure, then what opens it (WCAG 2.5.3)
    expect(screen.getByTestId("overview-cards-week").textContent).toBe("Jan 6 – 12 · $1,604");
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(h.navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("details-title").textContent).toBe("Charged this week");
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $1,604.00");
    expect(h.asked[0]).toMatchObject({ accountId: "all", from: "2030-01-06", to: "2030-01-12", bucket: "purchases" });
    // Clicks inside the pop-up (it sits outside the card) never navigate either.
    fireEvent.click(screen.getByTestId("details-title"));
    fireEvent.click(screen.getByTestId("details-body"));
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it("a top charge opens that transaction, without navigating", async () => {
    wrap(<CardsCard />);
    fireEvent.click(screen.getByTestId("overview-charge-a1"));
    await waitFor(() => expect(screen.getByTestId("tx-drawer")).toBeTruthy());
    expect(h.navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("tx-drawer-name").textContent).toBe("Hardware Barn");
    expect(screen.getByTestId("tx-drawer-meta").textContent).toContain("Blue Card ••7731");
  });

  it("the owed figure opens each card's balance; the footer is the owed total; no navigation", async () => {
    wrap(<CardsCard />);
    fireEvent.click(screen.getByTestId("overview-cards-owed-open"));
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Owed on the cards");
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $13,203.00");
    fireEvent.click(screen.getByTestId("details-body"));
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it("the card itself still opens Cards (blank space inside it, and Enter on it)", async () => {
    wrap(<CardsCard />);
    fireEvent.click(screen.getByTestId("overview-cards"));
    expect(h.navigate).toHaveBeenLastCalledWith("/amex");
    h.navigate.mockClear();
    fireEvent.keyDown(screen.getByTestId("overview-cards"), { key: "Enter" });
    expect(h.navigate).toHaveBeenCalledWith("/amex");
  });
});
