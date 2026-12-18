/**
 * ⭐ THE NAV MODEL (rebuild, Stage 1) — one table, three surfaces (the top bar's
 * six buttons, the thin tab row under it, the `···` menu). Pure: `layout.tsx`
 * draws it, the tests walk it.
 *
 * - SIX BUTTONS in the bar, the same on every route: Overview · Banking · Cards ·
 *   Budget · Debt · Forecast. Exactly one is lit (a filled navy pill): the
 *   section the route belongs to. Eight tabs in all: Banking (Reconcile ·
 *   Register) and Forecast (Forecast · Bills) have two; the other four have
 *   one, named like their button.
 * - `···` on the right opens Rules and Settings (`MORE_ITEMS`) and the account menu.
 * - Each route has ONE owner (`owns`), the longest matching path wins, so
 *   /reports/debt is Debt's and /reports/spending is Budget's. An OLD route
 *   (one that redirects at a later stage, see `lib/legacyRoutes.ts`) is owned by
 *   the section it will land in, so the bar lights the right button while its
 *   old content is still on screen.
 * - The word "Home" is not a label anywhere. The mark and Overview both go to /home.
 */
export interface NavItem {
  name: string;
  href: string;
  /** Test-id suffix when the href cannot be one (a query string). */
  testId?: string;
}

/** A route a tab/section owns: the path itself AND its child routes. The LONGEST owned path wins. */
export interface OwnedRoute {
  path: string;
}

export interface SectionTab extends NavItem {
  /** Routes that light this tab. Default: its own path. */
  owns?: OwnedRoute[];
}

export type SectionId = "overview" | "banking" | "cards" | "budget" | "debt" | "forecast" | "more";

export interface Section extends NavItem {
  id: SectionId;
  tabs: SectionTab[];
  /** Routes the section owns beyond its tabs' own (a section with no tabs lists all of them). */
  owns?: OwnedRoute[];
}

/** What `···` lists, in order (the account menu follows it). */
export const MORE_ITEMS: NavItem[] = [
  { name: "Rules", href: "/mapping-rules" },
  { name: "Settings", href: "/settings" },
];

/**
 * Pages that are no longer in any menu (the Stage 12 sunset list) but whose routes
 * keep working until their stage. They belong to `more`, so the shell draws
 * around them and lights no button.
 */
export const SUNSET_ROUTES: OwnedRoute[] = [{ path: "/ask" }, { path: "/review/suggestions" }];

export const SECTIONS: Section[] = [
  {
    id: "overview",
    name: "Overview",
    href: "/home",
    tabs: [{ name: "Overview", href: "/home" }],
  },
  {
    id: "banking",
    name: "Banking",
    href: "/banking",
    tabs: [
      // /review and /review/categories fold into Reconcile at Stage 3.
      { name: "Reconcile", href: "/banking", owns: [{ path: "/banking" }, { path: "/review" }] },
      // /next/accounts folds into Register at Stage 3.
      { name: "Register", href: "/transactions", owns: [{ path: "/transactions" }, { path: "/next/accounts" }] },
    ],
  },
  {
    id: "cards",
    name: "Cards",
    href: "/amex",
    tabs: [{ name: "Cards", href: "/amex" }],
  },
  {
    id: "budget",
    name: "Budget",
    href: "/budget",
    tabs: [
      {
        name: "Budget",
        href: "/budget",
        // The week, monthly-allowance, allowances and wish-list pages fold into Budget at Stage 5; Reports at Stage 12.
        owns: [
          { path: "/budget" },
          { path: "/spending" },
          { path: "/allowances" },
          { path: "/wishlist" },
          { path: "/reports" },
        ],
      },
    ],
  },
  {
    id: "debt",
    name: "Debt",
    href: "/debt",
    tabs: [
      {
        name: "Debt",
        href: "/debt",
        // The payoff plan (/avalanche), the debts list and the debt report fold into Debt at Stage 6.
        owns: [{ path: "/debt" }, { path: "/avalanche" }, { path: "/debts" }, { path: "/reports/debt" }],
      },
    ],
  },
  {
    id: "forecast",
    name: "Forecast",
    href: "/forecast",
    tabs: [
      { name: "Forecast", href: "/forecast", owns: [{ path: "/forecast" }, { path: "/next/forecast" }] },
      { name: "Bills", href: "/bills", owns: [{ path: "/bills" }, { path: "/recurring" }] },
    ],
  },
  {
    id: "more",
    name: "More",
    href: "/mapping-rules",
    tabs: MORE_ITEMS.map((m) => ({ name: m.name, href: m.href })),
    owns: [...MORE_ITEMS.map((m) => ({ path: m.href })), ...SUNSET_ROUTES],
  },
];

/** The six sections that sit in the bar itself (More is the `···` menu, drawn apart). */
export const BAR_SECTIONS: Section[] = SECTIONS.filter((s) => s.id !== "more");

export const pathOf = (href: string): string => href.split("?")[0]!;

/** Whole path segments only: `/bills` covers `/bills/all`, never `/billsx`. */
export function isAtOrUnder(location: string, path: string): boolean {
  return location === path || location.startsWith(path + "/");
}

/** Every route a section owns: its tabs' own routes, else the `owns` it lists. */
function ownedBy(s: Section): OwnedRoute[] {
  return s.owns ?? s.tabs.flatMap((t) => t.owns ?? [{ path: pathOf(t.href) }]);
}

/** Length of the best match of `location` among `routes`, or -1. */
function matchLength(location: string, routes: readonly OwnedRoute[]): number {
  let best = -1;
  for (const r of routes) {
    if (isAtOrUnder(location, r.path) && r.path.length > best) best = r.path.length;
  }
  return best;
}

/** The section a route belongs to (longest owned path wins), or null (not found, Plaid return). */
export function sectionFor(location: string): Section | null {
  let best: Section | null = null;
  let bestLen = -1;
  for (const s of SECTIONS) {
    const len = matchLength(location, ownedBy(s));
    if (len > bestLen) {
      best = s;
      bestLen = len;
    }
  }
  return best;
}

/** The Amex card a URL names: `?card=` first, the older `?accountId=` second. */
export function amexCardOf(search: string): string | null {
  const p = new URLSearchParams(search);
  return p.get("card") || p.get("accountId") || null;
}

/** A card's tab. The id is Plaid's external account id. */
export function amexCardHref(accountId: string): string {
  return `/amex?card=${encodeURIComponent(accountId)}`;
}

/**
 * The tab lit for this URL: the section tab whose owned path matches longest.
 * Null when nothing matches (a sunset page under `···`, or not found).
 */
export function litTabOf(section: Section | null, location: string): SectionTab | null {
  if (!section) return null;
  let best: SectionTab | null = null;
  let bestLen = -1;
  for (const t of section.tabs) {
    const len = matchLength(location, t.owns ?? [{ path: pathOf(t.href) }]);
    if (len > bestLen) {
      best = t;
      bestLen = len;
    }
  }
  return best;
}

/** The `···` menu entry open at this route (Settings sub-pages are the caller's). */
export function moreItemOf(location: string): NavItem | null {
  let best: NavItem | null = null;
  for (const m of MORE_ITEMS) {
    if (isAtOrUnder(location, m.href) && (!best || m.href.length > best.href.length)) best = m;
  }
  return best;
}
