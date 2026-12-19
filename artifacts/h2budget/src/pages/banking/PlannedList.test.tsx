import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

/**
 * Reconcile's "Planned items" list (2026-12-18). It replaces the old forecast screen that opened there. Invented household:
 * today is 2026-05-14; the bank snapshot is $1,000.
 *
 *   Netflix $50 on 05-15: an open plan, no pair                       -> Planned: Move, Mark missed, Skip
 *   Water $150 on 05-20: a bank row ($173) probably paid it, off curve -> Suggested: Confirm, Not this (no Move)
 *   Rent $500 on 05-22: a $400 row, still counted                      -> Suggested: Confirm, Not this, Partial, Move, Mark missed
 *   Insurance $180 on 05-10: overdue, paid $165, $15 still assumed unpaid -> face amount $15, caption, no Move
 *   Rent2 $500 on 05-13: overdue, a $250 partial                       -> Part paid, $250, no Mark missed / Skip
 *   Trash 05-03 missed; Cable 05-08 moved to 05-18; Lawn 05-04 skipped; Gym 05-12 matched; a "not planned" bank row
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver ?? ResizeObserverStub;

const toastMock = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock, useToast: () => ({ toast: toastMock }) }));
type Action = { label: string; onClick: () => void; "data-testid"?: string };
const toastActions = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/action-toast", () => ({
  toastWithActions: (o: { title?: unknown; description?: unknown; actions: readonly Action[] }) => toastActions(o),
}));
const undoMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
const reviewState = vi.hoisted(() => ({ late: [] as Array<{ itemId: string; occurrenceDate: string }>, params: [] as unknown[], error: false }));
vi.mock("@workspace/api-client-react/features", () => ({
  undoForecastResolution: undoMock,
  getGetBankingReviewQueryKey: (p: unknown) => ["/api/banking/review", p],
  // The card's own late items for the month (`plannedMonth.lateItems`): the list reads Late from them.
  useGetBankingReview: (params: unknown) => {
    reviewState.params.push(params);
    return reviewState.error ? { data: undefined, isPending: false, isError: true } : { data: { plannedMonth: { lateItems: reviewState.late } }, isPending: false, isError: false };
  },
}));

const txn = (id: string, occurredOn: string, description: string, amount: string, over: Record<string, unknown> = {}) => ({
  id,
  occurredOn,
  description,
  amount,
  forecastFlag: true,
  categoryId: null,
  source: "manual",
  plaidAccountId: null,
  ...over,
});

const BUNDLE = {
  fromDate: "2026-04-01",
  toDate: "2026-08-01",
  today: "2026-05-14",
  events: [
    { itemId: "netflix", date: "2026-05-15", label: "Netflix", kind: "expense", amount: -50 },
    { itemId: "water", date: "2026-05-20", label: "Water", kind: "expense", amount: -150 },
    { itemId: "rent", date: "2026-05-22", label: "Rent", kind: "expense", amount: -500 },
    { itemId: "insurance", date: "2026-05-10", label: "Insurance", kind: "expense", amount: -180 },
    { itemId: "rent2", date: "2026-05-13", label: "Rent2", kind: "expense", amount: -500 },
    { itemId: "trash", date: "2026-05-03", label: "Trash", kind: "expense", amount: -30 },
    { itemId: "cable", date: "2026-05-08", label: "Cable", kind: "expense", amount: -80 },
    { itemId: "gym", date: "2026-05-12", label: "Gym", kind: "expense", amount: -40 },
  ],
  transactions: [
    txn("t-water", "2026-05-12", "CITY WATER 0512", "-173.00"),
    txn("t-rent", "2026-05-13", "RENT PORTAL", "-400.00"),
    txn("t-ins", "2026-05-10", "STATE FARM RO 27", "-165.00"),
    txn("t-rent2", "2026-05-12", "RENT PORTAL 2", "-250.00"),
    txn("t-gym", "2026-05-12", "GYM CO", "-40.00"),
    txn("t-np", "2026-05-11", "CORNER SHOP", "-12.00"),
  ],
  resolutions: [
    { id: "r-miss", recurringItemId: "trash", occurrenceDate: "2026-05-03", status: "missed", matchedTxnId: null },
    { id: "r-move", recurringItemId: "cable", occurrenceDate: "2026-05-08", status: "rescheduled", matchedTxnId: null, rescheduledTo: "2026-05-18" },
    { id: "r-skip", recurringItemId: "lawn", occurrenceDate: "2026-05-04", status: "skipped", matchedTxnId: null },
    { id: "r-match", recurringItemId: "gym", occurrenceDate: "2026-05-12", status: "matched", matchedTxnId: "t-gym" },
    { id: "r-np", recurringItemId: null, occurrenceDate: null, status: "ignored_unforecasted", matchedTxnId: "t-np" },
    { id: "r-partial", recurringItemId: "rent2", occurrenceDate: "2026-05-13", status: "partial", matchedTxnId: "t-rent2", txnAmount: "-250.00" },
  ] as unknown[],
  closedMonths: [] as string[],
  monthSnapshots: {},
  bankSnapshot: { balance: "1000.00", at: "2026-05-14T12:00:00.000Z", source: "manual", accountId: null, name: null, mask: null },
  plaidCheckingAccounts: [],
  settings: { daysAhead: 30, startingBalance: "1000", cashBuffer: "500" },
};

const pair = (over: Record<string, unknown>) => ({
  confidence: "medium",
  ambiguous: false,
  tier: 2,
  offCurve: false,
  dayDelta: 0,
  ...over,
});
const MATCHES = [
  pair({ planKey: "water|2026-05-20", planItemId: "water", planDate: "2026-05-20", txnId: "t-water", planAmount: "-150.00", txnAmount: "-173.00", difference: "23.00", dayDelta: -8, offCurve: true }),
  pair({ planKey: "rent|2026-05-22", planItemId: "rent", planDate: "2026-05-22", txnId: "t-rent", planAmount: "-500.00", txnAmount: "-400.00", difference: "-100.00", dayDelta: -9, confidence: "low", tier: 3 }),
  pair({ planKey: "insurance|2026-05-10", planItemId: "insurance", planDate: "2026-05-10", txnId: "t-ins", planAmount: "-180.00", txnAmount: "-165.00", difference: "-15.00", confidence: "high", remainderAmount: "-15.00" }),
];
const signal = (matches: unknown[]) => ({
  bankToday: "1000.00",
  lowestProjected: "950.00",
  lowestDate: "2026-05-15",
  cashBuffer: "500.00",
  status: "ready",
  maxSafeExtra: "0.00",
  snapshotAt: "2026-05-14T12:00:00.000Z",
  startingBalance: "1000.00",
  endingBalance: "950.00",
  endingDate: "2026-06-13",
  projectedIncome: "0.00",
  projectedExpenses: "50.00",
  acceptedImpact: "-40.00",
  daily: [],
  events: [],
  matches,
});

const state = vi.hoisted(() => ({ bundle: null as unknown, signal: null as unknown, afterWriteSignal: null as unknown, forecastParams: [] as unknown[] }));
const upsertMutate = vi.fn();
const deleteMutate = vi.fn();
const writeId = vi.hoisted(() => ({ value: "new-id" }));

vi.mock("@workspace/api-client-react", async () => {
  const rq = await import("@tanstack/react-query");
  const empty = { data: [], isLoading: false };
  return {
    // The bundle is served from the query cache and its refetch never lands: the old bundle with a newer signal.
    useGetForecast: (params: unknown) => {
      state.forecastParams.push(params);
      return rq.useQuery({ queryKey: ["/api/forecast", params], queryFn: () => new Promise(() => {}), initialData: state.bundle, staleTime: Infinity });
    },
    useGetForecastCashSignal: (params: unknown) =>
      rq.useQuery({ queryKey: ["/api/forecast/cash-signal", params], queryFn: async () => state.signal, initialData: state.signal, staleTime: Infinity }),
    useUpsertForecastResolution: () => ({
      mutate: (vars: unknown, opts?: { onSuccess?: (row: { id: string }) => void }) => {
        upsertMutate(vars);
        if (state.afterWriteSignal) state.signal = state.afterWriteSignal;
        opts?.onSuccess?.({ id: writeId.value });
      },
      mutateAsync: async (vars: unknown) => {
        upsertMutate(vars);
        if (state.afterWriteSignal) state.signal = state.afterWriteSignal;
        return { id: writeId.value, replaced: [] };
      },
      isPending: false,
    }),
    useDeleteForecastResolution: () => ({
      mutate: (vars: unknown, opts?: { onSuccess?: () => void }) => {
        deleteMutate(vars);
        opts?.onSuccess?.();
      },
      isPending: false,
    }),
    useListDebts: () => empty,
    useListRecurringItems: () => ({
      data: [
        { id: "lawn", name: "Lawn", amount: "60", kind: "bill", active: "true", frequency: "monthly" },
        { id: "netflix", name: "Netflix", amount: "50", kind: "bill", active: "true", frequency: "monthly" },
      ],
      isLoading: false,
    }),
    useGetAvalancheSettings: () => ({ data: undefined }),
    useGetAvalancheExtra: () => ({ data: undefined }),
  };
});

import PlannedList from "./PlannedList";

function renderList() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PlannedList />
    </QueryClientProvider>,
  );
}
// The four plan actions live in each row's "···" menu: open it, then find the item.
const MENU_ACTION = /^(move-plan|match-plan|mark-missed|skip-plan)-(.+)$/;
const openMenu = (id: string) => {
  const m = MENU_ACTION.exec(id);
  if (!m) return;
  const trigger = screen.queryByTestId(`plan-menu-${m[2]}`);
  if (trigger && trigger.getAttribute("aria-expanded") !== "true") fireEvent.keyDown(trigger, { key: "Enter" });
};
const row = (id: string) => {
  openMenu(id);
  return screen.getByTestId(id);
};
const has = (id: string) => {
  openMenu(id);
  const found = screen.queryByTestId(id) !== null;
  if (MENU_ACTION.test(id)) fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  return found;
};
const states = () => Array.from(document.querySelectorAll("[data-testid='planned-table'] tbody tr")).map((tr) => [tr.getAttribute("data-testid"), tr.getAttribute("data-state")]);

beforeEach(() => {
  cleanup();
  state.bundle = BUNDLE;
  state.signal = signal(MATCHES);
  state.afterWriteSignal = null;
  state.forecastParams = [];
  reviewState.late = [];
  reviewState.params = [];
  reviewState.error = false;
  writeId.value = "new-id";
  upsertMutate.mockClear();
  deleteMutate.mockClear();
  toastMock.mockClear();
  toastActions.mockClear();
  undoMock.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 4, 14, 12, 0, 0));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Planned items: date, item, amount, state", () => {
  it("lists every open plan, then what was answered this month, each with its own date, amount and state word", () => {
    renderList();
    const found = Object.fromEntries(states().map(([id, st]) => [id, st]));
    expect(found).toMatchObject({
      "plan-row-netflix-2026-05-15": "planned",
      "plan-row-water-2026-05-20": "suggested",
      "plan-row-rent-2026-05-22": "suggested",
      "plan-row-insurance-2026-05-10": "suggested",
      "plan-row-rent2-2026-05-13": "partial",
      "planned-row-missed-r-miss": "missed",
      "planned-row-moved-r-move": "moved",
      "planned-row-skipped-r-skip": "skipped",
      "planned-row-matched-r-match": "matched",
      "planned-row-not_planned-r-np": "not_planned",
    });
    // Open plans come first, in date order; the month's answered rows follow.
    const order = states().map(([id]) => id);
    expect(order.indexOf("plan-row-rent-2026-05-22")).toBeLessThan(order.indexOf("planned-row-missed-r-miss"));
    expect(row("plan-row-netflix-2026-05-15").textContent).toContain("May 15");
    expect(row("plan-row-netflix-2026-05-15").textContent).toContain("Planned");
    expect(row("plan-amount-netflix-2026-05-15").textContent).toBe("−$50.00");
    expect(row("plan-amount-water-2026-05-20").textContent).toBe("−$150.00");
    expect(row("plan-amount-rent-2026-05-22").textContent).toBe("−$500.00");
    // Answered rows: the bank row's own words and amount; a move says where it went.
    expect(row("planned-row-moved-r-move").textContent).toContain("May 8 → May 18");
    expect(row("planned-row-matched-r-match").textContent).toContain("GYM CO");
    expect(row("planned-row-matched-r-match").textContent).toContain("−$40.00");
    expect(row("planned-row-skipped-r-skip").textContent).toContain("Lawn");
    expect(row("planned-row-skipped-r-skip").textContent).toContain("−$60.00");
    // No chart, no range pills, no second inbox.
    for (const gone of ["bank-inbox-pager-indicator", "bulk-match-confident", "bulk-mark-unplanned", "inbox-card-t-water", "drag-to-match-hint"]) expect(has(gone)).toBe(false);
    expect(document.querySelector("svg.recharts-surface")).toBeNull();
  });

  it("a suggested plan says in words whether the forecast still counts it", () => {
    renderList();
    expect(row("plan-probably-paid-curve-water-2026-05-20").textContent).toBe("Out of forecast");
    expect(row("plan-probably-paid-curve-rent-2026-05-22").textContent).toBe("Still in forecast");
    expect(row("plan-probably-paid-water-2026-05-20").textContent).toContain("CITY WATER 0512");
    expect(row("plan-probably-paid-water-2026-05-20").textContent).toContain("8d early");
  });

  it("an overdue pair counted paid in part shows the remainder as its amount, never the full plan, and no Move", () => {
    renderList();
    expect(row("plan-amount-insurance-2026-05-10").textContent).toBe("−$15.00");
    expect(row("plan-probably-paid-curve-insurance-2026-05-10").textContent).toContain("still assumed unpaid");
    expect(has("move-plan-insurance-2026-05-10")).toBe(false);
    expect(has("plan-confirm-insurance-2026-05-10")).toBe(true);
  });

  it("an overdue partial stays listed as Part paid with its remainder, and offers no Mark missed or Skip (they would replace the partial)", () => {
    renderList();
    expect(row("plan-row-rent2-2026-05-13").textContent).toContain("Part paid");
    expect(row("plan-amount-rent2-2026-05-13").textContent).toBe("−$250.00");
    expect(has("mark-missed-rent2-2026-05-13")).toBe(false);
    expect(has("skip-plan-rent2-2026-05-13")).toBe(false);
    // It can still move (the partial stays beside the moved remainder).
    expect(has("move-plan-rent2-2026-05-13")).toBe(true);
  });

  it("an empty household says so", () => {
    state.bundle = { ...BUNDLE, events: [], resolutions: [], transactions: [] };
    state.signal = signal([]);
    renderList();
    expect(screen.getByTestId("planned-empty").textContent).toBe("Nothing planned.");
  });

  it("holds Move, Match, Mark missed and Skip in one real menu button per row, none of them inline", () => {
    renderList();
    const trigger = screen.getByTestId("plan-menu-netflix-2026-05-15");
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("aria-label")).toMatch(/^More actions for /);
    for (const a of ["move-plan", "match-plan", "mark-missed", "skip-plan"]) expect(screen.queryByTestId(`${a}-netflix-2026-05-15`)).toBeNull();
    fireEvent.keyDown(trigger, { key: "Enter" });
    for (const a of ["move-plan", "match-plan", "mark-missed", "skip-plan"]) expect(screen.getByTestId(`${a}-netflix-2026-05-15`).getAttribute("role")).toBe("menuitem");
  });

  it("asks the server for an older month's rows only when that month is before last month", () => {
    renderList();
    const lastParams = () => state.forecastParams[state.forecastParams.length - 1] as { days: number; fromMonth?: string };
    expect(lastParams().fromMonth).toBeUndefined();
    const select = screen.getByTestId("planned-month") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "2026-03" } });
    expect(lastParams().fromMonth).toBe("2026-03");
    fireEvent.change(select, { target: { value: "2026-04" } });
    expect(lastParams().fromMonth).toBeUndefined();
  });
});

describe("Planned items: what a person can do to a row", () => {
  it("each state offers its own actions and nothing else", () => {
    renderList();
    // Planned, no pair: Move, Mark missed, Skip.
    for (const a of ["move-plan", "mark-missed", "skip-plan"]) expect(has(`${a}-netflix-2026-05-15`)).toBe(true);
    expect(has("plan-confirm-netflix-2026-05-15")).toBe(false);
    // Suggested and off the curve: the answers only.
    expect(has("plan-confirm-water-2026-05-20")).toBe(true);
    expect(has("plan-not-this-water-2026-05-20")).toBe(true);
    expect(has("plan-partial-water-2026-05-20")).toBe(false); // paid more than planned
    for (const a of ["move-plan", "mark-missed", "skip-plan"]) expect(has(`${a}-water-2026-05-20`)).toBe(false);
    // Suggested and still counted: the answers, Partial (it paid less), and Move / Mark missed / Skip.
    for (const a of ["plan-confirm", "plan-not-this", "plan-partial", "move-plan", "mark-missed", "skip-plan"]) expect(has(`${a}-rent-2026-05-22`)).toBe(true);
    // Missed: Set new date, Skip, Undo. Moved, skipped, matched, not planned: Undo.
    for (const id of ["missed-set-new-date-r-miss", "missed-skip-r-miss", "missed-undo-r-miss", "rescheduled-undo-r-move", "skipped-undo-r-skip", "undo-resolution-r-match", "undo-resolution-r-np"]) expect(has(id)).toBe(true);
    expect(has("missed-set-new-date-r-move")).toBe(false);
  });

  it("Mark missed and Skip write the occurrence's own key, leave the row at once, and offer Undo", async () => {
    renderList();
    fireEvent.click(row("mark-missed-netflix-2026-05-15"));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "missed", recurringItemId: "netflix", occurrenceDate: "2026-05-15" } });
    expect(has("plan-row-netflix-2026-05-15")).toBe(false);
    await waitFor(() => expect(toastActions).toHaveBeenCalled());
    const toast1 = toastActions.mock.calls[0][0] as { title: string; actions: Action[] };
    expect(toast1.title).toBe("Marked missed");
    toast1.actions[0].onClick();
    await waitFor(() => expect(undoMock).toHaveBeenCalledWith("new-id", { restore: [] }));
    await waitFor(() => expect(has("plan-row-netflix-2026-05-15")).toBe(true));

    fireEvent.click(row("skip-plan-rent-2026-05-22"));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(2));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "skipped", recurringItemId: "rent", occurrenceDate: "2026-05-22" } });
    expect((toastActions.mock.calls[1][0] as { title: string }).title).toBe("Skipped");
  });

  it("a Missed row can be skipped, and Undo takes any answer back with DELETE", async () => {
    renderList();
    fireEvent.click(row("missed-skip-r-miss"));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "skipped", recurringItemId: "trash", occurrenceDate: "2026-05-03" } });
    for (const [testId, id] of [
      ["rescheduled-undo-r-move", "r-move"],
      ["skipped-undo-r-skip", "r-skip"],
      ["undo-resolution-r-match", "r-match"],
      ["undo-resolution-r-np", "r-np"],
    ] as const) {
      fireEvent.click(row(testId));
      expect(deleteMutate).toHaveBeenLastCalledWith({ id });
    }
    expect(deleteMutate).toHaveBeenCalledTimes(4);
  });

  it("Move opens the dialog on the row's own day, refuses a day outside the next 30 or its own day, and writes a rescheduled answer", async () => {
    renderList();
    fireEvent.click(row("move-plan-netflix-2026-05-15"));
    const input = (await screen.findByTestId("input-move-date")) as HTMLInputElement;
    expect(input.value).toBe("2026-05-15");
    fireEvent.click(screen.getByTestId("button-save-move"));
    expect(screen.getByTestId("move-error").textContent).toBe("That's already its current day.");
    fireEvent.change(input, { target: { value: "2026-07-30" } });
    fireEvent.click(screen.getByTestId("button-save-move"));
    expect(screen.getByTestId("move-error").textContent).toBe("Pick a day within the next 30 days.");
    expect(upsertMutate).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "2026-05-19" } });
    fireEvent.click(screen.getByTestId("button-save-move"));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate).toHaveBeenCalledWith({ data: { status: "rescheduled", recurringItemId: "netflix", occurrenceDate: "2026-05-15", rescheduledTo: "2026-05-19" } });
    await waitFor(() => expect(screen.queryByTestId("input-move-date")).toBeNull());
  });

  it("⭐ after Move or Match is chosen from the menu and its dialog closed, the page is clickable again (no locked pointer events)", async () => {
    renderList();
    const locked = () => document.body.style.pointerEvents === "none";
    fireEvent.click(row("move-plan-netflix-2026-05-15"));
    await screen.findByTestId("input-move-date");
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByTestId("input-move-date")).toBeNull());
    await waitFor(() => expect(locked()).toBe(false));
    fireEvent.click(row("match-plan-netflix-2026-05-15"));
    await screen.findByTestId("planned-match-picker");
    fireEvent.keyDown(screen.getByTestId("planned-match-picker"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("planned-match-picker")).toBeNull());
    await waitFor(() => expect(locked()).toBe(false));
    // and a row button outside any menu still takes a click
    fireEvent.click(row("mark-missed-netflix-2026-05-15"));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
  });

  it("Set new date on a Missed row opens the same dialog empty, and moves that occurrence", async () => {
    renderList();
    fireEvent.click(row("missed-set-new-date-r-miss"));
    const input = (await screen.findByTestId("input-move-date")) as HTMLInputElement;
    expect(input.value).toBe("");
    fireEvent.change(input, { target: { value: "2026-05-16" } });
    fireEvent.click(screen.getByTestId("button-save-move"));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate).toHaveBeenCalledWith({ data: { status: "rescheduled", recurringItemId: "trash", occurrenceDate: "2026-05-03", rescheduledTo: "2026-05-16" } });
  });

  it("Confirm, Not this and Partial post the pair's own key", () => {
    renderList();
    fireEvent.click(row("plan-confirm-water-2026-05-20"));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "matched", recurringItemId: "water", occurrenceDate: "2026-05-20", matchedTxnId: "t-water" } });
    expect(String((toastMock.mock.calls[0][0] as { title: string }).title)).toBe("Matched to Water");
    fireEvent.click(row("plan-not-this-rent-2026-05-22"));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "not_match", recurringItemId: "rent", occurrenceDate: "2026-05-22", matchedTxnId: "t-rent" } });
    expect((toastActions.mock.calls[0][0] as { title: string; actions: Action[] }).actions[0].label).toBe("Undo");
    fireEvent.click(row("plan-partial-rent-2026-05-22"));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "partial", recurringItemId: "rent", occurrenceDate: "2026-05-22", matchedTxnId: "t-rent" } });
    expect(String((toastActions.mock.calls[1][0] as { description: string }).description)).toContain("$100.00");
  });

  it("an answer survives the refetch window: with the new signal and the old bundle, the answered plan is not offered again", async () => {
    state.afterWriteSignal = signal([MATCHES[1], MATCHES[2]]); // the server pairs nothing for Water any more
    renderList();
    fireEvent.click(row("plan-confirm-water-2026-05-20"));
    await waitFor(() => {
      // The cached answer decides the row, not the (older) bundle: Water leaves the open plans.
      expect(has("plan-row-water-2026-05-20")).toBe(false);
    });
    expect(has("plan-row-rent-2026-05-22")).toBe(true);
    expect(within(row("planned-table")).queryByText(/CITY WATER/)).not.toBeNull(); // now an answered (matched) row
  });
});

// The card namer reads app-wide queries this file does not mount; names pass through unchanged here.
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ prefs: { names: {}, brands: {} }, debtName: (d: { name: string }) => d.name, savedName: (n: string) => n, inLabel: (l: string) => l }),
}));

describe("Planned items: Late is the card's count; a month shows its own rows (fix 2, item 3)", () => {
  const withEarlier = () => {
    state.bundle = {
      ...BUNDLE,
      events: [
        ...BUNDLE.events,
        { itemId: "april", date: "2026-04-20", label: "Cedar insurance", kind: "expense", amount: -210 },
        { itemId: "july", date: "2026-07-10", label: "Harbor dues", kind: "expense", amount: -40 },
      ],
    };
  };
  const chipCount = (word: string) => Array.from(document.querySelectorAll("[data-testid^='planned-state-']")).filter((e) => e.textContent === word).length;

  it("marks Late only the rows the card counts, and asks the review for the same month", () => {
    reviewState.late = [{ itemId: "insurance", occurrenceDate: "2026-05-10" }, { itemId: "rent2", occurrenceDate: "2026-05-13" }];
    renderList();
    expect(chipCount("Late")).toBe(2);
    expect(row("plan-row-insurance-2026-05-10").getAttribute("data-state")).toBe("late");
    expect(row("plan-row-rent2-2026-05-13").getAttribute("data-state")).toBe("late");
    expect(row("plan-row-netflix-2026-05-15").getAttribute("data-state")).toBe("planned");
    expect(reviewState.params[reviewState.params.length - 1]).toMatchObject({ from: "2026-05-01", to: "2026-05-14" });
  });

  it("with nothing late on the card, no row says Late", () => {
    renderList();
    expect(chipCount("Late")).toBe(0);
  });

  it("an open row from an earlier month sits under one Earlier group, last, with its count and every action", () => {
    withEarlier();
    renderList();
    const head = screen.getByTestId("planned-earlier-head");
    expect(head.textContent).toContain("Earlier");
    expect(head.textContent).toContain("1");
    const r = row("plan-row-april-2026-04-20");
    expect(r.getAttribute("data-state")).toBe("earlier");
    expect(within(r).getByTestId("planned-state-april-2026-04-20").textContent).toBe("Earlier");
    for (const a of ["move-plan", "mark-missed", "skip-plan"]) expect(has(`${a}-april-2026-04-20`)).toBe(true);
    // The group closes the list: the header and its rows come after every May row.
    const ids = Array.from(document.querySelectorAll("[data-testid='planned-table'] tbody tr")).map((tr) => tr.getAttribute("data-testid"));
    expect(ids[ids.length - 2]).toBe("planned-earlier-head");
    expect(ids[ids.length - 1]).toBe("plan-row-april-2026-04-20");
    expect(chipCount("Late")).toBe(0);
  });

  it("an Earlier row can be skipped, with the occurrence's own key", async () => {
    withEarlier();
    renderList();
    fireEvent.click(row("skip-plan-april-2026-04-20"));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "skipped", recurringItemId: "april", occurrenceDate: "2026-04-20" } });
    await waitFor(() => expect(has("plan-row-april-2026-04-20")).toBe(false));
  });

  it("a later month's open row does not show under this month", () => {
    withEarlier();
    renderList();
    expect(has("plan-row-july-2026-07-10")).toBe(false);
  });

  it("no Earlier header when nothing is older", () => {
    renderList();
    expect(has("planned-earlier-head")).toBe(false);
  });
});

describe("Planned items: Match an open plan to a bank row", () => {
  const MORE = [
    txn("b-near-old", "2026-05-09", "CORNER GAS", "-47.20"),
    txn("b-near-new", "2026-05-12", "HARBOR MART", "-61.00"),
    txn("b-exact", "2026-05-13", "STREAM CO", "-50.00"),
    txn("b-far", "2026-04-12", "OLD STORE", "-33.00"),
    txn("b-in", "2026-05-12", "REFUND", "900.00"),
  ];
  const withMore = () => {
    state.bundle = {
      ...BUNDLE,
      events: [...BUNDLE.events, { itemId: "phone", date: "2026-05-06", label: "Phone", kind: "expense", amount: -70 }, { itemId: "wages", date: "2026-05-20", label: "Wages", kind: "income", amount: 900 }, { itemId: "oldbill", date: "2026-04-20", label: "Old bill", kind: "expense", amount: -45 }],
      transactions: [...BUNDLE.transactions, ...MORE],
    };
  };
  const optionIds = () => Array.from(document.querySelectorAll("[data-testid='planned-match-option']")).map((o) => o.getAttribute("data-txn"));

  it("shows on open Planned, Late and Earlier rows only, not on answered rows or suggested pairs", () => {
    withMore();
    reviewState.late = [{ itemId: "phone", occurrenceDate: "2026-05-06" }];
    renderList();
    expect(row("plan-row-phone-2026-05-06").getAttribute("data-state")).toBe("late");
    expect(has("match-plan-phone-2026-05-06")).toBe(true);
    expect(has("match-plan-netflix-2026-05-15")).toBe(true);
    expect(row("plan-row-oldbill-2026-04-20").getAttribute("data-state")).toBe("earlier");
    expect(has("match-plan-oldbill-2026-04-20")).toBe(true);
    // Suggested, part paid, and every answered row: none.
    for (const id of ["water-2026-05-20", "rent-2026-05-22", "insurance-2026-05-10", "rent2-2026-05-13"]) expect(has(`match-plan-${id}`)).toBe(false);
    expect(document.querySelectorAll("[data-testid^='planned-row-'] button").length).toBeGreaterThan(0);
    expect(document.querySelectorAll("[data-testid^='planned-row-'] [data-testid^='match-plan-']").length).toBe(0);
  });

  it("lists unanswered same-direction rows: exact amount, then a shared word, then within 14 days, then the rest; the closest amount leads a group", () => {
    withMore();
    renderList();
    fireEvent.click(row("match-plan-netflix-2026-05-15"));
    // Money out only (the refund is in), answered rows (gym, rent2, ...) never; b-far is 33 days off.
    // Unanswered rows a suggestion points at are still unanswered, so they list too (the closest amount leads inside a group).
    expect(optionIds()).toEqual(["b-exact", "b-near-old", "b-near-new", "t-ins", "t-water", "t-rent", "b-far"]);
    const ids = optionIds();
    expect(ids[0]).toBe("b-exact");
    expect(ids.indexOf("b-near-old")).toBeLessThan(ids.indexOf("b-far"));
    expect(ids).not.toContain("b-in");
    expect(ids).not.toContain("t-gym");
    expect(ids).not.toContain("t-np");
    expect(row("planned-match-picker").textContent).toContain("HARBOR MART");
  });

  it("income matches money in", () => {
    withMore();
    renderList();
    fireEvent.click(row("match-plan-wages-2026-05-20"));
    expect(optionIds()).toEqual(["b-in"]);
  });

  it("choosing a row writes the same matched answer Needs you does, with that plan and that row, and the row leaves", async () => {
    withMore();
    renderList();
    fireEvent.click(row("match-plan-netflix-2026-05-15"));
    fireEvent.click(document.querySelector("[data-txn='b-near-old']")!);
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "matched", recurringItemId: "netflix", occurrenceDate: "2026-05-15", matchedTxnId: "b-near-old" } });
    expect(has("plan-row-netflix-2026-05-15")).toBe(false);
    await waitFor(() => expect(toastActions).toHaveBeenCalled());
    expect((toastActions.mock.calls[0][0] as { title: string }).title).toContain("Matched to Netflix");
  });

  it("an Earlier row can be matched too, on its own occurrence date", async () => {
    withMore();
    renderList();
    fireEvent.click(row("match-plan-oldbill-2026-04-20"));
    fireEvent.click(document.querySelector("[data-txn='b-far']")!);
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate).toHaveBeenLastCalledWith({ data: { status: "matched", recurringItemId: "oldbill", occurrenceDate: "2026-04-20", matchedTxnId: "b-far" } });
  });

  it("says so when there is nothing to match", () => {
    state.bundle = { ...BUNDLE, transactions: [] };
    renderList();
    fireEvent.click(row("match-plan-netflix-2026-05-15"));
    expect(row("planned-match-none").textContent).toBe("No bank rows to match.");
  });
});

describe("Planned items: the household's month, and a failed review", () => {
  it("uses the household's day for the month list and the review range when the browser is already in the next month", () => {
    const tz = process.env.TZ;
    process.env.TZ = "Asia/Tokyo";
    try {
      vi.setSystemTime(new Date("2026-05-31T20:00:00Z")); // Tokyo: June 1; the household (Central): May 31
      state.bundle = { ...BUNDLE, today: "2026-05-31" };
      renderList();
      const select = screen.getByTestId("planned-month") as HTMLSelectElement;
      expect(select.value).toBe("2026-05");
      expect(Array.from(select.options).map((o) => o.value)).toEqual(["2026-05", "2026-04", "2026-03", "2026-02", "2026-01", "2025-12"]);
      for (const p of reviewState.params as Array<{ from: string; to: string }>) expect(p.from <= p.to).toBe(true);
      expect(reviewState.params[reviewState.params.length - 1]).toMatchObject({ from: "2026-05-01", to: "2026-05-31" });
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  const lateBundle = () => {
    state.bundle = { ...BUNDLE, events: [...BUNDLE.events, { itemId: "phone", date: "2026-05-06", label: "Phone", kind: "expense", amount: -70 }] };
  };

  it("with the review answered, Late is the card's: nothing counted, nothing late", () => {
    lateBundle();
    renderList();
    expect(row("plan-row-phone-2026-05-06").getAttribute("data-state")).toBe("planned");
  });

  it("when the review request fails, the list's own rule reads a past open row of the month Late", () => {
    lateBundle();
    reviewState.error = true;
    renderList();
    expect(row("plan-row-phone-2026-05-06").getAttribute("data-state")).toBe("late");
    // Today's and later rows are not late; the page still shows rows, no error banner.
    expect(row("plan-row-netflix-2026-05-15").getAttribute("data-state")).toBe("planned");
    expect(has("planned-error")).toBe(false);
  });
});
