// ⭐ (PERF) THE HOUSEHOLD'S PAGE ANSWERS, KEPT WHILE ITS DATA HAS NOT MOVED.
//
// A page open fires 15-19 GETs. Each one rebuilt its answer from the database on every request (dozens of queries,
// JSON shaping, the ledger cache's own lookups) and on production's half CPU they queued behind each other: seconds.
// This module keeps each allowlisted GET's finished response body and serves it again, byte for byte, while the
// household's DATA REVISION (lib/ledgerCache.ts, migration 0251: database triggers move it on every committed write to
// every table a figure reads, whatever wrote it) is the one the body was built at. Nothing is computed here.
//
// THE RULES (each tested in responseCache.integration.test.ts):
//   - served only at the exact revision it was built at; the revision is read BEFORE the handler reads anything, so a
//     body stored under revision N reflects at least N;
//   - stored only if the revision is STILL N when the handler finishes (a write during the build leaves nothing);
//   - the key carries household, signed-in user, path, the query string (sorted), the household's calendar day and the
//     hook-model switch; a body is never shared between people or days;
//   - only a 200 JSON answer is kept; an error is never kept;
//   - at most MAX_AGE_MS old: the clock-reading parts of an answer ("48 hours of silence") cannot go stale beyond it;
//   - every table an allowlisted handler reads must have its revision trigger: the integration test records the tables
//     each handler reads and fails if one has none (see RESPONSE_CACHE_PATHS);
//   - no triggers in the database (a `drizzle-kit push` database), or `RESPONSE_CACHE=off` → no cache: every call builds.
//
// ⚠️ A GET that writes (GET /debts records today's balance snapshot, no revision table) is safe here only because the
// write is idempotent for the household's day, which is in the key.

import type { NextFunction, Request, Response } from "express";
import { hookObligationsModelOn } from "./everydayHooks";
import { householdTodayISO } from "./householdClock";
import { pool } from "@workspace/db";
import { LEDGER_READ_TABLES, ledgerCacheEnabled, householdRevision, readHouseholdRevision } from "./ledgerCache";
import { addSpan } from "./requestTiming";
import { requireAuth } from "../middlewares/requireAuth";

/** The GET paths (under /api) whose answers are kept. Each is a read-only page endpoint of one household. */
export const RESPONSE_CACHE_PATHS: readonly RegExp[] = [
  /^\/spine$/,
  /^\/debts$/,
  /^\/amex\/summary$/,
  /^\/budget\/months\/[0-9-]+$/,
  /^\/budget\/weekly-split$/,
  /^\/budget\/categories$/,
  /^\/budget\/picture$/,
  /^\/transactions$/,
  /^\/avalanche\/extra$/,
  /^\/avalanche\/settings$/,
  /^\/avalanche\/weekly$/,
  /^\/plaid\/items$/,
  /^\/settings$/,
  /^\/forecast$/,
  /^\/forecast\/cash-signal$/,
  /^\/banking\/review$/,
  /^\/banking\/needs-you$/,
  /^\/categorization\/review\/count$/,
];

/**
 * Every table the allowlisted handlers read (the ledger's list and what the pages add). The cache runs only while each has
 * its revision trigger; `responseCache.integration.test.ts` records what the handlers actually read and fails on a table
 * missing here.
 */
export const RESPONSE_READ_TABLES: readonly string[] = [
  ...LEDGER_READ_TABLES,
  "avalanche_week_payments",
  "bank_auto_match_declines",
  "budget_lines",
  "budget_months",
  "debt_ledger_events",
  "debt_milestones",
  "debt_statements",
  "forecast_closed_months",
  "household_members",
  "plaid_sync_attempts",
];

let triggersAt = Number.NEGATIVE_INFINITY;
let triggers: Promise<boolean> | null = null;
/** True when every table the handlers read carries its revision trigger (checked at most once a minute). */
export function responseTriggersReady(): Promise<boolean> {
  const now = Date.now();
  if (!triggers || now - triggersAt > 60_000) {
    triggersAt = now;
    triggers = pool
      .query<{ n: string }>(
        `SELECT count(DISTINCT c.relname)::text AS n
           FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
          WHERE p.proname = 'h2_data_rev_bump' AND t.tgname = 'h2_data_rev_row' AND t.tgenabled <> 'D'
            AND t.tgdeferrable AND t.tginitdeferred AND c.relname = ANY($1::text[])
            AND c.relnamespace = to_regnamespace(current_schema())`,
        [RESPONSE_READ_TABLES as string[]],
      )
      .then((r) => Number(r.rows[0]?.n ?? 0) === new Set(RESPONSE_READ_TABLES).size, () => false);
  }
  return triggers;
}

export const RESPONSE_CACHE_MAX_ENTRIES = 300;
export const RESPONSE_CACHE_MAX_BYTES = 48 * 1024 * 1024;
export const RESPONSE_CACHE_MAX_AGE_MS = 5 * 60_000;

type Entry = { body: string; bytes: number; at: number; householdId: string; rev: number };
const entries = new Map<string, Entry>();
let bytes = 0;

export const responseCacheStats = { hits: 0, misses: 0, stored: 0, discarded: 0 };

export function responseCacheEnabled(): boolean {
  return ledgerCacheEnabled() && (process.env.RESPONSE_CACHE ?? "").trim().toLowerCase() !== "off";
}

export function _resetResponseCacheForTests(): void {
  entries.clear();
  bytes = 0;
  triggers = null;
  triggersAt = Number.NEGATIVE_INFINITY;
  Object.assign(responseCacheStats, { hits: 0, misses: 0, stored: 0, discarded: 0 });
}
export const responseCacheSize = (): number => entries.size;
/** Bytes held (tests). */
export const responseCacheBytes = (): number => bytes;

const drop = (k: string): void => {
  const e = entries.get(k);
  if (e) {
    bytes -= e.bytes;
    entries.delete(k);
  }
};

/** The key's query part: parameters sorted, so the same request spelled in another order is one entry. */
function queryKey(req: Request): string {
  const q = req.url.indexOf("?");
  if (q < 0) return "";
  return [...new URLSearchParams(req.url.slice(q + 1)).entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("&");
}

/** Drop everything kept for one household (tests; and a deliberate "forget" for operators). */
export function forgetResponses(householdId: string): void {
  for (const [k, e] of entries) if (e.householdId === householdId) drop(k);
}

/**
 * Mounted once, ahead of the routers, for GET. Only the allowlisted paths pass through the cache; the household is
 * resolved by the same `requireAuth` the route runs (a second run is a lookup in its process cache).
 */
export function responseCache(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== "GET" || !RESPONSE_CACHE_PATHS.some((re) => re.test(req.path)) || !responseCacheEnabled()) {
    next();
    return;
  }
  void serve(req, res, next).catch(next);
}

async function serve(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Who is asking: `requireAuth` ends the request itself (401) when nobody is signed in.
  let authed = false;
  await new Promise<void>((resolve, reject) => {
    Promise.resolve(
      requireAuth(req, res, (err?: unknown) => {
        if (err) return reject(err);
        authed = true;
        resolve();
      }),
    ).then(() => resolve(), reject);
  });
  if (!authed || res.headersSent || !req.householdId || !req.actualUserId) return;
  const householdId = req.householdId;
  if (!(await responseTriggersReady())) return next();
  let rev: number;
  try {
    rev = await householdRevision(householdId);
  } catch {
    return next();
  }
  const key = JSON.stringify([householdId, req.actualUserId, req.path, queryKey(req), householdTodayISO(), hookObligationsModelOn()]);
  const hit = entries.get(key);
  if (hit) {
    if (hit.rev === rev && Date.now() - hit.at <= RESPONSE_CACHE_MAX_AGE_MS) {
      entries.delete(key);
      entries.set(key, hit); // most recently used last
      responseCacheStats.hits += 1;
      addSpan("rc.hit", 0);
      res.status(200).type("json").send(hit.body);
      return;
    }
    drop(key);
  }
  responseCacheStats.misses += 1;
  // Capture the handler's own answer: the very string `res.json` sends.
  const send = res.send.bind(res) as (body?: unknown) => Response;
  res.send = ((body?: unknown) => {
    const type = String(res.getHeader("Content-Type") ?? "");
    // A handler that had to repair something while answering marks its body not to be kept (res.locals.noResponseCache).
    if (res.statusCode === 200 && typeof body === "string" && /json/i.test(type) && !res.locals?.noResponseCache) {
      const store = async () => {
        // Kept only if nothing was written while it was built (a fresh read, never the request's memo).
        const after = await readHouseholdRevision(householdId).catch(() => NaN);
        if (after !== rev) {
          responseCacheStats.discarded += 1;
          return;
        }
        // Revisions only rise: an older revision's bodies for this household can never be served again.
        for (const [k, e] of entries) if (e.householdId === householdId && e.rev < rev) drop(k);
        drop(key);
        const size = Buffer.byteLength(body); // bytes, not characters: the cap is memory
        entries.set(key, { body, bytes: size, at: Date.now(), householdId, rev });
        bytes += size;
        responseCacheStats.stored += 1;
        while (entries.size > RESPONSE_CACHE_MAX_ENTRIES || bytes > RESPONSE_CACHE_MAX_BYTES) drop(entries.keys().next().value!);
      };
      void store().catch(() => {});
    }
    return send(body);
  }) as Response["send"];
  next();
}
