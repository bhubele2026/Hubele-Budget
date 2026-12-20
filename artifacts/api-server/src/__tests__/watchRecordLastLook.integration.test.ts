// ⭐ WATCH RECORD: a past day's last look is put back (migration 0275). Invented household, days and figures only.
// A day's row held the morning's first reading; every look stored its own reading in watch_runs.detail.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { db, householdMetricsDailyTable, watchRunsTable } from "@workspace/db";
import { findMigrationsDir } from "../lib/migrationsDir";
import { createTestHousehold } from "./_helpers/testHousehold";

const OWNER = `watch-last-look-${process.pid}-${randomUUID().slice(0, 8)}`;
let HH = "";
const FILE = "0275_watch_record_last_look.sql";
const text = () => readFileSync(`${findMigrationsDir(import.meta.url)}/${FILE}`, "utf8");
const runMigration = () => db.execute(sql.raw(text()));

const COMPUTED = new Date("2026-12-01T12:00:00Z");
const morning = (over: Record<string, unknown> = {}) => ({
  bankBalance: 100,
  weeklyLines: [{ categoryId: "c-old", name: "Old line", spent: 1, amount: 2 }],
  weeklySpent: 1,
  weeklyCap: 2,
  needsYou: 4,
  avalancheMtd: 10,
  avalanchePlanMonthly: 300,
  debtFreeMonth: "2031-05",
  debtSet: "set-a",
  debtIds: ["d1", "d2"],
  debtOwing: ["d1"],
  debtPaidOff: [],
  ...over,
});
const metricsOf = (watch: unknown, over: Record<string, unknown> = {}) => ({ totalDebtEffective: 9000, discretionaryWtd: 55, confirmedPaymentsMtd: 3, watch, ...over });

const look = (ranAt: string, detail: Record<string, unknown>) =>
  db.insert(watchRunsTable).values({ householdId: HH, ranAt: new Date(ranAt), trigger: "hourly", detail });
const lookDetail = (balance: number | null, lines: unknown, debtTotal: number | null, avalancheMtd: number | null) => ({
  week: { start: "2026-12-06", end: "2026-12-12", lines, weeklyAmount: 350 },
  bank: { balance, asOf: "2026-12-10T12:00:00Z", debtTotal, avalancheMtd },
});
const rowOf = async (day: string) => (await db.select().from(householdMetricsDailyTable).where(sql`${householdMetricsDailyTable.householdId} = ${HH} and ${householdMetricsDailyTable.asOf} = ${day}`))[0]!;

async function clean() {
  await db.delete(watchRunsTable).where(eq(watchRunsTable.householdId, HH));
  await db.delete(householdMetricsDailyTable).where(eq(householdMetricsDailyTable.householdId, HH));
}

beforeAll(async () => {
  HH = (await createTestHousehold(OWNER)).householdId;
  await clean();
  const put = (asOf: string, metrics: unknown) => db.insert(householdMetricsDailyTable).values({ householdId: HH, asOf, version: 2, metrics, computedAt: COMPUTED });
  await put("2026-12-10", metricsOf(morning()));
  await put("2026-12-05", metricsOf(morning({ bankBalance: 7 }))); // no look that day
  await put("2026-12-12", { totalDebtEffective: 1, discretionaryWtd: 2 }); // no Watch part
  await put("2026-12-20", metricsOf(morning({ bankBalance: 8 }))); // on the change day
  await put("2026-12-13", metricsOf(morning({ bankBalance: 9 }), { totalDebtEffective: 4321 })); // the last look stored no debt total, no avalanche figure
  // Dec 10 (Chicago): an early look, a later look at 23:30 Chicago (05:30Z on the 11th), a failed look after it, and the next day's look.
  await look("2026-12-10T15:00:00Z", lookDetail(111.11, [{ categoryId: "c1", name: "Groceries", spent: 10.1, amount: 50, over: 0 }], 8000, 20));
  await look("2026-12-11T05:30:00Z", lookDetail(222.22, [{ categoryId: "c1", name: "Groceries", spent: 20.1, amount: 50, over: 0 }, { categoryId: "c2", name: "Fun", spent: 0.2, amount: 30.5, over: 0 }], 7500.5, 35.25));
  await look("2026-12-11T05:50:00Z", { error: "could not look" });
  await look("2026-12-11T16:00:00Z", lookDetail(333.33, [{ categoryId: "c9", name: "Next day", spent: 99, amount: 99 }], 1, 1));
  // Other days' looks: the 5th has none; the 12th's has a look but its row has no Watch part; the 13th's last look stored no debt total / avalanche.
  await look("2026-12-12T16:00:00Z", lookDetail(444, [{ categoryId: "c1", name: "X", spent: 1, amount: 2 }], 5, 5));
  await look("2026-12-13T16:00:00Z", lookDetail(555.55, [{ categoryId: "c1", name: "Y", spent: 3, amount: 4 }], null, null));
  await put("2026-12-14", metricsOf(morning()));
  await look("2026-12-14T16:00:00Z", lookDetail(12, [], 1, 1));
  await look("2026-12-20T16:00:00Z", lookDetail(666, [{ categoryId: "c1", name: "Z", spent: 5, amount: 6 }], 6, 6));
});
afterAll(clean);

describe("migration 0275: a past day's last look is put back", () => {
  it("sets the bank balance, week lines, spent, cap and avalanche figure (not the debt total) from the day's LAST look, keeping the rest", async () => {
    const before = await rowOf("2026-12-10");
    await runMigration();
    const after = await rowOf("2026-12-10");
    const m = after.metrics as { totalDebtEffective: number; discretionaryWtd: number; confirmedPaymentsMtd: number; watch: Record<string, unknown> };
    expect(m.watch.bankBalance).toBe(222.22);
    expect(m.watch.weeklyLines).toEqual([
      { categoryId: "c1", name: "Groceries", spent: 20.1, amount: 50 },
      { categoryId: "c2", name: "Fun", spent: 0.2, amount: 30.5 },
    ]);
    expect(m.watch.weeklySpent).toBe(20.3);
    expect(m.watch.weeklyCap).toBe(80.5);
    expect(m.watch.avalancheMtd).toBe(35.25);
    // The debt total stays with the morning's debt lists, even though the later look stored a different one (7500.5).
    expect(m.totalDebtEffective).toBe(9000);
    // Not stored per look: the day's morning reading stays.
    expect(m.watch).toMatchObject({ needsYou: 4, debtFreeMonth: "2031-05", debtSet: "set-a", debtIds: ["d1", "d2"], debtOwing: ["d1"], debtPaidOff: [], avalanchePlanMonthly: 300 });
    expect(m.discretionaryWtd).toBe(55);
    expect(m.confirmedPaymentsMtd).toBe(3);
    // computed_at and version are not changed.
    expect(after.computedAt.getTime()).toBe(before.computedAt.getTime());
    expect(after.version).toBe(2);
  });

  it("run a second time it changes nothing", async () => {
    const once = await db.select().from(householdMetricsDailyTable).where(eq(householdMetricsDailyTable.householdId, HH));
    await runMigration();
    await runMigration();
    const twice = await db.select().from(householdMetricsDailyTable).where(eq(householdMetricsDailyTable.householdId, HH));
    expect(twice.map((r) => [r.asOf, r.version, r.computedAt.getTime(), r.metrics]).sort()).toEqual(once.map((r) => [r.asOf, r.version, r.computedAt.getTime(), r.metrics]).sort());
  });

  it("a day on or after 2026-12-20, a day with no look, and a row with no Watch part are untouched", async () => {
    expect(((await rowOf("2026-12-20")).metrics as { watch: { bankBalance: number } }).watch.bankBalance).toBe(8);
    expect(((await rowOf("2026-12-05")).metrics as { watch: { bankBalance: number } }).watch.bankBalance).toBe(7);
    expect((await rowOf("2026-12-12")).metrics).toEqual({ totalDebtEffective: 1, discretionaryWtd: 2 });
  });

  it("the stored numbers read like the app's (90.03, not 90.0300), and an empty week stores 0", async () => {
    const day = await rowOf("2026-12-14");
    const w = (day.metrics as { watch: Record<string, unknown> }).watch;
    expect(w.weeklyLines).toEqual([]);
    expect(w.weeklySpent).toBe(0);
    expect(w.weeklyCap).toBe(0);
    const [raw] = (await db.execute(sql`select metrics->'watch'->>'weeklySpent' as s, metrics->'watch'->>'weeklyCap' as c from household_metrics_daily where household_id = ${HH} and as_of = '2026-12-10'`)).rows as Array<{ s: string; c: string }>;
    expect(raw).toEqual({ s: "20.3", c: "80.5" });
  });

  it("a piece the look did not store keeps the stored value", async () => {
    const m = (await rowOf("2026-12-13")).metrics as { totalDebtEffective: number; watch: Record<string, unknown> };
    expect(m.watch.bankBalance).toBe(555.55);
    expect(m.watch.weeklySpent).toBe(3);
    expect(m.watch.weeklyCap).toBe(4);
    expect(m.watch.avalancheMtd).toBe(10); // the morning's
    expect(m.totalDebtEffective).toBe(4321); // the morning's, as on every day
  });
});
