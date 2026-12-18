// Vitest globalSetup: bring the TEST database up to the SQL migrations.
//
// `pretest` builds the schema with `drizzle-kit push`, which knows tables and
// columns but not what only the SQL files create (the data-revision triggers,
// backfills). Production runs `lib/db/migrations/*.sql`; without this the
// suite ran against a database production never has, and the ledger-cache
// tests failed wherever only the push had run (CI).
//
// Same idempotent runner production uses. Applies only to a database that
// looks like a test database (the same test as the guard in
// `lib/db/src/index.ts`), or when ALLOW_TEST_DB=1 says the target is meant.
import { runMigrations } from "@workspace/db/migrate";
import { findMigrationsDir } from "../../lib/migrationsDir";

const TEST_DB = /localhost|127\.0\.0\.1|::1|_test\b|[-_]test(\?|$)|h2budget_test/i;

export default async function setup(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return;
  if (!TEST_DB.test(databaseUrl) && process.env.ALLOW_TEST_DB !== "1") return;
  await runMigrations({
    databaseUrl,
    dir: findMigrationsDir(import.meta.url),
    log: () => {},
  });
}
