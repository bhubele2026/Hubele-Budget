import { describe, it, expect, afterAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

// (Watch: card plan) lib/db/migrations/0272_card_plan.sql, 0278_get_it_back.sql and
// 0279_card_fees_stated_rewards.sql (run in production by the migration
// runner) and the drizzle schema (pushed in dev and tests) must describe the same card-plan tables. Run the SQL twice in a
// scratch schema that has the tables it touches, then compare every column, index and constraint with `public`.

const here = path.dirname(fileURLToPath(import.meta.url));
const SQL_FILES = ["0272_card_plan.sql", "0278_get_it_back.sql", "0279_card_fees_stated_rewards.sql"].map((f) => path.resolve(here, "../../../../lib/db/migrations", f));
const SCRATCH = `card_plan_sql_check_${process.pid}`;
const TABLES = ["card_plan_accounts", "card_plan_rules", "card_plan_marks"];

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

describe("card plan migration", () => {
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
      // In order, each re-run once: every file is safe to apply twice.
      for (const file of [SQL_FILES[0]!, SQL_FILES[1]!, SQL_FILES[1]!, SQL_FILES[2]!, SQL_FILES[2]!]) await client.query(readFileSync(file, "utf8"));
      const scratch = await describeSchema(client, SCRATCH);
      const real = await describeSchema(pool, "public");
      expect(scratch.cols).toEqual(real.cols);
      expect(scratch.idx).toEqual(real.idx);
      expect(scratch.cons).toEqual(real.cons);
      expect(scratch.cols.length).toBe(16 + 20 + 5);
      for (const kind of ["fees_interest", "weekly_line", "card_plan"]) {
        await client.query(`insert into agent_findings (household_id, kind) values (gen_random_uuid(), '${kind}')`);
      }
      await expect(client.query(`insert into agent_findings (household_id, kind) values (gen_random_uuid(), 'made_up')`)).rejects.toThrow();
    } finally {
      await client.query(`set search_path to public`);
      client.release();
    }
  });

  it("only adds: no drop of a table or column in the file (the one constraint it re-adds is a superset)", () => {
    const sqlText = SQL_FILES.map((f) => readFileSync(f, "utf8")).join("\n").replace(/--.*$/gm, "");
    expect(sqlText).not.toMatch(/drop\s+table|drop\s+column|truncate|delete\s+from/i);
  });
});
