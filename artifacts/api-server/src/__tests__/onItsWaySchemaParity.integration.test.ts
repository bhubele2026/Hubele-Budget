import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

// (On its way) lib/db/migrations/0273_transactions_not_from_checking.sql and the drizzle schema describe the same column:
// run the SQL twice on a scratch `transactions` table, then compare the column with `public`.
const here = path.dirname(fileURLToPath(import.meta.url));
const SQL_FILE = path.resolve(here, "../../../../lib/db/migrations/0273_transactions_not_from_checking.sql");
const SCRATCH = `on_its_way_sql_check_${process.pid}`;

afterAll(async () => {
  await pool.query(`drop schema if exists ${SCRATCH} cascade`);
});

const columnOf = (client: { query: typeof pool.query }, schema: string) =>
  client.query(
    `select column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_schema = $1 and table_name = 'transactions' and column_name = 'not_from_checking'`,
    [schema],
  );

describe("on-its-way migration", () => {
  it("is idempotent, additive and matches the drizzle column; existing rows read false", async () => {
    const client = await pool.connect();
    try {
      await client.query(`drop schema if exists ${SCRATCH} cascade`);
      await client.query(`create schema ${SCRATCH}`);
      await client.query(`set search_path to ${SCRATCH}`);
      await client.query(`create table transactions (id uuid primary key default gen_random_uuid())`);
      await client.query(`insert into transactions default values`);
      const sqlText = readFileSync(SQL_FILE, "utf8");
      await client.query(sqlText);
      await client.query(sqlText);
      const scratch = (await columnOf(client, SCRATCH)).rows;
      const real = (await columnOf(pool, "public")).rows;
      expect(scratch).toHaveLength(1);
      expect(scratch).toEqual(real);
      expect(scratch[0]).toMatchObject({ data_type: "boolean", is_nullable: "NO", column_default: "false" });
      expect((await client.query(`select not_from_checking from transactions`)).rows).toEqual([{ not_from_checking: false }]);
    } finally {
      await client.query("set search_path to public");
      client.release();
    }
  });
});
