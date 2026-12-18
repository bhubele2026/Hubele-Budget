// ⭐ (Stage 9) THE BEFORE / AFTER CAPTURE. Seeds the invented Stage 9 household
// (`_fixtures/stage9Household.ts`) in each mode and reads the figures the stage
// can move: /forecast, /forecast/cash-signal, /avalanche/weekly, /avalanche/extra,
// /budget/months/2026-12-01, /spine and /banking/needs-you.
//
// With `S9_OUT=<dir>` it writes one scrubbed JSON file per mode (ids and
// timestamps replaced, so two runs of the same code are byte-identical) — run
// on the code before the stage and on the code after it, then diff. Without
// the variable it only checks that every endpoint answers.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import express from "express";

const OWNER = "s9-capture-owner";
let HH = "";

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import avalancheRouter from "../routes/avalanche";
import forecastRouter from "../routes/forecast";
import budgetRouter from "../routes/budget";
import spineRouter from "../routes/spine";
import bankingRouter from "../routes/banking";
import { cleanupStage9Households, S9_NOW, seedStage9Household, type S9Mode } from "./_fixtures/stage9Household";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(avalancheRouter);
app.use(forecastRouter);
app.use(budgetRouter);
app.use(spineRouter);
app.use(bankingRouter);
let server: Server;
let baseUrl = "";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const VOLATILE_KEY = /^(generatedAt|computedAt|updatedAt|createdAt|asOf|fetchedAt|timings?|cacheKey|etag|serverTime|now|ms|durationMs|dataRevision|revision)$/i;

/** Replace ids (stable tokens by first appearance) and drop clock-driven keys. */
function scrub(value: unknown, ids: Map<string, string>): unknown {
  if (typeof value === "string") return value.replace(UUID, (m) => ids.get(m) ?? (ids.set(m, `<id${ids.size + 1}>`), ids.get(m)!));
  if (Array.isArray(value)) return value.map((v) => scrub(v, ids));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as object).sort()) {
      if (VOLATILE_KEY.test(k)) continue;
      out[scrub(k, ids) as string] = scrub((value as Record<string, unknown>)[k], ids);
    }
    return out;
  }
  return value;
}

async function get(p: string): Promise<unknown> {
  const r = await fetch(`${baseUrl}${p}`);
  const text = await r.text();
  expect(r.status, `${p}: ${text.slice(0, 300)}`).toBe(200);
  return JSON.parse(text);
}

export const ENDPOINTS = [
  "/forecast",
  "/forecast/cash-signal?horizonDays=120",
  "/avalanche/weekly",
  "/avalanche/extra",
  "/budget/months/2026-12-01",
  "/spine",
  "/banking/needs-you",
] as const;

beforeAll(async () => {
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await new Promise<void>((res) => server.close(() => res()));
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(S9_NOW);
});
afterEach(async () => {
  vi.useRealTimers();
  await cleanupStage9Households([OWNER], HH ? [HH] : []);
});

describe("Stage 9 capture", () => {
  for (const mode of ["mixed", "agreeing", "none", "liveShape"] as S9Mode[]) {
    it(`reads every endpoint the stage can move (${mode})`, async () => {
      const h = await seedStage9Household(OWNER, mode);
      HH = h.householdId;
      const ids = new Map<string, string>();
      const snap: Record<string, unknown> = {};
      for (const ep of ENDPOINTS) snap[ep] = scrub(await get(ep), ids);
      const dir = process.env.S9_OUT;
      if (dir) {
        mkdirSync(dir, { recursive: true });
        const text = JSON.stringify(snap, null, 1);
        writeFileSync(join(dir, `${mode}.json`), text);
        for (const ep of ENDPOINTS) {
          const slug = ep.replace(/[^a-z0-9]+/gi, "_");
          writeFileSync(join(dir, `${mode}.${slug}.json`), JSON.stringify(snap[ep], null, 1));
        }
        writeFileSync(join(dir, `${mode}.sha`), createHash("sha256").update(text).digest("hex"));
      }
    }, 120_000);
  }
});
