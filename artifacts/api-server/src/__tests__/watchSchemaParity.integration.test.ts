import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

// (Watch W1) lib/db/migrations/0257_watch.sql (run in production by the migration runner) and the drizzle schema
// (pushed in dev and tests) must describe the same `watch_runs` table. Run the SQL twice in a scratch schema that has
// the tables it touches, then compare every column, index and constraint with what drizzle created in `public`.
// (The agent_findings half of the file is compared in agentSchemaParity.integration.test.ts.)

const here = path.dirname(fileURLToPath(import.meta.url));
const SQL_FILE = path.resolve(here, "../../../../lib/db/migrations/0257_watch.sql");
const SCRATCH = `watch_sql_check_${process.pid}`;
const TABLES = ["watch_runs"];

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

describe("watch migration", () => {
  it("is idempotent and matches the drizzle schema column for column", async () => {
    const client = await pool.connect();
    try {
      await client.query(`drop schema if exists ${SCRATCH} cascade`);
      await client.query(`create schema ${SCRATCH}`);
      await client.query(`set search_path to ${SCRATCH}`);
      await client.query(`create table households (id uuid primary key default gen_random_uuid())`);
      // The file also widens agent_findings: give it the table it alters.
      await client.query(
        `create table agent_findings (id uuid primary key, household_id uuid not null, kind text not null,
           constraint agent_findings_kind_check check (kind in ('bill_increase')))`,
      );
      const sqlText = readFileSync(SQL_FILE, "utf8");
      await client.query(sqlText);
      await client.query(sqlText);
      const scratch = await describeSchema(client, SCRATCH);
      const real = await describeSchema(pool, "public");
      expect(scratch.cols).toEqual(real.cols);
      expect(scratch.idx).toEqual(real.idx);
      expect(scratch.cons).toEqual(real.cons);
      expect(scratch.cols.length).toBe(10);
      // The widened CHECK admits the Watch's kinds and still refuses an unknown one.
      await client.query(`insert into agent_findings (id, household_id, kind) values (gen_random_uuid(), gen_random_uuid(), 'weekly_line')`);
      await expect(client.query(`insert into agent_findings (id, household_id, kind) values (gen_random_uuid(), gen_random_uuid(), 'made_up')`)).rejects.toThrow();
    } finally {
      await client.query(`set search_path to public`);
      client.release();
    }
  });
});
