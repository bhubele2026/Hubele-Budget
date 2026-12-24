import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act, cleanup } from "@testing-library/react";
import React from "react";

/**
 * ⭐ THE ROUTES DO NOT WAIT FOR CLERK WHEN THIS BROWSER WAS SIGNED IN BEFORE.
 *
 * `h2:auth-hint` set + Clerk still booting → the real route mounts and its
 * query goes out at once (the API reads the `__session` cookie, not Clerk).
 * Clerk then answering SIGNED OUT clears the hint and the cache and sends the
 * visitor to /sign-in: no data outlives the answer.
 */

const auth = vi.hoisted(() => ({ isLoaded: false, isSignedIn: false as boolean | undefined }));
const pageFetch = vi.hoisted(() => vi.fn());
const chunk = vi.hoisted(() => ({ wait: null as Promise<void> | null }));
const pay = vi.hoisted(() => ({ warm: vi.fn() }));
const api = vi.hoisted(() => ({ getSpine: vi.fn(() => new Promise(() => {})) }));
const warm = vi.hoisted(() => ({ route: vi.fn() }));
const clerk = vi.hoisted(() => ({ user: null as string | null }));

vi.mock("@clerk/react", () => ({
  ClerkProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Show: () => null,
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn }),
  // Like clerk-js: a new listener hears the current state once.
  useClerk: () => ({
    addListener: (cb: (r: { user: { id: string } | null }) => void) => {
      if (clerk.user) queueMicrotask(() => cb({ user: { id: clerk.user! } }));
      return () => {};
    },
  }),
}));
vi.mock("@clerk/react/internal", () => ({ publishableKeyFromHost: () => "pk_test_x" }));
vi.mock("@clerk/themes", () => ({ shadcn: {} }));
vi.mock("@workspace/api-client-react", () => ({
  getSpine: api.getSpine,
  getMe: vi.fn(() => new Promise(() => {})),
  getGetMeQueryKey: () => ["/api/me"],
  getGetSpineQueryKey: () => ["/api/spine"],
}));
vi.mock("./lib/warmRoutes", () => ({ warmRoute: warm.route }));
vi.mock("./components/layout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}));
vi.mock("./lib/routePrefetch", async () => {
  const { useQuery } = await import("@tanstack/react-query");
  const Page = () => {
    // An answer the app may keep on this device (lib/queryPersist.ts).
    const q = useQuery({ queryKey: ["/api/budget/categories"], queryFn: pageFetch, retry: false });
    return <div data-testid="page-amex">{q.data ? `data:${q.data}` : "loading"}</div>;
  };
  const page = () => Promise.resolve({ default: Page });
  const names = [
    "importCommandCenter", "importForecast", "importForecastOverview",
    "importAvalanche", "importReviewCategories",
    "importTransactions", "importRegister", "importBills", "importBillsOverview", "importBudget",
    "importAllowances", "importSpendingPeriod", "importMappingRules",
    "importSettings", "importNextForecast",
  ];
  const out: Record<string, unknown> = { prefetchRoute: () => {}, whenRouteChunkLoaded: () => chunk.wait, importAmex: page, importWatch: page, importGetItBack: page };
  for (const n of names) out[n] = page;
  return out;
});
vi.mock("./pages/next/Dashboard", () => ({ default: () => <div data-testid="page-home" />, warmPayThisWeek: pay.warm }));
vi.mock("./pages/auth", () => ({
  SignInPage: () => <div data-testid="page-sign-in" />,
  SignUpPage: () => <div data-testid="page-sign-up" />,
}));
vi.mock("./pages/plaid-oauth", () => ({ default: () => null }));
vi.mock("./pages/not-found", () => ({ default: () => <div data-testid="page-not-found" /> }));
vi.mock("@/components/ui/toaster", () => ({ Toaster: () => null }));
vi.mock("@/components/plaid-reconnect-listener", () => ({ PlaidReconnectListener: () => null }));
vi.mock("@/components/version-update-prompt", () => ({ VersionUpdatePrompt: () => null }));
vi.mock("@/lib/mutationInvalidation", () => ({ onWriteSuccess: () => {} }));
// The saver halves load lazily on a signed-in listener call; nothing here reads what they write.
vi.mock("@/lib/lastKnownSave", () => ({ persistLastKnown: () => () => {} }));
vi.mock("@/lib/queryPersistSave", () => ({ persistQueries: () => () => {} }));

async function boot(path: string, hint: boolean, cookie = false, store?: unknown, hintUser: string | null = "user_a") {
  vi.resetModules();
  window.localStorage.clear();
  if (hint) window.localStorage.setItem("h2:auth-hint", "1");
  if (hint && hintUser) window.localStorage.setItem("h2:auth-user", hintUser);
  if (store) window.localStorage.setItem("h2:qc:v1", JSON.stringify(store));
  document.cookie = cookie ? "__session=jwt; path=/" : "__session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  window.history.pushState({}, "", path);
  const { default: App } = await import("./App");
  return render(<App />);
}

beforeEach(() => {
  auth.isLoaded = false;
  auth.isSignedIn = false;
  chunk.wait = null;
  pageFetch.mockReset();
  pageFetch.mockResolvedValue("rows");
  pay.warm.mockReset();
  warm.route.mockReset();
  clerk.user = null;
  api.getSpine.mockReset();
  api.getSpine.mockImplementation(() => new Promise(() => {}));
});

afterEach(cleanup);

describe("optimistic routes", () => {
  it("hint set + Clerk not loaded: the page renders and its query fires", async () => {
    await boot("/amex", true);
    expect(await screen.findByTestId("page-amex")).toBeTruthy();
    expect(screen.queryByTestId("route-loading")).toBeNull();
    await waitFor(() => expect(pageFetch).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("data:rows")).toBeTruthy();
  });

  it("holds the routes (layout + skeleton, no Suspense) until the page chunk is in", async () => {
    let arrive: () => void = () => {};
    chunk.wait = new Promise<void>((r) => (arrive = r));
    await boot("/amex", true);
    expect(await screen.findByTestId("route-loading")).toBeTruthy();
    expect(pageFetch).not.toHaveBeenCalled();
    chunk.wait = null;
    await act(async () => arrive());
    expect(await screen.findByTestId("page-amex")).toBeTruthy();
    await waitFor(() => expect(pageFetch).toHaveBeenCalledTimes(1));
  });

  it("no hint + Clerk not loaded: nothing renders (slow-but-correct front door)", async () => {
    await boot("/amex", false);
    await act(async () => {});
    expect(screen.queryByTestId("page-amex")).toBeNull();
    expect(pageFetch).not.toHaveBeenCalled();
  });

  it("'/' with the hint goes straight to the landing", async () => {
    await boot("/", true);
    expect(await screen.findByTestId("page-home")).toBeTruthy();
  });

  it("Clerk loads signed OUT: hint cleared, cache cleared, sent to sign-in, no data left", async () => {
    const view = await boot("/amex", true);
    expect(await screen.findByText("data:rows")).toBeTruthy();
    const qc = (window as unknown as { __qc: { getQueryCache: () => { getAll: () => unknown[] } } }).__qc;
    expect(qc.getQueryCache().getAll().length).toBeGreaterThan(0);

    auth.isLoaded = true;
    auth.isSignedIn = false;
    const { default: App } = await import("./App");
    view.rerender(<App />);

    expect(await screen.findByTestId("page-sign-in")).toBeTruthy();
    expect(screen.queryByText("data:rows")).toBeNull();
    expect(window.localStorage.getItem("h2:auth-hint")).toBeNull();
    await waitFor(() => expect(qc.getQueryCache().getAll().length).toBe(0));
  });
});

/**
 * (perf phase 2) THE OPEN DOES NOT WAIT FOR CLERK-JS TO ASK FOR THE SPINE when a
 * session cookie is there, even with no hint; nothing is SHOWN before Clerk answers,
 * a first visitor (no cookie) asks for nothing, and Clerk answering signed out
 * empties the cache on any route, the front door included.
 */
describe("the landing's early start", () => {
  it("hint: the spine and 'Pay this week' start at load, before Clerk", async () => {
    await boot("/home", true);
    expect(api.getSpine).toHaveBeenCalledTimes(1);
    expect(pay.warm).toHaveBeenCalledTimes(1);
  });

  it("no hint but a session cookie: they start at load too, and nothing renders before Clerk", async () => {
    await boot("/home", false, true);
    expect(api.getSpine).toHaveBeenCalledTimes(1);
    expect(pay.warm).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(screen.queryByTestId("page-home")).toBeNull();
  });

  it("no hint and no cookie (a first visit): nothing is asked", async () => {
    await boot("/home", false, false);
    expect(api.getSpine).not.toHaveBeenCalled();
    expect(pay.warm).not.toHaveBeenCalled();
  });

  it("not the landing: no early spine (the page's own data goes first)", async () => {
    await boot("/amex", false, true);
    expect(api.getSpine).not.toHaveBeenCalled();
  });

  it("cookie, then Clerk says signed OUT on the front door: the early answer is dropped", async () => {
    api.getSpine.mockImplementation(() => Promise.resolve({ spine: true }) as never);
    const view = await boot("/", false, true);
    const qc = (window as unknown as { __qc: { getQueryCache: () => { getAll: () => unknown[] } } }).__qc;
    await waitFor(() => expect(qc.getQueryCache().getAll().length).toBeGreaterThan(0));
    auth.isLoaded = true;
    auth.isSignedIn = false;
    const { default: App } = await import("./App");
    view.rerender(<App />);
    await waitFor(() => expect(qc.getQueryCache().getAll().length).toBe(0));
  });

  it("cookie + Clerk signs in: the landing reads the spine already asked for (no second request)", async () => {
    api.getSpine.mockImplementation(() => Promise.resolve({ spine: true }) as never);
    const view = await boot("/home", false, true);
    auth.isLoaded = true;
    auth.isSignedIn = true;
    const { default: App } = await import("./App");
    view.rerender(<App />);
    expect(await screen.findByTestId("page-home")).toBeTruthy();
    expect(api.getSpine).toHaveBeenCalledTimes(1);
  });

  it("cookie + a 401 before Clerk refreshed it: asked once more when Clerk signs in", async () => {
    api.getSpine.mockImplementationOnce(() => Promise.reject(Object.assign(new Error("401"), { status: 401 })) as never);
    api.getSpine.mockImplementation(() => Promise.resolve({ spine: true }) as never);
    const view = await boot("/home", false, true);
    await act(async () => {});
    auth.isLoaded = true;
    auth.isSignedIn = true;
    const { default: App } = await import("./App");
    view.rerender(<App />);
    await waitFor(() => expect(api.getSpine).toHaveBeenCalledTimes(2));
  });
});

/**
 * ⭐ (PERF) A RETURN OPEN PAINTS THE LAST VISIT AT ONCE (lib/queryPersist.ts), and a direct open asks for its page's reads
 * at load. What is on the device is wiped by sign-out, another person, another build and a day's age.
 */
const kept = (over: Record<string, unknown> = {}) => ({
  v: 1,
  b: "dev",
  u: "user_a",
  w: Date.now(),
  d: householdToday(new Date()),
  e: [{ k: ["/api/budget/categories"], d: "kept", t: Date.now() - 60_000 }],
  ...over,
});

import { householdToday } from "@/lib/householdDay";

describe("a return open", () => {
  it("paints the kept answer on the FIRST frame, asks again in the background, and the fresh one replaces it", async () => {
    let answer: (v: string) => void = () => {};
    pageFetch.mockImplementation(() => new Promise<string>((r) => (answer = r)));
    await boot("/amex", true, false, kept());
    expect(await screen.findByText("data:kept")).toBeTruthy();
    expect(screen.queryByText("loading")).toBeNull();
    await waitFor(() => expect(pageFetch).toHaveBeenCalledTimes(1)); // kept 1 min ago, staleTime 5 min: still asked once
    await act(async () => answer("fresh"));
    expect(await screen.findByText("data:fresh")).toBeTruthy();
  });

  it("a store from another build, one a day old, and one with no hint is never read", async () => {
    await boot("/amex", true, false, kept({ b: "another-build" }));
    expect(await screen.findByText("data:rows")).toBeTruthy(); // the normal load
    expect(window.localStorage.getItem("h2:qc:v1")).toBeNull();
    cleanup();

    pageFetch.mockImplementation(() => new Promise(() => {}));
    await boot("/amex", true, false, kept({ e: [{ k: ["/api/budget/categories"], d: "kept", t: Date.now() - 25 * 3_600_000 }] }));
    expect(await screen.findByText("loading")).toBeTruthy();
    cleanup();

    await boot("/amex", false, true, kept());
    await act(async () => {});
    expect(screen.queryByText("data:kept")).toBeNull();
  });

  it("a copy kept for someone other than the person this browser last resolved is NEVER painted (not even the first frame), and is wiped", async () => {
    pageFetch.mockImplementation(() => new Promise(() => {}));
    const view = await boot("/amex", true, false, kept(), "user_b"); // kept for user_a, the hint says user_b
    expect(screen.queryByText("data:kept")).toBeNull();
    expect(await screen.findByText("loading")).toBeTruthy();
    expect(window.localStorage.getItem("h2:qc:v1")).toBeNull();
    view.unmount();
    // A hint from before the person was recorded reads nothing either.
    await boot("/amex", true, false, kept(), null);
    expect(screen.queryByText("data:kept")).toBeNull();
    expect(window.localStorage.getItem("h2:qc:v1")).toBeNull();
  });

  it("a copy from an earlier household day is never painted", async () => {
    pageFetch.mockImplementation(() => new Promise(() => {}));
    await boot("/amex", true, false, kept({ d: "2020-01-01" }));
    expect(screen.queryByText("data:kept")).toBeNull();
    expect(window.localStorage.getItem("h2:qc:v1")).toBeNull();
  });

  it("Clerk signed OUT: the device's copy goes with the cache", async () => {
    pageFetch.mockImplementation(() => new Promise(() => {}));
    const view = await boot("/amex", true, false, kept());
    expect(await screen.findByText("data:kept")).toBeTruthy();
    expect(window.localStorage.getItem("h2:qc:v1")).not.toBeNull();
    auth.isLoaded = true;
    auth.isSignedIn = false;
    const { default: App } = await import("./App");
    view.rerender(<App />);
    expect(await screen.findByTestId("page-sign-in")).toBeTruthy();
    expect(window.localStorage.getItem("h2:qc:v1")).toBeNull();
  });

  it("Clerk names ANOTHER person than the kept copy's: it is emptied and wiped, never shown to them", async () => {
    pageFetch.mockImplementation(() => new Promise(() => {}));
    clerk.user = "user_b";
    await boot("/amex", true, false, kept()); // kept for user_a
    await waitFor(() => expect(screen.queryByText("data:kept")).toBeNull());
    expect(window.localStorage.getItem("h2:qc:v1")).toBeNull();
  });

  it("Clerk names the SAME person: the kept copy stays", async () => {
    pageFetch.mockImplementation(() => new Promise(() => {}));
    clerk.user = "user_a";
    await boot("/amex", true, false, kept());
    await act(async () => {});
    expect(screen.getByText("data:kept")).toBeTruthy();
  });
});

describe("a direct open asks for its page's reads at load", () => {
  it("a main page: with the hint, or with a session cookie", async () => {
    await boot("/budget", true);
    expect(warm.route).toHaveBeenCalledWith(expect.anything(), "/budget");
    cleanup();
    warm.route.mockReset();
    await boot("/debt", false, true);
    expect(warm.route).toHaveBeenCalledWith(expect.anything(), "/debt");
  });
  it("the landing reads its cards' queries at load too", async () => {
    await boot("/home", true);
    expect(warm.route).toHaveBeenCalledWith(expect.anything(), "/home");
  });
  it("a first visit (no hint, no cookie) asks for nothing", async () => {
    await boot("/budget", false, false);
    expect(warm.route).not.toHaveBeenCalled();
  });
});
