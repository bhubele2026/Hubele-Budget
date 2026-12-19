import { readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// Point the suite at a running dev/preview server. The app deploys on Render
// now, so there is no Replit dev domain to infer — start the web package with
// an explicit PORT (vite.config.ts requires one when serving) and pass the
// matching PLAYWRIGHT_BASE_URL, or rely on Vite's own default port below.
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173";

// CI (and `pnpm run e2e:passing`) runs only the specs listed in e2e/passing-specs.json; the rest of the folder
// is stale against the rebuilt screens and runs only on request (see docs/e2e-local.md).
const passing: string[] | undefined =
  process.env.E2E_ONLY_PASSING === "1"
    ? (JSON.parse(readFileSync(new URL("./e2e/passing-specs.json", import.meta.url), "utf8")) as { specs: string[] }).specs
    : undefined;

export default defineConfig({
  testDir: "./e2e",
  ...(passing ? { testMatch: passing } : {}),
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL,
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
