// ⭐ PR5 — pair-level resolutions: "Not this" (`not_match`) and `partial`.
//
// The resolutions route keeps one resolution per plan occurrence and one per
// bank row by deleting "neighbours" before each insert. A "Not this" answer is
// about a single suggested plan/row PAIR, so that delete used to wipe it the
// moment the user decided anything else about either side — and a rejected
// suggestion would come back. These tests pin the narrowed delete and the
// review count's treatment of `not_match`.

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq } from "drizzle-orm";

const TEST_USER = `res-pairs-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
let TEST_HOUSEHOLD_ID: string;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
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

import { db, forecastResolutionsTable, transactionsTable } from "@workspace/db";
import forecastRouter from "../routes/forecast";
import { computeReviewCount } from "../lib/reviewCount";
import { householdTodayISO } from "../lib/householdClock";
import { addDaysISO } from "@workspace/avalanche-core";
import { addOpenPlans, removeOpenPlans } from "./_helpers/openPlans";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(forecastRouter);

let server: Server;
let baseUrl: string;

async function cleanup(): Promise<void> {
  await db.delete(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, TEST_HOUSEHOLD_ID));
  await db.delete(transactionsTable).where(eq(transactionsTable.userId, TEST_USER));
}

beforeAll(async () => {
  TEST_HOUSEHOLD_ID = (await createTestHousehold(TEST_USER)).householdId;
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterAll(async () => {
  await cleanup();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(cleanup);

type Body = { recurringItemId?: string; occurrenceDate?: string; status: string; matchedTxnId?: string };
const post = (body: Body) =>
  fetch(`${baseUrl}/forecast/resolutions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const stored = async () =>
  (await db.select().from(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, TEST_HOUSEHOLD_ID)))
    .map((r) => `${r.status}:${r.recurringItemId ?? "-"}|${r.occurrenceDate ?? "-"}#${r.matchedTxnId ?? "-"}`)
    .sort();

const WATER = { recurringItemId: "water-item", occurrenceDate: "2026-05-10" };
const RENT = { recurringItemId: "rent-item", occurrenceDate: "2026-05-01" };
const A = randomUUID();
const B = randomUUID();
const key = (plan: typeof WATER, txn: string, status: string) =>
  `${status}:${plan.recurringItemId}|${plan.occurrenceDate}#${txn}`;

describe("(PR5) pair-level resolutions", () => {
  it("not_match and partial need a plan occurrence and a bank row", async () => {
    expect((await post({ status: "not_match", matchedTxnId: A })).status).toBe(400);
    expect((await post({ ...WATER, status: "partial" })).status).toBe(400);
    expect(await stored()).toEqual([]);
  });

  it("a rejected pair survives matching the same plan to another row", async () => {
    expect((await post({ ...WATER, status: "not_match", matchedTxnId: A })).status).toBe(200);
    expect((await post({ ...WATER, status: "matched", matchedTxnId: B })).status).toBe(200);
    expect(await stored()).toEqual([key(WATER, B, "matched"), key(WATER, A, "not_match")].sort());
  });

  it("a rejected pair survives another decision about the same row", async () => {
    await post({ ...WATER, status: "not_match", matchedTxnId: A });
    await post({ status: "ignored_unforecasted", matchedTxnId: A });
    await post({ ...RENT, status: "matched", matchedTxnId: A });
    expect(await stored()).toEqual([key(RENT, A, "matched"), key(WATER, A, "not_match")].sort());
  });

  it("repeating a rejection replaces only that pair; rejecting another row adds a second", async () => {
    await post({ ...WATER, status: "not_match", matchedTxnId: A });
    await post({ ...WATER, status: "not_match", matchedTxnId: A });
    await post({ ...WATER, status: "not_match", matchedTxnId: B });
    expect(await stored()).toEqual([key(WATER, A, "not_match"), key(WATER, B, "not_match")].sort());
  });

  it("confirming a pair the user had rejected clears that rejection", async () => {
    await post({ ...WATER, status: "not_match", matchedTxnId: A });
    await post({ ...WATER, status: "matched", matchedTxnId: A });
    expect(await stored()).toEqual([key(WATER, A, "matched")]);
  });

  it("a partial confirm replaces an earlier match of the plan, like matched does", async () => {
    await post({ ...WATER, status: "matched", matchedTxnId: A });
    await post({ ...WATER, status: "partial", matchedTxnId: B });
    expect(await stored()).toEqual([key(WATER, B, "partial")]);
  });

  it("unchanged: one resolution per plan occurrence and one per row for every other status", async () => {
    await post({ ...WATER, status: "matched", matchedTxnId: A });
    await post({ ...WATER, status: "matched", matchedTxnId: B });
    expect(await stored()).toEqual([key(WATER, B, "matched")]);
    await post({ ...RENT, status: "matched", matchedTxnId: B });
    expect(await stored()).toEqual([key(RENT, B, "matched")]);
    await post({ ...RENT, status: "missed" });
    expect(await stored()).toEqual(["missed:rent-item|2026-05-01#-"]);
  });
});

describe("(PR5) review count and not_match", () => {
  async function bankRowToday(): Promise<string> {
    const [row] = await db
      .insert(transactionsTable)
      .values({
        userId: TEST_USER,
        householdId: TEST_HOUSEHOLD_ID,
        occurredOn: householdTodayISO(),
        description: "CITY WATER",
        amount: "-150.00",
        source: "manual",
      })
      .returning({ id: transactionsTable.id });
    return row!.id;
  }

  it("a row whose only resolution is 'Not this' still needs review; matching it resolves it", async () => {
    const txn = await bankRowToday();
    // (G1 item 2) The row is asked about only when a planned item has its amount: one open plan of $150.
    const plans = await addOpenPlans({ userId: TEST_USER, householdId: TEST_HOUSEHOLD_ID, amounts: ["150.00"], firstDue: addDaysISO(householdTodayISO(), 5) });
    try {
      expect(await computeReviewCount(TEST_HOUSEHOLD_ID, TEST_USER)).toBe(1);
      await post({ ...WATER, status: "not_match", matchedTxnId: txn });
      expect(await computeReviewCount(TEST_HOUSEHOLD_ID, TEST_USER)).toBe(1);
      await post({ ...RENT, status: "matched", matchedTxnId: txn });
      expect(await computeReviewCount(TEST_HOUSEHOLD_ID, TEST_USER)).toBe(0);
    } finally {
      await removeOpenPlans(TEST_HOUSEHOLD_ID, plans);
    }
  });
});

describe("(PR5 review) resolutions keep what the user already decided", () => {
  it("a partial confirmation keeps the plan's reschedule", async () => {
    const movedTo = addDaysISO(householdTodayISO(), 5);
    expect((await post({ ...WATER, status: "rescheduled", rescheduledTo: movedTo } as Body)).status).toBe(200);
    expect((await post({ ...WATER, status: "partial", matchedTxnId: A })).status).toBe(200);
    const rows = await db.select().from(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, TEST_HOUSEHOLD_ID));
    expect(rows.map((r) => `${r.status}:${r.rescheduledTo ?? "-"}#${r.matchedTxnId ?? "-"}`).sort()).toEqual(
      [`partial:-#${A}`, `rescheduled:${movedTo}#-`].sort(),
    );
  });

  it("moving a plan after a partial confirmation keeps the partial", async () => {
    const movedTo = addDaysISO(householdTodayISO(), 3);
    await post({ ...WATER, status: "partial", matchedTxnId: A });
    expect((await post({ ...WATER, status: "rescheduled", rescheduledTo: movedTo } as Body)).status).toBe(200);
    const rows = await db.select().from(forecastResolutionsTable).where(eq(forecastResolutionsTable.householdId, TEST_HOUSEHOLD_ID));
    expect(rows.map((r) => r.status).sort()).toEqual(["partial", "rescheduled"]);
  });

  it("(PR5b) the bundle returns 'Not this' and partial answers, beside the decisions they sit next to", async () => {
    // The web register reads them now; the bundle used to filter them out.
    const today = householdTodayISO();
    const plan = { recurringItemId: "gas-item", occurrenceDate: addDaysISO(today, -2) };
    const other = { recurringItemId: "phone-item", occurrenceDate: addDaysISO(today, -3) };
    const movedTo = addDaysISO(today, 4);
    await post({ ...plan, status: "not_match", matchedTxnId: A });
    await post({ ...plan, status: "matched", matchedTxnId: B });
    const C = randomUUID();
    await post({ ...other, status: "partial", matchedTxnId: C });
    await post({ ...other, status: "rescheduled", rescheduledTo: movedTo } as Body);

    const r = await fetch(`${baseUrl}/forecast?days=30`);
    expect(r.status).toBe(200);
    const bundle = (await r.json()) as {
      resolutions: Array<{ recurringItemId: string | null; occurrenceDate: string | null; status: string; matchedTxnId: string | null; rescheduledTo: string | null }>;
    };
    const got = bundle.resolutions
      .map((x) => `${x.status}:${x.recurringItemId}|${x.occurrenceDate}#${x.matchedTxnId ?? "-"}>${x.rescheduledTo ?? "-"}`)
      .sort();
    expect(got).toEqual(
      [
        `not_match:${plan.recurringItemId}|${plan.occurrenceDate}#${A}>-`,
        `matched:${plan.recurringItemId}|${plan.occurrenceDate}#${B}>-`,
        `partial:${other.recurringItemId}|${other.occurrenceDate}#${C}>-`,
        `rescheduled:${other.recurringItemId}|${other.occurrenceDate}#->${movedTo}`,
      ].sort(),
    );
  });

  it("rejecting a pair takes back an earlier match of that same pair", async () => {
    await post({ ...WATER, status: "matched", matchedTxnId: A });
    await post({ ...WATER, status: "not_match", matchedTxnId: A });
    expect(await stored()).toEqual([key(WATER, A, "not_match")]);
  });
});
