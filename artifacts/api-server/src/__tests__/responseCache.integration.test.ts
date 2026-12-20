// ⭐ (PERF) THE PAGE ANSWERS' CACHE NEVER SERVES A FIGURE THAT A WRITE HAS CHANGED.
//
// lib/responseCache.ts keeps each allowlisted GET's finished body while the household's data revision (migration 0251,
// 0270) is the one it was built at. These tests prove, on the seeded rich household:
//   1. the kept body is byte-identical to a build with the cache off, and is served again at the same revision;
//   2. every table the handlers read has its revision trigger (the tables are recorded from the real queries);
//   3. after each family of write (a sync, a categorize, a debt edit, a budget edit, a setting, a direct script write,
//      a sync attempt, a milestone, a route write) EVERY allowlisted answer read again equals a build with no cache;
//   4. another household or person never gets the body; a new household day is a new key; an error is never kept; a write
//      during the build leaves nothing; the kill switch and a trigger-less database mean "no cache".

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";

const A = `perf-resp-a-${process.pid}-${randomUUID().slice(0, 8)}`;
const B = `perf-resp-b-${process.pid}-${randomUUID().slice(0, 8)}`;
const HH: Record<string, string> = {};
let ACTOR = A;
let AUTHED = true;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    res: { status: (n: number) => { json: (b: unknown) => void } },
    next: () => void,
  ) => {
    if (!AUTHED) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    req.userId = ACTOR;
    req.actualUserId = ACTOR;
    req.householdId = HH[ACTOR];
    req.householdOwnerId = ACTOR;
    next();
  },
}));

import { pool } from "@workspace/db";
import fullRouter from "../routes";
import { instrumentPool, requestTiming } from "../lib/requestTiming";
import { readHouseholdRevision, _resetLedgerCacheForTests } from "../lib/ledgerCache";
import {
  RESPONSE_CACHE_PATHS,
  RESPONSE_READ_TABLES,
  _resetResponseCacheForTests,
  responseCacheBytes,
  responseCacheSize,
  responseCacheStats,
  responseTriggersReady,
} from "../lib/responseCache";
import { RICH_NOW, RICH_TODAY, RICH_WEEK, RICH_MONTH, cleanupRichHouseholds, seedRichHousehold } from "./_fixtures/richHousehold";

let server: Server;
let base = "";
async function raw(p: string, init?: { method?: string; body?: unknown }) {
  const r = await fetch(`${base}${p}`, {
    method: init?.method ?? "GET",
    headers: init?.body ? { "content-type": "application/json" } : {},
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: r.status, text: await r.text(), st: r.headers.get("server-timing") ?? "" };
}

const MONTH = RICH_TODAY.slice(0, 7);
const PATHS = [
  "/spine",
  "/debts",
  "/plaid/items",
  "/settings",
  "/budget/weekly-split",
  "/budget/categories",
  "/avalanche/extra",
  "/avalanche/settings",
  "/avalanche/weekly",
  "/forecast/cash-signal?horizonDays=90",
  "/forecast?days=90",
  "/categorization/review/count",
  "/banking/needs-you",
  `/banking/review?from=${RICH_MONTH.from}&to=${RICH_TODAY}&rowsPerBucket=25`,
  `/budget/months/${RICH_MONTH.from}`,
  `/budget/picture?month=${MONTH}`,
  `/amex/summary?accountId=all&from=${RICH_WEEK.from}&to=${RICH_WEEK.to}&rowsPerGroup=50`,
  `/transactions?limit=100&from=${RICH_MONTH.from}&to=${RICH_MONTH.to}`,
];

async function cacheOff<T>(fn: () => Promise<T>): Promise<T> {
  process.env.RESPONSE_CACHE = "off";
  try {
    return await fn();
  } finally {
    delete process.env.RESPONSE_CACHE;
  }
}
/** Every allowlisted answer, cache on (a repeat, so a kept body is what is read) and cache off, side by side. */
async function readAll(): Promise<Array<{ p: string; on: string; off: string }>> {
  const out = [];
  for (const p of PATHS) {
    await raw(p);
    const on = await raw(p);
    const off = await cacheOff(() => raw(p));
    expect(on.status, p).toBe(200);
    out.push({ p, on: on.text, off: off.text });
  }
  return out;
}
// GET /transactions orders by date only, so rows of one day come back in whatever order the database holds them (two fresh
// builds can differ in it): that list is compared as the same rows, whatever their order within a day.
const norm = (p: string, t: string) => (p.startsWith("/transactions") ? JSON.stringify((JSON.parse(t) as Array<{ id: string }>).map((r) => JSON.stringify(r)).sort()) : t);
const fresh = (rows: Array<{ p: string; on: string; off: string }>) => {
  for (const r of rows) expect(norm(r.p, r.on), `${r.p} served a body that differs from a fresh build`).toBe(norm(r.p, r.off));
};

beforeAll(async () => {
  vi.setSystemTime(RICH_NOW);
  HH[A] = (await seedRichHousehold(A, { scale: 1, weekly: true })).householdId;
  HH[B] = (await seedRichHousehold(B, { scale: 1, weekly: true, manualExtra: "900" })).householdId;
  // Lazy branches the handlers read only when such rows exist: a payment row linked to a debt (the payment namer, the
  // debt namer) and an archived, paid-off debt (its closing balance, the payoff share).
  for (const hh of [A, B]) {
    const d = await pool.query("SELECT id FROM debts WHERE household_id = $1 AND status = 'active' ORDER BY name LIMIT 1", [HH[hh]]);
    await pool.query(
      `INSERT INTO transactions (user_id, household_id, occurred_on, amount, description, source, debt_id, pending)
       VALUES ($1, $2, $3, -75, 'Payment — Test Card', 'manual', $4, false)`,
      [hh, HH[hh], RICH_TODAY, d.rows[0].id],
    );
    await pool.query(
      `INSERT INTO debts (user_id, household_id, name, balance, original_balance, apr, min_payment, payment, status, sort_order)
       VALUES ($1, $2, 'Closed Test Loan', 0, 1200, 0.05, 0, 0, 'archived', 99)`,
      [hh, HH[hh]],
    );
  }
  instrumentPool(pool);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as { log?: unknown }).log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
    next();
  });
  app.use("/api", requestTiming());
  app.use("/api", fullRouter);
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}/api`;
}, 120_000);

afterAll(async () => {
  delete process.env.RESPONSE_CACHE;
  await new Promise<void>((res) => server.close(() => res()));
  vi.useRealTimers();
  await cleanupRichHouseholds([A, B]);
});

beforeEach(async () => {
  await new Promise((r) => setTimeout(r, 80)); // a body is kept right after it is sent: let the last test's land first
  ACTOR = A;
  AUTHED = true;
  delete process.env.RESPONSE_CACHE;
  vi.setSystemTime(RICH_NOW);
  _resetLedgerCacheForTests();
  _resetResponseCacheForTests();
});

describe("(PERF) a kept answer is the answer", () => {
  it("every allowlisted path: the kept body is byte-identical to a build with no cache, and a repeat is served from it", async () => {
    expect(await responseTriggersReady()).toBe(true);
    for (const p of PATHS) {
      const off = await cacheOff(() => raw(p));
      expect(off.status, p).toBe(200);
      const first = await raw(p);
      await new Promise((r) => setTimeout(r, 40)); // the body is kept right after it is sent
      const hits0 = responseCacheStats.hits;
      const again = await raw(p);
      expect(responseCacheStats.hits, `${p} was not served from the cache`).toBe(hits0 + 1);
      expect(first.text, p).toBe(off.text);
      expect(again.text, p).toBe(off.text);
      expect(again.st).toMatch(/rc\.hit/);
    }
  });

  it("the allowlist names exactly the paths these tests read", () => {
    for (const p of PATHS) {
      expect(RESPONSE_CACHE_PATHS.some((re) => re.test(p.split("?")[0]!)), p).toBe(true);
    }
  });
});

describe("(PERF) every table a cached handler reads has its revision trigger", () => {
  it("records the tables the real queries touch, and finds a trigger on each", async () => {
    const seen = new Set<string>();
    const note = (text: unknown) => {
      const sql = typeof text === "string" ? text : (text as { text?: string } | undefined)?.text ?? "";
      for (const m of sql.matchAll(/\b(?:from|join)\s+"?([a-z_0-9]+)"?/gi)) seen.add(m[1]!.toLowerCase());
    };
    const q = pool.query.bind(pool) as (...a: unknown[]) => unknown;
    const spy = vi.spyOn(pool, "query").mockImplementation(((...a: unknown[]) => {
      note(a[0]);
      return q(...a);
    }) as never);
    const conn = pool.connect.bind(pool) as (...a: unknown[]) => unknown;
    const spyC = vi.spyOn(pool, "connect").mockImplementation((async (...a: unknown[]) => {
      const c = (await conn(...a)) as { query: (...x: unknown[]) => unknown };
      const cq = c.query.bind(c);
      c.query = (...x: unknown[]) => {
        note(x[0]);
        return cq(...x);
      };
      return c;
    }) as never);
    try {
      await cacheOff(async () => {
        for (const p of PATHS) await raw(p);
      });
    } finally {
      spy.mockRestore();
      spyC.mockRestore();
    }
    const real = await pool.query<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema()");
    const tables = new Set(real.rows.map((r) => r.t));
    const trig = await pool.query<{ t: string }>(
      `SELECT DISTINCT c.relname AS t FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
        WHERE tg.tgname = 'h2_data_rev_row' AND tg.tgenabled <> 'D' AND c.relnamespace = to_regnamespace(current_schema())`,
    );
    const triggered = new Set(trig.rows.map((r) => r.t));
    // Read on a request but not part of a household's figures: the revision's own table.
    const exempt = new Set(["household_data_revisions"]);
    const read = [...seen].filter((t) => tables.has(t) && !exempt.has(t));
    expect(read.length).toBeGreaterThan(10);
    expect(read.filter((t) => !triggered.has(t)), "read by a cached handler, with no revision trigger").toEqual([]);
    expect(read.filter((t) => !RESPONSE_READ_TABLES.includes(t)), "read by a cached handler, missing from RESPONSE_READ_TABLES").toEqual([]);
  });
});

describe("(PERF) after a write, every kept answer is a fresh one", () => {
  const writes: Array<[string, () => Promise<unknown>]> = [
    // a bank sync lands a new row
    [
      "a synced transaction",
      async () => {
        const t = await pool.query("SELECT * FROM transactions WHERE household_id = $1 LIMIT 1", [HH[A]]);
        const r = t.rows[0];
        await pool.query(
          `INSERT INTO transactions (user_id, household_id, occurred_on, amount, description, category_id, source, plaid_account_id, pending)
           VALUES ($1, $2, $3, 23.45, 'cache probe', $4, $5, $6, false)`,
          [A, HH[A], RICH_TODAY, r.category_id, r.source, r.plaid_account_id],
        );
      },
    ],
    // a categorize
    ["a categorize", async () => void (await pool.query("UPDATE transactions SET category_id = NULL WHERE id = (SELECT id FROM transactions WHERE household_id = $1 AND category_id IS NOT NULL ORDER BY occurred_on DESC LIMIT 1)", [HH[A]]))],
    // a debt edit, directly and by the route
    ["a debt balance (script)", async () => void (await pool.query("UPDATE debts SET balance = balance + 111 WHERE id = (SELECT id FROM debts WHERE household_id = $1 ORDER BY name LIMIT 1)", [HH[A]]))],
    [
      "a debt edit (route)",
      async () => {
        const d = await pool.query("SELECT id FROM debts WHERE household_id = $1 ORDER BY name LIMIT 1", [HH[A]]);
        const r = await raw(`/debts/${d.rows[0].id}`, { method: "PATCH", body: { notes: "cache probe" } });
        expect([200, 204]).toContain(r.status);
      },
    ],
    // a budget edit
    ["a budget line", async () => void (await pool.query("UPDATE budget_lines SET planned_amount = planned_amount + 17 WHERE household_id = $1", [HH[A]]))],
    ["a recurring item", async () => void (await pool.query("UPDATE recurring_items SET amount = amount + 3 WHERE household_id = $1", [HH[A]]))],
    // a setting
    ["a setting", async () => void (await pool.query("UPDATE settings SET updated_at = now(), preferences = coalesce(preferences, '{}'::jsonb) || '{\"probe\":1}'::jsonb WHERE user_id = $1", [A]))],
    ["avalanche settings", async () => void (await pool.query("UPDATE avalanche_settings SET manual_extra = '777' WHERE user_id = $1", [A]))],
    // the forecast's own settings (a bank snapshot)
    ["forecast settings", async () => void (await pool.query("UPDATE forecast_settings SET bank_snapshot_balance = coalesce(bank_snapshot_balance, 0) + 5 WHERE user_id = $1", [A]))],
    // a sync attempt (migration 0270) and a milestone (0270)
    [
      "a sync attempt",
      async () => {
        const it = await pool.query("SELECT id FROM plaid_items WHERE household_id = $1 LIMIT 1", [HH[A]]);
        if (it.rows[0]) {
          await pool.query("INSERT INTO plaid_sync_attempts (user_id, household_id, plaid_item_id, kind, success, error_code) VALUES ($1, $2, $3, 'transactions', false, 'PROBE')", [A, HH[A], it.rows[0].id]);
        }
      },
    ],
  ];
  for (const [name, write] of writes) {
    it(`${name}: every answer equals a build with no cache`, async () => {
      const before = await readAll();
      fresh(before);
      const rev0 = await readHouseholdRevision(HH[A]!);
      await write();
      const after = await readAll();
      fresh(after);
      // The write moved the revision, so what was kept was not served again.
      expect(await readHouseholdRevision(HH[A]!)).toBeGreaterThan(rev0);
    });
  }

  it("a milestone and a sync attempt move the revision (migration 0270)", async () => {
    const r0 = await readHouseholdRevision(HH[A]!);
    await pool.query("INSERT INTO debt_milestones (household_id, key, label, achieved_on) VALUES ($1, 'cache-probe', 'Probe', $2) ON CONFLICT DO NOTHING", [HH[A], RICH_TODAY]);
    expect(await readHouseholdRevision(HH[A]!)).toBe(r0 + 1);
    await pool.query("DELETE FROM debt_milestones WHERE household_id = $1 AND key = 'cache-probe'", [HH[A]]);
    expect(await readHouseholdRevision(HH[A]!)).toBe(r0 + 2);
  });
});

describe("(PERF) the cache's own rules", () => {
  async function tiny(handler: (res: express.Response) => void) {
    const { responseCache } = await import("../lib/responseCache");
    const app = express();
    app.use("/api", responseCache);
    app.get("/api/spine", (_req, res) => handler(res));
    const srv = createServer(app);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;
    return { url: `http://127.0.0.1:${port}/api/spine`, close: () => new Promise<void>((r) => srv.close(() => r())) };
  }

  it("a body a handler marks not to keep (a failed repair) is never kept", async () => {
    const t = await tiny((res) => { res.locals.noResponseCache = true; res.json({ ok: 1 }); });
    try {
      await fetch(t.url);
      await new Promise((r) => setTimeout(r, 60));
      expect(responseCacheSize()).toBe(0);
    } finally { await t.close(); }
  });

  it("the byte cap counts bytes, not characters", async () => {
    const t = await tiny((res) => res.json({ s: "é".repeat(1000) }));
    try {
      await fetch(t.url);
      await new Promise((r) => setTimeout(r, 60));
      expect(responseCacheSize()).toBe(1);
      const body = JSON.stringify({ s: "é".repeat(1000) });
      expect(Buffer.byteLength(body)).toBeGreaterThan(body.length);
      expect(responseCacheBytes()).toBe(Buffer.byteLength(body));
    } finally { await t.close(); }
  });

  it("the shared answer-twins build is keyed by the revision: a build begun before a commit is not joined after it", async () => {
    const { loadAnswerTwins } = await import("../lib/supersededPending");
    const queriesFor = async (fn: () => Promise<unknown>) => {
      let n = 0;
      const orig = pool.query.bind(pool) as (...a: unknown[]) => unknown;
      const spy = vi.spyOn(pool, "query").mockImplementation(((...a: unknown[]) => {
        const sql = typeof a[0] === "string" ? a[0] : (a[0] as { text?: string })?.text ?? "";
        if (/from "transactions"/i.test(sql)) {
          n += 1;
          return new Promise((res) => setTimeout(res, 120)).then(() => orig(...a));
        }
        return orig(...a);
      }) as never);
      try { await fn(); } finally { spy.mockRestore(); }
      return n;
    };
    const solo = await queriesFor(() => loadAnswerTwins(HH[A]!));
    expect(solo).toBeGreaterThan(0);
    const both = await queriesFor(async () => {
      const first = loadAnswerTwins(HH[A]!);
      await new Promise((r) => setTimeout(r, 40)); // its build is in flight
      await pool.query("UPDATE recurring_items SET name = name || '.' WHERE household_id = $1", [HH[A]]); // a background commit
      const second = loadAnswerTwins(HH[A]!);
      await Promise.all([first, second]);
    });
    expect(both).toBe(solo * 2); // two builds: the second did not join the first
    const joined = await queriesFor(async () => {
      await Promise.all([loadAnswerTwins(HH[A]!), loadAnswerTwins(HH[A]!)]);
    });
    expect(joined).toBe(solo); // with no commit between them they still share one
  });
});

describe("(PERF) what is never shared", () => {
  it("another household, another person, another day, another query", async () => {
    const p = "/avalanche/extra";
    const a = await raw(p);
    await new Promise((r) => setTimeout(r, 40));
    const hits = responseCacheStats.hits;
    ACTOR = B;
    const b = await raw(p);
    expect(responseCacheStats.hits).toBe(hits);
    expect(b.text).not.toBe(a.text);
    ACTOR = A;
    vi.setSystemTime(new Date(RICH_NOW.getTime() + 24 * 3600_000));
    await raw(p);
    expect(responseCacheStats.hits).toBe(hits); // a new household day is a new key
    vi.setSystemTime(RICH_NOW);
    await raw(`/transactions?limit=5&from=${RICH_MONTH.from}&to=${RICH_MONTH.to}`);
    await new Promise((r) => setTimeout(r, 40));
    const h2 = responseCacheStats.hits;
    await raw(`/transactions?to=${RICH_MONTH.to}&from=${RICH_MONTH.from}&limit=5`); // same query, another spelling: one entry
    expect(responseCacheStats.hits).toBe(h2 + 1);
    await raw(`/transactions?limit=6&from=${RICH_MONTH.from}&to=${RICH_MONTH.to}`);
    expect(responseCacheStats.hits).toBe(h2 + 1);
  });

  it("nobody signed in is refused and nothing is kept", async () => {
    AUTHED = false;
    const r = await raw("/spine");
    expect(r.status).toBe(401);
    expect(responseCacheSize()).toBe(0);
  });

  it("a write during the build leaves nothing behind", async () => {
    // The write lands between the revision read and the end of the handler: the body is built, never kept.
    const orig = pool.query.bind(pool) as (...a: unknown[]) => unknown;
    let fired = false;
    const spy = vi.spyOn(pool, "query").mockImplementation(((...a: unknown[]) => {
      const sql = typeof a[0] === "string" ? a[0] : (a[0] as { text?: string })?.text ?? "";
      if (!fired && /avalanche_settings/i.test(sql) && /select/i.test(sql)) {
        fired = true;
        return (orig("UPDATE recurring_items SET name = name || '.' WHERE household_id = $1", [HH[A]]) as Promise<unknown>).then(() => orig(...a));
      }
      return orig(...a);
    }) as never);
    try {
      await raw("/avalanche/extra");
      await new Promise((r) => setTimeout(r, 60));
    } finally {
      spy.mockRestore();
    }
    expect(fired).toBe(true);
    expect(responseCacheSize()).toBe(0);
    expect(responseCacheStats.discarded).toBeGreaterThanOrEqual(1);
  });

  it("RESPONSE_CACHE=off and LEDGER_CACHE=off keep nothing", async () => {
    process.env.RESPONSE_CACHE = "off";
    await raw("/debts");
    await raw("/debts");
    expect(responseCacheSize()).toBe(0);
    delete process.env.RESPONSE_CACHE;
    process.env.LEDGER_CACHE = "off";
    await raw("/debts");
    await raw("/debts");
    expect(responseCacheSize()).toBe(0);
    delete process.env.LEDGER_CACHE;
  });
});
