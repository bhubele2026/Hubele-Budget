// GET /api/watch respells card names in stored sentences at read time; the stored rows are never changed.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const OWNER = `wcw-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: async (req: Record<string, unknown>, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import { agentFindingsTable, db, plaidAccountsTable, plaidItemsTable, settingsTable } from "@workspace/db";
import watchRouter from "../routes/watch";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use(watchRouter);
let server: Server;
let baseUrl: string;

const RAW = "Sample Rewards Preferred® ··6641: interest of $12 charged on Dec 10.";
const OLD = "Harbor Express ••6641 is $196 higher than a week ago.";

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  const [item] = await db.insert(plaidItemsTable).values({ userId: OWNER, householdId: HH, itemId: `wcw-${randomUUID().slice(0, 6)}`, accessToken: "synthetic-no-access", institutionName: "Harbor Express" }).returning({ id: plaidItemsTable.id });
  await db.insert(plaidAccountsTable).values({ userId: OWNER, householdId: HH, itemId: item!.id, accountId: `wcw-acct-${OWNER}`, name: "Sample Rewards Preferred®", mask: "6641", type: "credit", subtype: "credit card" });
  await db.insert(settingsTable).values({ userId: OWNER, householdId: HH, preferences: { amexCardNames: { [`wcw-acct-${OWNER}`]: "Everyday" } } } as never).onConflictDoNothing();
  const now = new Date();
  await db.insert(agentFindingsTable).values([
    { householdId: HH, kind: "fees_interest", dedupeKey: "wcw-open", severity: "watch", confidence: "confirmed", payload: { summary: RAW } },
    { householdId: HH, kind: "card_creep", dedupeKey: "wcw-closed", severity: "watch", confidence: "confirmed", payload: { summary: OLD }, resolvedAt: now },
  ]);
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  for (const t of [agentFindingsTable, plaidAccountsTable, plaidItemsTable, settingsTable]) await db.delete(t).where(eq((t as any).householdId, HH));
  await new Promise<void>((r) => server.close(() => r()));
});

describe("GET /watch card words", () => {
  it("shows one title in an open and a closed line, and leaves the stored rows alone", async () => {
    const body = (await (await fetch(`${baseUrl}/watch`)).json()) as any;
    expect(body.open.map((f: any) => f.summary)).toEqual(["Everyday ••6641: interest of $12 charged on Dec 10."]);
    expect(body.closed.map((f: any) => f.summary)).toEqual(["Everyday ••6641 is $196 higher than a week ago."]);
    const rows = await db.select().from(agentFindingsTable).where(eq(agentFindingsTable.householdId, HH));
    expect(rows.map((r) => (r.payload as any).summary).sort()).toEqual([OLD, RAW].sort());
  });
});
