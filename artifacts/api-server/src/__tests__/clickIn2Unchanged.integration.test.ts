// Click-in stage 2: the answers the new rows endpoints share code with must not move by a byte.
// GET /budget/months/:m and GET /budget/picture on the made-up household (clickIn2Scenario), clock pinned,
// are pinned in __snapshots__/clickIn2Unchanged.*.json, written from the code BEFORE the refactor.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createServer, type Server } from "node:http";
import express from "express";
import { randomUUID } from "node:crypto";

const OWNER = `ci2-snap-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HH;
    req.householdOwnerId = OWNER;
    next();
  },
}));

import budgetRouter from "../routes/budget";
import budgetPictureRouter from "../routes/budgetPicture";
import { NOW, MS, cleanupClickIn2, labelled, seedClickIn2, type ClickIn2Scenario } from "./_helpers/clickIn2Scenario";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(budgetRouter);
app.use(budgetPictureRouter);
let server: Server;
let baseUrl = "";
let s: ClickIn2Scenario;

beforeAll(async () => {
  vi.setSystemTime(NOW);
  s = await seedClickIn2(OWNER);
  HH = s.householdId;
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(async () => {
  await cleanupClickIn2(s);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("click-in 2: the answers we share code with are unchanged", () => {
  it("GET /budget/months/:m", async () => {
    const body = await (await fetch(`${baseUrl}/budget/months/${MS}`)).json();
    await expect(labelled(body, s)).toMatchFileSnapshot("./__snapshots__/clickIn2Unchanged.month.json");
  });
  it("GET /budget/picture", async () => {
    const body = await (await fetch(`${baseUrl}/budget/picture?month=${MS.slice(0, 7)}`)).json();
    await expect(labelled(body, s)).toMatchFileSnapshot("./__snapshots__/clickIn2Unchanged.picture.json");
  });
});
