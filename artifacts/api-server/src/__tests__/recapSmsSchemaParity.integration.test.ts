import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

// (AI-4b) lib/db/migrations/0100_recap_sms.sql (run in production by the
// migration runner) and the drizzle schema (pushed in dev and tests) must
// describe the same tables. Run the SQL twice in a scratch schema that has the
// one table it references (households), then compare every column, index and
// constraint with what drizzle created in `public`.

const here = path.dirname(fileURLToPath(import.meta.url));
const SQL_FILE = path.resolve(here, "../../../../lib/db/migrations/0100_recap_sms.sql");
// (Watch W2) 0258 widens recap_settings and recap_deliveries and adds watch_text_queue.
const SQL_FILE_WATCH = path.resolve(here, "../../../../lib/db/migrations/0258_watch_texts.sql");
const SCRATCH = `ai4b_sql_check_${process.pid}`;
const TABLES = ["recap_settings", "recap_verifications", "recap_deliveries", "sms_inbound", "watch_text_queue"];

afterAll(async () => {
  await pool.query(`drop schema if exists ${SCRATCH} cascade`);
});

async function describeSchema(client: { query: typeof pool.query }, schema: string) {
  const cols = await client.query(
    `select table_name, column_name, data_type, is_nullable, column_default
       from information_schema.columns
      where table_schema = $1 and table_name = any($2)
      order by table_name, column_name`,
    [schema, TABLES],
  );
  const idx = await client.query(
    `select tablename, indexname, regexp_replace(indexdef, ' ON [a-z0-9_]+\\.', ' ON ') as def
       from pg_indexes where schemaname = $1 and tablename = any($2)
      order by tablename, indexname`,
    [schema, TABLES],
  );
  const cons = await client.query(
    `select c.conrelid::regclass::text as tbl, c.conname, c.contype, pg_get_constraintdef(c.oid) as def
       from pg_constraint c join pg_namespace n on n.oid = c.connamespace
      where n.nspname = $1 and c.conrelid::regclass::text = any($2) and c.contype in ('c', 'f', 'u')
      order by 1, 2`,
    [schema, TABLES],
  );
  return { cols: cols.rows, idx: idx.rows, cons: cons.rows.map((r) => ({ ...r, tbl: String(r.tbl).replace(`${schema}.`, "") })) };
}

describe("0100_recap_sms.sql", () => {
  it("is idempotent and matches the drizzle schema column for column", async () => {
    const sqlText = readFileSync(SQL_FILE, "utf8");
    const client = await pool.connect();
    try {
      await client.query(`drop schema if exists ${SCRATCH} cascade`);
      await client.query(`create schema ${SCRATCH}`);
      await client.query(`set search_path to ${SCRATCH}`);
      await client.query("create table households (id uuid primary key default gen_random_uuid())");
      await client.query("create table agent_findings (id uuid primary key default gen_random_uuid())");
      await client.query(sqlText);
      await client.query(sqlText); // second run: no error, no change
      const watchSql = readFileSync(SQL_FILE_WATCH, "utf8");
      await client.query(watchSql);
      await client.query(watchSql); // idempotent too
      // (Watch W7) 0262 widens the delivery kind check to take 'review'.
      const reviewSql = readFileSync(path.resolve(here, "../../../../lib/db/migrations/0262_watch_week_review.sql"), "utf8");
      await client.query(reviewSql);
      const scratch = await describeSchema(client, SCRATCH);
      await client.query("set search_path to public");
      const pub = await describeSchema(client, "public");
      expect(scratch.cols.length).toBe(16 + 9 + 9 + 15 + 1 + 9 + 7);
      expect(scratch.cols).toEqual(pub.cols);
      expect(scratch.idx.map((r) => r.def)).toEqual(pub.idx.map((r) => r.def));
      expect(scratch.cons.map((r) => `${r.tbl} ${r.conname} ${r.contype} ${r.def}`)).toEqual(
        pub.cons.map((r) => `${r.tbl} ${r.conname} ${r.contype} ${r.def}`),
      );
    } finally {
      await client.query("reset search_path");
      client.release();
    }
  });
});
