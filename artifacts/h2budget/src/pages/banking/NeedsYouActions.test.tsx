import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * (F2) The three things the old forecast inbox did that Needs you now carries: Add as bill, Remove from forecast, Mark all not
 * planned. Same harness as NeedsYou.test.tsx. Banking's "Needs you" against a fake server: `fetch` is
 * replaced and the real hooks run, so the URLs, methods and bodies are what the
 * app sends. An invented household only ("Card A", "Cedar Hollow Bank").
 */
const h = vi.hoisted(() => ({
  toasts: [] as Array<{ title: string; actions?: Array<{ label: string; onClick: () => void }> }>,
}));
vi.mock("@/components/ui/action-toast", () => ({
  toastWithActions: (t: { title: string; actions?: Array<{ label: string; onClick: () => void }> }) => h.toasts.push(t),
}));
vi.mock("@/hooks/use-toast", () => ({
  toast: (t: { title: string }) => {
    h.toasts.push(t);
    return { id: "t", dismiss: () => {}, update: () => {} };
  },
  useToast: () => ({ toast: () => ({ id: "t" }) }),
}));

import { NeedsYou } from "./NeedsYou";

interface Call { method: string; path: string; body: unknown }
let calls: Call[] = [];
let needsYou: unknown;
let failWrites = false;

const CATEGORIES = [
  { id: "cat-g", name: "Groceries", kind: "expense", groupName: "Food", sourceKind: "manual", sortOrder: 1 },
  { id: "cat-f", name: "Fuel", kind: "expense", groupName: "Transport", sourceKind: "manual", sortOrder: 1 },
];
const ITEMS = [
  {
    id: "n1", txId: "tx-1", accountName: "Cedar Hollow Bank Checking", mask: "1234", date: "2026-11-03", name: "Pine Mutual Auto", amount: "-112.00", pending: false, categoryName: "Insurance",
    kind: "match", suggestion: { label: "the Car insurance payment, planned $112.00 on Nov 3", planOccurrenceId: "ri-car|2026-11-03", confidence: "medium" },
    reason: "Looks like the Car insurance payment, planned $112.00 on Nov 3. Confirm the match or pick another.",
  },
  {
    id: "n2", txId: "tx-2", accountName: "Card A", mask: "9876", date: "2026-11-04", name: "Corner Market", amount: "-42.10", pending: false, categoryName: null,
    kind: "category", suggestion: { label: "Groceries", categoryId: "cat-g", reviewItemId: "rv-2", confidence: "medium" },
    reason: "A new merchant.",
  },
  {
    id: "n3", txId: "tx-3", accountName: "Cedar Hollow Bank Checking", mask: "1234", date: "2026-11-05", name: "Transfer 0042", amount: "-300.00", pending: true, categoryName: null,
    kind: "match", suggestion: null, reason: "Two planned bills could fit.",
  },
  {
    id: "n4", txId: "tx-4", accountName: "Card A", mask: "9876", date: "2026-11-06", name: "Fill Up Station", amount: "-38.00", pending: false, categoryName: "Dining out",
    kind: "category", suggestion: { label: "Fuel", categoryId: "cat-f", confidence: "low" },
    reason: "Seen once before.",
  },
];
const PLANNED = [
  { key: "ri-car|2026-11-03", itemId: "ri-car", label: "Car insurance", scheduledDate: "2026-11-03", occurrenceDate: "2026-11-03", planned: "-112.00", fate: "suggested", direction: "out", txnId: null, txnDate: null, txnAmount: null, txnOnThisAccount: false, difference: null, dayDelta: null },
  { key: "ri-gym|2026-11-05", itemId: "ri-gym", label: "Gym", scheduledDate: "2026-11-05", occurrenceDate: "2026-11-05", planned: "-30.00", fate: "on_curve", direction: "out", txnId: null, txnDate: null, txnAmount: null, txnOnThisAccount: false, difference: null, dayDelta: null },
  { key: "ri-rent|2026-11-01", itemId: "ri-rent", label: "Rent", scheduledDate: "2026-11-01", occurrenceDate: "2026-11-01", planned: "-900.00", fate: "matched", direction: "out", txnId: "tx-9", txnDate: "2026-11-01", txnAmount: "-900.00", txnOnThisAccount: true, difference: "0.00", dayDelta: 0 },
  { key: "ri-pay|2026-11-07", itemId: "ri-pay", label: "Pay", scheduledDate: "2026-11-07", occurrenceDate: "2026-11-07", planned: "1500.00", fate: "on_curve", direction: "in", txnId: null, txnDate: null, txnAmount: null, txnOnThisAccount: false, difference: null, dayDelta: null },
];
const body = (items = ITEMS, auto = { matched: 5, categorized: 2, since: "2026-11-03" }) => ({ throughDate: "2026-11-10", count: items.length, items, autoDone: auto });
const RESOLUTION = { id: "res-1", replaced: [] };
const AUTO_DONE = {
  since: "2026-11-03", matched: 1, categorized: 1, truncated: false,
  items: [
    { kind: "match", undoId: "res-auto-1", txnId: "tx-8", at: "2026-11-09T15:00:00.000Z", planKey: "ri-gym|2026-11-05", categoryId: null, label: "Gym" },
    { kind: "category", undoId: "dec-auto-2", txnId: "tx-9", at: "2026-11-08T15:00:00.000Z", planKey: null, categoryId: "cat-g", label: "Groceries" },
  ],
};
const RESOLVED = { userDecisionId: "ud-1", retroactiveCandidates: { count: 0 } };

function reply(c: Call): [number, unknown] {
  if (c.method === "GET" && c.path === "/api/banking/needs-you") return [200, needsYou];
  if (c.method === "GET" && c.path === "/api/budget/categories") return [200, CATEGORIES];
  if (c.method === "GET" && c.path === "/api/transactions") return [200, []];
  if (c.method === "GET" && c.path === "/api/banking/auto-done") return [200, AUTO_DONE];
  if (c.method === "POST" && /^\/api\/category-decisions\/[^/]+\/undo$/.test(c.path)) return [200, { id: "ud" }];
  if (failWrites && c.method !== "GET") return [500, { error: "nope" }];
  if (c.method === "POST" && c.path === "/api/recurring-items") return [200, { id: "ri-new" }];
  if (c.method === "POST" && c.path === "/api/forecast/resolutions") return [200, RESOLUTION];
  if (c.method === "POST" && /^\/api\/forecast\/resolutions\/[^/]+\/undo$/.test(c.path)) return [200, { undone: "res-1", restored: 0 }];
  if (c.method === "POST" && /^\/api\/categorization\/review\/[^/]+\/(accept|correct)$/.test(c.path)) return [200, RESOLVED];
  if (c.method === "PATCH" && /^\/api\/transactions\/[^/]+$/.test(c.path)) return [200, { id: c.path.split("/").pop(), ruleAction: { kind: "none" } }];
  return [404, { error: "not found" }];
}

beforeEach(() => {
  calls = [];
  needsYou = body();
  failWrites = false;
  h.toasts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url, "http://x.test");
      const call: Call = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
      calls.push(call);
      const [status, payload] = reply(call);
      return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
    }),
  );
  window.history.replaceState(null, "", "/banking");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NeedsYou planned={PLANNED as never} />
    </QueryClientProvider>,
  );
}
const rows = () => screen.queryAllByTestId("ny-item");
const writes = (method: string, re: RegExp) => calls.filter((c) => c.method === method && re.test(c.path));


const FUTURE = { id: "n5", txId: "tx-5", accountName: "Cedar Hollow Bank Checking", mask: "1234", date: "2099-01-05", name: "Gym Dues", amount: "-30.00", pending: false, categoryName: null, kind: "match", suggestion: null, reason: "Not paired." };
const open = async (id: string) => {
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  fireEvent.click(screen.getByTestId(`ny-open-${id}`));
  return screen.findByTestId("tx-drawer");
};

describe("Needs you: Add as bill", () => {
  it("is in the row's drawer for a bank row and posts the recurring item seeded from it", async () => {
    mount();
    const drawer = await open("n3");
    fireEvent.click(within(drawer).getByTestId("ny-add-bill-n3"));
    const dialog = await screen.findByTestId("dialog-add-as-bill");
    expect((within(dialog).getByTestId("input-add-bill-name") as HTMLInputElement).value).toBe("Transfer 0042");
    expect((within(dialog).getByTestId("input-add-bill-amount") as HTMLInputElement).value).toBe("300.00");
    fireEvent.click(within(dialog).getByTestId("button-add-bill-save"));
    await waitFor(() => expect(writes("POST", /^\/api\/recurring-items$/).length).toBe(1));
    expect(writes("POST", /^\/api\/recurring-items$/)[0]!.body).toMatchObject({ name: "Transfer 0042", kind: "bill", amount: "300.00", frequency: "monthly", dayOfMonth: 5 });
  });
  it("a category row does not offer it (only bank rows to match did, in the old inbox)", async () => {
    mount();
    const drawer = await open("n2");
    expect(within(drawer).queryByTestId("ny-add-bill-n2")).toBeNull();
    expect(within(drawer).queryByTestId("ny-remove-forecast-n2")).toBeNull();
  });
});

describe("Needs you: Remove from forecast", () => {
  it("a row dated today or earlier is recorded not planned (ignored_unforecasted) and leaves the list", async () => {
    mount();
    const drawer = await open("n3");
    fireEvent.click(within(drawer).getByTestId("ny-remove-forecast-n3"));
    await waitFor(() => expect(writes("POST", /^\/api\/forecast\/resolutions$/).length).toBe(1));
    expect(writes("POST", /^\/api\/forecast\/resolutions$/)[0]!.body).toEqual({ status: "ignored_unforecasted", matchedTxnId: "tx-3" });
    await waitFor(() => expect(screen.queryByTestId("ny-open-n3")).toBeNull());
    expect(writes("PATCH", /^\/api\/transactions\//).length).toBe(0);
  });
  it("a later row has its forecast flag cleared instead (PATCH forecastFlag false), no resolution", async () => {
    needsYou = body([...ITEMS, FUTURE] as never);
    mount();
    const drawer = await open("n5");
    fireEvent.click(within(drawer).getByTestId("ny-remove-forecast-n5"));
    await waitFor(() => expect(writes("PATCH", /^\/api\/transactions\/tx-5$/).length).toBe(1));
    expect(writes("PATCH", /^\/api\/transactions\/tx-5$/)[0]!.body).toEqual({ forecastFlag: false });
    expect(writes("POST", /^\/api\/forecast\/resolutions$/).length).toBe(0);
    expect(h.toasts.some((t) => t.title === "Removed from Forecast")).toBe(true);
  });
});

describe("Needs you: Mark all not planned", () => {
  it("asks first, writes nothing on Cancel, then one ignored_unforecasted per unmatched row (not the paired or category rows)", async () => {
    needsYou = body([...ITEMS, FUTURE] as never);
    mount();
    await waitFor(() => expect(rows().length).toBe(5));
    fireEvent.click(screen.getByTestId("ny-all-unplanned"));
    const confirm = await screen.findByTestId("ny-all-unplanned-confirm");
    expect(confirm.textContent).toContain("Mark 2 not planned?");
    expect(writes("POST", /resolutions$/).length).toBe(0);
    fireEvent.click(within(confirm).getByTestId("ny-all-unplanned-cancel"));
    await waitFor(() => expect(screen.queryByTestId("ny-all-unplanned-confirm")).toBeNull());
    expect(writes("POST", /resolutions$/).length).toBe(0);
    fireEvent.click(screen.getByTestId("ny-all-unplanned"));
    fireEvent.click(within(await screen.findByTestId("ny-all-unplanned-confirm")).getByTestId("ny-all-unplanned-yes"));
    await waitFor(() => expect(writes("POST", /^\/api\/forecast\/resolutions$/).length).toBe(2));
    const sent = writes("POST", /^\/api\/forecast\/resolutions$/).map((c) => c.body);
    expect(sent).toEqual(expect.arrayContaining([{ status: "ignored_unforecasted", matchedTxnId: "tx-3" }, { status: "ignored_unforecasted", matchedTxnId: "tx-5" }]));
    await waitFor(() => expect(h.toasts.some((t) => t.title === "Marked 2 not planned")).toBe(true));
  });
  it("is not offered when every bank row is paired", async () => {
    needsYou = body([ITEMS[0], ITEMS[1]] as never);
    mount();
    await waitFor(() => expect(rows().length).toBe(2));
    expect(screen.queryByTestId("ny-all-unplanned")).toBeNull();
  });
});
