/**
 * FITS AT 1280 AND 1440 — every page of the invented household, light and dark, measured in a headless browser.
 *
 *   pnpm --filter @workspace/scripts exec tsx ./verify-fit.mts
 *   [OUT=<dir for stills>] [PORT=5372] [BASE=http://127.0.0.1:5372 to use a server already running] [ONLY=banking,forecast]
 *
 * Same rig as verify-theme.mts: the real web app built with `artifacts/h2budget/theme-guard/vite.config.mjs`, every /api call
 * answered from the invented household (`theme-guard/api/`, which includes a long payee name, a five-debt avalanche payment and
 * long category names), served by `vite preview` on its own port. Headless only; stops only the server it started.
 *
 * FAILS on, for every page at 1280 and 1440 wide, light and dark:
 *   1. a name or label cut with "…": any visible element whose text-overflow is ellipsis (Tailwind `truncate`) and whose text is wider than its
 *      box, a native select whose chosen text is wider than its box, or whose line-clamp hides lines. A cut that is meant (a hover title carries the whole text) is listed in ALLOW with the reason.
 *   2. a button, link or chip whose own text wraps onto a second line (the row's actions wrapping).
 *   3. sideways scroll on the page.
 * Prints PASS / FAIL lines and "N/M passed"; exits 1 on any FAIL. Stills go to OUT (default /private/tmp/claude-501/fit-shots).
 */
import { createRequire } from "node:module";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const APP = resolve(ROOT, "artifacts/h2budget");
const OUT = process.env["OUT"] ?? "/private/tmp/claude-501/fit-shots";
const PORT = Number(process.env["PORT"] ?? 5372);
const BASE = process.env["BASE"] ?? `http://127.0.0.1:${PORT}`;
const ONLY = process.env["ONLY"]?.split(",") ?? null;
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(BASE)) throw new Error("BASE must be a local server");

const require = createRequire(join(APP, "package.json"));
const { chromium } = require("@playwright/test") as typeof import("@playwright/test");
type Page = import("@playwright/test").Page;
const guard = (await import(pathToFileURL(join(APP, "theme-guard/pages.mjs")).href)) as {
  PAGES: Array<{ id: string; path: string; ready: string[] }>;
  NOW: string; TZ: string;
  visit(page: Page, base: string, p: { path: string; ready: string[] }): Promise<string>;
  growToFit(page: Page, w: number, h: number): Promise<void>;
};
const { NOW, TZ, visit, growToFit } = guard;
const PAGES = guard.PAGES.filter((p) => !ONLY || ONLY.includes(p.id));
mkdirSync(OUT, { recursive: true });

/** Cuts that are meant. Each: a selector (matches the cut element) and why. Empty on purpose: add only with a reason. */
const ALLOW: Array<{ sel: string; why: string }> = [];

const servers: ChildProcess[] = [];
let distDir: string | null = null;
async function up(): Promise<void> {
  if (!process.env["BASE"]) {
    distDir = mkdtempSync(join(tmpdir(), "h2-fit-guard-"));
    const env = { ...process.env, GUARD_OUT: distDir, PORT: String(PORT), BASE_PATH: "/" };
    const b = spawnSync("pnpm", ["exec", "vite", "build", "--config", "theme-guard/vite.config.mjs", "--logLevel", "error"], { cwd: APP, env, encoding: "utf8" });
    if (b.status !== 0) throw new Error(`vite build failed: ${(b.stderr || b.stdout || "").slice(-400)}`);
    const c = spawn("pnpm", ["exec", "vite", "preview", "--config", "theme-guard/vite.config.mjs", "--port", String(PORT), "--strictPort"], { cwd: APP, env, stdio: "ignore", detached: true });
    servers.push(c);
  }
  for (let i = 0; ; i++) {
    if (servers[0] && servers[0].exitCode !== null) throw new Error(`vite preview exited (${servers[0].exitCode}): is port ${PORT} taken? pass PORT=<n>`);
    try { if ((await fetch(`${BASE}/api/me`)).ok) return; } catch { /* not yet */ }
    if (i >= 120) throw new Error(`the server did not come up on ${BASE}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
const stop = () => {
  for (const c of servers) if (c.pid && c.exitCode === null) { try { process.kill(-c.pid, "SIGTERM"); } catch { /* gone */ } }
  if (distDir) { try { rmSync(distDir, { recursive: true, force: true }); } catch { /* left for the OS */ } distDir = null; }
};
process.on("exit", stop);
process.on("SIGINT", () => { stop(); process.exit(130); });

interface Miss { kind: "cut" | "wrap" | "sideways"; text: string; where: string; detail: string }
const MEASURE = String.raw`(function (allow) {
  const out = [];
  const where = (el) => {
    const t = el.closest("[data-testid]");
    return (t ? t.getAttribute("data-testid") : el.tagName.toLowerCase()) + " > " + el.tagName.toLowerCase() + (el.getAttribute("data-testid") ? "[" + el.getAttribute("data-testid") + "]" : "");
  };
  const shown = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0"; };
  const allowed = (el) => allow.some((a) => el.matches(a));
  for (const el of document.querySelectorAll("body *")) {
    if (!shown(el) || allowed(el)) continue;
    const s = getComputedStyle(el);
    const txt = (el.textContent || "").trim().replace(/\s+/g, " ");
    if (!txt) continue;
    if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) out.push({ kind: "cut", text: txt.slice(0, 90), where: where(el), detail: el.scrollWidth + " > " + el.clientWidth + " px" });
    else if (s.webkitLineClamp && s.webkitLineClamp !== "none" && el.scrollHeight > el.clientHeight + 2) out.push({ kind: "cut", text: txt.slice(0, 90), where: where(el), detail: "line-clamp hides lines" });
  }
  // A native <select> clips its chosen text with no sign of it in the DOM: measure the chosen option's text in the select's own font against the room inside its padding.
  const canvas = document.createElement("canvas").getContext("2d");
  if (canvas) {
    for (const el of document.querySelectorAll("select")) {
      if (!shown(el) || allowed(el)) continue;
      const opt = el.options[el.selectedIndex];
      const txt = opt ? (opt.textContent || "").trim() : "";
      if (!txt) continue;
      const s = getComputedStyle(el);
      canvas.font = s.fontWeight + " " + s.fontSize + " " + s.fontFamily;
      const room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      const need = canvas.measureText(txt).width;
      if (need > room + 1) out.push({ kind: "cut", text: txt.slice(0, 90), where: where(el), detail: "select text " + Math.round(need) + " > " + Math.round(room) + " px" });
    }
  }
  for (const el of document.querySelectorAll("button, a, [role=button], [role=menuitem], .chip")) {
    if (!shown(el)) continue;
    const txt = (el.textContent || "").trim().replace(/\s+/g, " ");
    if (!txt || txt.length > 24 || allowed(el)) continue; // action buttons and chips; a long NAME that goes on a second line is not cut, and is listed by hand in the report
    // Each text node on its own: a label next to an icon or a badge is not a wrap; one run of text on two lines is.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!(n.textContent || "").trim()) continue;
      const range = document.createRange(); range.selectNodeContents(n);
      const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top / 4)));
      if (tops.size > 1) { out.push({ kind: "wrap", text: txt, where: where(el), detail: tops.size + " lines" }); break; }
    }
  }
  const de = document.documentElement;
  const sc = document.querySelector("[data-shell-scroller]");
  if (de.scrollWidth > window.innerWidth + 1 || (sc && sc.scrollWidth > sc.clientWidth + 1)) out.push({ kind: "sideways", text: "", where: "page", detail: "scrollWidth " + Math.max(de.scrollWidth, sc ? sc.scrollWidth : 0) + " > " + window.innerWidth });
  return out;
})`;

const results: Array<{ ok: boolean; name: string; detail?: string }> = [];
await up();
const browser = await chromium.launch();
try {
  for (const scheme of ["light", "dark"] as const) {
    for (const w of [1280, 1440]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: TZ, extraHTTPHeaders: { "x-guard-appearance": "none" } });
      await ctx.addInitScript("window.__name = (f) => f;");
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date(NOW));
      for (const p of PAGES) {
        await page.setViewportSize({ width: w, height: 900 });
        const miss = await visit(page, BASE, p);
        // Reconcile's Planned items list is folded until opened: open it, so its rows are measured too.
        const planned = page.locator('[data-testid="br-planned-items"] summary');
        if (await planned.count()) {
          await planned.first().click();
          await page.waitForSelector('[data-testid="planned-table"]', { timeout: 10_000 }).catch(() => {});
          await page.waitForTimeout(600);
        }
        await growToFit(page, w, 900);
        const label = `${p.id} @${w} ${scheme}`;
        if (miss) { results.push({ ok: false, name: `${label}: loaded`, detail: miss }); continue; }
        const found = (await page.evaluate(`${MEASURE}(${JSON.stringify(ALLOW.map((a) => a.sel))})`)) as Miss[];
        await page.screenshot({ path: join(OUT, `${p.id}-${w}-${scheme}.png`) });
        if (found.length === 0) results.push({ ok: true, name: label });
        for (const f of found) results.push({ ok: false, name: `${label}: ${f.kind}`, detail: `"${f.text}" at ${f.where} (${f.detail})` });
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  stop();
}
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  ${r.detail}` : ""}`);
const passed = results.filter((r) => r.ok).length;
console.log(`${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
