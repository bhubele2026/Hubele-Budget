import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { STAND_IN_COOKIE, STAND_IN_HEADER, STAND_IN_MARKER, emailForId, idForEmail } from "../e2e/stand-in/identity";

/**
 * (Owner, 2026-12-18) The e2e sign-in stand-in (artifacts/h2budget/e2e/stand-in) is test-only. It must never be in a
 * production bundle. Three layers:
 *   1. the production build files and every app source file never mention it;
 *   2. when the production bundles exist (after `pnpm run build`), neither contains its marker strings;
 *   3. the e2e-only builds are the only things that alias the real sign-in packages to it.
 * CI runs this file after the production build with REQUIRE_PROD_BUNDLES=1, which turns "no bundle yet" into a failure.
 */
const appDir = resolve(__dirname, "..");
const repoRoot = resolve(appDir, "../..");
const MARKERS = [STAND_IN_MARKER, STAND_IN_COOKIE, STAND_IN_HEADER];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("e2e sign-in stand-in stays out of production", () => {
  it("the markers are real strings (so the checks below can fail)", () => {
    expect(STAND_IN_MARKER).toBe("H2_E2E_AUTH_STAND_IN");
    expect(STAND_IN_COOKIE).toBe("h2_e2e_user");
    expect(STAND_IN_HEADER).toBe("x-h2-e2e-user");
  });

  it("the production build entry points never reference the stand-in", () => {
    const files = [
      "artifacts/api-server/build.mjs",
      "artifacts/h2budget/vite.config.ts",
      "package.json",
      "artifacts/api-server/package.json",
      "render.yaml",
    ];
    for (const f of files) {
      const p = join(repoRoot, f);
      if (!existsSync(p)) continue;
      const text = readFileSync(p, "utf8");
      expect(text, f).not.toMatch(/stand-in|E2E_AUTH_STAND_IN|e2e\//i);
    }
    // The web package's own `build` script (what Render and `pnpm run build` run) is the plain Vite build.
    const web = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(web.scripts.build).not.toMatch(/stand-in|e2e/i);
    expect(web.scripts.prebuild ?? "").not.toMatch(/stand-in|e2e/i);
  });

  it("no app source file, API source file or shared library imports or names the stand-in", () => {
    const roots = [
      join(appDir, "src"),
      join(repoRoot, "artifacts/api-server/src"),
      join(repoRoot, "lib"),
    ];
    for (const root of roots) {
      for (const f of walk(root)) {
        if (!/\.(ts|tsx|mjs|js)$/.test(f)) continue;
        if (/e2eStandIn(KeptOut|Guards)\.test\.ts$/.test(f)) continue;
        if (f.includes("/dist/")) continue;
        const text = readFileSync(f, "utf8");
        for (const m of MARKERS) expect(text.includes(m), `${f} mentions ${m}`).toBe(false);
        expect(/e2e\/stand-in/.test(text), `${f} imports e2e/stand-in`).toBe(false);
      }
    }
  });

  it("only the e2e build files alias the sign-in packages to the stand-in", () => {
    expect(readFileSync(join(appDir, "e2e/stand-in/build-api.mjs"), "utf8")).toContain('"@clerk/express": path.join(here, "clerk-express.ts")');
    expect(readFileSync(join(appDir, "e2e/stand-in/vite.e2e.config.ts"), "utf8")).toContain("clerk-react.tsx");
  });

  for (const [label, dir, required] of [
    ["web", join(appDir, "dist/public"), "artifacts/h2budget/dist/public"],
    ["API", join(repoRoot, "artifacts/api-server/dist"), "artifacts/api-server/dist"],
  ] as const) {
    it(`the production ${label} bundle contains none of the stand-in's marker strings`, () => {
      if (!existsSync(dir)) {
        if (process.env.REQUIRE_PROD_BUNDLES === "1") throw new Error(`${required} is missing: run the production build first`);
        return; // not built here; CI runs this after the build with REQUIRE_PROD_BUNDLES=1
      }
      const files = walk(dir).filter((f) => /\.(m?js|css|html|map)$/.test(f));
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) {
        const text = readFileSync(f, "utf8");
        for (const m of MARKERS) expect(text.includes(m), `${f} contains ${m}`).toBe(false);
      }
    });
  }

  it("the identity helpers round-trip an email through a user id", () => {
    const id = idForEmail("Someone+tag@Example.test");
    expect(id.startsWith("user_e2e_")).toBe(true);
    expect(emailForId(id)).toBe("someone+tag@example.test");
    expect(emailForId("user_real_123")).toBeNull();
  });
});
