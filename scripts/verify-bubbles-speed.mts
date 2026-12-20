/**
 * BUBBLES STAY SMOOTH — the Debt picture's layout must never block the page.
 *
 *   pnpm --filter @workspace/scripts exec tsx ./verify-bubbles-speed.mts
 *   [PORT=5381] [BASE=http://127.0.0.1:5381 to use a dev server already running]
 *
 * Two parts, in headless Chromium, each at normal speed and under CDP CPU throttling x4, with a PerformanceObserver on "longtask":
 *   1. the shape of a real weekly book (20 debts: nine split, three Paid, eight singles; 60 plan points; made-up names), laid out through the real
 *      module at 1512x500, 1192x477 and 1120x500: the FIRST layout (scale search included), a sweep of every plan point (the slider dragged
 *      across the whole range), and a resize through five widths.
 *   2. the Debt page itself on the invented household: opening it, pressing Play, dragging the timeline across its range.
 * FAILS when a long task passes 100 ms of normal-speed work anywhere (400 ms under the x4 throttle), or the first layout costs over 50 ms (normal) or 200 ms (x4). Prints the table either way.
 * Starts a vite dev server for the app (theme-guard config) on its own port unless BASE is given; stops only that one.
 */
import { createRequire } from "node:module";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, "../artifacts/h2budget");
const PORT = Number(process.env["PORT"] ?? 5381);
const BASE = process.env["BASE"] ?? `http://127.0.0.1:${PORT}`;
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(BASE)) throw new Error("BASE must be a local server");
const require = createRequire(join(APP, "package.json"));
const { chromium } = require("@playwright/test") as typeof import("@playwright/test");
type Page = import("@playwright/test").Page;
const guard = (await import(pathToFileURL(join(APP, "theme-guard/pages.mjs")).href)) as {
  NOW: string; TZ: string;
  visit(page: Page, base: string, p: { path: string; ready: string[] }): Promise<string>;
};

// Part 1 reads the source through a dev server; part 2 opens the BUILT page (a dev server's module loading is not what a user waits for).
const BASE2 = process.env["BASE2"] ?? `http://127.0.0.1:${PORT + 1}`;
const servers: ChildProcess[] = [];
let distDir: string | null = null;
const stop = () => {
  for (const c of servers) if (c.pid && c.exitCode === null) { try { process.kill(-c.pid, "SIGTERM"); } catch { /* gone */ } }
  if (distDir) { try { rmSync(distDir, { recursive: true, force: true }); } catch { /* left for the OS */ } distDir = null; }
};
process.on("exit", stop);
const waitFor = async (base: string) => {
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${base}/api/me`)).ok) return; } catch { /* not yet */ }
    if (i > 240) throw new Error(`no server on ${base}`);
    await new Promise((r) => setTimeout(r, 500));
  }
};
if (!process.env["BASE"]) {
  const env = { ...process.env, PORT: String(PORT), BASE_PATH: "/" };
  servers.push(spawn("node", ["node_modules/vite/bin/vite.js", "--config", "theme-guard/vite.config.mjs", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], { cwd: APP, env, stdio: "ignore", detached: true }));
  distDir = mkdtempSync(join(tmpdir(), "h2-speed-guard-"));
  const b = spawnSync("node", ["node_modules/vite/bin/vite.js", "build", "--config", "theme-guard/vite.config.mjs", "--logLevel", "error"], { cwd: APP, env: { ...env, GUARD_OUT: distDir }, encoding: "utf8" });
  if (b.status !== 0) throw new Error(`vite build failed: ${(b.stderr || b.stdout || "").slice(-400)}`);
  servers.push(spawn("node", ["node_modules/vite/bin/vite.js", "preview", "--config", "theme-guard/vite.config.mjs", "--port", String(PORT + 1), "--strictPort", "--host", "127.0.0.1"], { cwd: APP, env: { ...env, GUARD_OUT: distDir }, stdio: "ignore", detached: true }));
}
await waitFor(BASE);
await waitFor(BASE2);

const LONG = 100;
let fails = 0;
const rows: string[] = [];
const say = (ok: boolean, line: string) => { if (!ok) fails++; rows.push(`${ok ? "PASS" : "FAIL"}  ${line}`); console.log(rows[rows.length - 1]); };

const browser = await chromium.launch({ headless: true });
for (const throttle of [1, 4]) {
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 900 }, timezoneId: guard.TZ });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await page.addInitScript(() => {
    (window as unknown as { __long: number[] }).__long = [];
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => (window as unknown as { __long: number[] }).__long.push(e.duration))).observe({ entryTypes: ["longtask"] }); } catch { /* none */ }
  });
  const longest = async () => Math.max(0, ...(await page.evaluate(() => (window as unknown as { __long: number[] }).__long)));
  const reset = () => page.evaluate(() => { (window as unknown as { __long: number[] }).__long.length = 0; });
  const tag = `x${throttle}`;

  // 1. the real module on the real shape
  await page.clock.setFixedTime(new Date(guard.NOW));
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  for (const [W, H] of [[1512, 500], [1192, 477], [1120, 500]] as Array<[number, number]>) {
    await page.evaluate(async () => { await import(/* @vite-ignore */ "/src/pages/debt/picture/fillFixture.ts"); await import(/* @vite-ignore */ "/src/pages/debt/picture/bubbleLayout.ts"); });
    await reset();
    const r = await page.evaluate(async ([W, H]) => {
      const fx = await import(/* @vite-ignore */ "/src/pages/debt/picture/fillFixture.ts");
      const lay = await import(/* @vite-ignore */ "/src/pages/debt/picture/bubbleLayout.ts");
      const p = fx.weeklyBook(60);
      const t0 = performance.now();
      lay.perf.packs = 0;
      const first = lay.bubbleLayout(p, p.xs[0], W, H);
      const firstMs = performance.now() - t0;
      const packs = lay.perf.packs;
      const t1 = performance.now();
      let nulls = 0;
      for (const x of p.xs) { if (!lay.bubbleLayout(p, x, W, H).tag && lay.nextToPop(p, x)) nulls++; await new Promise((r) => setTimeout(r, 0)); }
      const sweepMs = performance.now() - t1;
      const t2 = performance.now();
      for (const w of [W, W - 120, W - 300, W - 500, W]) { lay.bubbleLayout(p, p.xs[Math.floor(p.xs.length / 2)], w, H); await new Promise((r) => setTimeout(r, 0)); }
      const resizeMs = performance.now() - t2;
      return { firstMs, packs, sweepMs, resizeMs, nulls, tag: !!first.tag };
    }, [W, H]);
    const budget = throttle === 1 ? 50 : 200;
    const lt = await longest();
    console.log(`  ${tag} ${W}x${H}: first layout ${r.firstMs.toFixed(0)} ms (${r.packs} packs), sweep of 60 points ${r.sweepMs.toFixed(0)} ms, resize x5 ${r.resizeMs.toFixed(0)} ms, longest long task ${lt.toFixed(0)} ms`);
    say(r.firstMs <= budget, `${tag} ${W}x${H}: first layout ${r.firstMs.toFixed(0)} ms <= ${budget}`);
    say(lt <= LONG * throttle && r.nulls === 0, `${tag} ${W}x${H}: no long task over ${LONG * throttle} ms (100 ms of normal-speed work), a tag at every point`);
  }

  // 2. the Debt page: open (once with the saved view Race, the same page without Bubbles, as the yardstick; then as Bubbles), Play, drag the timeline
  for (const view of ["race", "bubbles"]) {
    const pg = await ctx.newPage();
    const cd = await ctx.newCDPSession(pg);
    await cd.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    await pg.addInitScript((v) => { localStorage.setItem("h2.debt.picture.view.v2", v); (window as unknown as { __long: number[] }).__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => (window as unknown as { __long: number[] }).__long.push(e.duration))).observe({ entryTypes: ["longtask"] }); } catch { /* none */ } }, view);
    await pg.clock.setFixedTime(new Date(guard.NOW));
    const m = await guard.visit(pg, BASE2, { path: "/debt", ready: ['[data-testid="debt-picture"]'] });
    await pg.waitForSelector('[data-testid="picture-timeline"]', { timeout: 20000 });
    await pg.waitForTimeout(1200);
    const lt = Math.max(0, ...(await pg.evaluate(() => (window as unknown as { __long: number[] }).__long)));
    console.log(`  ${tag} Debt page opens as ${view}: longest task ${lt.toFixed(0)} ms`);
    if (view === "bubbles") say(!m && lt <= LONG * throttle, `${tag} Debt page opens (Bubbles): longest task ${lt.toFixed(0)} ms${m ? ` (${m})` : ""}`);
    await pg.close();
  }
  const miss = await guard.visit(page, BASE2, { path: "/debt", ready: ['[data-testid="debt-picture"]'] });
  await page.waitForSelector('[data-testid="picture-timeline"]', { timeout: 20000 });
  await page.waitForTimeout(800);
  await reset();
  await page.click('[data-testid="picture-play"]');
  await page.waitForTimeout(2500);
  await page.click('[data-testid="picture-play"]');
  say((await longest()) <= LONG * throttle, `${tag} Play: longest task ${(await longest()).toFixed(0)} ms`);
  await reset();
  await page.evaluate(async () => {
    const el = document.querySelector('[data-testid="picture-timeline"]') as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const max = Number(el.max);
    for (let i = 0; i <= 40; i++) { set.call(el, String((max * i) / 40)); el.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => r(null))); }
  });
  say((await longest()) <= LONG * throttle, `${tag} timeline dragged across its range: longest task ${(await longest()).toFixed(0)} ms`);
  await ctx.close();
}
await browser.close();
stop();
console.log(`\n${rows.filter((r) => r.startsWith("PASS")).length}/${rows.length} passed`);
process.exit(fails ? 1 : 0);
