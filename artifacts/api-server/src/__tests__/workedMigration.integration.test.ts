// Stage 9 (decision B): migration 0254 adds `worked`, backfilled true where a row was reviewed
// or carried any legacy tag; a fresh untouched row is not worked. Idempotent.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, transactionsTable } from "@workspace/db";
import { createTestHousehold } from "./_helpers/testHousehold";

const USER = `worked-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH: string;
const sqlText = () => readFileSync(resolve(__dirname, "../../../../lib/db/migrations/0254_transactions_worked.sql"), "utf8");

async function add(description: string, extra: Record<string, unknown> = {}) {
  const [r] = await db
    .insert(transactionsTable)
    .values({ userId: USER, householdId: HH, occurredOn: "2026-05-10", description, amount: "-5.00", source: "plaid:chase", ...extra } as never)
    .returning();
  return r!;
}

describe("0254 transactions.worked backfill", () => {
  beforeAll(async () => {
    HH = (await createTestHousehold(USER)).householdId;
  });
  afterAll(async () => {
    await db.delete(transactionsTable).where(eq(transactionsTable.householdId, HH));
  });

  it("marks reviewed and legacy-tagged rows worked, leaves an untouched row alone, and re-runs safely", async () => {
    const rows = {
      reviewed: await add("R", { reviewed: true }),
      weekly: await add("W", { weeklyAllowance: true }),
      monthly: await add("M", { monthlyAllowance: true }),
      unplanned: await add("U", { unplannedAllowance: true }),
      reimb: await add("B", { reimbursable: true }),
      untouched: await add("N"),
    };
    // A fresh row is not worked by default.
    expect(rows.untouched.worked).toBe(false);
    // Pretend they predate the column: clear, then run the migration (twice).
    await db.update(transactionsTable).set({ worked: false }).where(eq(transactionsTable.householdId, HH));
    for (let i = 0; i < 2; i++) await db.execute(sql.raw(sqlText()));
    const after = await db.select().from(transactionsTable).where(eq(transactionsTable.householdId, HH));
    const w = (d: string) => after.find((r) => r.description === d)!.worked;
    expect([w("R"), w("W"), w("M"), w("U"), w("B")]).toEqual([true, true, true, true, true]);
    expect(w("N")).toBe(false);
  });
});
