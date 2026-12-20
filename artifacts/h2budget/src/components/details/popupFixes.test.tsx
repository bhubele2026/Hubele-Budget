import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Clickable } from "./Clickable";
import { useDetails } from "./useDetails";
import type { DetailsAnswer, RowsSource } from "./types";

afterEach(cleanup);

const row = (id: string, accountName: string) => ({ id, date: "2026-11-09", name: `Shop ${id}`, accountName, mask: "0001", categoryName: "Groceries", pending: false, amount: "10.00" });
const source = (answer: unknown): RowsSource => ({
  id: "t",
  title: "Charged this week",
  noun: { one: "charge", many: "charges" },
  empty: "Nothing this week.",
  rowSign: -1,
  query: { queryKey: ["popup-fixes", JSON.stringify(answer)], queryFn: async () => answer as DetailsAnswer },
});
function Page({ src }: { src: RowsSource }) {
  const d = useDetails();
  return (
    <>
      <Clickable label="Show the rows" onOpen={(el) => d.open(src, el)} data-testid="fig">$0</Clickable>
      {d.node}
    </>
  );
}
const open = (src: RowsSource) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page src={src} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByTestId("fig"));
};

describe("the click-in pop-up", () => {
  it("an answer with no rows (a route that sends none) shows the empty state, never a crash", async () => {
    open(source({ total: "0.00", count: 0, capped: false }));
    await waitFor(() => expect(screen.getByTestId("details-empty").textContent).toBe("Nothing this week."));
    expect(screen.getByTestId("details-total").textContent).toBe("0 rows · $0.00");
  });
  it("a capped answer with no rows does not crash its cap line either", async () => {
    open(source({ total: "5.00", count: 3, capped: true }));
    await waitFor(() => expect(screen.getByTestId("details-empty")).toBeTruthy());
  });
  it("the account column says Card when every row is a card, and Account when a checking account is among them", async () => {
    open(source({ total: "20.00", count: 2, capped: false, rows: [row("a", "Card A"), row("b", "Card B")] }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-account-head").textContent).toBe("Card");
    cleanup();
    open(source({ total: "20.00", count: 2, capped: false, rows: [row("c", "Card A"), row("d", "Everyday Checking")] }));
    await waitFor(() => expect(screen.getByTestId("details-table")).toBeTruthy());
    expect(screen.getByTestId("details-account-head").textContent).toBe("Account");
  });
});
