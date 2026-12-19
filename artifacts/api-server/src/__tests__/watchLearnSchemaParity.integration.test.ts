import { describe, it, expect, afterAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

// (Watch W3) lib/db/migrations/0259_watch_learn.sql (run in production by the migration runner) and the drizzle schema
// (pushed in dev and tests) must describe the same `watch_baselines` and `watch_expected` tables. Run the SQL twice in a
// scratch schema that has the tables it touches, then compare every column, index and constraint with `public`.

const here = path.dirname(fileURLToPath(import.meta.url));
const SQL_FILE = path.resolve(here, "../../../../lib/db/migrations/0259_watch_learn.sql");
const SCRATCH = `watch_learn_sql_check_${process.pid}`;
const TABLES = ["watch_baselines", "watch_expected"];

afterAll(async () => {
  await pool.query(`drop schema if exists ${SCRATCH} cascade`);
});

async function describeSchema(client: { query: typeof pool.query }, schema: string) {
  const cols = await client.query(
    `select table_name, column_name, data_type, is_nullable, column_default, numeric_precision, numeric_scale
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

describe("watch learn migration", () => {
  it("is idempotent and matches the drizzle schema column for column; the widened kind CHECK admits the new kinds", async () => {
    const client = await pool.connect();
    try {
      await client.query(`drop schema if exists ${SCRATCH} cascade`);
      await client.query(`create schema ${SCRATCH}`);
      await client.query(`set search_path to ${SCRATCH}`);
      await client.query(`create table households (id uuid primary key default gen_random_uuid())`);
      await client.query(
        `create table agent_findings (id uuid primary key default gen_random_uuid(), household_id uuid not null, kind text not null,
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
      expect(scratch.cols.length).toBe(9 + 11);
      for (const kind of ["pace_ahead", "price_creep", "renewal_ahead", "line_habit", "category_trend", "fees_interest", "weekly_line"]) {
        await client.query(`insert into agent_findings (household_id, kind) values (gen_random_uuid(), '${kind}')`);
      }
      await expect(client.query(`insert into agent_findings (household_id, kind) values (gen_random_uuid(), 'made_up')`)).rejects.toThrow();
    } finally {
      await client.query(`set search_path to public`);
      client.release();
    }
  });

  it("only adds: no drop of a table or column in the file (the one constraint it re-adds is a superset)", () => {
    const sqlText = readFileSync(SQL_FILE, "utf8").replace(/--.*$/gm, "");
    expect(sqlText).not.toMatch(/drop\s+table|drop\s+column|truncate|delete\s+from/i);
  });
});

describe("the Watch's learning never reaches the bank", () => {
  it("nothing under monitor/learn or the learning job imports the Plaid client", () => {
    const root = path.resolve(here, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = path.join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts")) files.push(p);
      }
    };
    walk(path.join(root, "monitor"));
    files.push(path.join(root, "jobs/handlers/watchLearn.ts"), path.join(root, "routes/watchLearned.ts"));
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/from\s+["'][^"']*\/plaid["']|lib\/plaid|plaidSync|sendSms/);
    }
  });
});
