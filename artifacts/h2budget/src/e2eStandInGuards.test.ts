import { describe, expect, it } from "vitest";
import { databaseIsLocalTest } from "../e2e/helpers/localOnly";
import { isLoopbackAddress, standInStartProblems } from "../e2e/stand-in/guards";

describe("e2e sign-in stand-in guards", () => {
  it("refuses any non-loopback peer address, accepts loopback", () => {
    for (const ok of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) expect(isLoopbackAddress(ok)).toBe(true);
    for (const bad of ["192.168.1.20", "10.0.0.5", "::ffff:10.0.0.5", "8.8.8.8", "", undefined, null]) expect(isLoopbackAddress(bad)).toBe(false);
  });

  it("the stand-in's request check answers 403 for a non-loopback address and passes loopback", async () => {
    const prev = { ...process.env };
    process.env.E2E_AUTH_STAND_IN = "1";
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://me@localhost:5432/h2budget_e2e_test";
    try {
      const { clerkMiddleware } = await import("../e2e/stand-in/clerk-express");
      const run = (remoteAddress: string | undefined) => {
        let status = 0;
        let nexted = false;
        const res = { status: (n: number) => ((status = n), { json: () => {} }) };
        clerkMiddleware()({ socket: { remoteAddress } }, res, () => (nexted = true));
        return { status, nexted };
      };
      expect(run("203.0.113.9")).toEqual({ status: 403, nexted: false });
      expect(run(undefined)).toEqual({ status: 403, nexted: false });
      expect(run("::ffff:127.0.0.1")).toEqual({ status: 0, nexted: true });
    } finally {
      process.env = prev;
    }
  });

  it("starts only on a local host AND a database named *_test", () => {
    const ok = { E2E_AUTH_STAND_IN: "1", NODE_ENV: "development", DATABASE_URL: "postgresql://me@localhost:5432/h2budget_e2e_test" };
    expect(standInStartProblems(ok)).toEqual([]);
    // a local database not named _test
    expect(standInStartProblems({ ...ok, DATABASE_URL: "postgresql://me@localhost:5432/h2budget_local_x" })).not.toEqual([]);
    // a remote host named _test
    expect(standInStartProblems({ ...ok, DATABASE_URL: "postgresql://u:p@db.example.net:5432/h2budget_test" })).not.toEqual([]);
    expect(databaseIsLocalTest("postgresql://u:p@db.example.net:5432/h2budget_test")).toBe(false);
    expect(databaseIsLocalTest("postgresql://me@127.0.0.1:5432/h2budget_test")).toBe(true);
    // flag missing, production
    expect(standInStartProblems({ ...ok, E2E_AUTH_STAND_IN: undefined })).not.toEqual([]);
    expect(standInStartProblems({ ...ok, NODE_ENV: "production" })).not.toEqual([]);
  });
});
