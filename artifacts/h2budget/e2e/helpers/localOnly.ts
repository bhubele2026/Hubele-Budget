/**
 * (Owner, 2026-12-18) THE E2E TOOLING NEVER TOUCHES A REAL HOUSEHOLD.
 *
 * These helpers create sign-in users and household rows, and `global-setup.ts` deletes sign-in users by pattern. The
 * sign-in service behind the live app is itself a development instance, so a test key proves nothing: the guard is on
 * the two things that decide where a test lands, the DATABASE and the BASE URL. It throws, before anything is created
 * or deleted, unless
 *   - `DATABASE_URL` is set and points at this machine (`localhost`, `127.0.0.1`, `::1`) or at a database whose name
 *     ends in `_test`, AND
 *   - the Playwright base URL (`PLAYWRIGHT_BASE_URL`, default `http://localhost:5173`) is `localhost`, `127.0.0.1` or `::1`.
 *
 * `scripts/capture-classic.mjs` carries the same rule (`CAPTURE_BASE_URL`); keep the two in step.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function databaseIsLocal(databaseUrl: string | undefined): boolean {
  if (!databaseUrl) return false;
  try {
    const u = new URL(databaseUrl);
    if (LOCAL_HOSTS.has(u.hostname)) return true;
    const name = decodeURIComponent(u.pathname.replace(/^\//, ""));
    return /_test$/.test(name);
  } catch {
    return false;
  }
}

/**
 * The stricter rule the sign-in STAND-IN uses (it signs in whoever asks): the database host is this machine AND the
 * database name ends in `_test`. A local database with another name, or a `_test` name on a remote host, is refused.
 * `databaseIsLocal` above (either one) stays as it was for the other e2e tooling.
 */
export function databaseIsLocalTest(databaseUrl: string | undefined): boolean {
  if (!databaseUrl) return false;
  try {
    const u = new URL(databaseUrl);
    if (!LOCAL_HOSTS.has(u.hostname)) return false;
    return /_test$/.test(decodeURIComponent(u.pathname.replace(/^\//, "")));
  } catch {
    return false;
  }
}

export function baseUrlIsLocal(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try {
    return LOCAL_HOSTS.has(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/** Throws unless both the database and the base URL are local. Reads nothing but the two values it is given. */
export function assertLocalTestTarget(
  env: { DATABASE_URL?: string; PLAYWRIGHT_BASE_URL?: string } = process.env,
): void {
  const baseUrl = env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173";
  const problems: string[] = [];
  if (!databaseIsLocal(env.DATABASE_URL)) problems.push("DATABASE_URL is not set to a local or _test database");
  if (!baseUrlIsLocal(baseUrl)) problems.push("the Playwright base URL is not localhost");
  if (problems.length > 0) {
    throw new Error(
      `Refusing to run the e2e tooling: ${problems.join(" and ")}. It creates and deletes sign-in users and household rows, so it only runs against a local database and a localhost app.`,
    );
  }
}
