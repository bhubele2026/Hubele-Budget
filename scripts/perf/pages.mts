/**
 * PERF HARNESS — per page: time to REAL content on a cold open, a return visit (same browser profile, new load) and an
 * in-app navigation, plus the API calls each made, in a headless Chromium against the real server on the seeded perf
 * database (`seed.mts`, invented data only). Never a visible window; never the live site.
 *
 *   pnpm --filter @workspace/scripts exec tsx ./perf/pages.mts
 *     [PERF_DIR=…] [PORT=3295] [SCALE=8] [ITER=5] [PAGES=/home,/budget] [LABEL=before] [LIST=1]
 *
 * "Real content" = the page's main region holds text AND no skeleton (`.skeleton`, `[aria-busy=true]`, `[data-testid*=skeleton]`,
 * `.animate-pulse`) has been on screen in the last 150 ms. `skeletonMs` is how long skeletons were visible in total.
 * Needs `build-server.mjs` and `vite.perf.config.mjs` builds in PERF_DIR (see README).
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PERF, ROOT, startRig, type Rig } from "./rig.mts";

const PORT = Number(process.env.PORT ?? 3295);
const ITER = Number(process.env.ITER ?? 5);
const SCALE = Number(process.env.SCALE ?? 8);
const LABEL = process.env.LABEL ?? "run";
const PAGES = (process.env.PAGES ?? "/home,/banking,/amex,/budget,/debt,/forecast,/watch").split(",");
const require = createRequire(join(ROOT, "artifacts/h2budget/package.json"));
const { chromium } = require("@playwright/test") as typeof import("@playwright/test");

let rig: Rig;
const INIT = `
  window.__name = (f) => f;
  try { localStorage.setItem("h2:auth-hint", "1"); } catch {}
  (() => {
    const SK = '.skeleton,.skeleton-hero,[aria-busy="true"],[data-testid*="skeleton"],.animate-pulse';
    const w = window; w.__real = { t0: 0, lastSk: -1, skTotal: 0, skStart: -1, real: -1 };
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
    const tick = () => {
      const now = performance.now(); const s = w.__real;
      const sk = [...document.querySelectorAll(SK)].some(vis);
      if (sk) { s.lastSk = now; if (s.skStart < 0) s.skStart = now; }
      else if (s.skStart >= 0) { s.skTotal += now - s.skStart; s.skStart = -1; }
      const main = document.querySelector("main") || document.body;
      const txt = (main.innerText || "").replace(/\\s+/g, " ").length;
      if (s.real < 0 && !sk && txt > 150 && s.t0 >= 0 && (!s.want || location.pathname === s.want) && now - s.lastSk > 150 && document.querySelector('nav,header')) s.real = now - s.t0;
      requestAnimationFrame(tick);
    };
    w.__realReset = (want) => { w.__real = { t0: performance.now(), lastSk: -1, skTotal: 0, skStart: -1, real: -1, want }; };
    w.__real.t0 = 0; requestAnimationFrame(tick);
  })();
`;
interface Api { url: string; start: number; end: number; dur: number; st: string }
const COLLECT = () => {
  const w = window as unknown as { __real: { real: number; skTotal: number; skStart: number; t0: number } };
  const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  const api = res.filter((r) => new URL(r.name).pathname.startsWith("/api/")).map((r) => ({
    url: new URL(r.name).pathname + new URL(r.name).search, start: r.startTime, end: r.responseEnd, dur: r.responseEnd - r.startTime,
    st: ((r as unknown as { serverTiming?: Array<{ name: string; duration: number }> }).serverTiming ?? []).filter((e) => e.name === "total").map((e) => e.duration)[0]?.toFixed(0) ?? "",
  }));
  const js = res.filter((r) => /\.js(\?|$)/.test(r.name));
  return { real: w.__real.real, sk: w.__real.skTotal + (w.__real.skStart >= 0 ? performance.now() - w.__real.skStart : 0), api, jsLast: Math.max(0, ...js.map((r) => r.responseEnd)), jsN: js.length };
};
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! : NaN; };
const med = (a: number[]) => pct(a, 0.5);

async function waitReal(page: import("@playwright/test").Page, ms = 20000): Promise<number> {
  await page.waitForFunction(() => (window as unknown as { __real: { real: number } }).__real.real >= 0, null, { timeout: ms, polling: 25 }).catch(() => {});
  return page.evaluate(() => (window as unknown as { __real: { real: number } }).__real.real);
}
async function settle(page: import("@playwright/test").Page): Promise<void> { await page.waitForTimeout(1800); }

type Row = { page: string; scenario: string; real: number[]; sk: number[]; api: number[]; lastApi: number[]; jsLast: number[]; ok: number };
const rows: Row[] = [];
const add = (page: string, scenario: string, r: { real: number; sk: number; api: Api[]; jsLast: number }, row: Row) => {
  if (r.real >= 0) { row.real.push(r.real); row.ok++; }
  row.sk.push(r.sk); row.api.push(r.api.length); row.lastApi.push(Math.max(0, ...r.api.map((a) => a.end))); row.jsLast.push(r.jsLast);
  void page; void scenario;
};
const mk = (page: string, scenario: string): Row => { const r: Row = { page, scenario, real: [], sk: [], api: [], lastApi: [], jsLast: [], ok: 0 }; rows.push(r); return r; };

rig = await startRig({ port: PORT, scale: SCALE, label: "pages-" + LABEL });
const BASE = rig.base;
const browser = await chromium.launch({ headless: true });
const ctxOpts = { viewport: { width: 1440, height: 900 }, colorScheme: "dark" as const, timezoneId: "America/Chicago", extraHTTPHeaders: { "x-perf-user": rig.user } };
try {
  // Warm the server once (JIT, pool) with a throwaway load, as a running service would be.
  for (const path of process.env.ONLY_NAV ? [] : PAGES) {
    const cold = mk(path, "cold open (fresh profile)");
    const back = mk(path, "return visit (same profile)");
    for (let i = 0; i < ITER; i++) {
      const ctx = await browser.newContext(ctxOpts);
      await ctx.addInitScript(INIT);
      const page = await ctx.newPage();
      await page.goto(`${BASE}${path}`, { waitUntil: "commit" });
      await page.evaluate(() => (window as unknown as { __real: { t0: number } }).__real.t0 = 0).catch(() => {});
      await waitReal(page);
      await settle(page);
      const c = await page.evaluate(COLLECT);
      add(path, "cold", c, cold);
      if (process.env.LIST && i === 0) console.log(path, "API", c.api.map((a) => `${a.url} ${a.start.toFixed(0)}-${a.end.toFixed(0)} (${a.st})`).join("\n  "));
      // return visit: a new load in the SAME context (HTTP cache, localStorage and IndexedDB kept)
      await page.goto("about:blank");
      await page.goto(`${BASE}${path}`, { waitUntil: "commit" });
      await waitReal(page);
      await settle(page);
      add(path, "back", await page.evaluate(COLLECT), back);
      await ctx.close();
    }
  }
  // In-app navigation: open Overview, let it settle, then click each nav link in turn (fresh page each, no reload).
  for (const path of PAGES.filter((p) => p !== "/home")) {
    const nav = mk(path, "in-app navigation (from Overview, after idle 4 s)");
    for (let i = 0; i < ITER; i++) {
      const ctx = await browser.newContext(ctxOpts);
      await ctx.addInitScript(INIT);
      const page = await ctx.newPage();
      await page.goto(`${BASE}/home`, { waitUntil: "commit" });
      await waitReal(page);
      await page.waitForTimeout(4000);
      await page.evaluate((want) => (window as unknown as { __realReset: (w: string) => void }).__realReset(want), path);
      const link = page.locator(`a[href="${path}"]`).first();
      if (!(await link.count())) { await ctx.close(); continue; }
      await link.click();
      const real = await waitReal(page, 8000);
      const c = await page.evaluate(COLLECT);
      add(path, "nav", { ...c, real }, nav);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await rig.stop();
}
const f = (n: number) => (Number.isFinite(n) ? n.toFixed(0) : "-");
let md = `| page | scenario | real content p50 ms | p95 | skeleton ms p50 | API calls | last API done ms | last JS done ms | ok |\n|---|---|---|---|---|---|---|---|---|\n`;
for (const r of rows) md += `| ${r.page} | ${r.scenario} | ${f(med(r.real))} | ${f(pct(r.real, 0.95))} | ${f(med(r.sk))} | ${f(med(r.api))} | ${f(med(r.lastApi))} | ${f(med(r.jsLast))} | ${r.ok}/${ITER} |\n`;
console.log(md);
writeFileSync(join(PERF, `pages-${LABEL}.md`), md);
