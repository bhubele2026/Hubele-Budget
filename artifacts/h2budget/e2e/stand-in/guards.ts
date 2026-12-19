/** Pure checks the API stand-in uses (kept free of side effects so a test can import them). */
import { databaseIsLocalTest } from "../helpers/localOnly";
import { STAND_IN_MARKER } from "./identity";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** True only for a loopback peer address. A missing address is NOT loopback. */
export function isLoopbackAddress(addr: string | undefined | null): boolean {
  return !!addr && LOOPBACK.has(addr);
}

/** What is wrong with this environment for starting the stand-in (empty = fine). */
export function standInStartProblems(env: { E2E_AUTH_STAND_IN?: string; NODE_ENV?: string; DATABASE_URL?: string }): string[] {
  const problems: string[] = [];
  if (env.E2E_AUTH_STAND_IN !== "1") problems.push("E2E_AUTH_STAND_IN=1 is not set");
  if (env.NODE_ENV === "production") problems.push("NODE_ENV is production");
  if (!databaseIsLocalTest(env.DATABASE_URL)) problems.push("DATABASE_URL is not a local database whose name ends in _test");
  return problems;
}

export function refuseUnlessSafe(env: Parameters<typeof standInStartProblems>[0] = process.env): void {
  const problems = standInStartProblems(env);
  if (problems.length > 0) {
    throw new Error(`${STAND_IN_MARKER}: refusing to start the test sign-in stand-in: ${problems.join("; ")}.`);
  }
}
