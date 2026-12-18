import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { legacyTarget } from "@/lib/legacyRoutes";
import NotFound from "@/pages/not-found";

/**
 * (The switch) Every route of the interim H2 app that used to live at `/`
 * lands on the page of this app that holds the same thing. The not-found page
 * does the redirect, so the table never reaches the open path.
 */
const OLD: Array<[string, string]> = [
  ["/today", "/home"],
  ["/activity", "/review/categories"],
  ["/activity/review", "/review/categories"],
  ["/activity/rules", "/mapping-rules"],
  ["/plan", "/allowances"],
  ["/plan/bills", "/bills"],
  ["/plan/debt", "/debt"],
  ["/plan/categories", "/budget"],
  ["/plan/wishlist", "/budget"],
  ["/plan/proposals", "/home"],
  ["/ask/memory", "/settings?tab=memory"],
  ["/household", "/settings?tab=household"],
  ["/household/members", "/settings?tab=household"],
  ["/household/ai", "/settings?tab=ai"],
  ["/household/automation", "/settings?tab=automation"],
  ["/recap", "/settings?tab=morning-text"],
  ["/design", "/home"],
  ["/design/activity/review", "/home"],
];

afterEach(cleanup);

function renderAt(path: string) {
  const { hook, searchHook, history } = memoryLocation({ path, record: true });
  // As in App.tsx: the real routes first, the not-found page last.
  render(
    <Router hook={hook} searchHook={searchHook}>
      <Switch>
        <Route path="/settings">
          <div data-testid="landed-settings" />
        </Route>
        <Route path="/transactions">
          <div data-testid="landed-transactions" />
        </Route>
        <Route component={NotFound} />
      </Switch>
    </Router>,
  );
  return history;
}

describe("legacyTarget", () => {
  it.each(OLD)("%s → %s", (from, to) => {
    expect(legacyTarget(from)).toBe(to);
    expect(legacyTarget(`${from}/`)).toBe(to);
  });

  it("an Ask answer's transaction link opens that transaction on Chase", () => {
    expect(legacyTarget("/activity", "?txn=abc-123")).toBe("/transactions?tx=abc-123");
    expect(legacyTarget("/activity", "?txn=a%26b")).toBe("/transactions?tx=a%26b");
  });

  it("anything that was never a route stays a 404; this app's own paths are not touched", () => {
    for (const p of ["/nope", "/planner", "/activityx", "/home", "/ask", "/plaid-oauth", "/settings", "/"]) {
      expect(legacyTarget(p), p).toBeNull();
    }
  });
});

describe("the not-found page", () => {
  it("redirects a known old path, replacing the history entry", () => {
    const history = renderAt("/household/automation");
    expect(history.at(-1)).toBe("/settings?tab=automation");
    expect(history).toHaveLength(1);
    expect(screen.getByTestId("landed-settings")).toBeTruthy();
    expect(screen.queryByText("404")).toBeNull();
  });

  it("carries an old transaction link's id across", () => {
    const history = renderAt("/activity?txn=t9");
    expect(history.at(-1)).toBe("/transactions?tx=t9");
    expect(screen.getByTestId("landed-transactions")).toBeTruthy();
  });

  it("is still a 404 for a path that never existed", () => {
    renderAt("/never-a-route");
    expect(screen.getByText("404")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /doesn.t exist/i })).toBeTruthy();
  });
});

// ── (Rebuild, Stage 1) the old-route table ─────────────────────────────────
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OLD_ROUTES, oldRouteTarget, waitingOldRoutes } from "./legacyRoutes";

// The prompt's "Old routes" table, typed out by hand: [old, new, stage that folds it].
const PROMPT_TABLE: Array<[string, string, number]> = [
  ["/next/accounts", "/transactions", 3],
  ["/review", "/banking", 3],
  ["/review/categories", "/banking", 3],
  ["/spending", "/budget", 5],
  ["/spending/week", "/budget", 5],
  ["/spending/month", "/budget", 5],
  ["/allowances", "/budget", 5],
  ["/wishlist", "/budget", 12],
  ["/reports", "/budget", 12],
  ["/reports/spending", "/budget", 12],
  ["/reports/cashflow", "/budget", 12],
  ["/reports/budget", "/budget", 12],
  ["/reports/behavior", "/budget", 12],
  ["/avalanche", "/debt", 1],
  ["/debts", "/debt", 6],
  ["/reports/debt", "/debt", 12],
  ["/forecast/overview", "/forecast", 7],
  ["/next/forecast", "/forecast", 7],
  ["/bills/all", "/bills", 7],
  ["/ask", "/home", 12],
  ["/review/suggestions", "/home", 12],
];

describe("OLD_ROUTES — every row of the rebuild's Old routes table is registered, with its stage", () => {
  it.each(PROMPT_TABLE)("%s → %s (stage %i)", (from, to, stage) => {
    const row = OLD_ROUTES.find((r) => r.from === from);
    expect(row, `${from} is in the table`).toBeTruthy();
    expect(row!.to).toBe(to);
    expect(row!.stage).toBe(stage);
  });

  it("has no row the prompt does not name", () => {
    expect(OLD_ROUTES.map((r) => r.from).sort()).toEqual(PROMPT_TABLE.map((r) => r[0]).sort());
  });

  it("every row is on: Stage 12 turned the sunset rows (reports, wish list, Ask, Suggestions) on, so no old URL renders a page of its own", () => {
    expect(OLD_ROUTES.every((r) => r.live)).toBe(true);
    expect(waitingOldRoutes()).toEqual([]);
    expect(OLD_ROUTES.every((r) => r.stage <= 12)).toBe(true);
  });

  it("Stage 12: the sunset URLs land on the page that is left, search string kept", () => {
    for (const from of ["/wishlist", "/reports", "/reports/spending", "/reports/cashflow", "/reports/budget", "/reports/behavior"]) {
      expect(oldRouteTarget(from), from).toBe("/budget");
      expect(oldRouteTarget(from, "?x=1"), from).toBe("/budget?x=1");
    }
    expect(oldRouteTarget("/reports/debt")).toBe("/debt");
    expect(oldRouteTarget("/reports/debt", "?range=90")).toBe("/debt?range=90");
    expect(oldRouteTarget("/ask")).toBe("/home");
    expect(oldRouteTarget("/ask", "?q=a")).toBe("/home?q=a");
    expect(oldRouteTarget("/review/suggestions")).toBe("/home");
    // A child path of a retired section lands too; the longest row still wins (/reports/debt is Debt's).
    expect(oldRouteTarget("/reports/anything/else")).toBe("/budget");
    expect(oldRouteTarget("/wishlist/abc")).toBe("/budget");
    expect(oldRouteTarget("/reports/debt/")).toBe("/debt");
  });

  it("Stage 5's rows land on /budget, keeping the search string", () => {
    for (const from of ["/spending", "/spending/week", "/spending/month", "/allowances"]) {
      expect(oldRouteTarget(from)).toBe("/budget");
    }
    expect(oldRouteTarget("/spending/month", "?month=2026-11-01")).toBe("/budget?month=2026-11-01");
  });

  it("Stage 7: the old Forecast and Bills pages land on /forecast and /bills, search string kept", () => {
    expect(oldRouteTarget("/forecast/overview")).toBe("/forecast");
    expect(oldRouteTarget("/forecast/overview", "?horizon=30")).toBe("/forecast?horizon=30");
    expect(oldRouteTarget("/next/forecast", "?day=2026-12-31")).toBe("/forecast?day=2026-12-31");
    expect(oldRouteTarget("/bills/all")).toBe("/bills");
    expect(oldRouteTarget("/bills/all", "?month=2026-11-01")).toBe("/bills?month=2026-11-01");
    expect(oldRouteTarget("/forecast")).toBeNull();
    expect(oldRouteTarget("/bills")).toBeNull();
  });

  it("a route that is not in the table is never redirected", () => {
    for (const p of ["/budget", "/forecast", "/bills", "/mapping-rules", "/settings", "/amex"]) expect(oldRouteTarget(p)).toBeNull();
  });

  it("a live route lands on its target, keeping the search string, ignoring a trailing slash", () => {
    expect(oldRouteTarget("/avalanche")).toBe("/debt");
    expect(oldRouteTarget("/avalanche", "?focus=d1")).toBe("/debt?focus=d1");
    expect(oldRouteTarget("/avalanche/")).toBe("/debt");
    expect(oldRouteTarget("/debts")).toBe("/debt");
    expect(oldRouteTarget("/debts", "?focus=d1")).toBe("/debt?focus=d1");
    expect(oldRouteTarget("/debt")).toBeNull();
    expect(oldRouteTarget("/home")).toBeNull();
  });

  it("Stage 3: /review and /review/categories land on Reconcile, /next/accounts on the Register with the account it named", () => {
    expect(oldRouteTarget("/review")).toBe("/banking");
    expect(oldRouteTarget("/review", "?month=2026-12")).toBe("/banking?month=2026-12");
    expect(oldRouteTarget("/review/categories")).toBe("/banking");
    expect(oldRouteTarget("/next/accounts")).toBe("/transactions");
    expect(oldRouteTarget("/next/accounts/acc-1")).toBe("/transactions?account=acc-1");
    expect(oldRouteTarget("/next/accounts/acc%201/", "?month=2026-11-01")).toBe("/transactions?month=2026-11-01&account=acc+1");
    expect(oldRouteTarget("/transactions")).toBeNull();
    expect(oldRouteTarget("/banking")).toBeNull();
  });

  it("a switched-on prefix row (when a stage flips it) catches children, exact beats prefix", () => {
    // /next/accounts is `prefix`: its :id pages follow it the day it goes live.
    const row = OLD_ROUTES.find((r) => r.from === "/next/accounts")!;
    expect(row.prefix).toBe(true);
    // /review/categories is its own row, not swallowed by /review.
    expect(OLD_ROUTES.map((r) => r.from)).toContain("/review/categories");
  });

  it("every target is a route App.tsx serves, and every old path is one it still serves (nothing 404s)", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "App.tsx"), "utf8");
    const declared = new Set(Array.from(source.matchAll(/path="([^"]+)"/g), (m) => m[1]!));
    for (const r of OLD_ROUTES) {
      expect(declared.has(r.to), `${r.from} → ${r.to}: target is declared`).toBe(true);
      expect(declared.has(r.from) || r.live, `${r.from} is served by its own route or its live redirect`).toBe(true);
    }
  });

  it("/amex?card=… needs no redirect: /amex is a live route that reads `card` itself", () => {
    expect(oldRouteTarget("/amex", "?card=abc")).toBeNull();
  });

  it("the older old-links table points straight at the new Debt page", () => {
    expect(legacyTarget("/plan/debt")).toBe("/debt");
  });
});
