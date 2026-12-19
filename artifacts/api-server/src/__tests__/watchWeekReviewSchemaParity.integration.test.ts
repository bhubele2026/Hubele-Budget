import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

// (Watch W7) lib/db/migrations/0262_watch_week_review.sql (run in production by the migration runner) and the drizzle
// schema (pushed in dev and tests) must describe the same `watch_week_reviews` table, and the SQL must widen the
// delivery kind check to take 'review'. Run the SQL twice in a scratch schema, then compare every column, index and
// constraint with what drizzle created in `public`.

const here = path.dirname(fileURLToPath(import.meta.url));
const SQL_FILE = path.resolve(here, "../../../../lib/db/migrations/0262_watch_week_review.sql");
const SCRATCH = `review_sql_check_${process.pid}`;
const TABLES = ["watch_week_reviews"];

afterAll(async () => {
  await pool.query(`drop schema if exists ${SCRATCH} cascade`);
});

async function describeSchema(client: { query: typeof pool.query }, schema: string) {
  const cols = await client.query(
    `select table_name, column_name, data_type, is_nullable, column_default
       from information_schema.columns where table_schema = $1 and table_name = any($2) order by table_name, column_name`,
    [schema, TABLES],
  );
  const idx = await client.query(
    `select tablename, indexname, regexp_replace(indexdef, ' ON [a-z0-9_]+\\.', ' ON ') as def
       from pg_indexes where schemaname = $1 and tablename = any($2) order by tablename, indexname`,
    [schema, TABLES],
  );
  const cons = await client.query(
    `select t.relname as tbl, c.conname, c.contype, regexp_replace(pg_get_constraintdef(c.oid), '[a-z0-9_]+\\.', '', 'g') as def
       from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = $1 and t.relname = any($2) and c.contype in ('c', 'u', 'f') order by 1, 2`,
    [schema, TABLES],
  );
  return { cols: cols.rows, idx: idx.rows, cons: cons.rows };
}

describe("week review migration", () => {
  it("is idempotent and matches the drizzle schema column for column", async () => {
    const client = await pool.connect();
    try {
      await client.query(`drop schema if exists ${SCRATCH} cascade`);
      await client.query(`create schema ${SCRATCH}`);
      await client.query(`set search_path to ${SCRATCH}`);
      await client.query(`create table households (id uuid primary key default gen_random_uuid())`);
      const sqlText = readFileSync(SQL_FILE, "utf8");
      await client.query(sqlText);
      await client.query(sqlText);
      const scratch = await describeSchema(client, SCRATCH);
      const real = await describeSchema(pool, "public");
      expect(scratch.cols).toEqual(real.cols);
      expect(scratch.idx).toEqual(real.idx);
      expect(scratch.cons).toEqual(real.cons);
      expect(scratch.cols.length).toBe(6);
      // One review per household per week is a database fact.
      const hh = (await client.query(`insert into households default values returning id`)).rows[0].id;
      const ins = (start: string) => client.query(`insert into watch_week_reviews (household_id, week_start, week_end) values ($1, $2, $3)`, [hh, start, start]);
      await ins("2026-12-06");
      await expect(ins("2026-12-06")).rejects.toThrow();
      await ins("2026-12-13");
    } finally {
      await client.query(`set search_path to public`);
      client.release();
    }
  });

  it("widens the delivery kind check to 'review' on a table that still has the old check, and only widens it", async () => {
    const client = await pool.connect();
    try {
      await client.query(`drop schema if exists ${SCRATCH} cascade`);
      await client.query(`create schema ${SCRATCH}`);
      await client.query(`set search_path to ${SCRATCH}`);
      await client.query(`create table households (id uuid primary key default gen_random_uuid())`);
      await client.query(
        `create table recap_deliveries (kind text not null,
           constraint recap_deliveries_kind_check check (kind in ('scheduled', 'test', 'verification', 'alert', 'reply')))`,
      );
      const sqlText = readFileSync(SQL_FILE, "utf8");
      await client.query(sqlText);
      await client.query(sqlText);
      for (const k of ["scheduled", "test", "verification", "alert", "reply", "review"]) await client.query(`insert into recap_deliveries (kind) values ('${k}')`);
      await expect(client.query(`insert into recap_deliveries (kind) values ('made_up')`)).rejects.toThrow();
      // The real table (drizzle's push) takes it too.
      const real = await pool.query(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'recap_deliveries_kind_check' and conrelid = 'public.recap_deliveries'::regclass`);
      expect(real.rows[0].def).toContain("review");
    } finally {
      await client.query(`set search_path to public`);
      client.release();
    }
  });
});
