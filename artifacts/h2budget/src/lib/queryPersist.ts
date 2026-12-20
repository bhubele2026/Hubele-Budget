import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { APP_VERSION } from "./version";

/**
 * ⭐ (PERF) THE LAST VISIT'S ANSWERS, KEPT ON THIS DEVICE, SO A RETURN OPEN PAINTS REAL CONTENT AT ONCE.
 *
 * "There better be no load time." Every page used to start from an empty cache and wait for its API calls, so a
 * second open of Budget cost the same skeleton as the first. The first screen of each main page is kept in this
 * browser (localStorage, one key) and put back into the query cache before the first render; the page paints it and
 * asks the server again in the background, and a figure that changed rolls into place with the app's own calm roll.
 *
 * ⚠️ THIS IS HOUSEHOLD MONEY DATA ON A BROWSER THAT MAY BE SHARED, so the rules are strict and tested:
 *   - ONLY what a main page already shows on open, by an allow-list of endpoints (`persistable`); never a raw
 *     transaction list, a search, an export, a pop-up's rows, a bank login, anything not named there.
 *   - Under ONE key, for ONE signed-in person (their Clerk id is in the envelope). It is wiped on sign-out
 *     (`dropPersisted`, from App.tsx), when Clerk names someone else, when the app's build changes (`b`), and a day
 *     after each answer was fetched (`MAX_AGE_MS`, per answer, not per save).
 *   - It only opens when this browser was signed in before (the auth hint): a hint gates pixels, never entitlement,
 *     and the server still answers every refetch.
 *   - A restored answer is MARKED STALE (`invalidate`), so every page that mounts asks again once, in the background;
 *     it is never "fresh". A write anywhere (any successful mutation) drops every restored answer that has not been
 *     confirmed by the server this visit, from memory's stale mark and from disk, so a value a mutation invalidated can
 *     never come back (`queryPersistSave.ts`).
 *   - Corrupt, unreadable, over-sized or blocked storage opens exactly as before: a normal load, never a blank page.
 * Nothing here computes or changes a figure. The writing half lives in a lazy chunk (`queryPersistSave.ts`).
 */
export const PERSIST_KEY = "h2:qc:v1";
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** The whole store, serialized: a bigger one is not read (and the saver never writes one). */
export const MAX_STORE_BYTES = 1_500_000;
/** One answer, serialized: a bigger one is a list, not a first screen. */
export const MAX_ENTRY_BYTES = 160_000;

export interface PersistedEntry {
  /** The query key (JSON). */
  k: QueryKey;
  /** The server's answer. */
  d: unknown;
  /** When the server gave it (ms): its age is measured from here. */
  t: number;
}
export interface PersistedStore {
  v: 1;
  /** The build that wrote it: another build never reads it. */
  b: string;
  /** The signed-in person it belongs to. */
  u: string;
  /** When it was last written. */
  w: number;
  e: PersistedEntry[];
}

/**
 * What is allowed on disk: the endpoints a main page reads to paint its first screen (Overview, Banking, Cards,
 * Budget, Debt, Forecast, Watch). An exact URL, or a pattern for a few that carry an id. EVERYTHING ELSE IS EXCLUDED:
 * open-ended transaction lists and searches, the rows behind a figure, the review's rows, rules, proposed fixes, imports,
 * bank links' tokens, Ask H2's history (questions a person typed), What's new, a goal's moves.
 */
const ALLOWED_URLS: ReadonlySet<string> = new Set([
  "/api/spine",
  "/api/me",
  "/api/settings",
  "/api/budget/categories",
  "/api/budget/weekly-split",
  "/api/budget/picture",
  "/api/debts",
  "/api/debts/balance-history",
  "/api/plaid/items",
  "/api/plaid/liability-accounts",
  "/api/avalanche/settings",
  "/api/avalanche/extra",
  "/api/avalanche/weekly",
  "/api/avalanche/weekly/picture",
  "/api/forecast",
  "/api/forecast/cash-signal",
  "/api/recurring-items",
  "/api/banking/review",
  "/api/banking/needs-you",
  "/api/amex/summary",
  "/api/amex/weekly-payoff",
  "/api/bills/summary",
  "/api/watch",
  "/api/watch/record",
  "/api/watch/morning",
  "/api/watch/review",
  "/api/watch/brain",
  "/api/watch/learned",
  "/api/watch/fixes",
]);
const ALLOWED_PATTERNS: readonly RegExp[] = [/^\/api\/budget\/months\/\d{4}-\d{2}-\d{2}$/];

/**
 * True when an answer under `key` may sit on disk. The key's first element is the endpoint URL (generated hooks).
 * Two endpoints need their params read: the review COUNT (`["/api/categorization/review", "count"]`: the number only,
 * never the review rows) and a transactions window, which is only a page's first screen: a bounded window
 * (both dates), a page of at most 100 rows, no search. A search, an open-ended list or an export never is.
 */
export function persistable(key: readonly unknown[]): boolean {
  const url = key[0];
  if (typeof url !== "string") return false;
  if (url === "/api/categorization/review") return key.length === 2 && key[1] === "count";
  if (url === "/api/transactions") {
    const p = key[1] as { from?: unknown; to?: unknown; limit?: unknown; search?: unknown } | undefined;
    return (
      key.length === 2 && !!p && typeof p.from === "string" && !!p.from && typeof p.to === "string" && !!p.to &&
      typeof p.limit === "number" && p.limit <= 100 && !p.search
    );
  }
  return ALLOWED_URLS.has(url) || ALLOWED_PATTERNS.some((p) => p.test(url));
}

/** The person this open painted from (null when nothing was restored). */
let restoredUser: string | null = null;
/** Hash → the `dataUpdatedAt` a restored answer came back with: while a query still has it, no server answer has replaced it. */
const restored = new Map<string, number>();

export const restoredUserId = (): string | null => restoredUser;
/** Was `hash` put back from disk and not yet replaced by a server answer this visit? */
export const isRestoredUnconfirmed = (hash: string, dataUpdatedAt: number): boolean => restored.get(hash) === dataUpdatedAt;
/** Hash → the `dataUpdatedAt` of an answer a FETCH gave this visit (never `setQueryData`: a painted copy, an optimistic edit). */
const fetched = new Map<string, number>();
/** Was the answer now held under `hash` (stamped `dataUpdatedAt`) given by the server in this page view? */
export const isFetchedAnswer = (hash: string, dataUpdatedAt: number): boolean => fetched.get(hash) === dataUpdatedAt;

/** Start noting which answers a fetch gave (from the moment the client exists, so the lazy saver can tell them apart). */
export function trackFetched(qc: QueryClient): () => void {
  return qc.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" || e.action.type !== "success" || (e.action as { manual?: boolean }).manual) return;
    fetched.set(e.query.queryHash, e.query.state.dataUpdatedAt);
  });
}

/** A copy painted another way (Home's last spine, lib/lastKnown.ts) is just as unconfirmed: record it as restored. */
export function noteRestored(qc: QueryClient, key: QueryKey): void {
  const q = qc.getQueryCache().find({ queryKey: key, exact: true });
  if (q && q.state.data !== undefined) restored.set(q.queryHash, q.state.dataUpdatedAt);
}

/** Parse and check a stored envelope; null for anything that is not a good one for this build and moment. */
export function readStore(raw: string | null, now: number, build: string = APP_VERSION): PersistedStore | null {
  if (!raw || raw.length > MAX_STORE_BYTES) return null;
  try {
    const s = JSON.parse(raw) as Partial<PersistedStore> | null;
    if (!s || s.v !== 1 || s.b !== build || typeof s.u !== "string" || !s.u || !Array.isArray(s.e)) return null;
    return { v: 1, b: s.b, u: s.u, w: Number(s.w) || 0, e: s.e as PersistedEntry[] };
  } catch {
    return null;
  }
}

/** An entry that is well formed, allowed, and no older than a day. */
export function goodEntry(e: PersistedEntry, now: number): boolean {
  return (
    !!e && Array.isArray(e.k) && persistable(e.k) && e.d !== undefined && e.d !== null &&
    typeof e.t === "number" && e.t > 0 && e.t <= now + 60_000 && now - e.t < MAX_AGE_MS
  );
}

/**
 * Put the last visit's answers back into `qc` BEFORE the first render, marked stale (so each mounting page asks the
 * server again once, in the background). Returns how many were restored. Never throws.
 */
export function restoreQueries(qc: QueryClient, now: number = Date.now(), build: string = APP_VERSION): number {
  let n = 0;
  try {
    const store = readStore(localStorage.getItem(PERSIST_KEY), now, build);
    if (!store) {
      // Not ours to read (another build, corrupt, over-sized): leave nothing behind that could be read later.
      if (localStorage.getItem(PERSIST_KEY) !== null) dropPersisted();
      return 0;
    }
    for (const e of store.e) {
      if (!goodEntry(e, now)) continue;
      if (qc.getQueryState(e.k)?.data !== undefined) continue; // something fresher is already in memory
      qc.setQueryData(e.k, e.d, { updatedAt: e.t });
      const q = qc.getQueryCache().find({ queryKey: e.k, exact: true });
      if (!q) continue;
      q.invalidate();
      restored.set(q.queryHash, q.state.dataUpdatedAt);
      n += 1;
    }
    if (n > 0) restoredUser = store.u;
  } catch {
    /* storage blocked or unreadable: open as before */
  }
  return n;
}

let retired = false;
/**
 * This tab runs an older build than the one now served (`/api/version`): its copy is wiped and it writes nothing more, so
 * the new build never meets answers shaped by the old one (a changed field would read as a missing figure).
 */
export function retirePersistence(): void {
  retired = true;
  dropPersisted();
}
export const persistenceRetired = (): boolean => retired;

/** Wipe the device's copy (sign-out, another person, a build change, a corrupt store). */
export function dropPersisted(): void {
  restoredUser = null;
  restored.clear();
  try {
    localStorage.removeItem(PERSIST_KEY);
  } catch {
    /* nothing kept */
  }
}
