import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import React from "react";

/**
 * The app shell (rebuild, Stage 1): ONE white bar with the H2 mark, SIX buttons
 * (Overview · Banking · Cards · Budget · Debt · Forecast), `Needs you N` and
 * `···`; ONE thin row under it with this button's tabs on the left and
 * `Synced` + `Sync` on the right. No sidebar, no drawer, no breadcrumb.
 *
 * The route → button → tab table is typed out here by hand (nothing is read
 * from `layout.tsx`), and `routes.test.tsx` walks it against every real route.
 * ⚠️ jsdom applies no CSS, so what a phone shows is read from the classes: the
 * six buttons sit in a sideways-scrolling strip and nothing is hidden.
 */

let reviewCount = 0;
/** No spine yet (still loading, or the first load failed): the count is unknown. */
let spineMissing = false;
/** The categorization queue's total; null = the queue has not answered. */
let queueTotal: number | null = null;

const openUserProfile = vi.fn();
const signOut = vi.fn();
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ openUserProfile, signOut }),
}));

// The one Sync is its own lazy chunk; the shell only has to give it a place.
vi.mock("@/components/shell-sync", () => ({
  default: () => <button data-testid="button-sync-plaid">Sync</button>,
}));

vi.mock("@workspace/api-client-react", () => ({
  // The Review badge reads the shared spine now, not its own endpoint, so the
  // nav count and the landing bell can never disagree (see hooks/useSpine.ts).
  useGetSpine: () => ({
    data: spineMissing ? undefined : { reviewCount },
    isLoading: spineMissing,
  }),
  getGetSpineQueryKey: () => ["/api/spine"],
  // The Debt button warms the payoff queries on hover.
  getGetAvalancheSettingsQueryKey: () => ["/api/avalanche/settings"],
  getAvalancheSettings: vi.fn(),
  getGetAvalancheExtraQueryKey: () => ["/api/avalanche/extra"],
  getAvalancheExtra: vi.fn(),
  getGetSettingsQueryKey: () => ["/api/settings"],
  getListPlaidItemsQueryKey: () => ["/api/plaid/items"],
  // (F1) The Review badge adds the categorization queue's total to the spine's count.
  useListCategorizationReview: () => ({
    data: queueTotal == null ? undefined : { items: [], total: queueTotal },
    isLoading: queueTotal == null,
  }),
  // (P4) The badge reads the one-number count, not the queue.
  useGetCategorizationReviewCount: () => ({
    data: queueTotal == null ? undefined : { total: queueTotal },
  }),
  getListCategorizationReviewQueryKey: () => ["/api/categorization/review"],
  getSpine: vi.fn(),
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

const prefetchRoute = vi.fn();
vi.mock("@/lib/routePrefetch", () => ({ prefetchRoute: (h: string) => prefetchRoute(h) }));

// `···` is a Radix DropdownMenu, which only mounts its content once the trigger
// is opened: swap in a render-everything shim so the items are always in the DOM.
vi.mock("@/components/ui/dropdown-menu", () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  const Item = ({ children, onSelect, ...rest }: { children?: React.ReactNode; onSelect?: () => void; asChild?: boolean }) =>
    rest.asChild ? <>{children}</> : (
      <button type="button" onClick={() => onSelect?.()} {...(rest as Record<string, unknown>)}>
        {children}
      </button>
    );
  return {
    DropdownMenu: Passthrough,
    DropdownMenuTrigger: Passthrough,
    DropdownMenuContent: Passthrough,
    DropdownMenuItem: Item,
    DropdownMenuLabel: Passthrough,
    DropdownMenuSeparator: () => null,
    DropdownMenuRadioGroup: Passthrough,
    DropdownMenuRadioItem: ({ children, "data-testid": id }: { children?: React.ReactNode; "data-testid"?: string }) => (
      <button type="button" data-testid={id}>
        {children}
      </button>
    ),
  };
});

import { AppLayout } from "./layout";
import { VERSION_LABEL } from "./account-menu";
import { _resetWhatsNewSignalForTests, onWhatsNewOpen, setWhatsNewUnread } from "@/lib/whatsNewSignal";
import { readFileSync } from "node:fs";
import { join } from "node:path";

function mount(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const { hook, searchHook } = memoryLocation({ path });
  return render(
    <QueryClientProvider client={qc}>
      <Router hook={hook} searchHook={searchHook}>
        <AppLayout>
          <div data-testid="page-body" />
        </AppLayout>
      </Router>
    </QueryClientProvider>,
  );
}

const bar = () => screen.getByTestId("global-nav");
const row = () => screen.getByTestId("section-nav");

/** The bar's buttons, "Label href", in order. */
const barItems = () => Array.from(bar().querySelectorAll("a")).map((a) => `${a.textContent?.trim()} ${a.getAttribute("href")}`);
/** The lit bar button's label, or null. */
const litBar = () => bar().querySelector('a[aria-current="page"]')?.textContent?.trim() ?? null;
/** The row's tabs, "Label href", in order. */
const rowTabs = () =>
  Array.from(row().querySelectorAll("[data-tabhref]")).map((n) => `${n.textContent?.trim()} ${n.getAttribute("data-tabhref")}`);
const litTab = () => row().querySelector('[data-tabhref][aria-current="page"]')?.getAttribute("data-tabhref") ?? null;

const BAR = [
  "Overview /home",
  "Banking /banking",
  "Cards /amex",
  "Budget /budget",
  "Debt /debt",
  "Forecast /forecast",
];

const ONE: Record<string, string> = {
  Overview: "Overview /home",
  Cards: "Cards /amex",
  Budget: "Budget /budget",
  Debt: "Debt /debt",
};

beforeEach(() => {
  reviewCount = 0;
  spineMissing = false;
  queueTotal = null;
  prefetchRoute.mockClear();
  openUserProfile.mockClear();
  signOut.mockClear();
  _resetWhatsNewSignalForTests();
});
afterEach(cleanup);

// [path, lit bar button, tabs in the row, lit tab]
const ROUTES: Array<[string, string | null, string[], string | null]> = [
  ["/home", "Overview", [ONE.Overview!], "/home"],
  ["/banking", "Banking", ["Reconcile /banking", "Register /transactions"], "/banking"],
  ["/transactions", "Banking", ["Reconcile /banking", "Register /transactions"], "/transactions"],
  ["/amex", "Cards", [ONE.Cards!], "/amex"],
  ["/budget", "Budget", [ONE.Budget!], "/budget"],
  ["/debt", "Debt", [ONE.Debt!], "/debt"],
  ["/forecast", "Forecast", ["Forecast /forecast", "Bills /bills"], "/forecast"],
  ["/bills", "Forecast", ["Forecast /forecast", "Bills /bills"], "/bills"],
  ["/mapping-rules", null, ["Rules /mapping-rules", "Settings /settings"], "/mapping-rules"],
  ["/settings", null, ["Rules /mapping-rules", "Settings /settings"], "/settings"],
  // Old routes that still render their own page (their redirect waits for its stage) light the button they will land in.
  ["/review", "Banking", ["Reconcile /banking", "Register /transactions"], "/banking"],
  ["/review/categories", "Banking", ["Reconcile /banking", "Register /transactions"], "/banking"],
  ["/next/accounts", "Banking", ["Reconcile /banking", "Register /transactions"], "/transactions"],
  ["/next/accounts/acc-1", "Banking", ["Reconcile /banking", "Register /transactions"], "/transactions"],
  ["/spending/week", "Budget", [ONE.Budget!], "/budget"],
  ["/spending/month", "Budget", [ONE.Budget!], "/budget"],
  ["/allowances", "Budget", [ONE.Budget!], "/budget"],
  ["/wishlist", "Budget", [ONE.Budget!], "/budget"],
  ["/reports", "Budget", [ONE.Budget!], "/budget"],
  ["/reports/spending", "Budget", [ONE.Budget!], "/budget"],
  ["/reports/cashflow", "Budget", [ONE.Budget!], "/budget"],
  ["/reports/budget", "Budget", [ONE.Budget!], "/budget"],
  ["/reports/behavior", "Budget", [ONE.Budget!], "/budget"],
  ["/avalanche", "Debt", [ONE.Debt!], "/debt"],
  ["/debts", "Debt", [ONE.Debt!], "/debt"],
  ["/reports/debt", "Debt", [ONE.Debt!], "/debt"],
  ["/forecast/overview", "Forecast", ["Forecast /forecast", "Bills /bills"], "/forecast"],
  ["/next/forecast", "Forecast", ["Forecast /forecast", "Bills /bills"], "/forecast"],
  ["/bills/all", "Forecast", ["Forecast /forecast", "Bills /bills"], "/bills"],
  // Sunset pages are in no menu: no button lit, the row has no tab lit.
  ["/ask", null, ["Rules /mapping-rules", "Settings /settings"], null],
  ["/review/suggestions", null, ["Rules /mapping-rules", "Settings /settings"], null],
];

describe("six buttons on every route, one lit", () => {
  it.each(ROUTES)("%s lights %s, shows its tabs, and the bar is the same six", (path, lit, tabs, tab) => {
    mount(path);
    expect(barItems()).toEqual(BAR);
    expect(litBar()).toBe(lit);
    expect(rowTabs()).toEqual(tabs);
    expect(litTab()).toBe(tab);
  });

  it("eight tabs in all: two each for Banking and Forecast, one each for the other four", () => {
    const all = new Set<string>();
    for (const [path, lit, tabs] of ROUTES) {
      if (lit) tabs.forEach((t) => all.add(t));
      void path;
    }
    expect([...all].sort()).toEqual(
      ["Overview /home", "Reconcile /banking", "Register /transactions", "Cards /amex", "Budget /budget", "Debt /debt", "Forecast /forecast", "Bills /bills"].sort(),
    );
  });

  it("the first button is Overview, and Home is not a label anywhere in the chrome", () => {
    mount("/banking");
    expect(bar().querySelector("a")?.textContent).toBe("Overview");
    expect(within(screen.getByTestId("app-header")).queryByText(/^home$/i)).toBeNull();
    expect(screen.queryByText(/^home$/i)).toBeNull();
  });

  it("the mark and Overview both go to /home", () => {
    mount("/banking");
    expect(screen.getByTestId("brand-home").getAttribute("href")).toBe("/home");
    expect(screen.getByTestId("topnav-overview").getAttribute("href")).toBe("/home");
  });

  it("the lit button is the filled pill (token classes), the others are not", () => {
    mount("/budget");
    expect(screen.getByTestId("topnav-budget").className).toContain("bg-choice-on-bg");
    expect(screen.getByTestId("topnav-debt").className).not.toContain("bg-choice-on-bg");
  });

  it("hovering a button warms its page", () => {
    mount("/home");
    fireEvent.pointerEnter(screen.getByTestId("topnav-debt"));
    fireEvent.mouseEnter(screen.getByTestId("topnav-debt"));
    fireEvent.focus(screen.getByTestId("topnav-debt"));
    // warmRoute reaches the (mocked) chunk prefetch for the route
    expect(prefetchRoute).toHaveBeenCalledWith("/debt");
  });
});

describe("no sidebar, no drawer: on a phone the six buttons scroll sideways in the bar", () => {
  it("there is no menu button or drawer, and the strip scrolls on x and is never hidden", () => {
    mount("/budget");
    expect(screen.queryByTestId("button-mobile-menu")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bar().className).toContain("overflow-x-auto");
    for (const a of Array.from(bar().querySelectorAll("a"))) expect(a.className).toContain("flex-none");
    let n: Element | null = bar();
    while (n) {
      expect(Array.from(n.classList)).not.toContain("hidden");
      n = n.parentElement;
    }
  });

  it("no breadcrumb and no Ask launcher", () => {
    mount("/debt");
    expect(screen.queryByTestId("breadcrumb")).toBeNull();
    expect(screen.queryByTestId("header-ask")).toBeNull();
  });
});

describe("the thin row: tabs left, Sync right, and Sync nowhere else", () => {
  it("holds the one Sync, inside the row, once", async () => {
    mount("/transactions");
    const syncs = await screen.findAllByTestId("button-sync-plaid");
    expect(syncs).toHaveLength(1);
    expect(row().contains(syncs[0]!)).toBe(true);
    expect(screen.getByTestId("app-header").contains(syncs[0]!)).toBe(false);
  });

  it("the lit tab has the orange underline token", () => {
    mount("/bills");
    expect(row().querySelector('[aria-current="page"] .tab-underline')?.className).toContain("bg-tab-line");
  });

  it("←/→ on the row move along its tabs, wrapping at the ends", () => {
    const qc = new QueryClient();
    const { hook, searchHook, history } = memoryLocation({ path: "/transactions", record: true });
    render(
      <QueryClientProvider client={qc}>
        <Router hook={hook} searchHook={searchHook}>
          <AppLayout>
            <div />
          </AppLayout>
        </Router>
      </QueryClientProvider>,
    );
    fireEvent.keyDown(screen.getByRole("navigation", { name: "Section pages" }), { key: "ArrowRight" });
    expect(history[history.length - 1]).toBe("/banking");
  });
});

describe("Needs you N reads the spine's reviewCount alone", () => {
  it("shows the count on every page, with the queue named inside it and never added", () => {
    reviewCount = 7;
    queueTotal = 3;
    for (const path of ["/home", "/banking", "/forecast", "/budget", "/settings"]) {
      mount(path);
      const pill = screen.getByTestId("topnav-review-badge");
      expect(pill.textContent).toContain("Needs you");
      expect(pill.textContent).toContain("7");
      expect(pill.textContent).not.toContain("10");
      expect(pill.getAttribute("aria-label")).toBe("7 need you, including 3 categories to confirm");
      expect(pill.getAttribute("href")).toBe("/banking#needs-you");
      cleanup();
    }
  });

  it("one waiting reads in the singular, and an unanswered queue is left out, not a zero", () => {
    reviewCount = 1;
    mount("/home");
    expect(screen.getByTestId("topnav-review-badge").getAttribute("aria-label")).toBe("1 needs you");
  });

  it("no pill at zero, and none while the count is unknown", () => {
    reviewCount = 0;
    mount("/home");
    expect(screen.queryByTestId("topnav-review-badge")).toBeNull();
    cleanup();
    spineMissing = true;
    mount("/home");
    expect(screen.queryByTestId("topnav-review-badge")).toBeNull();
  });

  it("no tab carries a count (the number is shown once)", () => {
    reviewCount = 4;
    mount("/banking");
    expect(row().textContent).not.toMatch(/\d/);
  });
});

describe("··· holds Rules, Settings, Appearance and the account", () => {
  it("lists Rules then Settings, with the page you are on marked", () => {
    mount("/settings");
    const links = ["morenav-mapping-rules", "morenav-settings"].map((id) => screen.getByTestId(id));
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Rules", "/mapping-rules"],
      ["Settings", "/settings"],
    ]);
    expect(links[1]!.getAttribute("aria-current")).toBe("page");
    expect(links[0]!.getAttribute("aria-current")).toBeNull();
  });

  it("carries no sunset pages (Ask, Suggestions) and no Categories", () => {
    mount("/home");
    expect(screen.queryByTestId("morenav-ask")).toBeNull();
    expect(screen.queryByTestId("morenav-review/suggestions")).toBeNull();
    expect(screen.queryByTestId("morenav-review/categories")).toBeNull();
  });

  it("What's new opens the sheet on the next frame, '· New' while a note is unread", async () => {
    mount("/home");
    expect(screen.getByTestId("account-whats-new").textContent).toBe("What's new");
    act(() => setWhatsNewUnread(2));
    expect(screen.getByTestId("account-whats-new").textContent).toBe("What's new · New");
    const opened = vi.fn();
    const off = onWhatsNewOpen(opened);
    fireEvent.click(screen.getByTestId("account-whats-new"));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(opened).toHaveBeenCalledTimes(1);
    off();
  });

  it("Manage account and Sign out go through Clerk", () => {
    mount("/home");
    fireEvent.click(screen.getByTestId("account-manage"));
    expect(openUserProfile).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("account-sign-out"));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("the build version is the last item", () => {
    mount("/home");
    expect(screen.getByTestId("account-version").textContent).toBe(VERSION_LABEL);
  });

  it("offers the four appearance choices", () => {
    mount("/home");
    for (const k of ["auto", "light", "dark", "time"]) expect(screen.getByTestId(`appearance-${k}`)).toBeTruthy();
  });
});

describe("the chrome is drawn on tokens", () => {
  it("no white/NN, rgba() or hex literal in the shell files", () => {
    for (const file of ["layout.tsx", "tab-ribbon.tsx", "account-menu.tsx", "home-mark.tsx", "appearance-menu.tsx", "shell-sync.tsx"]) {
      const code = readFileSync(join(import.meta.dirname, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      expect(code.match(/\bwhite\/\d+/g), `${file}: white/NN`).toBeNull();
      expect(code.match(/rgba?\(/g), `${file}: rgb()/rgba()`).toBeNull();
      expect(code.match(/#[0-9a-fA-F]{3,8}\b/g), `${file}: hex`).toBeNull();
    }
  });
});
