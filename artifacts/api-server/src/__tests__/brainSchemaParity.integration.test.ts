import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

// (Watch W6) lib/db/migrations/0261_household_facts.sql (run in production by the migration runner) and the drizzle
// schema (pushed in dev and tests) must describe the same `household_facts` table. Run the SQL twice in a scratch
// schema, then compare every column, index and constraint with what drizzle created in `public`.

const here = path.dirname(fileURLToPath(import.meta.url));
const SQL_FILE = path.resolve(here, "../../../../lib/db/migrations/0261_household_facts.sql");
const SCRATCH = `brain_sql_check_${process.pid}`;
const TABLES = ["household_facts"];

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

describe("brain migration", () => {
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
      expect(scratch.cols.length).toBe(13);
      // The rules the table enforces itself: origin, topic, statement length, one current row per key.
      const hh = (await client.query(`insert into households default values returning id`)).rows[0].id;
      const ins = (origin: string, topic: string, statement: string, key: string | null) =>
        client.query(`insert into household_facts (household_id, origin, topic, statement, fact_key) values ($1, $2, $3, $4, $5)`, [hh, origin, topic, statement, key]);
      await ins("learned", "debts", "ok", "k1");
      await expect(ins("learned", "debts", "dup", "k1")).rejects.toThrow();
      await client.query(`update household_facts set superseded_at = now() where fact_key = 'k1'`);
      await ins("learned", "debts", "again", "k1");
      await ins("taught", "other", "two taught facts without keys", null);
      await ins("taught", "other", "are fine", null);
      await expect(ins("made_up", "debts", "x", null)).rejects.toThrow();
      await expect(ins("taught", "made_up", "x", null)).rejects.toThrow();
      await expect(ins("taught", "other", "", null)).rejects.toThrow();
      await expect(ins("taught", "other", "x".repeat(241), null)).rejects.toThrow();
    } finally {
      await client.query(`set search_path to public`);
      client.release();
    }
  });
});
