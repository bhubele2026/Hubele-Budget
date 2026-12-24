import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { householdToday } from "@/lib/householdDay";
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
  /** The household day (America/Chicago) it was written on: a new day wipes it, nothing restored is from yesterday. */
  d: string;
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
  "/api/banking/needs-you",
  "/api/amex/summary",
  "/api/amex/weekly-payoff",
  "/api/cards/get-it-back",
  "/api/bills/summary",
  "/api/watch",
  "/api/watch/record",
  "/api/watch/review",
  "/api/watch/learned",
  "/api/watch/fixes",
  "/api/watch/card-plan",
]);
const ALLOWED_PATTERNS: readonly RegExp[] = [/^\/api\/budget\/months\/\d{4}-\d{2}-\d{2}$/];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));
const isDay = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Rows per bucket on the Banking page's summary call (`pages/banking/reviewParams.ts` BANKING_PAGE; pinned by a test). */
const BANKING_SUMMARY_ROWS = 25;

/**
 * True when an answer under `key` may sit on disk. The key's first element is the endpoint URL (generated hooks).
 * Three endpoints are PARAM-AWARE, because the same URL also serves rows a pop-up or a pager opens:
 *   - the review COUNT (`["/api/categorization/review", "count"]`): the number only, never the review rows;
 *   - the Banking review: only the page's own SUMMARY call (a bounded window, `rowsPerBucket` 25, no bucket, kind,
 *     page or cursor: those are a pager's or a filter's rows);
 *   - transactions: only a main page's own first-screen window, by exact shape: Budget's biggest charges of the month
 *     (floor, limit 100) or Cards' week of charges (limit 100, its source scope). A pop-up's day rows, a drawer, a
 *     search, an open-ended list or an export never are.
 * (`/api/me` is NOT kept: it carries the person's name and email; the person is the Clerk id in the envelope.)
 */
export function persistable(key: readonly unknown[]): boolean {
  const url = key[0];
  if (typeof url !== "string") return false;
  if (url === "/api/categorization/review") return key.length === 2 && key[1] === "count";
  // (On its way) The chip's own answer (its total and held rows, the page's figure: it paints at once on a return visit). Only
  // the one call the chip, its pop-up and the Forecast's marked rows share (limit 100): nothing a person typed.
  if (url === "/api/forecast/on-its-way") {
    const p = key[1];
    return key.length === 2 && isRecord(p) && onlyKeys(p, ["limit"]) && p.limit === 100;
  }
  if (url === "/api/banking/review") {
    const p = key[1];
    return (
      key.length === 2 && isRecord(p) && onlyKeys(p, ["account", "from", "to", "rowsPerBucket"]) && isDay(p.from) && isDay(p.to) &&
      p.rowsPerBucket === BANKING_SUMMARY_ROWS && (p.account === undefined || typeof p.account === "string")
    );
  }
  if (url === "/api/transactions") {
    const p = key[1];
    if (key.length !== 2 || !isRecord(p) || !isDay(p.from) || !isDay(p.to) || p.limit !== 100) return false;
    if (onlyKeys(p, ["from", "to", "excludeTransfers", "minAmount", "limit"])) return p.excludeTransfers === true && p.minAmount === "50" && Object.keys(p).length === 5;
    return onlyKeys(p, ["from", "to", "limit", "source"]) && typeof p.source === "string" && Object.keys(p).length === 4;
  }
  return ALLOWED_URLS.has(url) || ALLOWED_PATTERNS.some((pt) => pt.test(url));
}

/** The person this open painted from (null when nothing was restored). */
let restoredUser: string | null = null;
/** Hash → the `dataUpdatedAt` a restored answer came back with: while a query still has it, no server answer has replaced it. */
const restored = new Map<string, number>();

export const restoredUserId = (): string | null => restoredUser;
/** Was `hash` put back from disk and not yet replaced by a server answer this visit? */
export const isRestoredUnconfirmed = (hash: string, dataUpdatedAt: number): boolean => restored.get(hash) === dataUpdatedAt;
/**
 * Is the answer under `key` (stamped `dataUpdatedAt`, from the hook's result) still the device's copy, not yet confirmed by
 * the server? One-shot effects (a "cleared" flag, a pay animation) must not run on such a copy.
 */
export function isRestoredAnswer(qc: QueryClient, key: QueryKey, dataUpdatedAt: number): boolean {
  const q = qc.getQueryCache().find({ queryKey: key, exact: true });
  return !!q && isRestoredUnconfirmed(q.queryHash, dataUpdatedAt);
}
/** Hash → the `dataUpdatedAt` of an answer a FETCH gave this visit (never `setQueryData`: a painted copy, an optimistic edit). */
const fetched = new Map<string, number>();
/** Was the answer now held under `hash` (stamped `dataUpdatedAt`) given by the server in this page view? */
export const isFetchedAnswer = (hash: string, dataUpdatedAt: number): boolean => fetched.get(hash) === dataUpdatedAt;

/** Start noting which answers a fetch gave (from the moment the client exists, so the lazy saver can tell them apart). */
export function trackFetched(qc: QueryClient): () => void {
  return qc.getQueryCache().subscribe((e) => {
    if (e.type !== "updated") return;
    // ⚠️ A restored answer whose refetch FAILED (500, 401, network) must not sit on the page as if it were current:
    // TanStack keeps the old data beside the error. Reset it, so the page shows its own loading / failed state.
    if (e.action.type === "error" && restored.get(e.query.queryHash) === e.query.state.dataUpdatedAt) {
      restored.delete(e.query.queryHash);
      queueMicrotask(() => void qc.resetQueries({ queryKey: e.query.queryKey, exact: true }));
      return;
    }
    if (e.action.type !== "success" || (e.action as { manual?: boolean }).manual) return;
    fetched.set(e.query.queryHash, e.query.state.dataUpdatedAt);
    restored.delete(e.query.queryHash);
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
    return { v: 1, b: s.b, u: s.u, w: Number(s.w) || 0, d: typeof s.d === "string" ? s.d : "", e: s.e as PersistedEntry[] };
  } catch {
    return null;
  }
}

/** An entry that is well formed, allowed, and no older than a day. */
export function goodEntry(e: PersistedEntry, now: number): boolean {
  return (
    !!e && Array.isArray(e.k) && persistable(e.k) && e.d !== undefined && e.d !== null &&
    typeof e.t === "number" && e.t > 0 && e.t <= now + 60_000 && now - e.t < MAX_AGE_MS &&
    // A figure from another household day is not "last time's screen": "today", "this week" and the rolling windows moved.
    householdToday(new Date(e.t)) === householdToday(new Date(now))
  );
}

/**
 * Put the last visit's answers back into `qc` BEFORE the first render, marked stale (so each mounting page asks the
 * server again once, in the background). Returns how many were restored. Never throws.
 */
export function restoreQueries(
  qc: QueryClient,
  who: { userId: string | null; online?: boolean },
  now: number = Date.now(),
  build: string = APP_VERSION,
): number {
  let n = 0;
  try {
    // Offline: the refetch would only pause, and nothing would say these figures are old. Open as a normal load.
    if (who.online === false || (who.online === undefined && typeof navigator !== "undefined" && navigator.onLine === false)) return 0;
    const store = readStore(localStorage.getItem(PERSIST_KEY), now, build);
    if (!store) {
      // Not ours to read (another build, corrupt, over-sized): leave nothing behind that could be read later.
      if (localStorage.getItem(PERSIST_KEY) !== null) dropPersisted();
      return 0;
    }
    // Nothing paints before we know whose it is: only the person this browser last resolved as signed in may read it.
    if (!who.userId || store.u !== who.userId) {
      dropPersisted();
      return 0;
    }
    if (store.d !== householdToday(new Date(now))) {
      dropPersisted();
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

const AUTH_USER_KEY = "h2:auth-user";
/** The Clerk user id this browser last resolved as signed in (beside the `h2:auth-hint`): who the device's copy may paint for. */
export function readHintedUser(): string | null {
  try {
    return window.localStorage.getItem(AUTH_USER_KEY) || null;
  } catch {
    return null;
  }
}
export function writeHintedUser(userId: string | null | undefined): void {
  try {
    if (userId) window.localStorage.setItem(AUTH_USER_KEY, userId);
    else window.localStorage.removeItem(AUTH_USER_KEY);
  } catch {
    /* storage unavailable */
  }
}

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
