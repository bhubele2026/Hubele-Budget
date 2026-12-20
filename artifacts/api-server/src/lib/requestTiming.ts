// ⭐ (PERF-0) WHERE ONE REQUEST'S TIME WENT — measured, always on, cheap.
//
// Every /api request runs inside a small per-request store (AsyncLocalStorage)
// that adds up, for that request only:
//   - db       — time inside `pool.query` once a connection was in hand, and
//                how many queries ran (summed: queries fired together overlap,
//                so the sum can exceed the request's wall time);
//   - poolwait — time spent waiting for the pool to hand out a connection;
//   - ledger   — forecast-ledger builds this request started, and their time
//                (a 90-day build that awaits the weekly avalanche's 400-day base
//                includes the base's time);
//   - base400  — the 400-day base builds among them, and their time;
//   - share    — builds this request JOINED instead of starting
//                (`lib/ledgerShare.ts`; the build counts for its starter);
//   - auth     — time in Clerk's middleware and `requireAuth`;
//   - named spans (`timed()`), e.g. each branch of the spine.
// The response carries it as a `Server-Timing` header (same origin, so the
// browser's resource timing can read it), and one debug log line repeats it.
//
// ⚠️ NO SECRETS AND NO AMOUNTS: only durations, counts and fixed names go in.
// Nothing here reads a figure, and no figure reads anything here.
//
// Attribution: work counts for the request whose async context started it. A
// query issued with no store (a background job) is not counted anywhere. A
// query inside `db.transaction` runs on a checked-out client and is not counted
// (its connect wait is).

import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import { appendFileSync } from "node:fs";
import { internalCaller } from "./internalCaller";
import type { Request, Response, NextFunction, RequestHandler } from "express";

export interface RequestTiming {
  start: number;
  queries: number;
  dbMs: number;
  poolWaits: number;
  poolWaitMs: number;
  ledgerBuilds: number;
  ledgerMs: number;
  baseBuilds: number;
  baseMs: number;
  shareJoined: number;
  authMs: number;
  /** (PERF) Ledger-cache reads served from the cache / built (`lib/ledgerCache.ts`). */
  cacheHits: number;
  cacheMisses: number;
  /** Named spans in first-seen order (name → summed ms). */
  spans: Map<string, number>;
  /** The request's method ("" outside a request handler). */
  method: string;
  /**
   * (PERF) Values read once per request (the household's data revision). Only a
   * GET/HEAD keeps them, and any write the request makes (an INSERT / UPDATE /
   * DELETE through the pool, or a checked-out client for a transaction) clears
   * them, so a request never reads its own write through an older memo.
   */
  memo: Map<string, Promise<unknown>>;
  /**
   * (PERF) Background work (the ledger re-warm): at most this many of its queries at once, while any live request is
   * in flight none are throttled (a live request may be waiting on this very build).
   */
  queryLimit?: number;
}

let liveRequests = 0;
/** (PERF) API requests being served right now (background work waits for zero). */
export function liveRequestsInFlight(): number {
  return liveRequests;
}

/** (PERF) Queries the server's own page warm may have in flight at once (the ledger re-warm's limit). */
export const INTERNAL_QUERY_LIMIT = 2;

type Gate = { active: number; waiting: Array<() => void> };
const gates = new Map<RequestTiming, Gate>();
/** Wait for a query slot under the store's limit; none is waited for while a live request is in flight. */
function acquireSlot(s: RequestTiming): Promise<void> | null {
  let g = gates.get(s);
  if (!g) gates.set(s, (g = { active: 0, waiting: [] }));
  const gate = g;
  if (gate.active < (s.queryLimit ?? Infinity) || liveRequests > 0) {
    gate.active += 1;
    return null;
  }
  return new Promise<void>((resolve) =>
    gate.waiting.push(() => {
      gate.active += 1;
      resolve();
    }),
  );
}
function releaseSlot(s: RequestTiming): void {
  const g = gates.get(s);
  if (!g) return;
  g.active -= 1;
  const next = g.waiting.shift();
  if (next) next();
  else if (g.active <= 0) gates.delete(s);
}
/** A live request arrived: every throttled background query may go now. */
function wakeThrottled(): void {
  for (const g of gates.values()) while (g.waiting.length) g.waiting.shift()!();
}

const als = new AsyncLocalStorage<RequestTiming>();

export function newRequestTiming(): RequestTiming {
  return {
    start: performance.now(),
    queries: 0,
    dbMs: 0,
    poolWaits: 0,
    poolWaitMs: 0,
    ledgerBuilds: 0,
    ledgerMs: 0,
    baseBuilds: 0,
    baseMs: 0,
    shareJoined: 0,
    authMs: 0,
    cacheHits: 0,
    cacheMisses: 0,
    spans: new Map(),
    method: "",
    memo: new Map(),
  };
}

/**
 * (PERF) `read()` once per GET request under `key`, shared by every caller in
 * that request; outside a request, or on a write request, it runs every time.
 */
export function requestMemo<T>(key: string, read: () => Promise<T>): Promise<T> {
  const s = als.getStore();
  if (!s || (s.method !== "GET" && s.method !== "HEAD")) return read();
  const have = s.memo.get(key);
  if (have) return have as Promise<T>;
  const p = read();
  s.memo.set(key, p);
  // A failed read is not kept.
  p.catch(() => {
    if (s.memo.get(key) === p) s.memo.delete(key);
  });
  return p;
}

/** A ledger-cache read in this request: served from the cache, or built. */
export function noteCacheRead(hit: boolean): void {
  const s = als.getStore();
  if (!s) return;
  if (hit) s.cacheHits += 1;
  else s.cacheMisses += 1;
}

/** Any statement that may write (a CTE that writes included); a false positive only clears the memo. */
const WRITE_SQL = /\b(insert\s+into|update\s+\S+\s+set|delete\s+from|merge\s+into|truncate)\b/i;
const textOf = (arg: unknown): string =>
  typeof arg === "string" ? arg : arg && typeof arg === "object" && typeof (arg as { text?: unknown }).text === "string" ? (arg as { text: string }).text : "";

/** The current request's store, or undefined outside a request. */
export function currentTiming(): RequestTiming | undefined {
  return als.getStore();
}

/** Run `fn` with `store` as the current request's timing (tests and the middleware). */
export function runWithTiming<T>(store: RequestTiming, fn: () => T): T {
  return als.run(store, fn);
}

/** Add `ms` to a named span of the current request (no-op outside one). */
export function addSpan(name: string, ms: number): void {
  const s = als.getStore();
  if (!s) return;
  s.spans.set(name, (s.spans.get(name) ?? 0) + ms);
}

/**
 * Time a promise as a named span of the current request. The promise itself is
 * returned unchanged in behaviour (same value, same rejection).
 */
export function timed<T>(name: string, p: Promise<T>): Promise<T> {
  const s = als.getStore();
  if (!s) return p;
  const t0 = performance.now();
  const done = () => {
    s.spans.set(name, (s.spans.get(name) ?? 0) + (performance.now() - t0));
  };
  p.then(done, done);
  return p;
}

/** A forecast ledger build started in this request: call the returned function when it settles. */
export function startLedgerBuild(base: boolean): () => void {
  const s = als.getStore();
  if (!s) return () => {};
  const t0 = performance.now();
  if (base) s.baseBuilds += 1;
  else s.ledgerBuilds += 1;
  return () => {
    const ms = performance.now() - t0;
    if (base) s.baseMs += ms;
    else s.ledgerMs += ms;
  };
}

/** This request awaited a build another request started (`shareInFlight`). */
export function noteShareJoined(): void {
  const s = als.getStore();
  if (s) s.shareJoined += 1;
}

/** Add time spent authenticating (Clerk middleware, requireAuth). */
export function addAuthMs(ms: number): void {
  const s = als.getStore();
  if (s) s.authMs += ms;
}

// ── THE POOL ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

type QueryRec = { wait: number };
/** Set synchronously while `pool.query` runs its own `connect`, so that wait is known to the query. */
let pendingQuery: QueryRec | null = null;

interface PoolLike {
  query: (...args: unknown[]) => unknown;
  connect: (...args: unknown[]) => unknown;
}
const INSTRUMENTED = Symbol.for("h2.requestTiming.pool");

/**
 * Wrap `pool.query` and `pool.connect` (once per pool) so each request's store
 * learns its query count, query time and connection wait. Outside a request the
 * originals run untouched. Behaviour is unchanged: same arguments, same results,
 * same errors.
 */
const QUERY_LOG: ((ms: number, text: string) => void) | null = process.env.PERF_QUERY_LOG
  ? (ms, text) => {
      try {
        appendFileSync(process.env.PERF_QUERY_LOG!, `${ms.toFixed(1)}\t${text.replace(/\s+/g, " ").slice(0, 400)}\n`);
      } catch {
        /* profiling only */
      }
    }
  : null;

export function instrumentPool(pool: object): void {
  const p = pool as PoolLike & { [INSTRUMENTED]?: boolean };
  if (p[INSTRUMENTED]) return;
  p[INSTRUMENTED] = true;
  const origQuery = p.query;
  const origConnect = p.connect;

  p.connect = function (this: unknown, ...args: unknown[]) {
    const s = als.getStore();
    if (!s) return origConnect.apply(this, args);
    const rec = pendingQuery;
    // A client checked out by hand is a transaction (or a session): treat it as a write.
    if (!rec) s.memo.clear();
    const t0 = performance.now();
    const done = () => {
      const w = performance.now() - t0;
      s.poolWaits += 1;
      s.poolWaitMs += w;
      if (rec) rec.wait = w;
    };
    // A hand-checked-out client: its transaction is over when it goes back to the pool, so the memo is dropped
    // again then (its writes are committed and visible from that moment).
    const onRelease = (client: unknown) => {
      if (rec || !client || typeof (client as { release?: unknown }).release !== "function") return;
      const c = client as { release: (...a: unknown[]) => unknown };
      const own = Object.prototype.hasOwnProperty.call(c, "release") ? c.release : null;
      const orig = c.release;
      c.release = function (this: unknown, ...a: unknown[]) {
        if (own) c.release = own;
        else delete (c as { release?: unknown }).release;
        s.memo.clear();
        return orig.apply(this, a);
      };
    };
    const cb = args[0];
    if (typeof cb === "function") {
      args[0] = function (this: unknown, ...cbArgs: unknown[]) {
        done();
        onRelease(cbArgs[1]);
        const rel = cbArgs[2];
        if (!rec && typeof rel === "function") {
          cbArgs[2] = (...ra: unknown[]) => {
            s.memo.clear();
            return (rel as (...x: unknown[]) => unknown)(...ra);
          };
        }
        return (cb as (...a: unknown[]) => unknown).apply(this, cbArgs);
      };
      return origConnect.apply(this, args);
    }
    const out = origConnect.apply(this, args);
    if (out && typeof (out as Promise<unknown>).then === "function") {
      (out as Promise<unknown>).then((client) => {
        done();
        onRelease(client);
      }, done);
    }
    return out;
  };

  p.query = function (this: unknown, ...args: unknown[]) {
    const s = als.getStore();
    if (!s) return origQuery.apply(this, args);
    // (PERF) Background work under a query limit: promise-form queries take a slot first.
    if (s.queryLimit && typeof args[args.length - 1] !== "function") {
      const self = this;
      const run = () => {
        let out: unknown;
        try {
          out = runQuery(self, s, args);
        } catch (e) {
          releaseSlot(s);
          throw e;
        }
        const done = () => releaseSlot(s);
        if (out && typeof (out as Promise<unknown>).then === "function") (out as Promise<unknown>).then(done, done);
        else done();
        return out;
      };
      const slot = acquireSlot(s);
      return slot ? slot.then(run) : run();
    }
    return runQuery(this, s, args);
  };
  const runQuery = function (self: unknown, s: RequestTiming, args: unknown[]): unknown {
    s.queries += 1;
    if (s.memo.size && WRITE_SQL.test(textOf(args[0]))) s.memo.clear();
    const rec: QueryRec = { wait: 0 };
    const t0 = performance.now();
    let finished = false;
    const writes = WRITE_SQL.test(textOf(args[0]));
    const finish = () => {
      if (finished) return;
      finished = true;
      s.dbMs += Math.max(0, performance.now() - t0 - rec.wait);
      // Profiling only (scripts/perf): one line per query, off unless PERF_QUERY_LOG names a file.
      if (QUERY_LOG) QUERY_LOG(performance.now() - t0 - rec.wait, textOf(args[0]));
      // Committed now (a pool query is its own transaction): a revision read while it ran is stale.
      if (writes) s.memo.clear();
    };
    const last = args[args.length - 1];
    if (typeof last === "function") {
      args[args.length - 1] = function (this: unknown, ...cbArgs: unknown[]) {
        finish();
        return (last as (...a: unknown[]) => unknown).apply(this, cbArgs);
      };
    }
    const prev = pendingQuery;
    pendingQuery = rec;
    let out: unknown;
    try {
      out = origQuery.apply(self, args);
    } finally {
      pendingQuery = prev;
    }
    if (typeof last !== "function" && out && typeof (out as Promise<unknown>).then === "function") {
      (out as Promise<unknown>).then(finish, finish);
    }
    return out;
  };
}

// ── THE HEADER ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const ms = (n: number) => (Math.round(n * 10) / 10).toString();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** A metric name for the header: a token (letters, digits, `.`, `-`, `_`). */
const token = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, "_");

/** The `Server-Timing` value for a store (durations in ms, one decimal). */
export function serverTimingValue(s: RequestTiming, now = performance.now()): string {
  const parts = [
    `total;dur=${ms(now - s.start)}`,
    `db;dur=${ms(s.dbMs)};desc="${plural(s.queries, "query", "queries")}"`,
    `poolwait;dur=${ms(s.poolWaitMs)};desc="${plural(s.poolWaits, "wait", "waits")}"`,
    `ledger;dur=${ms(s.ledgerMs)};desc="${plural(s.ledgerBuilds, "build", "builds")}"`,
    `base400;dur=${ms(s.baseMs)};desc="${plural(s.baseBuilds, "build", "builds")}"`,
    `share;desc="${s.shareJoined} joined"`,
    `auth;dur=${ms(s.authMs)}`,
    `cache;desc="${plural(s.cacheHits, "hit", "hits")}"`,
    `cachemiss;desc="${plural(s.cacheMisses, "miss", "misses")}"`,
  ];
  for (const [name, d] of s.spans) parts.push(`${token(name)};dur=${ms(d)}`);
  return parts.join(", ");
}

/** The same figures as a plain object, for the log line. */
export function timingFields(s: RequestTiming, now = performance.now()) {
  return {
    totalMs: Math.round(now - s.start),
    queries: s.queries,
    dbMs: Math.round(s.dbMs),
    poolWaits: s.poolWaits,
    poolWaitMs: Math.round(s.poolWaitMs),
    ledgerBuilds: s.ledgerBuilds,
    ledgerMs: Math.round(s.ledgerMs),
    baseBuilds: s.baseBuilds,
    baseMs: Math.round(s.baseMs),
    shareJoined: s.shareJoined,
    authMs: Math.round(s.authMs),
    cacheHits: s.cacheHits,
    cacheMisses: s.cacheMisses,
    ...(s.spans.size ? { spans: Object.fromEntries([...s.spans].map(([k, v]) => [k, Math.round(v)])) } : {}),
  };
}

interface DebugLogger {
  isLevelEnabled?: (level: string) => boolean;
  debug: (obj: object, msg: string) => void;
}

/**
 * The middleware: opens the request's store, sets `Server-Timing` as the
 * headers go out, and logs one debug line when the response finishes. Mount it
 * after the body parsers (a parser's stream callbacks would leave the store
 * behind) and before authentication.
 */
export function requestTiming(opts: { log?: DebugLogger } = {}): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const store = newRequestTiming();
    store.method = req.method;
    // (PERF) A live request: background work steps aside (lib/ledgerRewarm.ts) and its throttled queries go now.
    // The server's own page warm is not a person waiting: it never counts (lib/pageWarm.ts).
    const own = internalCaller(req) !== null;
    // ...and it queries at most INTERNAL_QUERY_LIMIT at a time while nobody else is waiting, so it can never hold the pool.
    if (own) store.queryLimit = INTERNAL_QUERY_LIMIT;
    if (!own) {
      liveRequests += 1;
      wakeThrottled();
    }
    let counted = !own;
    const uncount = () => {
      if (!counted) return;
      counted = false;
      liveRequests -= 1;
    };
    res.once("finish", uncount);
    res.once("close", uncount);
    const origWriteHead = res.writeHead;
    let stamped = false;
    res.writeHead = function (this: Response, ...args: unknown[]) {
      if (!stamped) {
        stamped = true;
        if (!this.headersSent) {
          try {
            this.setHeader("Server-Timing", serverTimingValue(store));
          } catch {
            /* headers already on their way: nothing to add */
          }
        }
      }
      return (origWriteHead as (...a: unknown[]) => Response).apply(this, args);
    } as typeof res.writeHead;
    res.once("finish", () => {
      const log = (req as { log?: DebugLogger }).log ?? opts.log;
      if (!log) return;
      if (log.isLevelEnabled && !log.isLevelEnabled("debug")) return;
      log.debug(
        { timing: { method: req.method, path: (req.originalUrl ?? req.url ?? "").split("?")[0], status: res.statusCode, ...timingFields(store) } },
        "request timing",
      );
    });
    als.run(store, () => next());
  };
}

/** Wrap a middleware so its time counts as `auth` for the request. */
export function timedAuth(mw: RequestHandler): RequestHandler {
  return (req, res, next) => {
    const s = als.getStore();
    if (!s) return mw(req, res, next);
    const t0 = performance.now();
    let noted = false;
    const note = () => {
      if (noted) return;
      noted = true;
      s.authMs += performance.now() - t0;
    };
    // A middleware that answers itself (a refusal) never calls next.
    res.once("finish", note);
    return mw(req, res, (err?: unknown) => {
      note();
      next(err as never);
    });
  };
}
