import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, cleanup, within } from "@testing-library/react";
import React from "react";

/**
 * ⭐ EVERY OLD ROUTE STILL WORKS, AND LANDS WHERE IT SHOULD.
 *
 * R0 reshuffles the NAV ONLY and must not remove, rename, or re-target a single
 * route. This mounts the REAL `App.tsx` — its real `<Switch>`, every real
 * `<Route>` and `<Redirect>` — inside the REAL `AppLayout`, and checks each old
 * route against a table typed out by hand below:
 *
 *   - where you end up (the route itself, or its redirect target),
 *   - which page renders there (never the NotFound catch-all), and
 *   - which global item is lit, which section tab is lit, and the breadcrumb.
 *
 * Nothing in the table is read from `App.tsx` or `layout.tsx`. Only leaves are
 * mocked: Clerk (always signed in), the network client, and each lazy page,
 * which becomes a stub naming itself — so a route pointed at the wrong page, a
 * redirect re-targeted, or a route moved into a different area all fail here.
 * The last block makes App.tsx's own route list answer to the table, so a new
 * route can't ship without a row.
 */

vi.mock("@clerk/react", () => ({
  ClerkProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Show: ({ when, children }: { when: string; children: React.ReactNode }) =>
    when === "signed-in" ? <>{children}</> : null,
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
  useClerk: () => ({ addListener: () => () => {}, openUserProfile: () => {}, signOut: () => {} }),
}));
vi.mock("@/components/shell-sync", () => ({ default: () => null }));
vi.mock("@clerk/react/internal", () => ({
  publishableKeyFromHost: () => "pk_test_routes",
}));
vi.mock("@clerk/themes", () => ({ shadcn: {} }));

vi.mock("@workspace/api-client-react", () => ({
  useListCategorizationReview: () => ({ data: undefined, isLoading: true }),
  useGetCategorizationReviewCount: () => ({ data: undefined, isLoading: true }),
  getListCategorizationReviewQueryKey: () => ["/api/categorization/review"],
  getSpine: vi.fn(() => new Promise(() => {})),
  getMe: vi.fn(() => new Promise(() => {})),
  getGetMeQueryKey: () => ["/api/me"],
  getGetSpineQueryKey: () => ["/api/spine"],
  getGetSettingsQueryKey: () => ["/api/settings"],
  getListPlaidItemsQueryKey: () => ["/api/plaid/items"],
  getDashboard: vi.fn(),
  getGetDashboardQueryKey: () => ["/api/dashboard"],
  getForecast: vi.fn(),
  getGetForecastQueryKey: () => ["/api/forecast"],
  getForecastCashSignal: vi.fn(),
  getGetForecastCashSignalQueryKey: () => ["/api/forecast/cash-signal"],
  getAmexWeeklyPayoff: vi.fn(),
  getGetAmexWeeklyPayoffQueryKey: () => ["/api/amex/weekly-payoff"],
  getBillsSummary: vi.fn(),
  getGetBillsSummaryQueryKey: () => ["/api/bills/summary"],
  listDebts: vi.fn(),
  getListDebtsQueryKey: () => ["/api/debts"],
  listTransactions: vi.fn(),
  getListTransactionsQueryKey: () => ["/api/transactions"],
  getBudgetMonth: vi.fn(),
  getGetBudgetMonthQueryKey: () => ["/api/budget/month"],
  listCategories: vi.fn(),
  getListCategoriesQueryKey: () => ["/api/budget/categories"],
}));
vi.mock("@/hooks/useReviewInboxCount", () => ({ useReviewInboxCount: () => null, useReviewInboxSplit: () => { const v = (null) as number | null; return v == null ? null : { card: v, other: v }; }}));

// Each lazy page is a stub that names itself (and, for the shared Forecast
// page, the mode it was asked to render in).
vi.mock("./lib/routePrefetch", () => {
  const page = (id: string) => () =>
    Promise.resolve({
      default: ({ mode }: { mode?: string }) => (
        <div data-testid={`page-${id}${mode ? `:${mode}` : ""}`} />
      ),
    });
  return {
    importCommandCenter: page("command-center"),
    importForecast: page("forecast"),
    importAvalanche: page("avalanche"),
    importAmex: page("amex"),
    importGetItBack: page("get-it-back"),
    importWatch: page("watch"),
    importReviewCategories: page("review-categories"),
    importTransactions: page("transactions"),
    importRegister: page("transactions"),
    importBills: page("bills"),
    importBudget: page("budget"),
    importAllowances: page("allowances"),
    importSpendingPeriod: page("spending-period"),
    importMappingRules: page("mapping-rules"),
    importSettings: page("settings"),
    prefetchRoute: () => {},
    whenRouteChunkLoaded: () => null,
  };
});
// (C11) The landing IS the dashboard page, statically imported by App.tsx.
vi.mock("./pages/next/Dashboard", () => ({
  default: () => <div data-testid="page-next-dashboard" />,
}));
vi.mock("./pages/auth", () => ({
  SignInPage: () => <div data-testid="page-sign-in" />,
  SignUpPage: () => <div data-testid="page-sign-up" />,
}));
vi.mock("./pages/plaid-oauth", () => ({
  default: () => <div data-testid="page-plaid-oauth" />,
}));
vi.mock("./pages/not-found", () => ({
  default: () => <div data-testid="page-not-found" />,
}));
vi.mock("@/components/ui/toaster", () => ({ Toaster: () => null }));
vi.mock("@/components/plaid-reconnect-listener", () => ({
  PlaidReconnectListener: () => null,
}));
vi.mock("@/components/version-update-prompt", () => ({
  VersionUpdatePrompt: () => null,
}));
vi.mock("@/lib/spineRecovery", () => ({
  askForSpineAgainIfFailed: () => () => {},
  askForUnauthorizedAgain: () => () => {},
  noteClerkSettled: () => {},
  clerkHasSettled: () => true,
  isUnauthorized: () => false,
}));
vi.mock("@/lib/mutationInvalidation", () => ({ onWriteSuccess: () => {} }));

import App from "./App";

// (Stage 1) The bar is the SAME six buttons on every route, typed out here, not
// read from layout.tsx. Exactly one is lit (the route's section) and the thin
// row under it lights the route's own tab.
const GLOBAL_BAR = [
  ["Overview", "/home"],
  ["Banking", "/banking"],
  ["Cards", "/amex"],
  ["Budget", "/budget"],
  ["Debt", "/debt"],
  ["Forecast", "/forecast"],
];

// The tabs each lit button shows. Under `···` (More, no button lit) the row names the open page only.
const SECTION_TABS: Record<string, string[]> = {
  Overview: ["/home", "/watch"],
  Banking: ["/banking", "/transactions"],
  Cards: ["/amex", "/amex/back"],
  Budget: ["/budget"],
  Debt: ["/debt"],
  Forecast: ["/forecast", "/bills"],
  none: [],
};

type Row = {
  /** The route as it existed before. */
  from: string;
  /** Where you end up: the route itself, or its redirect target. */
  lands: string;
  /** The page that renders there. */
  page: string;
  /** The lit button ("More": none lit, Rules/Settings row; "none": no section; "no header": auth). */
  lit: string;
  /** The lit tab's href, or null. */
  tab: string | null;
};

const OLD_ROUTES: Row[] = [
  { from: "/", lands: "/home", page: "next-dashboard", lit: "Overview", tab: "/home" },
  { from: "/home", lands: "/home", page: "next-dashboard", lit: "Overview", tab: "/home" },
  { from: "/sign-in", lands: "/sign-in", page: "sign-in", lit: "no header", tab: null },
  { from: "/sign-up", lands: "/sign-up", page: "sign-up", lit: "no header", tab: null },
  { from: "/banking", lands: "/banking", page: "command-center", lit: "Banking", tab: "/banking" },
  { from: "/dashboard", lands: "/home", page: "next-dashboard", lit: "Overview", tab: "/home" },
  // Every old page lands on the page that now holds what it showed (Stage 12 turned the last redirects on).
  // Stage 5: /spending, /spending/week, /spending/month and /allowances are folded into Budget and land on /budget.
  { from: "/forecast/overview", lands: "/forecast", page: "forecast:overall", lit: "Forecast", tab: "/forecast" },
  { from: "/forecast", lands: "/forecast", page: "forecast:overall", lit: "Forecast", tab: "/forecast" },
  { from: "/bills", lands: "/bills", page: "bills", lit: "Forecast", tab: "/bills" },
  { from: "/bills/all", lands: "/bills", page: "bills", lit: "Forecast", tab: "/bills" },
  { from: "/recurring", lands: "/bills", page: "bills", lit: "Forecast", tab: "/bills" },
  { from: "/spending/week", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/spending/month", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/spending", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/reports/spending", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/budget", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/allowances", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/wishlist", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/reports", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/review", lands: "/banking", page: "command-center", lit: "Banking", tab: "/banking" },
  { from: "/review/categories", lands: "/banking", page: "command-center", lit: "Banking", tab: "/banking" },
  { from: "/transactions", lands: "/transactions", page: "transactions", lit: "Banking", tab: "/transactions" },
  { from: "/amex", lands: "/amex", page: "amex", lit: "Cards", tab: "/amex" },
  { from: "/amex/back", lands: "/amex/back", page: "get-it-back", lit: "Cards", tab: "/amex/back" },
  { from: "/amex?card=ext-card-a", lands: "/amex", page: "amex", lit: "Cards", tab: "/amex" },
  { from: "/watch", lands: "/watch", page: "watch", lit: "Overview", tab: "/watch" },
  // The new route, and the one old route that already has its new home: the payoff plan IS /debt until Stage 6.
  { from: "/debt", lands: "/debt", page: "avalanche", lit: "Debt", tab: "/debt" },
  { from: "/avalanche", lands: "/debt", page: "avalanche", lit: "Debt", tab: "/debt" },
  { from: "/debts", lands: "/debt", page: "avalanche", lit: "Debt", tab: "/debt" },
  { from: "/reports/debt", lands: "/debt", page: "avalanche", lit: "Debt", tab: "/debt" },
  { from: "/reports/cashflow", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/reports/budget", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/reports/behavior", lands: "/budget", page: "budget", lit: "Budget", tab: "/budget" },
  { from: "/mapping-rules", lands: "/mapping-rules", page: "mapping-rules", lit: "More", tab: "/mapping-rules" },
  { from: "/settings", lands: "/settings", page: "settings", lit: "More", tab: "/settings" },
  // Sunset pages (Stage 12): the old link lands on the nearest page that is left, inside the shell.
  { from: "/ask", lands: "/home", page: "next-dashboard", lit: "Overview", tab: "/home" },
  { from: "/review/suggestions", lands: "/home", page: "next-dashboard", lit: "Overview", tab: "/home" },
  { from: "/next/dashboard", lands: "/home", page: "next-dashboard", lit: "Overview", tab: "/home" },
  { from: "/next/forecast", lands: "/forecast", page: "forecast:overall", lit: "Forecast", tab: "/forecast" },
  { from: "/next/accounts", lands: "/transactions", page: "transactions", lit: "Banking", tab: "/transactions" },
  { from: "/next/accounts/:plaidAccountId", lands: "/transactions", page: "transactions", lit: "Banking", tab: "/transactions" },
  { from: "/plaid-oauth", lands: "/plaid-oauth", page: "plaid-oauth", lit: "none", tab: null },
];

function open(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("every old route still works, and lands where it should", () => {
  it.each(OLD_ROUTES)(
    "$from → $lands renders $page (lit: $lit, tab: $tab)",
    async ({ from, lands, page, lit, tab }) => {
      open(from);
      expect(await screen.findByTestId(`page-${page}`)).toBeTruthy();
      expect(window.location.pathname).toBe(lands);
      expect(screen.queryByTestId("page-not-found")).toBeNull();
      if (lit === "no header") {
        expect(screen.queryByTestId("app-header")).toBeNull();
        return;
      }
      // The ONE bar: the same six buttons in the same order, then `···`.
      const items = Array.from(document.querySelectorAll('[data-testid="global-nav"] a'));
      expect(items.map((n) => [n.textContent, n.getAttribute("href")])).toEqual(GLOBAL_BAR);
      expect(screen.getByTestId("topnav-more")).toBeTruthy();
      // Exactly one button is lit, and it is this route's section (none for Rules, Settings, sunset pages).
      const litItems = Array.from(
        document.querySelectorAll('[data-testid="global-nav"] [aria-current="page"]'),
      ).map((n) => n.textContent);
      expect(litItems).toEqual(lit === "none" || lit === "More" ? [] : [lit]);
      // The thin row: that section's tabs, the route's own one lit.
      const row = Array.from(document.querySelectorAll('[data-testid="section-nav"] [data-tabhref]'));
      expect(row.map((n) => n.getAttribute("data-tabhref"))).toEqual(lit === "More" ? (tab ? [tab] : []) : (SECTION_TABS[lit] ?? []));
      const litTab = document.querySelector('[data-testid="section-nav"] [aria-current="page"]');
      expect(litTab?.getAttribute("data-tabhref") ?? null).toBe(tab);
      // The word "Home" is not a label anywhere in the chrome.
      expect(within(screen.getByTestId("app-header")).queryByText(/^home$/i)).toBeNull();
    },
  );

  it("a fresh open of /banking stays on Reconcile (owner, 2026-12-18: no redirect to Overview)", async () => {
    // A typed, bookmarked or restored open: no referrer, a plain navigation. It used to be sent to /home.
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: "navigate" }] as unknown as PerformanceEntryList);
    open("/banking");
    expect(await screen.findByTestId("page-command-center")).toBeTruthy();
    expect(window.location.pathname).toBe("/banking");
    expect(screen.queryByTestId("page-next-dashboard")).toBeNull();
    vi.restoreAllMocks();
  });

  it("nothing rewrites a bare /banking open any more (App.tsx holds no fresh-open redirect)", () => {
    const source = readFileSync(join(import.meta.dirname, "App.tsx"), "utf8");
    expect(source).not.toContain("landingRedirect");
    expect(source).not.toContain("sendFreshBankingOpenHome");
  });

  it("the mark and Overview both go to /home", async () => {
    open("/banking");
    await screen.findByTestId("page-command-center");
    expect(screen.getByTestId("brand-home").getAttribute("href")).toBe("/home");
    expect(screen.getByTestId("topnav-overview").getAttribute("href")).toBe("/home");
  });

  it("a live redirect keeps the query string (/avalanche?focus=… lands on /debt?focus=…)", async () => {
    open("/avalanche?focus=d1");
    expect(await screen.findByTestId("page-avalanche")).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/debt?focus=d1");
  });

  it("a sunset URL lands with its query string kept, and a child path of a sunset route still lands", async () => {
    open("/reports/spending?from=2026-01-01");
    expect(await screen.findByTestId("page-budget")).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/budget?from=2026-01-01");
    cleanup();
    open("/reports/whatever/else");
    expect(await screen.findByTestId("page-budget")).toBeTruthy();
    expect(window.location.pathname).toBe("/budget");
    cleanup();
    open("/ask?q=anything");
    expect(await screen.findByTestId("page-next-dashboard")).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/home?q=anything");
  });

  it("control: a path that was never a route falls through to NotFound", async () => {
    open("/no-such-page");
    expect(await screen.findByTestId("page-not-found")).toBeTruthy();
    expect(window.location.pathname).toBe("/no-such-page");
  });
});

describe("App.tsx answers to the table", () => {
  it("has a row for every path App.tsx declares", () => {
    const source = readFileSync(join(import.meta.dirname, "App.tsx"), "utf8");
    const declared = Array.from(source.matchAll(/path="([^"]+)"/g), (m) =>
      // "/sign-in/*?" is the Clerk catch-all; its row visits "/sign-in".
      m[1]!.replace(/\/\*\?$/, ""),
    );
    const covered = new Set(OLD_ROUTES.map((r) => r.from));
    expect(declared.length).toBeGreaterThan(20);
    expect(declared.filter((p) => !covered.has(p))).toEqual([]);
  });
});
