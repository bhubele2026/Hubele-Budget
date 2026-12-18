/**
 * ⭐ OLD LINKS STILL LAND (the switch, 2026-10-09).
 *
 * Until the switch, `/` served the interim H2 app, whose routes are gone with
 * it. Bookmarks, a phone's home-screen icon, texts and emails may still carry
 * them, so each one is mapped to the page of this app that holds the same
 * thing. Read only by the not-found page (a lazy chunk), so the table costs
 * the open path nothing: a known old path redirects, anything else is a 404.
 *
 * `/plaid-oauth`, `/sign-in` and `/sign-up` exist here under the same paths and
 * need no entry. (`/ask` left with the Stage 12 sunset; its row is in `OLD_ROUTES`.)
 */
const EXACT: Readonly<Record<string, string>> = {
  "/today": "/home",
  "/activity": "/review/categories",
  "/activity/review": "/review/categories",
  "/activity/rules": "/mapping-rules",
  "/plan": "/allowances",
  "/plan/bills": "/bills",
  "/plan/debt": "/debt",
  "/plan/categories": "/budget",
  "/plan/wishlist": "/budget",
  "/plan/proposals": "/home",
  "/ask/memory": "/settings?tab=memory",
  "/household": "/settings?tab=household",
  "/household/members": "/settings?tab=household",
  "/household/ai": "/settings?tab=ai",
  "/household/automation": "/settings?tab=automation",
  "/recap": "/settings?tab=morning-text",
};

/**
 * Where an old path now lives, or null when it was never one.
 * - `/activity?txn=<id>` (the interim Ask answers linked a transaction so)
 *   opens that transaction on Chase: `/transactions?tx=<id>`.
 * - `/design` and its sample pages were made-up data: the dashboard.
 * - A trailing slash is ignored.
 */
export function legacyTarget(pathname: string, search = ""): string | null {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (p === "/activity") {
    const txn = new URLSearchParams(search).get("txn");
    if (txn) return `/transactions?tx=${encodeURIComponent(txn)}`;
  }
  if (p === "/design" || p.startsWith("/design/")) return "/home";
  return EXACT[p] ?? null;
}

/**
 * ⭐ THE REBUILD'S OLD-ROUTE TABLE (Stage 1). Every page the six-button map folds
 * into another keeps its URL, and the table says where it lands. A redirect is
 * only switched on when the target page really holds what the old one showed;
 * until then the old URL keeps rendering its own page inside the new shell
 * (nothing 404s, nothing goes blank, nothing is redirected away from content
 * that exists nowhere else yet).
 *
 * - `stage` is the rebuild stage that folds the content into `to`.
 * - `live` is the switch. The stage that does the folding flips it to `true`
 *   (one line per route, so parallel stages never touch the same line) and
 *   adds the matching test case. `App.tsx` reads `oldRouteTarget` before its
 *   route switch.
 * - `prefix` also catches the route's children (`/next/accounts/<id>`).
 * - The search string rides along unchanged, so `?card=`, `?tx=` and the rest
 *   still reach the page that reads them.
 *
 * `/amex?card=<id>` needs no entry: `/amex` already reads `card` (Stage 4 only
 * changes how it is drawn).
 */
export interface OldRoute {
  from: string;
  to: string;
  stage: number;
  live: boolean;
  prefix?: boolean;
  /** (Stage 3) A prefix row's child segment (`/next/accounts/<id>`) rides along as this query parameter on the target. */
  childParam?: string;
}

export const OLD_ROUTES: readonly OldRoute[] = [
  { from: "/next/accounts", to: "/transactions", stage: 3, live: true, prefix: true, childParam: "account" },
  { from: "/review/categories", to: "/banking", stage: 3, live: true },
  { from: "/review", to: "/banking", stage: 3, live: true },
  { from: "/spending/week", to: "/budget", stage: 5, live: true },
  { from: "/spending/month", to: "/budget", stage: 5, live: true },
  { from: "/spending", to: "/budget", stage: 5, live: true },
  { from: "/allowances", to: "/budget", stage: 5, live: true },
  { from: "/wishlist", to: "/budget", stage: 12, live: true, prefix: true },
  { from: "/reports/spending", to: "/budget", stage: 12, live: true },
  { from: "/reports/cashflow", to: "/budget", stage: 12, live: true },
  { from: "/reports/budget", to: "/budget", stage: 12, live: true },
  { from: "/reports/behavior", to: "/budget", stage: 12, live: true },
  { from: "/reports", to: "/budget", stage: 12, live: true, prefix: true },
  // The payoff plan IS the /debt page until Stage 6, so this one is live now.
  { from: "/avalanche", to: "/debt", stage: 1, live: true },
  { from: "/debts", to: "/debt", stage: 6, live: true },
  { from: "/reports/debt", to: "/debt", stage: 12, live: true },
  { from: "/forecast/overview", to: "/forecast", stage: 7, live: true },
  { from: "/next/forecast", to: "/forecast", stage: 7, live: true },
  { from: "/bills/all", to: "/bills", stage: 7, live: true },
  { from: "/ask", to: "/home", stage: 12, live: true },
  { from: "/review/suggestions", to: "/home", stage: 12, live: true },
];

function oldRouteFor(pathname: string): OldRoute | null {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  // Exact beats prefix; among prefixes the longest wins.
  let best: OldRoute | null = null;
  for (const r of OLD_ROUTES) {
    const hit = p === r.from || (r.prefix === true && p.startsWith(r.from + "/"));
    if (hit && (!best || r.from.length > best.from.length)) best = r;
  }
  return best;
}

/** Where a LIVE old route now lives (search string kept), or null while its content is still only on the old page. */
export function oldRouteTarget(pathname: string, search = ""): string | null {
  const r = oldRouteFor(pathname);
  if (!r || !r.live) return null;
  let q = search ? (search.startsWith("?") ? search : `?${search}`) : "";
  // `/next/accounts/<id>` → `/transactions?account=<id>`: the account the old page named is the one the register opens.
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (r.childParam && path.length > r.from.length + 1) {
    const child = decodeURIComponent(path.slice(r.from.length + 1).split("/")[0]!);
    const params = new URLSearchParams(q);
    if (child && !params.has(r.childParam)) params.set(r.childParam, child);
    const text = params.toString();
    q = text ? `?${text}` : "";
  }
  return `${r.to}${q}`;
}

/** The old routes still waiting for their stage, for the report and the tests. */
export function waitingOldRoutes(): OldRoute[] {
  return OLD_ROUTES.filter((r) => !r.live);
}
