import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `test-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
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

import { db, debtsTable } from "@workspace/db";
import debtsRouter from "../routes/debts";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(debtsRouter);

let server: Server;
let baseUrl: string;

async function cleanup(): Promise<void> {
  await db.delete(debtsTable).where(eq(debtsTable.userId, TEST_USER));
}

beforeAll(async () => {
  const _h = await createTestHousehold(TEST_USER);
  TEST_HOUSEHOLD_ID = _h.householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await cleanup();
  await new Promise<void>((res) => server.close(() => res()));
});

beforeEach(cleanup);

// The pay-first flag is household data: it round-trips through POST, GET and PATCH, and defaults to false.
describe("debts pay_first round trip", () => {
  const post = (extra: Record<string, unknown>) =>
    fetch(`${baseUrl}/debts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Card A", balance: "1000", apr: "0.2500", minPayment: "25", payment: "25", ...extra }),
    });

  it("defaults to false when not sent", async () => {
    const res = await post({});
    expect(res.status).toBe(201);
    const row = (await res.json()) as { payFirst: boolean };
    expect(row.payFirst).toBe(false);
  });

  it("PATCH turns it on and off; GET returns it", async () => {
    const created = (await (await post({})).json()) as { id: string };
    const on = await fetch(`${baseUrl}/debts/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payFirst: true }),
    });
    expect(on.status).toBe(200);
    expect(((await on.json()) as { payFirst: boolean }).payFirst).toBe(true);
    const list = (await (await fetch(`${baseUrl}/debts`)).json()) as { id: string; payFirst: boolean }[];
    expect(list.find((d) => d.id === created.id)?.payFirst).toBe(true);
    const off = await fetch(`${baseUrl}/debts/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payFirst: false }),
    });
    expect(((await off.json()) as { payFirst: boolean }).payFirst).toBe(false);
  });

  it("a PATCH that does not mention it leaves it alone", async () => {
    const created = (await (await post({ payFirst: true })).json()) as { id: string; payFirst: boolean };
    expect(created.payFirst).toBe(true);
    const res = await fetch(`${baseUrl}/debts/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes: "x" }),
    });
    expect(((await res.json()) as { payFirst: boolean }).payFirst).toBe(true);
  });
});
