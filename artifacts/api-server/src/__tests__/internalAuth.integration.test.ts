// (PERF) The server's own page warm signs in as a household member (lib/internalCaller.ts). This proves what it may and
// may not do, with the REAL requireAuth: it never signs anybody up, never calls Clerk, queries only a couple at a time,
// and a whole warm pass changes nothing that is stored.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";

const clerkCalls: string[] = [];
vi.mock("@clerk/express", () => ({
  getAuth: () => ({ userId: undefined }),
  clerkClient: new Proxy({}, { get: (_t, k) => { clerkCalls.push(String(k)); throw new Error("Clerk must not be called"); } }),
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import { pool } from "@workspace/db";
import fullRouter from "../routes";
import { requireAuth } from "../middlewares/requireAuth";
import { currentTiming, INTERNAL_QUERY_LIMIT, instrumentPool, requestTiming } from "../lib/requestTiming";
import { INTERNAL_HEADER, INTERNAL_USER_HEADER, internalHeaders } from "../lib/internalCaller";
import { pageWarmPaths } from "../lib/pageWarm";
import { _resetResponseCacheForTests } from "../lib/responseCache";
import { _resetLedgerCacheForTests, readHouseholdRevision } from "../lib/ledgerCache";
import { RICH_NOW, RICH_TODAY, cleanupRichHouseholds, seedRichHousehold } from "./_fixtures/richHousehold";

const OWNER = `perf-int-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
let server: Server;
let base = "";

const fakeReq = (headers: Record<string, string>, remoteAddress = "127.0.0.1") =>
  ({ headers, socket: { remoteAddress }, log: { warn: () => {}, info: () => {} } }) as never;
function fakeRes() {
  const out = { status: 0, body: undefined as unknown };
  const res = {
    status(n: number) { out.status = n; return res; },
    json(b: unknown) { out.body = b; return res; },
  };
  return { res: res as never, out };
}
async function runAuth(headers: Record<string, string>, remoteAddress?: string) {
  const req = fakeReq(headers, remoteAddress) as { householdId?: string; actualUserId?: string };
  const { res, out } = fakeRes();
  let nexted = false;
  await requireAuth(req as never, res, () => { nexted = true; });
  return { nexted, out, req };
}
const countHouseholds = async () => Number((await pool.query("SELECT count(*)::int AS n FROM households")).rows[0].n);

/** Every table's rows as one fingerprint each: a warm pass must leave all of them as they were. */
async function dump(): Promise<Record<string, string>> {
  const t = await pool.query<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1");
  const out: Record<string, string> = {};
  for (const { t: name } of t.rows) {
    const r = await pool.query<{ h: string }>(`SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) || ':' || count(*) AS h FROM ${JSON.stringify(name)} x`);
    out[name] = r.rows[0]!.h;
  }
  return out;
}

beforeAll(async () => {
  vi.setSystemTime(RICH_NOW);
  HH = (await seedRichHousehold(OWNER, { scale: 1, weekly: true })).householdId;
  instrumentPool(pool);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as { log?: unknown }).log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }; next(); });
  app.use("/api", requestTiming());
  app.use("/api", fullRouter);
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
}, 120_000);
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  vi.useRealTimers();
  await cleanupRichHouseholds([OWNER]);
});
beforeEach(() => { clerkCalls.length = 0; _resetLedgerCacheForTests(); _resetResponseCacheForTests(); });

describe("(PERF) requireAuth and the internal identity", () => {
  it("a member of a household is let in as themselves, with their household, and Clerk is not asked", async () => {
    const r = await runAuth(internalHeaders(OWNER));
    expect(r.nexted).toBe(true);
    expect(r.req.householdId).toBe(HH);
    expect(r.req.actualUserId).toBe(OWNER);
    expect(clerkCalls).toEqual([]);
  });

  it("a user with no membership (removed mid-warm) is refused with 401: no household, no rows, no Clerk call", async () => {
    const ghost = `ghost-${randomUUID()}`;
    const before = await countHouseholds();
    const members = Number((await pool.query("SELECT count(*)::int AS n FROM household_members")).rows[0].n);
    const r = await runAuth(internalHeaders(ghost));
    expect(r.nexted).toBe(false);
    expect(r.out.status).toBe(401);
    expect(await countHouseholds()).toBe(before);
    expect(Number((await pool.query("SELECT count(*)::int AS n FROM household_members")).rows[0].n)).toBe(members);
    expect((await pool.query("SELECT 1 FROM profiles WHERE id = $1", [ghost])).rowCount).toBe(0);
    expect(clerkCalls).toEqual([]);
  });

  it("a non-loopback socket, X-Forwarded-For: 127.0.0.1, a wrong or wrong-length secret and a missing user are all 401", async () => {
    const good = internalHeaders(OWNER);
    const cases: Array<[string, Record<string, string>, string | undefined]> = [
      ["outside socket", good, "10.4.4.4"],
      ["forwarded-for loopback from outside", { ...good, "x-forwarded-for": "127.0.0.1" }, "10.4.4.4"],
      ["wrong secret", { ...good, [INTERNAL_HEADER]: "0".repeat(64) }, "127.0.0.1"],
      ["wrong length", { ...good, [INTERNAL_HEADER]: "abc" }, "127.0.0.1"],
      ["no user", { [INTERNAL_HEADER]: good[INTERNAL_HEADER]! }, "127.0.0.1"],
      ["empty user", { ...good, [INTERNAL_USER_HEADER]: "" }, "127.0.0.1"],
    ];
    for (const [name, headers, addr] of cases) {
      const r = await runAuth(headers, addr);
      expect(r.nexted, name).toBe(false);
      expect(r.out.status, name).toBe(401);
    }
  });

  it("over HTTP, the real route: a member gets 200, a stranger 401", async () => {
    const ok = await fetch(`${base}/avalanche/extra`, { headers: internalHeaders(OWNER) });
    expect(ok.status).toBe(200);
    const no = await fetch(`${base}/avalanche/extra`, { headers: internalHeaders(`nobody-${randomUUID()}`) });
    expect(no.status).toBe(401);
    expect(await fetch(`${base}/avalanche/extra`)).toHaveProperty("status", 401);
  });
});

describe("(PERF) the warm queries at most a couple at a time", () => {
  it("an internal request's store carries the limit; a person's does not", async () => {
    const run = (headers: Record<string, string>) =>
      new Promise<number | undefined>((resolve) => {
        const res = Object.assign(new (require("node:events").EventEmitter)(), { setHeader() {}, writeHead() {}, headersSent: false });
        requestTiming()({ method: "GET", headers, socket: { remoteAddress: "127.0.0.1" } } as never, res as never, () => resolve(currentTiming()?.queryLimit));
      });
    expect(await run(internalHeaders(OWNER))).toBe(INTERNAL_QUERY_LIMIT);
    expect(await run({})).toBeUndefined();
  });
});

describe("(PERF) a warm pass changes nothing that is stored", () => {
  it("every table's rows and the household revision are as they were after the whole page set (and /debts) is warmed", async () => {
    const paths = [...pageWarmPaths(RICH_TODAY), "/debts"];
    // Once with a person first so any row a person's read legitimately creates exists; then the warm is the only thing measured.
    for (const p of paths) await fetch(`${base}${p}`, { headers: internalHeaders(OWNER) });
    _resetLedgerCacheForTests();
    _resetResponseCacheForTests();
    const before = await dump();
    const rev = await readHouseholdRevision(HH);
    for (const p of paths) {
      const r = await fetch(`${base}${p}`, { headers: internalHeaders(OWNER) });
      expect(r.status, p).toBe(200);
      await r.arrayBuffer();
    }
    expect(await dump()).toEqual(before);
    expect(await readHouseholdRevision(HH)).toBe(rev);
  });

  it("GET /debts from the warm records no balance snapshot", async () => {
    await pool.query("DELETE FROM debt_balance_history WHERE household_id = $1", [HH]);
    await (await fetch(`${base}/debts`, { headers: internalHeaders(OWNER) })).arrayBuffer();
    expect(Number((await pool.query("SELECT count(*)::int AS n FROM debt_balance_history WHERE household_id = $1", [HH])).rows[0].n)).toBe(0);
  });
});
