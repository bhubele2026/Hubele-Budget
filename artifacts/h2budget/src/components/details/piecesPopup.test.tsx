import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Clickable } from "./Clickable";
import { useDetails } from "./useDetails";
import { piece, piecesSource } from "./piecesSource";

afterEach(cleanup);

function Page({ pieces }: { pieces: ReturnType<typeof piece>[] }) {
  const d = useDetails();
  const src = () => piecesSource({ id: "t", title: "Owed on the cards", noun: { one: "card", many: "cards" }, empty: "No cards.", pieces, amountHead: "Owed" });
  return (
    <>
      <Clickable label="Show the cards" onOpen={(el) => d.open(src(), el)} data-testid="fig">
        $13,203
      </Clickable>
      {d.node}
    </>
  );
}
const wrap = (pieces: ReturnType<typeof piece>[]) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page pieces={pieces} />
    </QueryClientProvider>,
  );

describe("pieces pop-up", () => {
  it("opens with its pieces, the footer is their sum to the cent, Escape closes and focus returns", async () => {
    wrap([piece("a", "Blue ••7731", "4462.00"), piece("b", "Plat ••4410", "8741.00", "Dec 21")]);
    const fig = screen.getByTestId("fig");
    fig.focus();
    fireEvent.click(fig);
    await waitFor(() => expect(screen.getByTestId("details-pieces")).toBeTruthy());
    expect(screen.getByTestId("details-title").textContent).toBe("Owed on the cards");
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · $13,203.00");
    expect(screen.queryByRole("radiogroup")).toBeNull(); // no sort chips for pieces
    fireEvent.keyDown(screen.getByTestId("details-popup"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(fig));
  });
  it("the empty case says so, with a zero footer", async () => {
    wrap([]);
    fireEvent.click(screen.getByTestId("fig"));
    await waitFor(() => expect(screen.getByTestId("details-empty").textContent).toBe("No cards."));
    expect(screen.getByTestId("details-total").textContent).toBe("0 rows · $0.00");
  });
  it("the figure button's accessible name contains the visible figure, then says what opens (WCAG 2.5.3)", () => {
    wrap([piece("a", "Blue ••7731", "4462.00")]);
    const fig = screen.getByTestId("fig");
    const name = (fig.textContent ?? "").replace(/\s+/g, " ");
    expect(name.startsWith("$13,203")).toBe(true);
    expect(name).toContain("Show the cards");
    expect(fig.getAttribute("aria-label")).toBeNull(); // no label that replaces the visible text
  });
});
