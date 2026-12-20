import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * (W3) Banking › Review. Synthetic fixtures only. Every figure on the page is
 * the server's string; these tests feed `GET /banking/review` JSON and read the
 * screen back, and pin the words that must stay apart: Balance check vs Review
 * inbox vs Not in the plan.
 */
const h = vi.hoisted(() => ({
  flowAsked: [] as Array<Record<string, unknown>>,
  review: undefined as Record<string, unknown> | undefined,
  pages: {} as Record<string, unknown>,
  calls: [] as Array<Record<string, unknown>>,
  items: undefined as unknown,
  error: false,
  /** (T4) The newest request failed but the last good answer is kept. */
  refreshError: false,
  proposals: undefined as unknown,
  proposalCalls: 0,
  /** (Q4) The query holds another account's/range's answer (keepPreviousData). */
  placeholder: false,
  /** (Q4) Holds `getBankingReview` (the Show more cursor request) until released. */
  hold: null as Promise<void> | null,
  /** (On its way) The held card payments the chip reads (null: none). */
  onWay: null as null | { total: string; count: number },
  /** The next Show more request fails once. */
  failNext: false,
  /** (Q5) The signed-in person is the household owner. */
  owner: true as boolean,
  /** (Q5 fix) The spine's bank confidence (the account-wide pending count, the bank's figure today). */
  spine: undefined as unknown,
  /** (T2) GET /banking/check-explain's answer, and how often it was asked (only while the dialog is open). */
  explain: undefined as unknown,
  explainCalls: 0,
  /** (Task 6) The answers written from a row, the server's answer to them, the undos asked, the toasts shown. */
  writes: [] as Array<Record<string, unknown>>,
  writeAnswer: null as Record<string, unknown> | null,
  undos: [] as Array<{ id: string; body: unknown }>,
  toasts: [] as Array<{ title: string; actions?: Array<{ label: string; onClick: () => void }> }>,
}));

function withFirstPages(r: Record<string, unknown>, pages: Record<string, unknown>) {
  const nip = { ...(r.notInPlan as Record<string, Record<string, unknown>>) };
  for (const name of Object.keys(nip)) {
    const first = pages[`${name}||`] as { rows: unknown[]; nextCursor: string | null } | undefined;
    if (first) nip[name] = { ...nip[name], rows: first.rows, truncated: !!first.nextCursor };
  }
  return { ...r, notInPlan: nip };
}

vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react")>()),
  useListPlaidItems: () => ({ data: h.items, isError: false, isLoading: false }),
  // (2026-11-12) The in-place row drawer reads the row's day; the categories list feeds its picker.
  useListTransactions: () => ({ data: [], isError: false, isLoading: false, refetch: vi.fn() }),
  useListCategories: () => ({ data: [], isError: false, isLoading: false }),
  useGetMe: () => ({ data: { isOwner: h.owner }, isError: false, isLoading: false }),
  useUpsertForecastResolution: () => ({
    isPending: false,
    mutateAsync: async (vars: Record<string, unknown>) => {
      h.writes.push(vars);
      return h.writeAnswer;
    },
  }),
}));
vi.mock("@/components/ui/action-toast", () => ({
  toastWithActions: (t: { title: string; actions?: Array<{ label: string; onClick: () => void }> }) => h.toasts.push(t),
}));
vi.mock("@workspace/api-client-react/features", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react/features")>()),
  getBankingReview: async (params: Record<string, unknown>) => {
    h.calls.push({ ...params, via: "fetch" });
    if (h.hold) await h.hold;
    if (h.failNext) {
      h.failNext = false;
      throw new Error("network");
    }
    const key = `${params.bucket}|${params.kind ?? ""}|${params.cursor ?? ""}`;
    return { ...h.review, page: h.pages[key] ?? { bucket: params.bucket, kind: params.kind ?? null, rows: [], nextCursor: null, limit: 25 } };
  },
  // (click-in 2) the rows behind In, Out and the planned chips; each answers with the figure it was asked for.
  useGetOnItsWay: () => ({ data: h.onWay ? { ...h.onWay, capped: false, limit: 100, rows: [] } : { total: "0.00", count: 0, capped: false, limit: 100, rows: [] } }),
  useSetNotFromChecking: () => ({ mutateAsync: vi.fn(), isPending: false }),
  getGetBankingFlowRowsQueryKey: (p: unknown) => ["/api/banking/flow-rows", p],
  getBankingFlowRows: async (p: { dir: string }) => {
    h.flowAsked.push(p);
    const row = (id: string, name: string, amount: string) => ({ id, key: id, date: "2026-10-05", name, description: name, accountName: "Cedar Checking", mask: "0001", categoryId: null, categoryName: "Cat", pending: false, amount });
    return p.dir === "in"
      ? { total: "2425.00", count: 2, capped: false, rows: [row("i1", "Employer", "2000.00"), row("i2", "Refund", "425.00")] }
      : { total: "2219.19", count: 2, capped: false, rows: [row("o1", "Landlord", "2000.00"), row("o2", "Cafe", "219.19")] };
  },
  getGetBankingPlannedRowsQueryKey: (p: unknown) => ["/api/banking/planned-rows", p],
  getBankingPlannedRows: async (p: { bucket: string }) => {
    h.flowAsked.push(p);
    const n = p.bucket === "late" ? 2 : 1;
    return { bucket: p.bucket, month: "2026-10", count: n, total: String(n), pieces: Array.from({ length: n }, (_, i) => ({ id: `${p.bucket}${i}`, label: `Item ${i + 1}`, dueDate: "2026-10-0" + (i + 2), planned: p.bucket === "late" && i === 1 ? null : "-25.00", state: p.bucket === "late" ? "on_curve" : "matched" })) };
  },
  undoForecastResolution: async (id: string, body: unknown) => {
    h.undos.push({ id, body });
    return { undone: id, restored: 0 };
  },
  getGetReviewProposalsQueryKey: () => ["/api/review/proposals"],
  getListAppliedReviewProposalsQueryKey: () => ["/api/review/proposals/applied"],
  useListAppliedReviewProposals: () => ({ data: { items: [] }, isError: false }),
  useApplyReviewProposal: () => ({ mutate: vi.fn(), isPending: false }),
  useGetReviewProposals: (opts?: { query?: { enabled?: boolean } }) => {
    if (opts?.query?.enabled === false) return { data: undefined, isError: false, refetch: vi.fn() };
    h.proposalCalls += 1;
    return { data: h.proposals, isError: false, refetch: vi.fn() };
  },
  useGetBankingCheckExplain: (opts?: { query?: { enabled?: boolean } }) => {
    if (opts?.query?.enabled === false) return { data: undefined, isError: false, isFetching: false, refetch: vi.fn() };
    h.explainCalls += 1;
    return { data: h.explain, isError: false, isFetching: false, refetch: vi.fn() };
  },
  useGetBankingReview: (params: Record<string, unknown>, opts?: { query?: { enabled?: boolean } }) => {
    if (opts?.query?.enabled === false) return { data: undefined, isError: false, isLoading: false, refetch: vi.fn() };
    h.calls.push(params);
    if (h.error) return { data: undefined, isError: true, isLoadingError: true, isLoading: false, refetch: vi.fn() };
    const key = params.bucket ? `${params.bucket}|${params.kind ?? ""}|${params.cursor ?? ""}` : "";
    const page = key ? (h.pages[key] ?? { bucket: params.bucket, kind: params.kind ?? null, rows: [], nextCursor: null, limit: 25 }) : null;
    // (P4) The summary carries each bucket's first page, as the server does.
    const seeded = h.review && !params.bucket ? withFirstPages(h.review, h.pages) : h.review;
    // (Q4) The server echoes the days it read; the page shows an answer only for the range it asked.
    const echoed = seeded && {
      ...seeded,
      period: { ...(seeded as { period: Record<string, unknown> }).period, ...(params.from ? { from: params.from } : {}), ...(params.to ? { to: params.to } : {}) },
      page,
    };
    return { data: echoed, isError: h.refreshError, isRefetchError: h.refreshError, dataUpdatedAt: h.refreshError ? Date.now() - 5 * 60_000 : 0, isLoading: false, isPlaceholderData: h.placeholder, refetch: vi.fn() };
  },
}));
// (2026-11-12) Needs you has its own read; these tests are about the rest of the page (NeedsYou.test.tsx covers it).
vi.mock("./banking/needsYouApi", async (orig) => ({
  ...(await orig<typeof import("./banking/needsYouApi")>()),
  useNeedsYou: () => ({ data: { throughDate: "2026-10-14", count: 0, items: [], autoDone: { matched: 0, categorized: 0, since: "2026-10-07" } }, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/hooks/useSpine", () => ({ useSpine: () => ({ data: h.spine, state: h.spine ? "loaded" : "cold", refetch: () => {} }) }));
vi.mock("@/components/sync-button", () => ({ SyncButton: () => <button data-testid="own-sync">Sync</button> }));

import BankingReviewPage from "./command-center";
import { useReconcileLate } from "./forecast/ForecastScreen";
import { ownerExplain } from "./__test-helpers__/checkExplainFixture";

const TODAY = new Date("2026-10-14T17:00:00Z"); // Wed 12:00 Central

const totals = (count: number, net: string, o: Record<string, unknown> = {}) => ({
  count,
  moneyIn: "0.00",
  moneyOut: net.replace("-", ""),
  net,
  pendingNet: "0.00",
  rows: [],
  truncated: false,
  differenceTotal: null,
  varianceIn: null,
  varianceOut: null,
  byKind: null,
  byReason: null,
  ...o,
});
// A negative net is money out, a positive one money in (the server's own in / out split).
const kt = (count: number, net: string) => ({
  count,
  moneyIn: Number(net) > 0 ? net : "0.00",
  moneyOut: Number(net) < 0 ? net.replace("-", "") : "0.00",
  net,
  pendingNet: "0.00",
});
const flags = (o: Record<string, boolean> = {}) => ({
  transfer: false,
  cardPayment: false,
  ...o,
});
const rowOf = (id: string, o: Record<string, unknown> = {}) => ({
  id,
  date: "2026-10-09",
  displayName: `Shop ${id}`,
  description: `SHOP ${id}`,
  amount: "-25.00",
  pending: false,
  manual: false,
  category: null,
  flags: flags(),
  kind: "spending",
  direction: "out",
  classificationIssue: null,
  reason: "no_plan",
  evidence: null,
  plan: null,
  ...o,
});

const check = (o: Record<string, unknown>) => ({
  status: "not_checked", reason: "never", stale: false, staleReason: null, checkedAt: null,
  bank: null, h2: null, difference: null, direction: null, lastDrift: null, ...o,
});

const review = (o: Record<string, unknown> = {}) => ({
  account: { id: "acct-chk", institution: "Chase", name: "Total Checking", mask: "4321", isForecastAccount: true, lastSyncedAt: "2026-10-14T16:00:00.000Z" },
  period: { from: "2026-10-01", to: "2026-10-14", today: "2026-10-14", timezone: "America/Chicago" },
  balance: { today: "3205.81", asOf: "2026-10-14T13:00:00.000Z", reading: "3170.00", start: "3000.00", end: "3205.81", unavailableReason: null },
  freshness: { source: "plaid", fetchedAt: "2026-10-14T16:00:00.000Z", lastContactAt: "2026-10-14T16:00:00.000Z", lastFailureAt: null, stale: false, staleReason: null },
  cashFlow: { moneyIn: "2425.00", moneyOut: "2219.19", net: "205.81", count: 23, pendingNet: "-6.50", pendingCount: 1, supersededExcluded: 1, otherExcluded: 0 },
  planComparison: { available: true, reason: null, comparedFrom: "2026-08-16", plansFrom: "2026-09-01", through: "2026-10-14" },
  planned: [
    { key: "a|2026-10-01", itemId: "a", label: "Gym Membership", scheduledDate: "2026-10-01", occurrenceDate: "2026-10-01", planned: "-40.00", fate: "matched", txnId: "t1", txnDate: "2026-10-08", txnAmount: "-40.00", txnOnThisAccount: true, difference: "0.00", dayDelta: 7, remainder: null, onCurve: false, hook: null, direction: "out", outcome: "paid" },
    { key: "b|2026-10-12", itemId: "b", label: "Water", scheduledDate: "2026-10-12", occurrenceDate: "2026-10-12", planned: "-60.00", fate: "missed", txnId: null, txnDate: null, txnAmount: null, txnOnThisAccount: false, difference: null, dayDelta: null, remainder: null, onCurve: true, hook: null, direction: "out", outcome: "missed" },
  ],
  notInPlan: {
    amountDifference: totals(4, "-643.40"),
    timingDifference: totals(1, "-40.00"),
    confirmedUnplanned: totals(3, "-132.50"),
    uncertain: totals(2, "-145.00", { byReason: { needs_review: kt(1, "-70.00"), suggested_match: kt(1, "-75.00"), not_compared: kt(0, "0.00") } }),
    unmatched: totals(9, "-737.80", {
      byKind: {
        spending: kt(3, "-112.80"), card_payment: kt(1, "-250.00"), debt_payment: kt(1, "-300.00"), transfer: kt(1, "-500.00"),
        income: kt(1, "300.00"), refund: kt(1, "25.00"), other: kt(1, "100.00"),
      },
    }),
  },
  asPlanned: { count: 3, net: "1904.51", pendingNet: "0.00", withoutPlanDetail: 0 },
  reconciliation: { rowsPlaced: 22, rowsUnexplained: 0, unexplained: "0.00" },
  reviewInbox: { unresolvedInRange: 15, unresolvedScope: "this account · this period", unresolvedFrom: "2026-10-01", unresolvedTo: "2026-10-14", badgeCount: 16, badgeScope: "this calendar month, forecast account" },
  balanceTie: { status: "not_checked", checkedAt: null, unexplained: null },
  balanceCheck: check({}),
  household: { scope: "all accounts · this week", weekStart: "2026-10-11", weekEnd: "2026-10-17", spentWeek: "124.00", weekPlan: null, remainingWeek: null, knownWeek: "100.00", unresolvedWeek: "24.00", provisional: false, remainingWeekKnown: null },
  ...o,
});

const item = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  itemId: "pi-1",
  institutionName: "Chase",
  institutionSlug: "chase",
  lastSyncedAt: "2026-10-14T16:00:00Z",
  lastSyncError: null,
  lastSyncErrorCode: null,
  freshness: { state: "ok", stale: false, staleReason: null, fetchedAt: "2026-10-14T16:00:00Z", lastContactAt: "2026-10-14T16:00:00Z", lastFailureAt: null },
  accounts: [
    { id: "acct-chk", accountId: "ext-chk", name: "Total Checking", mask: "4321", type: "depository", subtype: "checking" },
    { id: "acct-sav", accountId: "ext-sav", name: "Savings", mask: "8802", type: "depository", subtype: "savings" },
  ],
  ...over,
});

function mount(path = "/banking") {
  window.history.replaceState(null, "", path);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BankingReviewPage />
    </QueryClientProvider>,
  );
}
const text = (id: string) => screen.getByTestId(id).textContent ?? "";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
  h.review = review();
  h.pages = {};
  h.calls = [];
  h.items = [item()];
  h.error = false;
  h.refreshError = false;
  h.placeholder = false;
  h.hold = null;
  h.onWay = null;
  h.proposals = undefined;
  h.proposalCalls = 0;
  h.owner = true;
  h.explain = undefined;
  h.explainCalls = 0;
  h.writes = [];
  h.writeAnswer = null;
  h.undos = [];
  h.toasts = [];
  h.spine = { bankConfidence: { fetchedAt: "2026-10-14T16:00:00.000Z", bankBalance: "3205.81", bankAsOf: "2026-10-14T13:00:00.000Z", h2Balance: "3205.81", pendingCount: 1, check: {} } };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("Banking review — header and summary", () => {

  it("asks the server for this month to today on the default account", () => {
    mount();
    expect(h.calls[0]).toMatchObject({ from: "2026-10-01", to: "2026-10-14" });
    expect(h.calls[0]).not.toHaveProperty("account");
  });

  it("no balance for an account without a snapshot reads a dash, never $0.00", () => {
    h.review = review({ balance: { today: null, asOf: null, start: null, end: null, unavailableReason: "not_snapshot_account" } });
    mount();
    expect(text("br-balance")).toBe("—");
  });

  it("the household spine figures, insight strip and allowance table are gone", () => {
    mount();
    for (const id of ["cc-spine-stats", "cc-allowances", "cc-biggest-charges", "chase-insight-strip"]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  });
});

describe("Banking review — planned, household, unexplained", () => {

  it("unexplained = 0 shows no notice", () => {
    mount();
    expect(screen.queryByTestId("br-unplaced")).toBeNull();
  });

});

describe("Banking review — URL state", () => {

  it("a future or reversed range falls back to this month rather than asking the server for it", () => {
    mount("/banking?from=2026-12-01&to=2026-12-31");
    expect(h.calls[0]).toMatchObject({ from: "2026-10-01", to: "2026-10-14" });
  });
});

describe("Banking review — states", () => {
  it("a failed load says so and offers a retry", () => {
    h.error = true;
    mount();
    expect(screen.getByTestId("br-error").textContent).toContain("Couldn't load these numbers");
  });

  it("(Stage 1) no page carries its own Sync: the one Sync is in the shell's thin row", () => {
    h.review = review({ account: { id: "acct-cu", institution: "Fox Valley CU", name: "Checking", mask: "1111", isForecastAccount: false, lastSyncedAt: null } });
    mount("/banking?account=acct-cu");
    expect(screen.queryByTestId("own-sync")).toBeNull();
  });
});

describe("(F4) Direction-aware words and the variance first", () => {
  const diff = () => {
    h.review = review({
      notInPlan: {
        ...review().notInPlan,
        amountDifference: totals(2, "2239.40", { varianceIn: "-108.60", varianceOut: "-12.00", moneyIn: "2391.40", moneyOut: "152.00" }),
      },
    });
    h.pages["amountDifference||"] = {
      bucket: "amountDifference", kind: null, limit: 25, nextCursor: null,
      rows: [
        rowOf("pay", {
          date: "2026-10-09", displayName: "Mapleworks Inc", amount: "2391.40", kind: "income", direction: "in",
          category: { id: "d", name: "Dining & Coffee" }, classificationIssue: "inflow_into_expense", reason: "amount",
          plan: { key: "p", label: "Pat's paycheck", scheduledDate: "2026-10-09", planned: "2500.00", difference: "-108.60", dayDelta: 0, eventKind: "income", direction: "in", expected: "2500.00", actual: "2391.40", variance: "-108.60", varianceKind: "less_than_expected" },
        }),
        rowOf("elec", {
          date: "2026-10-06", displayName: "City Electric", amount: "-152.00", reason: "amount",
          plan: { key: "e", label: "Electric", scheduledDate: "2026-10-06", planned: "-140.00", difference: "12.00", dayDelta: 0, eventKind: "bill", direction: "out", expected: "140.00", actual: "152.00", variance: "-12.00", varianceKind: "over_planned" },
        }),
        rowOf("under", {
          date: "2026-10-07", displayName: "Gas Co", amount: "-90.00", reason: "amount",
          plan: { key: "u", label: "Gas", scheduledDate: "2026-10-07", planned: "-100.00", difference: "-10.00", dayDelta: 0, eventKind: "bill", direction: "out", expected: "100.00", actual: "90.00", variance: "10.00", varianceKind: "under_planned" },
        }),
        rowOf("more", {
          date: "2026-10-08", displayName: "Bonus", amount: "130.00", kind: "income", direction: "in", reason: "amount",
          plan: { key: "m", label: "Bonus", scheduledDate: "2026-10-08", planned: "100.00", difference: "30.00", dayDelta: 0, eventKind: "income", direction: "in", expected: "100.00", actual: "130.00", variance: "30.00", varianceKind: "more_than_expected" },
        }),
      ],
    };
    mount("/banking?bucket=amountDifference");
  };

  it("a bucket with nothing comparing, or an exact one, shows no variance line", () => {
    h.review = review({ notInPlan: { ...review().notInPlan, timingDifference: totals(1, "-40.00", { varianceOut: "0.00" }) } });
    mount();
    expect(screen.queryByTestId("br-sides-timingDifference")).toBeNull();
    expect(screen.queryByTestId("br-sides-unmatched")).toBeNull();
  });

  it("the banner for rows the review could not place never says 'unexplained'", () => {
    h.review = review({ reconciliation: { rowsPlaced: 21, rowsUnexplained: 1, unexplained: "18.40" } });
    mount();
    expect(screen.getByTestId("banking-review").textContent).not.toMatch(/unexplained/i);
  });
});

describe("(F4) Proposed fixes", () => {
  const proposals = () => ({
    window: { from: "2026-06-17", to: "2026-10-14", days: 120 }, count: 2, truncated: false,
    items: [
      {
        key: "k1", proposalHash: "h1", kind: "loan_payment", rowCount: 6, truncated: false, total: "3451.20",
        rows: [1, 2, 3, 4, 5, 6].map((i) => ({
          id: `lp${i}`, date: `2026-0${i + 3 > 9 ? 9 : i + 3}-13`, displayName: "Larkspur Lending", description: "LARKSPUR", amount: "-592.60", pending: false,
          source: "plaid:chase", account: { id: "a", institution: "Chase", name: "Total Checking", mask: "4321", externalId: "ext-chk" }, category: null, occurrence: null,
        })),
        evidence: [{ field: "pfc_primary", value: "LOAN_PAYMENTS" }, { field: "pfc_detailed", value: "LOAN_PAYMENTS_OTHER_PAYMENT" }, { field: "name_match", value: "LARKSPUR LENDING ~ HELOC" }, { field: "amount_match", value: "592.60 ~ 575.00" }],
        action: { code: "file_as_bill_payment", target: { kind: "bill", id: "b1", label: "HELOC", categoryId: null, categoryName: null } },
        applyWith: ["review_mark_matched", "categories_change"],
      },
      {
        key: "k2", proposalHash: "h2", kind: "income_category", rowCount: 1, truncated: false, total: "2391.40",
        rows: [{ id: "pp", date: "2026-10-09", displayName: "Mapleworks Inc", description: "MAPLEWORKS", amount: "2391.40", pending: false, source: "plaid:chase", account: { id: "a", institution: "Chase", name: "Total Checking", mask: "4321", externalId: "ext-chk" }, category: { id: "d", name: "Dining" }, occurrence: null }],
        evidence: [{ field: "pfc_primary", value: "INCOME" }],
        action: { code: "file_under_income_category", target: { kind: "category", id: "c", label: "Paycheck", categoryId: "c", categoryName: "Paycheck" } },
        applyWith: ["categories_change"],
      },
    ],
  });

  it("is asked on load; with fixes each is one FIX row (what, amount, Preview, Apply), and nothing opens by itself", () => {
    h.proposals = proposals();
    mount();
    expect(h.proposalCalls).toBeGreaterThan(0);
    expect(screen.getAllByTestId("br-fix")).toHaveLength(2);
    expect(screen.getAllByTestId("br-fix-total").map((e) => e.textContent)).toEqual(["$3,451.20", "$2,391.40"]);
    expect(screen.getAllByTestId("br-fix-preview")).toHaveLength(2);
    expect(screen.getAllByTestId("br-fix-apply")).toHaveLength(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("while the count is on its way nothing is drawn and nothing moves", () => {
    h.proposals = undefined as never;
    mount();
    expect(screen.queryByTestId("br-fixes")).toBeNull();
    expect(screen.queryByTestId("br-fixes-count")).toBeNull();
  });

  it("with nothing proposed it shows nothing at all (no empty line)", () => {
    h.proposals = { window: { from: "a", to: "b", days: 120 }, count: 0, truncated: false, items: [] };
    mount();
    expect(screen.queryByTestId("br-fixes")).toBeNull();
    expect(screen.queryByTestId("br-fix")).toBeNull();
  });

  it("a member sees no fixes, and nothing is asked of the server (it answers a member 403)", () => {
    h.owner = false;
    h.proposals = proposals();
    mount("/banking");
    expect(screen.queryByTestId("br-fixes")).toBeNull();
    expect(screen.queryByTestId("br-fix")).toBeNull();
    expect(h.proposalCalls).toBe(0);
  });

});

describe("(Q4) Banking: no other account's review under this account's name", () => {
  it("the review on screen is still another range's: a skeleton, not its balance and buckets", () => {
    h.placeholder = true;
    mount("/banking?account=acct-sav&from=2026-09-01&to=2026-09-30");
    expect(screen.getByTestId("br-loading")).toBeTruthy();
    expect(screen.queryByTestId("br-summary")).toBeNull();
    expect(screen.queryByTestId("br-balance")).toBeNull();
    expect(screen.queryByTestId("br-notinplan")).toBeNull();
  });

});

describe("(Stage 3) Reconcile: Bank and H2, Planned this month", () => {
  it("the Period select writes the range to the address (This month, Last month, This week)", () => {
    mount();
    const sel = screen.getByTestId("br-period") as HTMLSelectElement;
    expect(Array.from(sel.options).map((o) => o.textContent)).toEqual(expect.arrayContaining(["This week", "This month", "Last month"]));
    fireEvent.change(sel, { target: { value: "last" } });
    expect(window.location.search).toMatch(/from=\d{4}-\d\d-01/);
    expect(window.location.search).toMatch(/to=/);
  });

  it("the Bank figure, the H2 figure and the tie chip each open the 'why' detail in place", () => {
    h.review = review({ balanceCheck: check({ status: "matches", checkedAt: "2026-10-14T15:00:00.000Z" }) });
    for (const id of ["br-why-bank", "br-why-h2", "br-why-chip"]) {
      cleanup();
      mount();
      expect(screen.getByTestId(id)).toBeTruthy();
    }
  });

  it("no tag words (Weekly / Monthly / Unplanned / Reimbursable) are drawn on Reconcile", () => {
    mount();
    expect(document.body.textContent).not.toMatch(/Weekly|Monthly|Reimbursable|In Review/);
  });

  it("Bank and H2 are two figures with = between them when they are equal; In and Out are the range's", () => {
    h.review = review({
      balance: { today: "3170.00", asOf: "2026-10-14T13:00:00.000Z", reading: "3170.00", start: "3000.00", end: "3170.00", unavailableReason: null },
      balanceCheck: check({ status: "matches", checkedAt: "2026-10-14T15:00:00.000Z" }),
    });
    mount();
    expect(text("br-balance")).toBe("$3,170.00");
    expect(text("br-bank")).toBe("$3,170.00");
    expect(text("br-equal")).toBe("=");
    expect(text("br-tie")).toBe("Matches");
    expect(text("br-in-cell")).toContain("$2,425");
    expect(text("br-out-cell")).toContain("$2,219");
  });

  it("(on its way) one chip under the balance, 'On its way −$X'; the bank and H2 figures do not move; none when nothing is held", () => {
    h.review = review({
      balance: { today: "3170.00", asOf: "2026-10-14T13:00:00.000Z", reading: "3170.00", start: "3000.00", end: "3170.00", unavailableReason: null },
      balanceCheck: check({ status: "matches", checkedAt: "2026-10-14T15:00:00.000Z" }),
    });
    mount();
    expect(screen.queryByTestId("br-on-its-way")).toBeNull();
    cleanup();
    h.onWay = { total: "-770.50", count: 2 };
    mount();
    expect(text("br-on-its-way")).toMatch(/^On its way −\$771\b/);
    expect(screen.getByTestId("br-chips").contains(screen.getByTestId("br-on-its-way"))).toBe(true);
    // Reconcile still compares the bank to H2 as the bank reads it.
    expect(text("br-bank")).toBe("$3,170.00");
    expect(text("br-balance")).toBe("$3,170.00");
    expect(text("br-tie")).toBe("Matches");
  });

  it("(on its way) the hold is against the main checking account only: another account shows no chip", () => {
    h.onWay = { total: "-770.50", count: 2 };
    h.review = review({ account: { id: "acct-cu", institution: "Fox Valley CU", name: "Checking", mask: "1111", isForecastAccount: false, lastSyncedAt: null } });
    mount();
    expect(screen.queryByTestId("br-on-its-way")).toBeNull();
  });

  it("Stage 7: the Forecast card's Late number is the number this page shows (one hook, one field, one fixture)", () => {
    h.review = review({
      plannedMonth: {
        month: "2026-10", total: 7, done: 3, skipped: 1, notIn: 1, late: 2, upcoming: 2,
        lateItems: [{ key: "k1|2026-10-02", itemId: "k1", occurrenceDate: "2026-10-02", label: "Garden Club Dues", dueDate: "2026-10-02", planned: "-25.00" }],
      },
    });
    function Probe() {
      const n = useReconcileLate();
      return <span data-testid="probe-forecast-late">{String(n)}</span>;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    window.history.replaceState(null, "", "/banking");
    render(
      <QueryClientProvider client={qc}>
        <BankingReviewPage />
        <Probe />
      </QueryClientProvider>,
    );
    expect(text("br-late")).toBe("Late 2");
    expect(text("probe-forecast-late")).toBe("2");
  });

  it("off by a difference: the sign is not-equal and the chip says the difference of the two figures on screen", () => {
    h.review = review({ balanceCheck: check({ status: "off_by", checkedAt: "2026-10-14T15:00:00.000Z", difference: "432.00" }) });
    mount();
    expect(text("br-equal")).toBe("≠");
    // $3,205.81 − $3,170.00: the pair shown, not the stored check's $432.00 (that is a dated history line).
    expect(text("br-tie")).toBe("Off $35.81");
    expect(text("br-check-history")).toContain("off $432.00");
  });

  it("two equal figures never say Off, even when the stored check is off_by (it is history only)", () => {
    h.review = review({
      balance: { today: "3170.00", asOf: "2026-10-14T13:00:00.000Z", reading: "3170.00", start: "3000.00", end: "3170.00", unavailableReason: null },
      balanceCheck: check({ status: "off_by", checkedAt: "2026-10-13T15:00:00.000Z", difference: "20.00", stale: true, staleReason: "anchor_changed" }),
    });
    mount();
    expect(text("br-equal")).toBe("=");
    expect(text("br-tie")).toBe("Matches");
    expect(text("br-check-history")).toContain("off $20.00");
  });

  it("Planned this month: done of total, and the server's skipped / not in / late counts", () => {
    h.review = review({
      plannedMonth: {
        month: "2026-10", total: 7, done: 3, skipped: 1, notIn: 1, late: 2, upcoming: 2,
        lateItems: [
          { key: "k1|2026-10-02", itemId: "k1", occurrenceDate: "2026-10-02", label: "Garden Club Dues", dueDate: "2026-10-02", planned: "-25.00" },
          { key: "k2|2026-10-05", itemId: "k2", occurrenceDate: "2026-10-05", label: "Library Fund", dueDate: "2026-10-05", planned: null },
        ],
      },
    });
    mount();
    expect(text("br-planned-done")).toContain("3");
    expect(text("br-planned-done")).toContain("7");
    expect(text("br-skipped")).toContain("1");
    expect(text("br-notin")).toContain("1");
    expect(text("br-late")).toContain("2");
    expect(screen.getAllByTestId("br-late-row")).toHaveLength(2);
    expect(text("br-late-table")).toContain("Garden Club Dues");
  });

  it("no planned month (another account / no comparison): the card says nothing is planned, never zeros", () => {
    h.review = review({ plannedMonth: null });
    mount();
    expect(screen.getByTestId("br-planned-none")).toBeTruthy();
    expect(screen.queryByTestId("br-planned-done")).toBeNull();
  });

  it("the old planned items stay one click away, and are not loaded until opened", () => {
    mount();
    const d = screen.getByTestId("br-planned-items") as HTMLDetailsElement;
    expect(d.open).toBe(false);
  });
});


describe("Banking: click into In, Out and the planned chips (click-in 2)", () => {
  const popup = () => screen.getByTestId("details-popup");
  const cents = (t: string | null) => Math.round(Number((t ?? "").replace(/[$,]/g, "")) * 100);
  it("In and Out open the deposits and payments; the footer is the figure on the cell; Escape closes and focus returns", async () => {
    h.flowAsked.length = 0;
    mount();
    for (const [dir, shown, total] of [["in", "$2,425", "2425.00"], ["out", "$2,219", "2219.19"]] as const) {
      const open = screen.getByTestId(`br-${dir}-button`);
      expect(open.textContent).toContain(shown);
      open.focus();
      fireEvent.click(open);
      await screen.findByTestId("details-table");
      expect(h.flowAsked.at(-1)).toMatchObject({ dir });
      expect(screen.getByTestId("details-figure").textContent).toBe(shown);
      expect(screen.getByTestId("details-total").textContent).toBe(`2 rows · $${Number(total).toLocaleString("en-US", { minimumFractionDigits: 2 })}`);
      const sum = within(popup()).getAllByTestId(/^details-amount-/).reduce((t, c) => t + cents(c.textContent), 0);
      expect(sum).toBe(cents(total));
      fireEvent.keyDown(popup(), { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
      expect(document.activeElement).toBe(open);
    }
  });

  it("the done number and each chip open the planned items behind their count", async () => {
    h.review = review({
      plannedMonth: { month: "2026-10", total: 7, done: 1, skipped: 1, notIn: 1, late: 2, upcoming: 2, lateItems: [] },
    });
    h.flowAsked.length = 0;
    mount();
    for (const [id, count, bucket] of [["br-done-button", 1, "done"], ["br-skipped", 1, "skipped"], ["br-notin", 1, "notIn"], ["br-late", 2, "late"]] as const) {
      const el = screen.getByTestId(id);
      fireEvent.click(el.closest("button") ?? el);
      await screen.findByTestId("details-pieces");
      expect(h.flowAsked.at(-1)).toMatchObject({ bucket });
      expect(screen.getByTestId("details-figure").textContent).toBe(String(count));
      // No doubled word in the title ("Not in in November"), and the count is not said twice in the header ("2 items" beside "2 items").
      const title = screen.getByTestId("details-title").textContent ?? "";
      expect(title).not.toMatch(/\b(\w+) \1\b/i);
      expect(title).toMatch(/ · /);
      expect(screen.getByTestId("details-count").textContent).not.toMatch(/\d/);
      expect(within(popup()).getAllByTestId(/^details-piece-amount-/)).toHaveLength(count);
      // A count is a count: the footer says "N items", no dollar sum the page never shows; an item with no amount shows a dash.
      expect(screen.getByTestId("details-total").textContent).toBe(`${count} ${count === 1 ? "item" : "items"}`);
      if (bucket === "late") expect(screen.getByTestId("details-piece-amount-late1").textContent).toBe("—");
      fireEvent.keyDown(popup(), { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("details-popup")).toBeNull());
    }
  });
});
