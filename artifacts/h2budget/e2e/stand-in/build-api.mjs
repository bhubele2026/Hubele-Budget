// E2E-ONLY BUILD of the real API server (artifacts/api-server) with `@clerk/express` swapped for the test stand-in.
// This file is the ONLY place that aliases the sign-in package; artifacts/api-server/build.mjs (the production build)
// does not know it exists. Output goes to artifacts/api-server/tmp/e2e (git-ignored; it must sit inside api-server so the bundle finds its node_modules), never to api-server/dist.
//
//   node e2e/stand-in/build-api.mjs
//
// The bundle options (externals, pino plugin, banner) are read from / mirror api-server/build.mjs, so the two cannot drift.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "../..");
const apiDir = path.resolve(appDir, "../api-server");
const outDir = process.env.E2E_API_OUT || path.join(apiDir, "tmp/e2e");

const req = createRequire(path.join(apiDir, "package.json"));
const { build } = req("esbuild");
const pino = req("esbuild-plugin-pino");
globalThis.require = req;

const src = readFileSync(path.join(apiDir, "build.mjs"), "utf8");
const start = src.indexOf("external: [") + "external: [".length;
const external = JSON.parse("[" + src.slice(start, src.indexOf("],", start)).replace(/,\s*$/, "") + "]");

await rm(outDir, { recursive: true, force: true });
await build({
  entryPoints: [path.join(apiDir, "src/index.ts"), path.join(apiDir, "src/migrate.ts")],
  platform: "node",
  bundle: true,
  format: "esm",
  outdir: outDir,
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
  external,
  sourcemap: "linked",
  define: { __APP_VERSION__: JSON.stringify("dev") },
  alias: { "@clerk/express": path.join(here, "clerk-express.ts") },
  plugins: [(pino.default ?? pino)({ transports: ["pino-pretty"] })],
  banner: {
    js: `import { createRequire as __bannerCrReq } from 'node:module';
import __bannerPath from 'node:path';
import __bannerUrl from 'node:url';
globalThis.require = __bannerCrReq(import.meta.url);
globalThis.__filename = __bannerUrl.fileURLToPath(import.meta.url);
globalThis.__dirname = __bannerPath.dirname(globalThis.__filename);
`,
  },
});
console.log("built e2e API stand-in bundle:", outDir);
