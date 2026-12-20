/**
 * PERF HARNESS (client half) — time to REAL content (not a skeleton) per main page, in a headless Chromium against
 * the local perf server (scripts/perf/run.mts builds and serves it; this file only measures). Never a visible window.
 *
 *   node scripts/perf/client-open.mjs   [BASE_PORT=3291] [PROXY_PORT=3292] [LAT=0] [PERF_DIR=…] [ONLY=/home,/budget]
 *                                       [RUNS=3] [JSON=out.json]
 *
 * Needs seed.mts (households.json), the web build in PERF_DIR/web-dist and the server bundle in PERF_DIR/server-dist
 * (run.mts builds both; or the two commands in scripts/perf/README.md). This script starts the server on BASE_PORT and a
 * small proxy on PROXY_PORT that holds every /api response back by LAT ms (the artificially slow API); the browser talks
 * to the proxy. Per page it reports, in ms from the start of the open / the click:
 *   cold   — a fresh browser profile, nothing stored (a first-ever open; the auth hint is set as for any signed-in browser)
 *   return — the SAME profile after a full visit: the HTTP cache is warm, the app's own stored copy is whatever the app
 *            keeps on disk, the in-memory query cache is gone (a new tab)
 *   nav    — in-app click from Overview, after Overview settled and the idle warm-up had NAVWAIT ms
 *   nav0   — the same click made at once (no waiting for the warm-up)
 * "Real content" = no skeleton in <main> (a fading ghost does not count) AND at least one money figure / enough text.
 * Also prints the /api request timeline of each return open: which requests START late.
 */
import { spawn } from "node:child_process";
import http from "node:http";
import http2 from "node:http2";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, openSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const APP = join(ROOT, "artifacts/h2budget");
const PERF = process.env.PERF_DIR ?? "/private/tmp/claude-501/perf";
const BASE_PORT = Number(process.env.BASE_PORT ?? 3291);
const PROXY_PORT = Number(process.env.PROXY_PORT ?? 3292);
const LAT = Number(process.env.LAT ?? 0);
const RUNS = Number(process.env.RUNS ?? 3);
const NAVWAIT = Number(process.env.NAVWAIT ?? 6000);
const PAGES = (process.env.ONLY ?? "/home,/banking,/amex,/budget,/debt,/forecast,/watch").split(",");
const seeded = JSON.parse(readFileSync(join(PERF, "households.json"), "utf8"));
const hh = seeded.households.find((h) => h.scale === Number(process.env.SCALE ?? 3)) ?? seeded.households[0];
const require = createRequire(join(APP, "package.json"));
const { chromium } = require("@playwright/test");

// ── the server and the delaying proxy ─────────────────────────────────────────────────────────────────────────────
const log = openSync(join(PERF, "client-open-server.log"), "w");
const server = spawn("node", ["--enable-source-maps", join(PERF, "server-dist/index.mjs")], {
  cwd: ROOT,
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: seeded.databaseUrl, PORT: String(BASE_PORT),
    MIGRATE_ON_BOOT: "false", JOBS_MODE: "off", OWNER_EMAIL: "perf-owner@example.com", PERF_USER_ID: hh.ownerUserId,
    WEB_DIST_DIR: join(PERF, "web-dist"), LOG_LEVEL: "info", APP_BUILD_ID: "dev", RATE_LIMIT_MAX: "1000000", PERF_CLERK_API_MS: "0",
  },
  stdio: ["ignore", log, log],
});
const stopAll = () => { try { server.kill("SIGTERM"); } catch { /* gone */ } try { proxy.close(); } catch { /* closed */ } };
process.on("exit", stopAll);
process.on("SIGINT", () => { stopAll(); process.exit(130); });
for (let i = 0; ; i++) {
  try { if ((await fetch(`http://127.0.0.1:${BASE_PORT}/api/healthz`)).ok) break; } catch { /* not yet */ }
  if (i > 120 || server.exitCode !== null) throw new Error("server did not come up: " + join(PERF, "client-open-server.log"));
  await new Promise((r) => setTimeout(r, 250));
}
let lat = LAT;
// ⚠️ HTTP/2, like production (Render's edge speaks h2): over plain HTTP/1.1 the browser opens 6 connections per host and
// queues the rest, which turns a page's 14 parallel reads into three sequential waves and makes every cold number a
// measurement of the connection limit, not of the app. A throwaway self-signed certificate; the context ignores it.
const KEY = join(PERF, "client-open-key.pem");
const CERT = join(PERF, "client-open-cert.pem");
if (!existsSync(CERT)) {
  const r = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", KEY, "-out", CERT, "-days", "30", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("openssl: " + r.stderr);
}
const proxy = http2.createSecureServer({ key: readFileSync(KEY), cert: readFileSync(CERT), allowHTTP1: true }, (req, res) => {
  const go = () => {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!k.startsWith(":") && k !== "host" && k !== "connection") headers[k] = v;
    headers.host = `127.0.0.1:${BASE_PORT}`;
    const up = http.request({ host: "127.0.0.1", port: BASE_PORT, method: req.method, path: req.url, headers }, (r) => {
      const out = {};
      for (const [k, v] of Object.entries(r.headers)) if (!["connection", "keep-alive", "transfer-encoding", "upgrade"].includes(k)) out[k] = v;
      res.writeHead(r.statusCode, out);
      r.pipe(res);
    });
    up.on("error", () => { res.statusCode = 502; res.end(); });
    req.pipe(up);
  };
  if (lat > 0 && req.url.startsWith("/api/") && !req.url.startsWith("/api/version")) setTimeout(go, lat);
  else go();
});
await new Promise((r) => proxy.listen(PROXY_PORT, "127.0.0.1", r));
const ORIGIN = `https://127.0.0.1:${PROXY_PORT}`;

// ── in the page ───────────────────────────────────────────────────────────────────────────────────────────────────
const INIT = (uid) => `
  window.__name = (f) => f;
  try { if (!localStorage.getItem("h2:auth-hint")) localStorage.setItem("h2:auth-hint", "1"); localStorage.setItem("guard:user-id", ${JSON.stringify(uid)}); } catch {}
  window.__real = null; window.__skel = 0;
  window.__isReal = () => {
    const m = document.querySelector("main"); if (!m) return false;
    const sk = [...m.querySelectorAll(".skeleton, .skeleton-hero, [data-testid=page-skeleton], [data-testid=route-loading], .animate-pulse")]
      .filter((e) => !e.closest("[data-exit-ghost]"));
    if (sk.length) return false;
    const t = m.innerText || "";
    return /\\$\\s?[\\d,]*[1-9]/.test(t) || (location.pathname === "/watch" && t.length > 400);
  };
  window.__watch = (t0, before, path) => new Promise((res) => {
    const tick = () => {
      const m = document.querySelector("main");
      if (location.pathname === path && m && m.firstElementChild !== before && window.__isReal()) res(performance.now() - t0);
      else requestAnimationFrame(tick);
    };
    tick();
  });
  window.__skelLog = [];
  (function loop() {
    if (window.__real === null) {
      try {
        if (window.__isReal()) window.__real = performance.now();
        else if (${process.env.DEBUGSK ? "true" : "false"}) {
          const m = document.querySelector("main");
          const sk = m ? [...m.querySelectorAll(".skeleton, .skeleton-hero, [data-testid=page-skeleton], [data-testid=route-loading], .animate-pulse")].filter((e) => !e.closest("[data-exit-ghost]")) : [];
          window.__skelLog.push([Math.round(performance.now()), !!m, sk.length, sk.map((e) => String(e.className).slice(0, 40) + "|" + (e.closest("[data-testid]")?.getAttribute("data-testid") || "")).join(" ; "), ((m && m.innerText) || "").length]);
        }
      } catch {}
      requestAnimationFrame(loop);
    }
  })();
`;
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

async function newCtx(browser) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, colorScheme: "light", timezoneId: "America/Chicago", viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-perf-user": hh.ownerUserId } });
  await ctx.addInitScript(INIT(hh.ownerUserId));
  return ctx;
}
async function openReal(ctx, path, { timeline = false } = {}) {
  const page = await ctx.newPage();
  const reqs = [];
  const t0 = Date.now();
  const byReq = new Map();
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) { const o = { p: u.pathname + (u.search ? "?…" : ""), at: Date.now() - t0, end: null }; byReq.set(r, o); reqs.push(o); } });
  page.on("requestfinished", (r) => { const o = byReq.get(r); if (o) o.end = Date.now() - t0; });
  await page.goto(ORIGIN + path, { waitUntil: "commit" });
  const ms = await page.waitForFunction(() => window.__real, null, { timeout: 30000, polling: 20 }).then((h) => h.jsonValue()).catch(() => NaN);
  if (timeline) await page.waitForTimeout(Math.max(1500, lat * 2 + 1500));
  if (process.env.DEBUGSK) console.log(`SKELLOG ${path} real=${Math.round(ms)}`, JSON.stringify(await page.evaluate(() => window.__skelLog.filter((_, i, a) => i % 4 === 0 || i === a.length - 1).slice(0, 40))));
  return { page, ms, reqs };
}

const results = {};
const browser = await chromium.launch({ headless: true });
try {
  for (const path of PAGES) {
    const r = { cold: [], ret: [], nav: [], nav0: [] };
    let timeline = null;
    let coldTimeline = null;
    for (let i = 0; i < RUNS; i++) {
      // cold: nothing stored anywhere
      let ctx = await newCtx(browser);
      const c = await openReal(ctx, path, { timeline: i === 0 });
      r.cold.push(c.ms);
      if (i === 0) coldTimeline = c.reqs;
      if (process.env.DUMPKEYS && i === 0) {
        await c.page.waitForTimeout(4000);
        const keys = await c.page.evaluate(() => window.__qc.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey)));
        console.log(`KEYS ${path}:\n  ` + keys.sort().join("\n  "));
      }
      // let it finish and warm, then a NEW tab in the same profile = a return visit
      await c.page.waitForTimeout(Math.max(3000, lat * 2 + 3000));
      await c.page.close();
      const rv = await openReal(ctx, path, { timeline: i === 0 });
      r.ret.push(rv.ms);
      if (i === 0) timeline = rv.reqs;
      await rv.page.close();
      await ctx.close();
      // nav: from Overview inside the same kind of profile (warmed once so the stored copy exists)
      ctx = await newCtx(browser);
      const w = await openReal(ctx, path);
      await w.page.waitForTimeout(Math.max(3000, lat * 2 + 3000));
      await w.page.close();
      for (const [key, wait] of [["nav0", 0], ["nav", NAVWAIT]]) {
        const h = await openReal(ctx, "/home");
        if (wait) await h.page.waitForTimeout(wait + lat * 2);
        if (path === "/home") { r[key].push(NaN); await h.page.close(); continue; }
        const ms = await h.page.evaluate(async (p) => {
          const a = [...document.querySelectorAll("a[href]")].find((x) => new URL(x.href).pathname === p);
          if (!a) return -1;
          const before = document.querySelector("main")?.firstElementChild;
          const t0 = performance.now();
          a.click();
          return await window.__watch(t0, before, p);
        }, path);
        r[key].push(ms);
        await h.page.close();
      }
      await ctx.close();
    }
    results[path] = { cold: med(r.cold), ret: med(r.ret), nav: med(r.nav), nav0: med(r.nav0), raw: r, timeline, coldTimeline };
    const x = results[path];
    console.log(`${path.padEnd(10)} cold ${Math.round(x.cold)}  return ${Math.round(x.ret)}  nav ${Math.round(x.nav)}  nav0 ${Math.round(x.nav0)}   (LAT ${lat} ms, ${RUNS} runs, median)`);
  }
} finally {
  await browser.close();
  stopAll();
}
for (const [label, pick] of [["COLD", (x) => x.coldTimeline], ["RETURN", (x) => x.timeline]]) {
  console.log(`\n/api start times (ms from open) on the first ${label} open, per page (real content at the figure above):`);
  for (const [p, x] of Object.entries(results)) {
    const first = new Map();
    for (const q of pick(x) ?? []) if (!first.has(q.p)) first.set(q.p, `${q.at}-${q.end ?? "?"}`);
    console.log(`${p}: ` + [...first].map(([k, v]) => `${k.replace("/api", "")}@${v}`).join("  "));
  }
}
if (process.env.JSON) writeFileSync(process.env.JSON, JSON.stringify(results, null, 1));
