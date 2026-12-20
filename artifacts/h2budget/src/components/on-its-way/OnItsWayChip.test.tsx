import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { Card } from "@/ui";
import { MutationCache, QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";

/**
 * ⭐ (ON ITS WAY) The chip under the balance, its rows, and the one row action. The "server" is a list in this file; the
 * hooks are the generated ones' shapes over it. Every name, card and figure is made up.
 */
const h = vi.hoisted(() => ({
  held: [] as Array<{ id: string; date: string; name: string; accountName: string; mask: string; amount: string }>,
  put: vi.fn(),
  gets: 0,
}));
const answer = () => {
  const rows = h.held.map((r) => ({ ...r, key: r.id, categoryId: null, categoryName: null, pending: false, description: r.name }));
  const total = rows.reduce((s, r) => s + Number(r.amount), 0);
  return { total: total.toFixed(2), count: rows.length, capped: false, limit: 100, rows };
};
vi.mock("@workspace/api-client-react/features", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getOnItsWay: async () => {
    h.gets += 1;
    return answer();
  },
  useGetOnItsWay: (_p: unknown, o: { query: { queryKey: unknown[]; staleTime: number } }) =>
    useQuery({ queryKey: o.query.queryKey, queryFn: async () => answer(), staleTime: o.query.staleTime }),
  useSetNotFromChecking: () =>
    useMutation({
      mutationFn: async (v: { id: string; data: { notFromChecking: boolean } }) => {
        h.put(v.id, v.data);
        h.held = h.held.filter((r) => r.id !== v.id);
        return { id: v.id, notFromChecking: v.data.notFromChecking };
      },
    }),
}));

import OnItsWayChip from "./OnItsWayChip";
import { onItsWayKey } from "./useOnItsWay";
import { onItsWaySource } from "./onItsWaySource";
import { invalidateAfterWrite } from "@/lib/mutationInvalidation";

const two = () => [
  { id: "11111111-1111-4111-8111-111111111111", date: "2030-01-09", name: "Online Payment - Thank You", accountName: "Harbor Card", mask: "1111", amount: "-650.00" },
  { id: "22222222-2222-4222-8222-222222222222", date: "2030-01-09", name: "Online Payment - Thank You", accountName: "Lake Card", mask: "2222", amount: "-120.50" },
];
function mount(seed?: unknown) {
  const qc: QueryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    mutationCache: new MutationCache({ onSuccess: () => invalidateAfterWrite(qc) }),
  });
  const navigated = vi.fn();
  // (a return visit) the device's kept copy is in the cache before the first render
  if (seed) qc.setQueryData(onItsWayKey(), seed);
  render(
    <QueryClientProvider client={qc}>
      <div onClick={navigated} data-testid="card">
        <OnItsWayChip />
      </div>
    </QueryClientProvider>,
  );
  return { qc, navigated };
}

beforeEach(() => {
  h.held = [];
  h.put.mockClear();
  h.gets = 0;
});
afterEach(cleanup);

describe("On its way: nothing pops in", () => {
  it("a kept answer paints the chip in the very first render (no wait, no loading frame)", () => {
    h.held = two();
    mount(answer());
    expect(screen.getByTestId("on-its-way-chip").textContent).toContain("On its way −$771");
  });

  it("the chip, its pop-up and the Forecast's marks read ONE query (one key, one request), the same the page warms and keeps", () => {
    const src = onItsWaySource({ notFromChecking: async () => {} });
    expect(src.query.queryKey).toEqual(onItsWayKey());
    expect(onItsWayKey()).toEqual(["/api/forecast/on-its-way", { limit: 100 }]);
    expect(src.rowAction?.label).toBe("Not from checking");
    expect(src.title).toBe("On its way");
  });
});

describe("On its way: the chip", () => {
  it("shows 'On its way −$771' (the total, whole dollars) when payments are held", async () => {
    h.held = two();
    mount();
    const chip = await screen.findByTestId("on-its-way-chip");
    expect(chip.textContent).toContain("On its way −$771");
  });

  it("is absent, and keeps no space, when nothing is on its way", async () => {
    mount();
    await waitFor(() => expect(h.gets).toBeGreaterThanOrEqual(0));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId("on-its-way-chip")).toBeNull();
    expect(screen.getByTestId("card").textContent).toBe("");
  });

  it("a click opens the rows behind it, and a click inside the pop-up never reaches the card around the chip", async () => {
    h.held = two();
    const { navigated } = mount();
    fireEvent.click(await screen.findByTestId("on-its-way-chip"));
    const table = await screen.findByTestId("details-table");
    expect(screen.getByTestId("details-title").textContent).toBe("On its way");
    expect(within(table).getAllByRole("row")).toHaveLength(3); // the head and two rows
    expect(screen.getByTestId("details-total").textContent).toBe("2 rows · −$770.50");
    expect(screen.getByTestId(`details-amount-${two()[0]!.id}`).textContent).toBe("−$650.00");
    fireEvent.click(screen.getByTestId("details-title"));
    expect(navigated).not.toHaveBeenCalled();
  });

  it("each row names its card and last digits in a visible chip, and there is no Category column", async () => {
    h.held = two();
    mount();
    fireEvent.click(await screen.findByTestId("on-its-way-chip"));
    const table = await screen.findByTestId("details-table");
    expect(screen.getByTestId("details-account-head").textContent).toBe("Card");
    const r1 = screen.getByTestId(`details-row-${two()[0]!.id}`);
    const r2 = screen.getByTestId(`details-row-${two()[1]!.id}`);
    expect(r1.textContent).toContain("Harbor Card ••1111");
    expect(r2.textContent).toContain("Lake Card ••2222");
    expect(within(table).queryByText("Category")).toBeNull();
    expect(table.textContent).not.toContain("Not filed");
    expect(within(table).getAllByRole("row").every((r) => r.querySelectorAll("td,th").length === 5)).toBe(true); // date, name, card, amount, the action
  });

  it("opened from inside a hero tile, the pop-up's chips are its own light ones, not the hero's translucent white (the card cell would vanish)", async () => {
    h.held = two();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Card hero>
          <OnItsWayChip />
        </Card>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByTestId("on-its-way-chip"));
    await screen.findByTestId("details-table");
    const chip = within(screen.getByTestId(`details-row-${two()[0]!.id}`)).getByText("Harbor Card ••1111");
    expect(chip.className).toContain("bg-chip-bg");
    expect(chip.className).not.toContain("bg-hero-chip");
  });

  it("each row has one action, 'Not from checking': it calls the write with that row's id, and the row leaves", async () => {
    h.held = two();
    mount();
    fireEvent.click(await screen.findByTestId("on-its-way-chip"));
    const first = two()[0]!;
    const btn = await screen.findByTestId(`details-action-${first.id}`);
    expect(btn.textContent).toBe("Not from checking");
    expect(screen.getAllByRole("button", { name: "Not from checking" })).toHaveLength(2);
    fireEvent.click(btn);
    await waitFor(() => expect(h.put).toHaveBeenCalledWith(first.id, { notFromChecking: true }));
    await waitFor(() => expect(screen.queryByTestId(`details-row-${first.id}`)).toBeNull());
    expect(screen.getByTestId(`details-row-${two()[1]!.id}`)).toBeTruthy();
    // the chip follows the hold: the one left
    await waitFor(() => expect(screen.getByTestId("on-its-way-chip").textContent).toContain("On its way −$121"));
  });

  it("when the last row leaves the chip goes and the pop-up closes", async () => {
    h.held = [two()[0]!];
    mount();
    fireEvent.click(await screen.findByTestId("on-its-way-chip"));
    fireEvent.click(await screen.findByTestId(`details-action-${two()[0]!.id}`));
    await waitFor(() => expect(screen.queryByTestId("on-its-way-chip")).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
  });

  it("a failed write leaves the row and the button pressable again", async () => {
    h.held = two();
    h.put.mockImplementationOnce(() => {
      throw new Error("down");
    });
    mount();
    fireEvent.click(await screen.findByTestId("on-its-way-chip"));
    const id = two()[0]!.id;
    fireEvent.click(await screen.findByTestId(`details-action-${id}`));
    await waitFor(() => expect((screen.getByTestId(`details-action-${id}`) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByTestId(`details-row-${id}`)).toBeTruthy();
  });
});
