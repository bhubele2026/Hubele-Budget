import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { assertLocalTestTarget, baseUrlIsLocal, databaseIsLocal } from "../e2e/helpers/localOnly";

/**
 * (Owner, 2026-12-18) The e2e tooling creates and deletes sign-in users and writes household rows, so it refuses to run
 * unless the database AND the base URL are local. A test key proves nothing (the live app's sign-in service is a
 * development instance), so these are the only two things the guard reads.
 */
describe("e2e tooling guard", () => {
  it("accepts a local database or a _test database", () => {
    expect(databaseIsLocal("postgresql://me@localhost:5432/h2budget_local_x")).toBe(true);
    expect(databaseIsLocal("postgresql://me@127.0.0.1:5432/anything")).toBe(true);
    expect(databaseIsLocal("postgresql://postgres:pw@localhost:5432/h2budget_test")).toBe(true);
    expect(databaseIsLocal("postgresql://u:p@db.example.net:5432/h2budget_test")).toBe(true);
  });

  it("refuses a remote, unnamed-test or missing database", () => {
    expect(databaseIsLocal("postgresql://u:p@db.example.net:5432/h2budget")).toBe(false);
    expect(databaseIsLocal("postgresql://u:p@db.example.net:5432/h2budget_test_copy")).toBe(false);
    expect(databaseIsLocal("not a url")).toBe(false);
    expect(databaseIsLocal("")).toBe(false);
    expect(databaseIsLocal(undefined)).toBe(false);
  });

  it("accepts only a localhost base URL", () => {
    expect(baseUrlIsLocal("http://localhost:5173")).toBe(true);
    expect(baseUrlIsLocal("http://127.0.0.1:5314/")).toBe(true);
    expect(baseUrlIsLocal("https://h2budget.example.net")).toBe(false);
    expect(baseUrlIsLocal("https://localhost.example.net")).toBe(false);
    expect(baseUrlIsLocal(undefined)).toBe(false);
  });

  it("throws unless BOTH are local, and the default base URL (localhost:5173) counts as local", () => {
    const db = "postgresql://me@localhost:5432/h2budget_local_x";
    expect(() => assertLocalTestTarget({ DATABASE_URL: db })).not.toThrow();
    expect(() => assertLocalTestTarget({ DATABASE_URL: db, PLAYWRIGHT_BASE_URL: "http://127.0.0.1:5314" })).not.toThrow();
    expect(() => assertLocalTestTarget({ DATABASE_URL: db, PLAYWRIGHT_BASE_URL: "https://h2budget.example.net" })).toThrow(/base URL/);
    expect(() => assertLocalTestTarget({ DATABASE_URL: "postgresql://u@db.example.net/h2budget" })).toThrow(/DATABASE_URL/);
    expect(() => assertLocalTestTarget({})).toThrow(/DATABASE_URL/);
  });

  it("scripts/capture-classic.mjs refuses before doing anything when the database or the app is not local", () => {
    const script = join(import.meta.dirname, "../../../scripts/capture-classic.mjs");
    const run = (env: Record<string, string>) => {
      try {
        execFileSync(process.execPath, [script], { env: { PATH: process.env.PATH ?? "", ...env }, stdio: "pipe" });
        return { code: 0, out: "" };
      } catch (e) {
        const err = e as { status?: number; stderr?: Buffer };
        return { code: err.status ?? -1, out: String(err.stderr ?? "") };
      }
    };
    const remoteDb = run({ DATABASE_URL: "postgresql://u@db.example.net/h2budget", CAPTURE_BASE_URL: "http://localhost:3098" });
    expect(remoteDb.code).toBe(1);
    expect(remoteDb.out).toContain("Refusing to run capture-classic");
    expect(remoteDb.out).toContain("DATABASE_URL");
    const remoteApp = run({ DATABASE_URL: "postgresql://me@localhost/h2budget_local_x", CAPTURE_BASE_URL: "https://h2budget.example.net" });
    expect(remoteApp.code).toBe(1);
    expect(remoteApp.out).toContain("CAPTURE_BASE_URL");
    const unset = run({});
    expect(unset.code).toBe(1);
    expect(unset.out).toContain("Refusing to run capture-classic");
  });

  it("every helper that creates or deletes sign-in users calls the guard first", async () => {
    const { readFileSync } = await import("node:fs");
    const e2e = join(import.meta.dirname, "../e2e");
    const clerk = readFileSync(join(e2e, "helpers/clerk.ts"), "utf8");
    expect(clerk.split("\n")[0]).toBe('import "./requireLocal";');
    const setup = readFileSync(join(e2e, "global-setup.ts"), "utf8");
    const body = setup.slice(setup.indexOf("export default async function globalSetup"));
    expect(body.indexOf("assertLocalTestTarget()")).toBeGreaterThan(-1);
    expect(body.indexOf("assertLocalTestTarget()")).toBeLessThan(body.indexOf("purgeStaleTestUsers()"));
  });
});
