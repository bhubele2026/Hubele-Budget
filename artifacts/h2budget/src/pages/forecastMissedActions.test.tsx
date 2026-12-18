import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  act,
  fireEvent,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

// (#480) Forecast Missed-bucket affordances:
//   1. Each pending plan row shows an explicit "Mark missed" button that
//      moves the row into the Missed bucket without a blocking
//      `window.confirm()`.
//   2. The Missed bucket exposes "Set new date" (opens the existing
//      Move-to dialog and reschedules the occurrence) and "Skip"
//      (persists a `skipped` resolution that clears the row from the
//      register, the bucket, and the projection).

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver =
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??
  ResizeObserverStub;

if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (() => ({
    matches: false,
    media: "",
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

vi.mock("wouter", () => ({
  Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
  useLocation: () => ["/forecast", () => {}],
}));

// (C5) The Weekly Spend row's "Set a weekly plan →" asks who is signed in.
vi.mock("@/hooks/useOwner", () => ({ useOwner: () => true }));

vi.mock("@/components/plaid-reauth-banner", () => ({
  PlaidReauthBanner: () => null,
}));

vi.mock("@/components/avalanche-schedule-card", () => ({
  AvalancheScheduleCard: () => null,
}));

vi.mock("@/components/ui/tabs", () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    Tabs: Passthrough,
    TabsList: Passthrough,
    TabsTrigger: Passthrough,
    TabsContent: Passthrough,
  };
});

vi.mock("@dnd-kit/core", () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    DndContext: Passthrough,
    DragOverlay: Passthrough,
    PointerSensor: function () {},
    TouchSensor: function () {},
    useSensor: () => ({}),
    useSensors: () => [],
    useDraggable: () => ({
      attributes: {},
      listeners: {},
      setNodeRef: () => {},
      transform: null,
      isDragging: false,
    }),
    useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
  };
});

vi.mock("recharts", () => {
  const Stub = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    ResponsiveContainer: Stub,
    AreaChart: Stub,
    Area: Stub,
    XAxis: Stub,
    YAxis: Stub,
    CartesianGrid: Stub,
    Tooltip: Stub,
    ReferenceLine: Stub,
    ReferenceDot: Stub,
    Label: Stub,
  };
});

const toastMock = vi.fn();
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

// Mutation spies. `useUpsertForecastResolution.mutate` invokes
// `onSuccess(createdRow)` synchronously so the toast/Undo wiring is
// exercised end-to-end.
const upsertMutate = vi.fn(
  (
    _args: unknown,
    opts?: {
      onSuccess?: (data: { id: string }) => void;
      onError?: (e: unknown) => void;
    },
  ) => {
    opts?.onSuccess?.({ id: "new-resolution-id" });
  },
);
const deleteMutate = vi.fn(
  (
    _args: unknown,
    opts?: { onSuccess?: () => void; onError?: (e: unknown) => void },
  ) => {
    opts?.onSuccess?.();
  },
);

const FORECAST_BASE = {
  fromDate: "2026-05-01",
  toDate: "2026-08-01",
  // One pending plan row (Rent) and one already-missed row (Gym) so we
  // can exercise both flows in one fixture.
  events: [
    { itemId: "rent", date: "2026-05-30", label: "Rent", amount: -1500 },
    { itemId: "gym", date: "2026-05-03", label: "Gym", amount: -40 },
    // (#888) A still-upcoming plan row late in the active month. With
    // "today" = 2026-05-29 this sits inside the today..+30 window, so it can
    // be pulled EARLIER (to 2026-05-30) — the case the new window rule adds.
    { itemId: "heloc", date: "2026-05-31", label: "HELOC", amount: -800 },
  ],
  transactions: [],
  resolutions: [
    {
      id: "res-gym-missed",
      recurringItemId: "gym",
      occurrenceDate: "2026-05-03",
      status: "missed",
      matchedTxnId: null,
    },
  ],
  closedMonths: [],
  monthSnapshots: {},
  bankSnapshot: null,
  plaidCheckingAccounts: [],
  settings: { startingBalance: "5000", cashBuffer: "500" },
};

// (PR5b) Per-test overrides: a partial resolution in the bundle, or server
// matches in the cash signal. Reset in `beforeEach`.
let forecastData: unknown = FORECAST_BASE;
let cashSignalData: unknown = undefined;

vi.mock("@workspace/api-client-react", () => {
  const noopMutation = () => ({
    mutate: () => {},
    mutateAsync: async () => undefined,
    isPending: false,
  });
  return {
    useGetForecast: () => ({ data: forecastData, isLoading: false }),
    useGetForecastCashSignal: () => ({ data: cashSignalData, isLoading: false }),
    useUpsertForecastResolution: () => ({
      mutate: upsertMutate,
      mutateAsync: async () => undefined,
      isPending: false,
    }),
    useDeleteForecastResolution: () => ({
      mutate: deleteMutate,
      mutateAsync: async () => undefined,
      isPending: false,
    }),
    useCloseForecastMonth: noopMutation,
    useReopenForecastMonth: noopMutation,
    useUpdateForecastSettings: noopMutation,
    useUpdateTransaction: noopMutation,
    useSetForecastBankSnapshot: noopMutation,
    useRefreshForecastBank: noopMutation,
    useSyncPlaidTransactions: noopMutation,
    getListPlaidItemsQueryKey: () => ["plaid-items"],
    useListCategories: () => ({ data: [], isLoading: false }),
    useListDebts: () => ({ data: [], isLoading: false }),
    useListRecurringItems: () => ({ data: [], isLoading: false }),
    useCreateRecurringItem: noopMutation,
    useGetAvalancheSettings: () => ({ data: undefined }),
    useGetAvalancheExtra: () => ({ data: undefined }),
    getGetForecastQueryKey: () => ["forecast"],
    getGetForecastCashSignalQueryKey: () => ["forecast-cash-signal"],
    getListTransactionsQueryKey: () => ["transactions"],
    getListRecurringItemsQueryKey: () => ["recurring-items"],
    getGetBillsSummaryQueryKey: () => ["bills-summary"],
    getGetDashboardQueryKey: () => ["dashboard"],
  };
});

// The Forecast page reads the spine for the bank card's freshness verdict. Mock
// the hook itself: loading `useSpine.ts` would call the client's spine query-key
// helper at import, and this file's client mock does not carry it.
vi.mock("@/hooks/useSpine", () => ({
  useSpine: () => ({
    data: undefined,
    isLoading: false,
    isFetching: false,
    state: "cold",
    error: null,
    updatedAt: null,
    refetch: () => {},
  }),
}));

import ForecastPage from "./forecast";

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ForecastPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  cleanup();
  forecastData = FORECAST_BASE;
  cashSignalData = undefined;
  toastMock.mockClear();
  upsertMutate.mockClear();
  deleteMutate.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  // Pin "today" to 2026-05-29 — the date this fixture was authored against.
  // The Missed bucket, the visible plan register, and the today..+30 move
  // window are all relative to "today"; with the late-May fixture this keeps
  // Rent (05-30) and HELOC (05-31) inside the window and the May Missed
  // bucket as the default month. `shouldAdvanceTime` lets React's scheduler
  // (useDeferredValue) keep ticking so the register settles on mount.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-05-29T12:00:00.000Z"));
  // Pin the active month to May 2026 so the May fixture's bucket is the
  // one rendered.
  sessionStorage.setItem("h2budget:forecastFromDate", "2026-05-01");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Forecast — Missed bucket actions (#480)", () => {
  it("renders the per-row Mark missed button on a pending plan row", () => {
    renderPage();
    const btn = screen.getByTestId("mark-missed-rent-2026-05-30");
    expect(btn.textContent ?? "").toMatch(/Mark missed/i);
  });

  it("(PR5) a Suggested row answers with Confirm / Not this — no Mark missed or Move, and a row click marks nothing", () => {
    cashSignalData = {
      matches: [
        {
          planKey: "heloc|2026-05-31",
          planItemId: "heloc",
          planDate: "2026-05-31",
          txnId: "t-heloc",
          planAmount: "-800.00",
          txnAmount: "-800.00",
          difference: "0.00",
          dayDelta: -2,
          confidence: "high",
          ambiguous: false,
          offCurve: true,
        },
      ],
    };
    renderPage();
    expect(screen.queryByTestId("mark-missed-heloc-2026-05-31")).toBeNull();
    expect(screen.queryByTestId("move-plan-heloc-2026-05-31")).toBeNull();
    expect(screen.getByTestId("plan-confirm-heloc-2026-05-31")).toBeTruthy();
    expect(screen.getByTestId("plan-not-this-heloc-2026-05-31")).toBeTruthy();
    // Paid exactly: nothing partial to record.
    expect(screen.queryByTestId("plan-partial-heloc-2026-05-31")).toBeNull();
    // Rent has no pair and keeps its buttons.
    expect(screen.getByTestId("mark-missed-rent-2026-05-30")).toBeTruthy();
    fireEvent.click(screen.getByTestId("plan-row-heloc-2026-05-31"));
    expect(upsertMutate).not.toHaveBeenCalled();
  });

  it("(PR5) a partly-paid row shows what was paid, has no Mark missed, and a row click marks nothing", () => {
    forecastData = {
      ...FORECAST_BASE,
      resolutions: [
        ...FORECAST_BASE.resolutions,
        {
          id: "res-rent-partial",
          recurringItemId: "rent",
          occurrenceDate: "2026-05-30",
          status: "partial",
          matchedTxnId: "t-rent",
          txnAmount: "-1000.00",
        },
      ],
    };
    renderPage();
    const row = screen.getByTestId("plan-row-rent-2026-05-30");
    expect(row.textContent).toContain("Partly paid");
    // The row carries the $500 remainder still planned.
    expect(row.textContent).toContain("$500.00");
    const paid = screen.getByTestId("plan-partial-paid-rent-2026-05-30");
    // Exact text, not a substring: an expense's paid and planned amounts are
    // negative, and the caption must not print "Paid -$1,000.00 of -$1,500.00".
    expect(paid.textContent).toBe("Paid $1,000.00 of $1,500.00");
    expect(screen.queryByTestId("mark-missed-rent-2026-05-30")).toBeNull();
    fireEvent.click(row);
    expect(upsertMutate).not.toHaveBeenCalled();
  });

  it("(PR5) Move on a partly-paid row reschedules the occurrence; the partial stays (the server keeps both)", () => {
    forecastData = {
      ...FORECAST_BASE,
      resolutions: [
        ...FORECAST_BASE.resolutions,
        {
          id: "res-rent-partial",
          recurringItemId: "rent",
          occurrenceDate: "2026-05-30",
          status: "partial",
          matchedTxnId: "t-rent",
          txnAmount: "-1000.00",
        },
      ],
    };
    renderPage();
    // Only the PR5 register reads the partial: the row is "Partly paid" and
    // moves its $500 remainder, not the $1,500 plan.
    expect(screen.getByTestId("plan-row-rent-2026-05-30").textContent).toContain("Partly paid");
    fireEvent.click(screen.getByTestId("move-plan-rent-2026-05-30"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("$500.00");
    expect(dialog.textContent).not.toContain("$1,500.00");
    fireEvent.change(screen.getByTestId("input-move-date") as HTMLInputElement, {
      target: { value: "2026-06-10" },
    });
    fireEvent.click(screen.getByTestId("button-save-move"));
    expect(upsertMutate).toHaveBeenCalledTimes(1);
    expect(upsertMutate.mock.calls[0][0]).toEqual({
      data: {
        status: "rescheduled",
        recurringItemId: "rent",
        occurrenceDate: "2026-05-30",
        rescheduledTo: "2026-06-10",
      },
    });
  });

  it("clicking Mark missed upserts a missed resolution (no browser confirm) and surfaces an Undo toast", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("mark-missed-rent-2026-05-30"));
    expect(upsertMutate).toHaveBeenCalledTimes(1);
    expect(upsertMutate.mock.calls[0][0]).toMatchObject({
      data: {
        status: "missed",
        recurringItemId: "rent",
        occurrenceDate: "2026-05-30",
      },
    });
    expect(toastMock).toHaveBeenCalledTimes(1);
    const call = toastMock.mock.calls[0][0];
    expect(String(call.title)).toMatch(/Marked missed/i);
    // The toast carries an Undo action wired to the new resolution id.
    expect(call.action).toBeTruthy();
  });

  it("renders Set new date and Skip buttons on the missed bucket row", () => {
    renderPage();
    expect(screen.getByTestId("missed-set-new-date-res-gym-missed")).toBeTruthy();
    expect(screen.getByTestId("missed-skip-res-gym-missed")).toBeTruthy();
    expect(screen.getByTestId("missed-undo-res-gym-missed")).toBeTruthy();
  });

  it("Set new date opens the Move dialog and saving with a future date upserts a rescheduled resolution", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("missed-set-new-date-res-gym-missed"));
    const dateInput = screen.getByTestId("input-move-date") as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: "2026-06-15" } });
    fireEvent.click(screen.getByTestId("button-save-move"));
    expect(upsertMutate).toHaveBeenCalledTimes(1);
    expect(upsertMutate.mock.calls[0][0]).toMatchObject({
      data: {
        status: "rescheduled",
        recurringItemId: "gym",
        occurrenceDate: "2026-05-03",
        rescheduledTo: "2026-06-15",
      },
    });
  });

  it("(#888) Set new date rejects dates outside the today..+30 window", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("missed-set-new-date-res-gym-missed"));
    const dateInput = screen.getByTestId("input-move-date") as HTMLInputElement;
    // 2026-05-03 is before "today" (2026-05-29) → outside the window.
    fireEvent.change(dateInput, { target: { value: "2026-05-03" } });
    fireEvent.click(screen.getByTestId("button-save-move"));
    expect(upsertMutate).not.toHaveBeenCalled();
    const err = screen.getByTestId("move-error");
    expect(err.textContent ?? "").toMatch(/within the next 30 days/i);
  });

  it("(#888) moves an upcoming occurrence EARLIER within the window and only upserts a one-off resolution (template untouched)", () => {
    renderPage();
    // HELOC is planned for 2026-05-31; pull it back to 2026-05-30 — earlier
    // than the original, but still inside the today..+30 window.
    fireEvent.click(screen.getByTestId("move-plan-heloc-2026-05-31"));
    const dateInput = screen.getByTestId("input-move-date") as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: "2026-05-30" } });
    fireEvent.click(screen.getByTestId("button-save-move"));
    expect(upsertMutate).toHaveBeenCalledTimes(1);
    // It writes a one-off `rescheduled` resolution keyed to the original
    // occurrence — it never edits the recurring template.
    expect(upsertMutate.mock.calls[0][0]).toMatchObject({
      data: {
        status: "rescheduled",
        recurringItemId: "heloc",
        occurrenceDate: "2026-05-31",
        rescheduledTo: "2026-05-30",
      },
    });
  });

  it("Skip upserts a `skipped` resolution and surfaces an Undo toast wired to delete it", () => {
    renderPage();
    fireEvent.click(screen.getByTestId("missed-skip-res-gym-missed"));
    expect(upsertMutate).toHaveBeenCalledTimes(1);
    expect(upsertMutate.mock.calls[0][0]).toMatchObject({
      data: {
        status: "skipped",
        recurringItemId: "gym",
        occurrenceDate: "2026-05-03",
      },
    });
    expect(toastMock).toHaveBeenCalledTimes(1);
    const call = toastMock.mock.calls[0][0];
    expect(String(call.title)).toMatch(/Skipped/i);
    // Render the toast's action element and click it — Undo must call
    // delete on the freshly-created resolution id.
    expect(call.action).toBeTruthy();
    const { container } = render(<>{call.action}</>);
    const undoBtn = container.querySelector(
      '[data-testid="toast-undo-skip"]',
    ) as HTMLButtonElement | null;
    expect(undoBtn).not.toBeNull();
    act(() => {
      undoBtn!.click();
    });
    expect(deleteMutate).toHaveBeenCalledTimes(1);
    expect(deleteMutate.mock.calls[0][0]).toMatchObject({
      id: "new-resolution-id",
    });
  });
});

// ⭐ (F5 round 2) A card week is owed whatever the household answered: its row
// never reads "Missed" while its purchases are on the forecast, and a plain row
// click on an everyday hook row never answers it (the explicit button only).
describe("Forecast — everyday hook weeks are never 'missed' while owed (F5)", () => {
  const reserve = (date: string, extra: Record<string, unknown>) => ({
    hook: "weekly",
    recurringItemId: "ws",
    planKey: `ws|${date}`,
    occurrenceDate: date,
    label: "Weekly Spend",
    basis: "stored_amount",
    storedAmount: "300.00",
    paid: "0.00",
    carried: "0.00",
    carriedFrom: [],
    carriedTo: null,
    cards: [],
    ...extra,
  });
  const withHook = () => {
    forecastData = {
      ...FORECAST_BASE,
      events: [
        ...FORECAST_BASE.events,
        { itemId: "ws", date: "2026-05-16", label: "Weekly Spend", amount: -300 },
        { itemId: "ws", date: "2026-05-23", label: "Weekly Spend", amount: -300 },
        { itemId: "ws", date: "2026-05-30", label: "Weekly Spend", amount: -300 },
      ],
      resolutions: [
        ...FORECAST_BASE.resolutions,
        { id: "res-ws-16", recurringItemId: "ws", occurrenceDate: "2026-05-16", status: "missed", matchedTxnId: null },
        { id: "res-ws-23", recurringItemId: "ws", occurrenceDate: "2026-05-23", status: "missed", matchedTxnId: null },
      ],
    };
    cashSignalData = {
      hookReserves: [
        reserve("2026-05-16", { amount: "0.00", incurred: "80.00", allowanceLeft: "0.00", carriedTo: "2026-05-23" }),
        reserve("2026-05-23", { amount: "180.00", incurred: "100.00", carried: "80.00", allowanceLeft: "0.00" }),
        reserve("2026-05-30", { amount: "300.00", incurred: "50.00", allowanceLeft: "250.00" }),
      ],
      events: [
        { date: "2026-06-01", label: "Weekly Spend", amount: "-180.00", itemId: "ws", occurrenceKey: "ws|2026-05-23", originalDate: "2026-05-23", assumption: "overdue_assumed_unpaid" },
        { date: "2026-05-30", label: "Weekly Spend", amount: "-300.00", itemId: "ws", occurrenceKey: "ws|2026-05-30" },
      ],
      overdueAssumedPaid: [],
    };
  };

  it("a plain click on a pending Weekly Spend row marks nothing; the Mark missed button still answers it", () => {
    withHook();
    renderPage();
    fireEvent.click(screen.getByTestId("plan-row-ws-2026-05-30"));
    expect(upsertMutate).not.toHaveBeenCalled();
    // Another plan's row click is unchanged.
    fireEvent.click(screen.getByTestId("plan-row-rent-2026-05-30"));
    expect(upsertMutate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("mark-missed-ws-2026-05-30"));
    expect(upsertMutate).toHaveBeenCalledTimes(2);
    expect(upsertMutate.mock.calls[1][0]).toMatchObject({ data: { status: "missed", recurringItemId: "ws", occurrenceDate: "2026-05-30" } });
  });

  it("the Missed bucket keeps the answered card weeks (Undo stays) but reads them 'Carried to Jun 1' / 'Still owed', and counts only the truly missed", () => {
    withHook();
    renderPage();
    const carried = screen.getByTestId("missed-row-res-ws-16");
    expect(carried.textContent).toContain("Carried");
    expect(carried.textContent).not.toContain("Missed");
    expect(screen.getByTestId("missed-owed-res-ws-16").textContent).toBe("card purchases carried to Jun 1");
    const owed = screen.getByTestId("missed-row-res-ws-23");
    expect(owed.textContent).toContain("Still owed");
    // (C4) Dragged to Jun 1: it names its own week and the day the forecast takes it.
    expect(screen.getByTestId("missed-owed-res-ws-23").textContent).toBe("Weekly Spend of May 23, due Jun 1: card purchases $180.00 still owed");
    expect(screen.getByTestId("missed-undo-res-ws-16")).toBeTruthy();
    // Only Gym is missed: its −$40.00, never the card weeks' stored $300s.
    expect(screen.getByTestId("missed-bucket-total").textContent).toBe("−$40.00");
    expect(screen.getByTestId("missed-row-res-gym-missed").textContent).toContain("Missed");
  });
});

// The card namer reads app-wide queries this file does not mount; names pass through unchanged here.
vi.mock("@/hooks/use-card-names", () => ({
  useCardNames: () => ({ prefs: { names: {}, brands: {} }, debtName: (d: { name: string }) => d.name, savedName: (n: string) => n, inLabel: (l: string) => l }),
}));
