import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// "Use it": the Savings row in the drawer and its panel. Every figure and name is invented.

const h = vi.hoisted(() => ({
  spine: { data: undefined as unknown, state: "loaded", refetch: () => {} },
  calls: [] as { url: string; method: string; body?: string }[],
  routes: {} as Record<string, () => unknown>,
}));
vi.mock("@/hooks/useSpine", () => ({ useSpine: () => h.spine }));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  customFetch: async (url: string, init: RequestInit = {}) => {
    h.calls.push({ url, method: init.method ?? "GET", body: init.body as string | undefined });
    const key = `${init.method ?? "GET"} ${url.split("?")[0]}`;
    const r = h.routes[key];
    if (!r) throw new Error(`unrouted ${key}`);
    return r();
  },
}));

import { SavingsRow } from "./MoreDrawer";

const sv = (o: Record<string, unknown> = {}) => ({ goalId: "g1", name: "Savings", held: "450.00", spendable: "784.00", short: "0.00", perPaycheck: "75.00", nextOn: "2026-12-19", ...o });
const cand = (id: string, description: string, amount: string) => ({ txnId: id, date: "2026-12-14", description, amount, pending: false });
const move = (o: Record<string, unknown>) => ({ id: "m1", goalId: "g1", kind: "spent", amount: "-60.00", movedOn: "2026-12-15", occurrenceDate: null, txnId: "t9", txnLabel: "Hardware Store", reason: null, createdAt: "2026-12-15T10:00:00Z", undoneAt: null, ...o });
const OK = (data: unknown) => () => data;
const FAIL = () => { throw new Error("boom"); };

function setup(savings: unknown) {
  h.spine.data = { savings };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={qc}><SavingsRow /></QueryClientProvider>);
}
const openPanel = async () => {
  fireEvent.click(screen.getByTestId("dash-savings-use"));
  return screen.findByTestId("savings-panel");
};

beforeEach(() => {
  h.calls = [];
  h.routes = {
    "GET /api/goals/g1/spend-candidates": OK({ held: "450.00", candidates: [cand("t1", "Grocery Mart", "120.00"), cand("t2", "Big Purchase", "900.00")] }),
    "GET /api/goals/g1/moves": OK({ limit: 20, moves: [move({}), move({ id: "m2", kind: "paycheck", amount: "75.00", txnLabel: null, txnId: null })] }),
    "POST /api/goals/g1/spend": OK({ move: move({}), goal: {} }),
    "POST /api/goals/g1/adjust": OK({ move: move({ kind: "adjust" }), goal: {} }),
    "POST /api/goals/g1/moves/m1/undo": OK({ move: move({}), goal: {} }),
  };
});
afterEach(() => cleanup());

describe("Savings row", () => {
  it("null: nothing is drawn", () => {
    setup(null);
    expect(screen.queryByTestId("dash-savings")).toBeNull();
  });
  it("shows the balance, the next addition and the button; asks for nothing until pressed", () => {
    setup(sv());
    expect(screen.getByTestId("dash-savings-held").textContent).toBe("$450.00");
    expect(screen.getByTestId("dash-savings-line").textContent).toBe("+$75 on Dec 19");
    expect(h.calls).toEqual([]);
  });
  it("no bank reading (short null): still the balance", () => {
    setup(sv({ spendable: null, short: null }));
    expect(screen.getByTestId("dash-savings-held").textContent).toBe("$450.00");
    expect(screen.getByTestId("dash-savings-line").textContent).not.toContain("Short");
  });
  it("short: said in the bad tone", () => {
    setup(sv({ short: "100.00", spendable: "-100.00" }));
    expect(screen.getByText("Short $100").className).toContain("text-bad-ink");
  });
});

describe("Use it", () => {
  it("lists charges and history only once open", async () => {
    setup(sv());
    await openPanel();
    expect(await screen.findAllByTestId("savings-charge")).toHaveLength(2);
    expect(await screen.findAllByTestId("savings-move")).toHaveLength(2);
    expect(h.calls.some((c) => c.url === "/api/goals/g1/moves?limit=20")).toBe(true);
  });
  it("spend: picking a charge defaults the amount to it; confirm sends the charge only", async () => {
    setup(sv());
    await openPanel();
    fireEvent.click((await screen.findAllByTestId("savings-charge"))[0]!);
    expect((screen.getByTestId("savings-amount") as HTMLInputElement).value).toBe("120.00");
    fireEvent.click(screen.getByTestId("savings-confirm"));
    await waitFor(() => expect(h.calls.some((c) => c.method === "POST" && c.url === "/api/goals/g1/spend")).toBe(true));
    expect(JSON.parse(h.calls.find((c) => c.url === "/api/goals/g1/spend")!.body!)).toEqual({ txnId: "t1" });
  });
  it("capped: a charge above what is held defaults to what is held, and more is refused", async () => {
    setup(sv());
    await openPanel();
    fireEvent.click((await screen.findAllByTestId("savings-charge"))[1]!);
    const amount = screen.getByTestId("savings-amount") as HTMLInputElement;
    expect(amount.value).toBe("450.00");
    fireEvent.change(amount, { target: { value: "450.01" } });
    expect((screen.getByTestId("savings-confirm") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("savings-cap").textContent).toBe("Up to $450");
    fireEvent.change(amount, { target: { value: "50" } });
    fireEvent.click(screen.getByTestId("savings-confirm"));
    await waitFor(() => expect(h.calls.some((c) => c.url === "/api/goals/g1/spend")).toBe(true));
    expect(JSON.parse(h.calls.find((c) => c.url === "/api/goals/g1/spend")!.body!)).toEqual({ txnId: "t2", amount: "50.00" });
  });
  it("a failed spend says so and keeps the pick", async () => {
    h.routes["POST /api/goals/g1/spend"] = FAIL;
    setup(sv());
    await openPanel();
    fireEvent.click((await screen.findAllByTestId("savings-charge"))[0]!);
    fireEvent.click(screen.getByTestId("savings-confirm"));
    expect((await screen.findByTestId("savings-spend-error")).textContent).toBe("Not saved. Try again.");
    expect(screen.getByTestId("savings-amount")).toBeTruthy();
  });
  it("undo: a spend can be undone; a paycheck has no Undo", async () => {
    setup(sv());
    await openPanel();
    const rows = await screen.findAllByTestId("savings-move");
    expect(within(rows[1]!).queryByTestId("savings-undo")).toBeNull();
    fireEvent.click(within(rows[0]!).getByTestId("savings-undo"));
    await waitFor(() => expect(h.calls.some((c) => c.url === "/api/goals/g1/moves/m1/undo" && c.method === "POST")).toBe(true));
  });
  it("a failed undo says so", async () => {
    h.routes["POST /api/goals/g1/moves/m1/undo"] = FAIL;
    setup(sv());
    await openPanel();
    fireEvent.click((await screen.findAllByTestId("savings-undo"))[0]!);
    expect((await screen.findByTestId("savings-undo-error")).textContent).toBe("Not undone. Try again.");
  });
  it("correct: a signed amount and a reason", async () => {
    setup(sv());
    await openPanel();
    fireEvent.click(screen.getByTestId("savings-correct-open"));
    const save = screen.getByTestId("savings-adjust-save") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("savings-adjust-amount"), { target: { value: "-12.5" } });
    fireEvent.change(screen.getByTestId("savings-adjust-reason"), { target: { value: "Paycheck was lower" } });
    fireEvent.click(save);
    await waitFor(() => expect(h.calls.some((c) => c.url === "/api/goals/g1/adjust")).toBe(true));
    expect(JSON.parse(h.calls.find((c) => c.url === "/api/goals/g1/adjust")!.body!)).toEqual({ amount: "-12.50", reason: "Paycheck was lower" });
  });
  it("empty and error states", async () => {
    h.routes["GET /api/goals/g1/spend-candidates"] = OK({ held: "450.00", candidates: [] });
    h.routes["GET /api/goals/g1/moves"] = FAIL;
    setup(sv());
    await openPanel();
    expect(await screen.findByTestId("savings-no-charges")).toBeTruthy();
    expect(await screen.findByText("The history did not load.")).toBeTruthy();
  });
  it("loading shows skeletons before the answer", async () => {
    h.routes["GET /api/goals/g1/spend-candidates"] = () => new Promise(() => {});
    setup(sv());
    await openPanel();
    expect(screen.getAllByTestId("panel-skeleton").length).toBeGreaterThan(0);
  });
});
