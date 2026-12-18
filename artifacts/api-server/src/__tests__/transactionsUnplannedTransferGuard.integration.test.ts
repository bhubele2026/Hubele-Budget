import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `unp-guard-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let TEST_HOUSEHOLD_ID: string;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: {
      userId?: string;
      actualUserId?: string;
      householdId?: string;
      householdOwnerId?: string;
    },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = TEST_USER;
    req.actualUserId = TEST_USER;
    req.householdId = TEST_HOUSEHOLD_ID;
    req.householdOwnerId = TEST_USER;
    next();
  },
}));

import { db, transactionsTable } from "@workspace/db";
import transactionsRouter from "../routes/transactions";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json({ limit: "5mb" }));
app.use(transactionsRouter);

let server: Server;
let baseUrl: string;

async function cleanup(): Promise<void> {
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
}

beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no server address");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await cleanup();
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
});

beforeEach(cleanup);

async function api(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    /* ignore */
  }
  return { status: res.status, json };
}

async function insertTxn(
  overrides: Partial<typeof transactionsTable.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(transactionsTable)
    .values({
      userId: TEST_USER,
      householdId: TEST_HOUSEHOLD_ID,
      occurredOn: "2026-04-15",
      description: "Test charge",
      amount: "12.34",
      source: "manual",
      ...overrides,
    })
    .returning({ id: transactionsTable.id });
  return row!.id;
}

// (#666) The Unplanned-transfer write guard relied on the now-disabled
// description/PFC heuristic and never fires. ⭐ (Stage 9, category only) the
// Unplanned tag itself is retired: a write naming `unplannedAllowance` is accepted
// (an older page's request must not 400) and the field is DROPPED, never stored.
// The Transfer flag is the real flag and flips on its own, whatever else the body says.
describe("(#666 / Stage 9) Unplanned-transfer guard: no 422, and the retired tag is ignored", () => {
  const flagOf = async (id: string) =>
    (
      await db
        .select({
          unplannedAllowance: transactionsTable.unplannedAllowance,
          isTransfer: transactionsTable.isTransfer,
          isTransferUserOverridden: transactionsTable.isTransferUserOverridden,
        })
        .from(transactionsTable)
        .where(eq(transactionsTable.id, id))
    )[0];

  it("a previously-rejected description: accepted (200), the unplanned tag NOT written", async () => {
    const id = await insertTxn({
      description: "Online Transfer to SAV ...9128",
      unplannedAllowance: false,
    });

    const r = await api("PATCH", `/transactions/${id}`, {
      unplannedAllowance: true,
    });

    expect(r.status).toBe(200);
    expect((await flagOf(id))?.unplannedAllowance).toBe(false);
  });

  it("a row whose pfc_primary is TRANSFER_OUT: accepted (200), the tag NOT written", async () => {
    const id = await insertTxn({
      description: "GENERIC BANK MOVE 12345",
      pfcPrimary: "TRANSFER_OUT",
      unplannedAllowance: false,
    });

    const r = await api("PATCH", `/transactions/${id}`, {
      unplannedAllowance: true,
    });

    expect(r.status).toBe(200);
    expect((await flagOf(id))?.unplannedAllowance).toBe(false);
  });

  it("a normal merchant row: accepted (200), the tag NOT written", async () => {
    const id = await insertTxn({
      description: "STARBUCKS COFFEE #221",
      unplannedAllowance: false,
    });

    const r = await api("PATCH", `/transactions/${id}`, {
      unplannedAllowance: true,
    });

    expect(r.status).toBe(200);
    expect((await flagOf(id))?.unplannedAllowance).toBe(false);
  });

  it("a stored legacy tag is left as stored (no write clears it either): other fields still save", async () => {
    const id = await insertTxn({ description: "OLD TAGGED ROW", unplannedAllowance: true });

    const r = await api("PATCH", `/transactions/${id}`, {
      unplannedAllowance: false,
      description: "OLD TAGGED ROW EDITED",
    });

    expect(r.status).toBe(200);
    const [row] = await db
      .select({ d: transactionsTable.description, u: transactionsTable.unplannedAllowance })
      .from(transactionsTable)
      .where(eq(transactionsTable.id, id));
    expect(row).toEqual({ d: "OLD TAGGED ROW EDITED", u: true });
  });

  it("the Transfer flag flips on its own: on and off, each a person's override; a tag in the same body changes nothing", async () => {
    const id = await insertTxn({ description: "MOVE TO SAVINGS", unplannedAllowance: false });

    const on = await api("PATCH", `/transactions/${id}`, { isTransfer: true, unplannedAllowance: true });
    expect(on.status).toBe(200);
    expect(await flagOf(id)).toEqual({ unplannedAllowance: false, isTransfer: true, isTransferUserOverridden: true });

    const off = await api("PATCH", `/transactions/${id}`, { isTransfer: false });
    expect(off.status).toBe(200);
    expect(await flagOf(id)).toEqual({ unplannedAllowance: false, isTransfer: false, isTransferUserOverridden: true });
  });
});
