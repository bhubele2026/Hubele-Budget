import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Switch,
  Route,
  Router as WouterRouter,
  Redirect,
  useLocation,
  useSearch,
} from "wouter";
import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
  keepPreviousData,
  useQueryClient,
} from "@tanstack/react-query";
import { ClerkProvider, Show, useAuth, useClerk } from "@clerk/react";
import { getSpine, getGetSpineQueryKey, getMe, getGetMeQueryKey } from "@workspace/api-client-react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";

import { Toaster } from "@/components/ui/toaster";
import { VersionUpdatePrompt } from "@/components/version-update-prompt";
import { WhatsNewMount } from "@/components/whats-new/WhatsNewMount";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppLayout } from "./components/layout";
import { PageErrorBoundary } from "@/components/page-error-boundary";
import { askForSpineAgainIfFailed, askForUnauthorizedAgain, clerkHasSettled, isUnauthorized, noteClerkSettled } from "@/lib/spineRecovery";
import { lazyWithPreload } from "@/lib/lazyWithPreload";
import { oldRouteTarget } from "@/lib/legacyRoutes";
import { cancelUnobservedFetches, onWriteSuccess } from "@/lib/mutationInvalidation";
import { recordDataAsOf, resetDataAsOf } from "@/lib/dataAsOf";
import { useRefetchMoneyOnReturn } from "@/hooks/useRefetchMoneyOnReturn";
import { confirmAppearance } from "@/lib/theme";
import { ThemeRepaint } from "@/components/theme-repaint";
import { startPerfNavigation } from "@/lib/perfMarks";
import { makeGlideNav } from "@/lib/motion";
import { mustClearForClerkUser } from "@/lib/clerkUserSwitch";
import { dropLastKnown, lastKnown, seedLastKnown } from "@/lib/lastKnown";
import { dropPersisted, noteRestored, readHintedUser, restoreQueries, restoredUserId, trackFetched, writeHintedUser } from "@/lib/queryPersist";
// Auth pages stay eagerly imported — they're on the unauthenticated
// critical path (and are small), so code-splitting them would only add
// a render-blocking chunk fetch before the user can even sign in.
import { SignInPage, SignUpPage } from "./pages/auth";
// ⚠️ THE LANDING IS EAGER, NOT `lazy()`. It is where every open lands, so
// splitting it into its own chunk bought nothing but a guaranteed extra network
// round trip on the one screen that has to feel instant. It is cheap to carry
// in the entry precisely because it holds zero charts and one query.
import DashboardPage, { warmPayThisWeek } from "./pages/next/Dashboard";
import { PageSkeleton } from "@/components/page-skeleton";
// (#perf) Route-chunk importers live in one shared module so the hover/idle
// prefetch map (lib/routePrefetch) and these lazy() calls can never point at
// different chunks. Consuming the exact same importer functions here is what
// guarantees a hover warms precisely the chunk the route will render.
import {
  importCommandCenter,
  importForecast,
  importAvalanche,
  importAmex,
  importReviewCategories,
  importRegister,
  importBills,
  importBudget,
  importMappingRules,
  importSettings,
  importWatch,
  importGetItBack,
  prefetchRoute,
  whenRouteChunkLoaded,
} from "./lib/routePrefetch";
import { warmRoute } from "./lib/warmRoutes";

// (#819) Route-level code splitting. Each page is loaded on demand so the
// initial bundle no longer carries every page (and their heavy deps like
// recharts) up front. Navigating to a route fetches just that route's
// chunk, which is cached for subsequent visits. Behavior is unchanged —
// a brief <Suspense> fallback shows while a route's chunk streams in.
// (PERF) The Plaid reconnect launcher only answers a `plaid:reconnect` event raised after a failed sync, long after the first
// paint: its chunk (with the Plaid Link wrapper and the sync hook, ~14 KB) stays off the landing JS. It mounts at once,
// without a fallback, so the listener is attached a moment after the shell is up.
const PlaidReconnectListener = lazyWithPreload(() => import("@/components/plaid-reconnect-listener").then((m) => ({ default: m.PlaidReconnectListener })));
const CommandCenterPage = lazyWithPreload(importCommandCenter);
const ForecastPage = lazyWithPreload(importForecast);
const AvalanchePage = lazyWithPreload(importAvalanche);
const ReviewCategoriesPage = lazyWithPreload(importReviewCategories);
const AmexPage = lazyWithPreload(importAmex);
const WatchPage = lazyWithPreload(importWatch);
const GetItBackPage = lazyWithPreload(importGetItBack);
const RegisterPage = lazyWithPreload(importRegister);
const BillsPage = lazyWithPreload(importBills);
const BudgetPage = lazyWithPreload(importBudget);
const MappingRulesPage = lazyWithPreload(importMappingRules);
const SettingsPage = lazyWithPreload(importSettings);
const PlaidOAuthPage = lazyWithPreload(() => import("./pages/plaid-oauth"));
const NotFound = lazyWithPreload(() => import("./pages/not-found"));

/**
 * ⭐ ONE INVALIDATION RULE FOR THE SPINE, NOT THIRTY.
 *
 * `/api/spine` is fed by cash-signal, bills, spending facts, debts and the
 * review count — so almost any write in this app can move one of its numbers.
 * The obvious implementation is to add `invalidateQueries(["/api/spine"])` to
 * every mutation that touches those namespaces. There are 34 files with
 * invalidations in them; wiring each by hand guarantees that the 35th, written
 * six months from now, forgets — and a stale spine is the exact failure mode
 * this endpoint was built to eliminate (two surfaces, two moments, two
 * answers).
 *
 * So the rule lives in ONE place: any successful mutation, anywhere, marks the
 * spine stale. This cannot drift, cannot be forgotten, and costs almost
 * nothing — `invalidateQueries` only triggers a network refetch for a query
 * that is currently MOUNTED, so a write on the Settings page simply marks it
 * stale and the next screen that reads the spine picks up fresh numbers.
 */
const mutationCache = new MutationCache({
  // The rule itself (the spine, "Why this number?", every /api/reports/
  // aggregate) lives in `lib/mutationInvalidation.ts`, where a test pins each
  // key it must mark stale.
  // A block body, not `() => invalidateAfterWrite(queryClient)`: an expression
  // body makes TypeScript infer the return through `queryClient`, which is built
  // from this very cache, and the types go circular (TS7022).
  // (PR14 review M3) A write whose `meta` opts out (OWN_INVALIDATION) invalidates
  // exactly what it moves itself, once.
  // ⚠️ (PERF) A warm-up read still in flight when a write starts (nobody is looking at it) would land the PRE-write answer
  // as fresh data. Cancel those; the write's invalidation then marks them stale, and the next reader asks again.
  onMutate: () => {
    cancelUnobservedFetches(queryClient);
  },
  onSuccess: (_data, _variables, _context, mutation) => {
    onWriteSuccess(queryClient, mutation);
  },
});

// ⭐ (T1) Every answer that names its bank reading (`dataAsOf`) raises the high-water mark, so an
// answer built on an older reading is never shown as current (`lib/dataAsOf`).
const queryCache = new QueryCache({
  onSuccess: (data) => {
    recordDataAsOf(data);
  },
});

const queryClient = new QueryClient({
  queryCache,
  mutationCache,
  defaultOptions: {
    queries: {
      // Cached responses stay "fresh" for 5 min, so revisiting a page
      // (or a previously-loaded budget month) renders from cache
      // instantly instead of triggering a full refetch + skeleton.
      // Mutations invalidate the relevant keys explicitly, so a
      // longer staleTime doesn't cause "stale data" — it just stops
      // the background refetch storm that makes navigation feel slow.
      staleTime: 5 * 60_000,
      // Keep evicted entries around for 30 min so back-and-forth
      // navigation between months hits the cache.
      gcTime: 30 * 60_000,
      // The aggressive default refetch-on-focus was causing the
      // budget grid to re-skeleton every time the user tabbed back
      // to the window.
      refetchOnWindowFocus: false,
      // A 401 before Clerk has settled is NOT retried here (the ~1 s wait would
      // just fail again on the same cookie): `askForUnauthorizedAgain` re-asks
      // once Clerk reports signed in. Every other failure keeps `retry: 1`.
      retry: (failureCount, error) =>
        isUnauthorized(error) && !clerkHasSettled() ? false : failureCount < 1,
      // Global "keep previous data on screen during a refetch" — without
      // this, every page that paginates by month (Budget, Bills,
      // Forecast) would skeleton-flash on each prev/next click. With it,
      // the previous month's content stays visible while the new month
      // streams in. Page-level loaders should gate on `!data`, not
      // `isLoading`, so the skeleton only ever shows on the very first
      // visit (when no cached data exists yet).
      placeholderData: keepPreviousData,
    },
  },
});

// (#823) Money-sensitive, high-churn data must never go stale behind the
// user's back — that's what made the same Jun 8 day show one balance on
// the 30-day forecast and a different one on the 90-day view. For these
// namespaces we override the global 5-min staleTime so the data is always
// considered stale, refetches on every mount (so switching forecast
// horizons / re-opening a page always pulls fresh numbers), and refetches
// when the user tabs back to the window. `placeholderData: keepPreviousData`
// from the root config still applies, so the previous content stays on
// screen during the background refetch instead of skeleton-flashing.
//
// We scope this with setQueryDefaults by query-key prefix so LOW-churn
// queries (categories, recurring items, debts, forecast settings, closed
// months, etc.) keep their existing 5-min cache behavior untouched.

// Forecast bundle (all daysAhead/horizon variants) + the cash-signal
// projection. These were ALWAYS_FRESH — refetched on EVERY mount — which is
// the main remaining navigation lag on Dashboard / Forecast / Reports (each
// pulls the whole bundle). With background auto-sync off they only change on
// an explicit Sync or edit, and both paths now invalidate these keys
// (transaction mutations + runSync). 5 min staleTime: any pause between
// clicks longer than the old 30s re-ran the app's most expensive handler
// (~30-40 queries) for no freshness gain — every write path invalidates.
// keepPreviousData still avoids a skeleton flash on the background
// revalidate.
const FORECAST_CACHE = {
  staleTime: 5 * 60_000,
  refetchOnWindowFocus: false,
} as const;
queryClient.setQueryDefaults(["/api/forecast"], FORECAST_CACHE);
queryClient.setQueryDefaults(["/api/forecast/cash-signal"], FORECAST_CACHE);
// Transaction lists powering Chase / Amex / Dashboard. These used
// to be ALWAYS_FRESH (refetch up to 5,000 rows on EVERY page mount) so live
// Plaid syncs showed without a manual refresh. With background auto-sync now
// off, transactions only change when the user Syncs or edits — and every one
// of those paths already invalidates this key explicitly. So cache for a
// couple of minutes instead: navigating between Chase/Amex/Dashboard
// is now instant (served from cache) rather than re-downloading the whole
// list each time. keepPreviousData (root config) still avoids skeleton flash
// on the occasional background revalidate.
const TXN_CACHE = {
  staleTime: 2 * 60_000,
  refetchOnWindowFocus: false,
} as const;
queryClient.setQueryDefaults(["/api/transactions"], TXN_CACHE);
// Amex weekly-payoff is derived from transactions; it only changes on a sync
// or a transaction edit, both of which invalidate it. Cache like transactions
// so its consumers don't re-tally on every nav.
queryClient.setQueryDefaults(["/api/amex/weekly-payoff"], TXN_CACHE);

// (#perf-1) Slow-changing reference data: settings, categories, mapping rules,
// debts (+ balance history), recurring items, avalanche/forecast settings, and
// linked Plaid accounts. These change only via explicit user edits, every one
// of which invalidates its key — so cache generously (30 min) and reuse across
// the whole app instead of refetching the same data on every page mount.
const SLOW_CACHE = { staleTime: 30 * 60_000, refetchOnWindowFocus: false } as const;
for (const key of [
  "/api/settings",
  "/api/budget/categories",
  "/api/mapping-rules",
  "/api/debts",
  "/api/recurring-items",
  "/api/avalanche/settings",
  "/api/avalanche/extra",
  "/api/forecast/settings",
  "/api/plaid/items",
  "/api/plaid/liability-accounts",
]) {
  queryClient.setQueryDefaults([key], SLOW_CACHE);
}

// (#755) Expose the React Query client on `window` so end-to-end tests can
// simulate a mid-session recovery import (insert rows into the DB out-of-
// band, then invalidate `/api/transactions` to force a fresh refetch) and
// re-assert the virtualized Amex list still scrolls all the way to the
// oldest day-group. This is a thin observability hook — the user can
// already inspect their own cached query data via React Query DevTools, so
// no new data is exposed.
if (typeof window !== "undefined") {
  (window as unknown as { __qc?: QueryClient }).__qc = queryClient;
}

// ── Instant open ────────────────────────────────────────────────────────────
//
// ⭐ "I want to open it and it just opens."
//
// The app used to render NOTHING until clerk-js had downloaded, initialised and
// round-tripped a session. On a warm, already-signed-in open that is a blank
// screen for the entire cost of an auth handshake, for a household of two
// people who are always signed in.
//
// `h2:auth-hint` records that this browser has resolved to a signed-in session
// before. When it is set we paint the shell immediately and let Clerk catch up.
// It is a HINT, never an authorisation: it gates pixels, not data. Every byte of
// fresh data still requires the server to accept the session cookie. ⚠️ The shell
// is no longer number-free on a return open: the device's copy of the last visit
// (lib/queryPersist.ts) paints at once, but ONLY for the person this browser last
// resolved as signed in (`h2:auth-user`, written beside this hint at a signed-in
// resolve): a copy kept for anyone else is wiped unread, and Clerk answering
// signed-out or as someone else empties the cache and the copy
// (ProtectedShell / ClerkQueryClientCacheInvalidator below).
const AUTH_HINT_KEY = "h2:auth-hint";

function readAuthHint(): boolean {
  try {
    return window.localStorage.getItem(AUTH_HINT_KEY) === "1";
  } catch {
    // Safari private mode / storage disabled: fall back to the slow-but-correct
    // path rather than breaking the front door.
    return false;
  }
}

function writeAuthHint(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(AUTH_HINT_KEY, "1");
    else {
      window.localStorage.removeItem(AUTH_HINT_KEY);
      writeHintedUser(null);
    }
  } catch {
    /* storage unavailable — the hint is an optimisation, never a requirement */
  }
}

// ⚠️ FIRED AT MODULE SCOPE, IN PARALLEL WITH CLERK-JS — NOT AFTER IT.
// The API authenticates web requests with the same-origin `__session` cookie
// (the bearer path is Expo-only), which means this request is already
// authenticated before clerk-js has finished booting. Waiting for Clerk to
// resolve before asking for data would serialise two independent round trips
// for no reason.
//
// `retry: false` on purpose: if the session JWT has expired the server answers
// 401, and the right response is to drop it silently. Retrying would just spend
// the open on doomed requests. ⚠️ A page that mounts meanwhile shares this
// request instead of starting its own, so it is `ProtectedShell` that asks
// again once Clerk has signed in (`askForSpineAgainIfFailed`).
//
// (#perf) ONLY ON THE LANDING. On any other route the page's own data is what
// the open is waiting for, and the spine here only feeds the nav badge: the
// layout asks for it normally, behind the page's queries rather than ahead of
// them.
function onLanding(): boolean {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  let path = window.location.pathname;
  if (base && path.startsWith(base)) path = path.slice(base.length) || "/";
  return path === "/" || path === "/home";
}
/**
 * (perf phase 2) A Clerk session cookie on this origin (`__session`, or the
 * suffixed `__session_<id>` Clerk also writes). It is JS-readable by design; we
 * read only whether it EXISTS, never its value. Like the hint it is a reason to
 * start fetching early, never an authorisation: the server decides.
 */
function hasSessionCookie(): boolean {
  try {
    return /(?:^|;\s*)__session(?:_[^=;]+)?=[^;]/.test(document.cookie);
  } catch {
    return false;
  }
}

// ⭐ (perf phase 2) THE SPINE ALSO STARTS ON THE COOKIE ALONE, IN PARALLEL WITH
// CLERK-JS. With no hint (first open on this device, storage blocked) the routes
// still wait for Clerk (`ProtectedShell` renders nothing until it answers), so
// nothing is SHOWN early; but when a session cookie is there the request no longer
// waits behind clerk-js's download and boot. What makes it safe:
//   - no cookie, no request (a first visitor costs nothing, not even a 401);
//   - the answer only sits in memory, and only the cookie's own session can get one;
//   - Clerk answering signed OUT empties the cache (`ClerkQueryClientCacheInvalidator`,
//     on every route, the sign-in page included);
//   - a 401 (a cookie Clerk has not refreshed yet) is asked again once Clerk has
//     signed in (`askForSpineAgainIfFailed`), as on the hint path.
const EARLY_LANDING =
  typeof window !== "undefined" && onLanding() && (readAuthHint() || hasSessionCookie());
// ⭐ (PERF) Signed in on this device before: the last visit's first screens go back into the cache NOW, before the
// first render, marked stale, so every main page paints real content at once and asks again in the background
// (lib/queryPersist.ts: allow-list, one person, a day, this build; wiped on sign-out). A hint gates pixels only.
if (typeof window !== "undefined") trackFetched(queryClient);
if (typeof window !== "undefined" && readAuthHint()) restoreQueries(queryClient, { userId: readHintedUser() });
if (EARLY_LANDING) {
  // (PERF) Signed in on this device before: paint Home's last numbers at once (lib/lastKnown.ts); asked again below.
  if (readAuthHint()) {
    seedLastKnown(queryClient, getGetSpineQueryKey());
    noteRestored(queryClient, getGetSpineQueryKey());
  }
  void queryClient
    .prefetchQuery({
      queryKey: getGetSpineQueryKey(),
      queryFn: ({ signal }) => getSpine({ signal }),
      // A painted copy is never "fresh": ask the server even when the copy is under a minute old.
      staleTime: lastKnown() ? 0 : 60_000,
      retry: false,
    })
    .catch(() => {
      /* 401 before Clerk refreshes the cookie — ProtectedShell asks again */
    });
  // (perf phase 2) "Pay this week" (its own lazy chunk and the features client)
  // starts here too, beside the spine, instead of when the landing first renders
  // and Suspense lets it retry; its plan is asked as soon as that chunk runs.
  warmPayThisWeek(queryClient);
  // (PERF) ... and the reads behind the lazy cards (over budget, cards, debt) start here too.
  warmRoute(queryClient, "/home");
}

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY");
}

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

// (#perf) THE CURRENT PAGE'S CHUNK, STARTED AT MODULE LOAD — in parallel with
// Clerk and the entry's own boot, like the spine above — instead of when the
// route first renders. Same map and dedupe as a nav hover; the landing has no
// chunk (it is the entry) and an unknown path warms nothing.
if (typeof window !== "undefined") {
  const here = stripBase(window.location.pathname);
  if (!onLanding() && (readAuthHint() || hasSessionCookie())) {
    // ⭐ (PERF) A DIRECT OPEN OF ANY MAIN PAGE asks for its first reads NOW, beside its chunk and Clerk's boot, under the
    // page's own keys (lib/warmRoutes): they used to start only after the chunk had arrived and the page had mounted, and
    // the ones behind a lazy card or a settings gate a round trip after that. Same reason and same guard as the spine above.
    warmRoute(queryClient, here + window.location.search);
  } else {
    prefetchRoute(here);
  }
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    // ⚠️ THE PNG, NOT THE SVG, AND DELIBERATELY. Clerk renders this through an
    // <img>, and an SVG in an <img> cannot reach the page's self-hosted Inter —
    // it would fall back to the platform grotesque at a size where that is
    // visible, on the one screen every user sees before they are signed in.
    // The PNG is rasterised from the real font.
    logoImageUrl: `${window.location.origin}${basePath}/h2-mark.png`,
  },
  // ⚠️ THE FRONT DOOR READS THESE. Every colour points at the app's own CSS
  // tokens, so the sign-in card is navy/platinum for free — and a bridge-layer
  // rebind moves it without touching this file. Verify `/sign-in` after any
  // token change: a broken sign-in fails "it just opens" harder than anything.
  variables: {
    colorPrimary: "hsl(var(--clerk-primary))",
    colorPrimaryForeground: "hsl(var(--clerk-primary-foreground))",
    colorForeground: "hsl(var(--foreground))",
    colorMutedForeground: "hsl(var(--muted-foreground))",
    colorDanger: "hsl(var(--destructive))",
    colorBackground: "hsl(var(--card))",
    colorInput: "hsl(var(--muted))",
    colorInputForeground: "hsl(var(--foreground))",
    colorNeutral: "hsl(var(--muted-foreground))",
    colorRing: "hsl(var(--ring))",
    fontFamily:
      "'Inter Variable', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
    borderRadius: "8px",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox:
      "bg-card rounded-card w-[440px] max-w-full overflow-hidden shadow-over ring-1 ring-brand-line",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    // ⚠️ THE FRONT DOOR'S ONE HARD-CODED RULE, AND IT EARNS ITS KEEP.
    // Clerk resolves colours in JS, so a `hsl(var(--…))` string is passed
    // through for FILLS but cannot be parsed to derive a readable label —
    // `colorPrimaryForeground` therefore silently does nothing here and the
    // solid button falls back to `colorForeground`. On the old teal that was
    // merely ugly; on navy it is ink-on-navy at 1.2:1, an invisible "Continue"
    // on the sign-in card. A class beats the computed style deterministically.
    formButtonPrimary: "!text-[hsl(var(--clerk-primary-foreground))]",
    headerTitle: "text-foreground text-xl font-medium",
    headerSubtitle: "text-muted-foreground text-sm",
    socialButtonsBlockButtonText: "text-foreground",
    formFieldLabel: "text-foreground text-sm",
    footerActionLink: "text-primary font-medium",
    footerActionText: "text-muted-foreground",
    dividerText: "text-muted-foreground",
  },
};

function HomeRoute() {
  // (#perf) Signed in on this device before: go straight to the landing, don't
  // sit blank until Clerk answers. Same hint contract as ProtectedShell — if
  // Clerk then says signed OUT, the shell sends them to /sign-in.
  if (HAD_AUTH_HINT) return <Redirect to="/home" />;
  return (
    <>
      <Show when="signed-in">
        <Redirect to="/home" />
      </Show>
      <Show when="signed-out">
        <Redirect to="/sign-in" />
      </Show>
    </>
  );
}

// Backstop for a genuine cold chunk load (rare once route-chunk prefetch on
// hover/idle lands). Renders the shared PageSkeleton so it reads as "the page
// is loading" in-layout, not a random generic skeleton.
function RouteFallback() {
  return (
    <div data-testid="route-loading">
      <PageSkeleton />
    </div>
  );
}

// Captured ONCE, at module load, before the effect below can write it — this
// has to mean "was this browser signed in on a previous open", not "has Clerk
// answered during this render".
const HAD_AUTH_HINT = typeof window !== "undefined" && readAuthHint();

function ProtectedShell() {
  const [location] = useLocation();
  const search = useSearch();
  const { isLoaded, isSignedIn, userId: clerkUserId } = useAuth();
  // (PERF-0) Each route change is a new page view for the ready marks (lib/perfMarks.ts). A layout effect, so it
  // runs before the new page's own effects leave their marks.
  const perfPath = useRef(location);
  useLayoutEffect(() => {
    if (perfPath.current === location) return;
    perfPath.current = location;
    startPerfNavigation(location);
  }, [location]);
  const pendingChunk = whenRouteChunkLoaded(location);
  const [, chunkArrived] = useState(0);
  useEffect(() => {
    if (!pendingChunk) return;
    let cancelled = false;
    void pendingChunk.then(() => {
      if (!cancelled) chunkArrived((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [pendingChunk]);

  // Keep the hint honest: set on a real signed-in resolve, cleared on sign-out
  // so the next open of a signed-out browser goes straight to the front door
  // instead of flashing a shell it isn't entitled to.
  useEffect(() => {
    if (!isLoaded) return;
    writeAuthHint(Boolean(isSignedIn));
    if (isSignedIn && clerkUserId) writeHintedUser(clerkUserId);
    noteClerkSettled();
    // Clerk says signed OUT after the optimistic routes mounted: nothing the
    // cookie fetched for them may stay in memory.
    if (!isSignedIn) {
      queryClient.clear();
      dropPersisted();
    }
  }, [isLoaded, isSignedIn, clerkUserId]);

  // (#perf) A query that went out before Clerk refreshed the ~60 s session
  // cookie and got a 401 is asked again, once, when Clerk reports signed in.
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    return askForUnauthorizedAgain(queryClient);
  }, [isLoaded, isSignedIn]);

  // ⚠️ A PAGE CAN JOIN THE PREFETCH'S FAILURE, and would then sit on "Couldn't
  // load" for a valid session. Once Clerk has signed in, a first spine request
  // that failed, or fails after this point, is asked for again: one ask, never
  // a loop (the helper spells out what that costs).
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    return askForSpineAgainIfFailed(queryClient);
  }, [isLoaded, isSignedIn]);

  // (Q4) Who is signed in (`/me`) decides whether a plan control or its denial is
  // drawn. Asked here, once, under the key `useOwner` reads, so a page finds the
  // answer already there instead of drawing the denial while it loads.
  const meKnown = isLoaded ? Boolean(isSignedIn) : HAD_AUTH_HINT;
  useEffect(() => {
    if (!meKnown) return;
    void queryClient
      .fetchQuery({ queryKey: getGetMeQueryKey(), queryFn: () => getMe(), staleTime: 30 * 60_000, retry: false })
      // (Light and dark) The person's saved pick rides on /me; the browser's
      // memory painted first, the server's word settles it.
      .then((me) => confirmAppearance(me?.appearance))
      .catch(() => {
        /* a 401 before Clerk refreshes the cookie is asked again with the rest */
      });
  }, [meKnown]);

  // ⭐ OPTIMISTIC ROUTES. Clerk hasn't answered yet, but this browser has been
  // signed in before: mount the real routes NOW so each page's queries start at
  // once instead of ~1.5-2.5 s later, after Clerk's boot sequence. The API
  // authenticates with the same-origin `__session` cookie, not the Clerk
  // client, so those requests are already authorised.
  //
  // ⚠️ THE HINT GATES PIXELS, NEVER ENTITLEMENT. Every byte still needs the
  // server to accept the cookie. A stale hint costs a few 401s, then
  // (`isLoaded && !isSignedIn`, below) the cache is emptied and the visitor is
  // sent to /sign-in: no data outlives the answer.
  if (!isLoaded && !HAD_AUTH_HINT) return null;

  // Clerk has answered and the answer is no. Same redirect as before — it just
  // happens after the shell has painted rather than instead of it.
  if (isLoaded && !isSignedIn) return <Redirect to="/sign-in" />;

  // (Rebuild, Stage 1) An old URL whose page has been folded into its new home
  // lands there, query string kept. The table (`lib/legacyRoutes.ts`) holds a
  // route's redirect switched OFF until the stage that folds it, so a page is
  // never redirected away from content that exists nowhere else yet.
  const movedTo = oldRouteTarget(location, search);
  if (movedTo) return <Redirect to={movedTo} replace />;

  // (#perf) Mount the routes only once this page's chunk can render without
  // suspending. A `lazy()` that suspends costs a ~300 ms Suspense hold even
  // when the chunk lands in 20 ms; the layout + skeleton shown meanwhile is the
  // same frame the fallback would have painted. A failed load stops waiting.
  if (pendingChunk) {
    return (
      <AppLayout>
        <RouteFallback />
      </AppLayout>
    );
  }

  return (
    <AppLayout>
          <ThemeRepaint>
          <PageErrorBoundary resetKey={location}>
          <Suspense fallback={<RouteFallback />}>
          <Switch>
            <Route path="/home" component={DashboardPage} />
            <Route path="/watch" component={WatchPage} />
            <Route path="/banking" component={CommandCenterPage} />
            <Route path="/dashboard">
              <Redirect to="/home" />
            </Route>
            <Route path="/forecast">
              <ForecastPage mode="overall" screen />
            </Route>
            {/* Stage 7: the old Forecast pages land on /forecast (lib/legacyRoutes.ts has them live; these keep the paths declared). */}
            <Route path="/forecast/overview">
              <Redirect to="/forecast" />
            </Route>
            <Route path="/next/forecast">
              <Redirect to="/forecast" />
            </Route>
            <Route path="/review/categories" component={ReviewCategoriesPage} />
            <Route path="/transactions" component={RegisterPage} />
            <Route path="/amex" component={AmexPage} />
            <Route path="/amex/back" component={GetItBackPage} />
            <Route path="/debt" component={AvalanchePage} />
            <Route path="/avalanche" component={AvalanchePage} />
            <Route path="/bills" component={BillsPage} />
            <Route path="/bills/all">
              <Redirect to="/bills" />
            </Route>
            <Route path="/recurring">
              <Redirect to="/bills" />
            </Route>
            <Route path="/budget" component={BudgetPage} />
            <Route path="/mapping-rules" component={MappingRulesPage} />
            <Route path="/settings" component={SettingsPage} />
            <Route path="/next/dashboard">
              <Redirect to="/home" />
            </Route>
            <Route path="/plaid-oauth" component={PlaidOAuthPage} />
            <Route component={NotFound} />
          </Switch>
          </Suspense>
          </PageErrorBoundary>
          </ThemeRepaint>
    </AppLayout>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const { isLoaded, isSignedIn } = useAuth();
  const qc = useQueryClient();
  // (perf phase 2) Clerk says signed OUT, on ANY route (the front door included,
  // where ProtectedShell never mounts): nothing fetched early on the cookie stays.
  useEffect(() => {
    if (isLoaded && !isSignedIn) {
      qc.clear();
      dropLastKnown();
      dropPersisted();
      writeHintedUser(null); // nobody is signed in: another tab's late flush has no one to write for
    }
  }, [isLoaded, isSignedIn, qc]);
  const prevUserIdRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const fetchedFor = () =>
      qc.getQueryData<{ userId?: string }>(getGetMeQueryKey())?.userId ?? lastKnown()?.u ?? restoredUserId() ?? null;
    let stopSaving: (() => void) | null = null;
    let stopPersisting: (() => void) | null = null;
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      // Who this device's copy may paint for (read at the next open, before anything renders); signed out clears it (below), so a
      // late flush from another tab cannot write the previous person's copy back (queryPersistSave).
      if (userId) writeHintedUser(userId);
      // (perf phase 2) Clerk's first word too: what the cookie fetched early must be this user's (/me says whose).
      if (mustClearForClerkUser(prevUserIdRef.current, userId, fetchedFor())) {
        qc.clear();
        resetDataAsOf();
        dropLastKnown();
        dropPersisted();
      }
      // (PERF) Keep this person's last numbers on the device (lazy chunk).
      if (userId && userId !== prevUserIdRef.current) {
        stopSaving?.();
        void import("@/lib/lastKnownSave").then((m) => {
          stopSaving = m.persistLastKnown(qc, userId);
        });
        // (PERF) ... and the first screens of every main page (lib/queryPersist.ts), for this person only.
        stopPersisting?.();
        void import("@/lib/queryPersistSave").then((m) => {
          stopPersisting = m.persistQueries(qc, userId);
        });
      }
      // Signed out: nothing more is written for anyone (and what was kept went with the sign-out above).
      if (!userId) {
        stopPersisting?.();
        stopPersisting = null;
      }
      prevUserIdRef.current = userId;
    });
    // /me landing after Clerk's first word, for someone other than Clerk's user: empty the cache then.
    const offMe = qc.getQueryCache().subscribe((e) => {
      const meKey = getGetMeQueryKey();
      if (e.type !== "updated" || e.query.queryKey.length !== meKey.length || e.query.queryKey[0] !== meKey[0]) return;
      const who = prevUserIdRef.current;
      const me = fetchedFor();
      if (who && me && me !== who) {
        qc.clear();
        resetDataAsOf();
        dropPersisted();
      }
    });
    return () => {
      unsubscribe();
      offMe();
      stopSaving?.();
      stopPersisting?.();
    };
  }, [addListener, qc]);
  // (T1) Back to this tab: the balance reads older than a minute are asked again.
  useRefetchMoneyOnReturn();
  return null;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />

        <TooltipProvider>
          <Switch>
            <Route path="/" component={HomeRoute} />
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignUpPage} />
            <Route component={ProtectedShell} />
          </Switch>
          <Toaster />
          {/* (#357) Mounts a global listener that opens Plaid Link in
              update mode whenever any surface (sync-error toast,
              Settings → Recent activity row) dispatches the
              "plaid:reconnect" event for a specific itemId. */}
          <Suspense fallback={null}>
            <PlaidReconnectListener />
          </Suspense>
          {/* (#823) Non-intrusive "a new version is available" banner.
              Polls /api/version and prompts a one-click reload when a
              new bundle has been deployed. No-op in dev. */}
          <VersionUpdatePrompt />
          {/* (WN) What's new: greets each person once the page is quiet, until
              they press "I've read this" (recorded on the server). Tiny here;
              the notes and the sheet load at idle. Off in the test suite. */}
          <WhatsNewMount />
        </TooltipProvider>

      </QueryClientProvider>
    </ClerkProvider>
  );
}

// ⭐⭐ (Every click glides) Every <Link> and navigate() passes through here: a
// person's click into another page cross-fades (lib/motion.ts), waiting at
// most a moment for that page's chunk so the fade lands on the page itself.
const glideNav = makeGlideNav(whenRouteChunkLoaded, stripBase);

export default function App() {
  return (
    <WouterRouter base={basePath} aroundNav={glideNav}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}
