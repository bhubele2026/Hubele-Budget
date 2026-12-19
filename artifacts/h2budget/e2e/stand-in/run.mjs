// ONE-COMMAND LOCAL / CI E2E RUN, against the test sign-in stand-in (no sign-in keys, no network sign-in).
//
//   DATABASE_URL=postgresql://<you>@localhost:5432/<a local database named *_test> pnpm --filter @workspace/h2budget run e2e
//   ... run e2e:passing        only the specs listed in e2e/passing-specs.json (what CI runs)
//   ... run e2e -- <playwright args>   e.g. a spec path or --grep
//
// It (1) refuses a database that is not local with a name ending in `_test`, (2) pushes the schema, (3) builds the e2e API bundle and the e2e web
// bundle (stand-ins aliased in; see build-api.mjs, vite.e2e.config.ts), (4) starts the API, which also serves the web
// build, on E2E_PORT (default 8214) and waits for it, (5) runs Playwright, (6) stops the one process it started.
// Production builds never include the stand-in; see src/e2eStandInKeptOut.test.ts.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "../..");
const repoRoot = path.resolve(appDir, "../..");
const port = Number(process.env.E2E_PORT || 8214);
const baseUrl = `http://localhost:${port}`;

const args = process.argv.slice(2);
const onlyPassing = args.includes("--passing");
const pwArgs = args.filter((a) => a !== "--passing" && a !== "--");

const db = process.env.DATABASE_URL;
function databaseIsLocal(url) {
  try {
    const u = new URL(url);
    // The stand-in signs in whoever asks: a local host AND a database named *_test (same rule as e2e/helpers/localOnly.ts).
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname)) return false;
    return /_test$/.test(decodeURIComponent(u.pathname.replace(/^\//, "")));
  } catch {
    return false;
  }
}
if (!db || !databaseIsLocal(db)) {
  console.error("Refusing to run: set DATABASE_URL to a database on this machine whose name ends in _test (it is written to and its test users are created).");
  process.exit(2);
}
if (process.env.NODE_ENV === "production") {
  console.error("Refusing to run with NODE_ENV=production.");
  process.exit(2);
}

const env = {
  ...process.env,
  E2E_AUTH_STAND_IN: "1",
  NODE_ENV: "development",
  APP_BUILD_ID: "dev",
  BASE_PATH: "/",
  VITE_CLERK_PUBLISHABLE_KEY: "pk_test_e2e",
  PLAYWRIGHT_BASE_URL: baseUrl,
  ...(onlyPassing ? { E2E_ONLY_PASSING: "1" } : {}),
};

function step(name, cmd, cmdArgs, opts = {}) {
  console.log(`\n[e2e] ${name}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: "inherit", env, cwd: repoRoot, ...opts });
  if (r.status !== 0) {
    console.error(`[e2e] step failed: ${name}`);
    process.exit(r.status ?? 1);
  }
}

step("push schema", "pnpm", ["--filter", "@workspace/db", "run", "push"]);
step("build e2e API (stand-in)", "node", [path.join(here, "build-api.mjs")]);
step("build e2e web (stand-in)", "pnpm", ["--filter", "@workspace/h2budget", "exec", "vite", "build", "--config", "e2e/stand-in/vite.e2e.config.ts"]);

const webDist = path.join(appDir, "tmp/e2e/web/public");
console.log(`\n[e2e] starting API + web on ${baseUrl}`);
const server = spawn("node", ["--enable-source-maps", path.join(repoRoot, "artifacts/api-server/tmp/e2e/index.mjs")], {
  stdio: ["ignore", "inherit", "inherit"],
  cwd: repoRoot,
  env: {
    ...env,
    PORT: String(port),
    WEB_DIST_DIR: webDist,
    JOBS_MODE: "off",
    LEDGER_REWARM: "off",
    RATE_LIMIT_MAX: "100000",
  },
});
let stopped = false;
function stop() {
  if (stopped) return;
  stopped = true;
  if (server.exitCode === null) server.kill("SIGTERM");
}
process.on("SIGINT", () => { stop(); process.exit(130); });
process.on("SIGTERM", () => { stop(); process.exit(143); });

let up = false;
for (let i = 0; i < 120 && !up; i++) {
  if (server.exitCode !== null) break;
  try {
    const r = await fetch(`${baseUrl}/api/healthz`);
    up = r.ok;
  } catch {
    // not up yet
  }
  if (!up) await new Promise((r) => setTimeout(r, 500));
}
if (!up) {
  console.error("[e2e] the server did not come up");
  stop();
  process.exit(1);
}

console.log("\n[e2e] running Playwright");
const pw = spawnSync("pnpm", ["--filter", "@workspace/h2budget", "exec", "playwright", "test", ...pwArgs], {
  stdio: "inherit",
  env,
  cwd: repoRoot,
});
stop();
process.exit(pw.status ?? 1);
