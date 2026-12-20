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
 *   4. a chip row (any element carrying `data-chip-row`, the Overview's Checking chips among them) with a chip on a second line, or
 *      wider than its row, at 1280, 1366 and 1440. The invented household has an earlier check and a held card payment, so that row is at its fullest.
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
const ALLOW: Array<{ sel: string; why: string }> = [
  { sel: '[data-testid^="cards-row-toggle-"][title]', why: "Cards: the merchant is the column that gives way; it is cut with an ellipsis and carries the whole name in its title (the table geometry check fails a cut with no title)" },
];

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
    // A name cut with "…" that carries its whole text in its title is a meant cut.
    const tt = (el.getAttribute("title") || "").trim();
    const titled = tt !== "" && tt === txt;
    if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 && titled) continue;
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
  // Names that must stand on ONE line (cut with an ellipsis, not wrapped): Budget's lists and Banking's Late table.
  for (const el of document.querySelectorAll('[data-testid^="row-"] > span:first-child > span:first-child, [data-testid="br-late-row"] > td:first-child')) {
    if (!shown(el)) continue;
    // The text's own line boxes (a cell's padding is not a line).
    const range = document.createRange(); range.selectNodeContents(el);
    const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top / 4)));
    if (tops.size > 1) out.push({ kind: "wrap", text: (el.textContent || "").trim().slice(0, 60), where: where(el), detail: "a name on two lines" });
  }
  const de = document.documentElement;
  const sc = document.querySelector("[data-shell-scroller]");
  if (de.scrollWidth > window.innerWidth + 1 || (sc && sc.scrollWidth > sc.clientWidth + 1)) out.push({ kind: "sideways", text: "", where: "page", detail: "scrollWidth " + Math.max(de.scrollWidth, sc ? sc.scrollWidth : 0) + " > " + window.innerWidth });
  return out;
})`;


/** No two cells of one table row (or header) may have text boxes that intersect, a cell's text must stay inside its cell, and the table must stay inside its card. */
const TABLE_GEOMETRY = String.raw`(function (sel) {
  const out = [];
  const textBox = (cell) => {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    const add = (rc) => { if (rc.width < 1 || rc.height < 1) return; l = Math.min(l, rc.left); t = Math.min(t, rc.top); r = Math.max(r, rc.right); b = Math.max(b, rc.bottom); };
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!(n.textContent || "").trim()) continue;
      const el = n.parentElement; if (!el) continue;
      const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none") continue;
      const range = document.createRange(); range.selectNodeContents(n);
      // text cut by an ellipsis is drawn only inside its own box
      const clip = el.closest("[class*=truncate]") || null;
      for (const rc of range.getClientRects()) {
        if (clip) { const cr = clip.getBoundingClientRect(); add({ left: Math.max(rc.left, cr.left), right: Math.min(rc.right, cr.right), top: rc.top, bottom: rc.bottom, width: Math.min(rc.right, cr.right) - Math.max(rc.left, cr.left), height: rc.height }); } else add(rc);
      }
    }
    for (const c of cell.querySelectorAll("select, button, input")) { const rc = c.getBoundingClientRect(); if (rc.width > 0 && !c.closest("[class*=truncate]")) add(rc); }
    return l === Infinity ? null : { l, t, r, b };
  };
  for (const table of document.querySelectorAll(sel)) {
    const box = table.parentElement.getBoundingClientRect();
    if (table.parentElement.scrollWidth > table.parentElement.clientWidth + 1) out.push("table scrolls sideways: " + table.parentElement.scrollWidth + " > " + table.parentElement.clientWidth);
    for (const row of table.querySelectorAll("tr")) {
      const cells = Array.from(row.cells).filter((c) => c.getBoundingClientRect().width > 0 && getComputedStyle(c).display !== "none" && c.colSpan === 1);
      const boxes = cells.map((c) => ({ c, b: textBox(c) }));
      for (const { c, b } of boxes) {
        if (!b) continue;
        const cr = c.getBoundingClientRect();
        if (b.r > cr.right + 1 || b.r > box.right + 1) out.push("text leaves its cell: " + (c.textContent || "").trim().slice(0, 30) + " (" + Math.round(b.r) + " > " + Math.round(Math.min(cr.right, box.right)) + ")");
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].b, b = boxes[j].b;
        if (!a || !b) continue;
        if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) out.push("cells overlap: " + (boxes[i].c.textContent || "").trim().slice(0, 24) + " / " + (boxes[j].c.textContent || "").trim().slice(0, 24));
      }
      // a long merchant cut with an ellipsis carries the whole name in its title
      for (const el of row.querySelectorAll("[class*=truncate]")) if (el.scrollWidth > el.clientWidth + 1 && !el.title) out.push("cut with no title: " + (el.textContent || "").trim().slice(0, 30));
    }
  }
  return out;
})`;

const results: Array<{ ok: boolean; name: string; detail?: string }> = [];

// Cards table: every width from 1280 up, Week/Month/Year, Both and one card: no overlaps, no sideways scroll, the card name on one line.
async function cardsCases(browser: import("@playwright/test").Browser): Promise<void> {
  for (const scheme of ["light", "dark"] as const) {
    for (const w of [1280, 1366, 1440, 1536]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: TZ, extraHTTPHeaders: { "x-guard-appearance": "none" } });
      await ctx.addInitScript("window.__name = (f) => f;");
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date(NOW));
      const amex = guard.PAGES.find((p) => p.id === "amex")!;
      for (const scope of ["Both", "Card A"]) for (const mode of ["Week", "Month", "Year"]) {
        const label = `cards-table @${w} ${scheme} ${scope}/${mode}`;
        const miss = await visit(page, BASE, amex);
        if (miss) { results.push({ ok: false, name: `${label}: loaded`, detail: miss }); continue; }
        await page.getByRole("button", { name: scope, exact: true }).first().click().catch(() => {});
        await page.getByRole("button", { name: mode, exact: true }).first().click().catch(() => {});
        await page.waitForTimeout(900);
        const found = (await page.evaluate(`${TABLE_GEOMETRY}("table.table-fixed")`)) as string[];
        const wrap = (await page.evaluate(`Array.from(document.querySelectorAll('[data-testid^="row-amex-"] td')).filter((c) => { if (!/^Card [AB]$/.test((c.textContent||"").trim())) return false; const r = document.createRange(); r.selectNodeContents(c); return new Set(Array.from(r.getClientRects()).filter((x) => x.width > 0).map((x) => Math.round(x.top / 4))).size > 1; }).length`)) as number;
        const side = (await page.evaluate(`document.documentElement.scrollWidth > window.innerWidth + 1`)) as boolean;
        const rows = (await page.evaluate(`document.querySelectorAll('[data-testid^="row-amex-"]').length`)) as number;
        const bad = [...found, ...(wrap ? [`${wrap} card names wrap`] : []), ...(side ? ["page scrolls sideways"] : []), ...(rows === 0 && mode === "Week" && scope === "Both" ? ["no rows"] : [])];
        if (bad.length === 0) results.push({ ok: true, name: label });
        else results.push({ ok: false, name: label, detail: bad.slice(0, 4).join("; ") });
      }
      await ctx.close();
    }
  }
}
// The card's pay-mode dialog (Weekly / Monthly beside how it is paid): opens, both choices on screen inside the dialog, nothing sideways.
async function payModeDialogCases(browser: import("@playwright/test").Browser): Promise<void> {
  const target = guard.PAGES.find((p) => p.id === "newbank-cards");
  if (!target) return;
  for (const scheme of ["light", "dark"] as const) {
    for (const w of [1280, 1440]) {
      const label = `pay-mode dialog @${w} ${scheme}`;
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: TZ, extraHTTPHeaders: { "x-guard-appearance": "none" } });
      await ctx.addInitScript("window.__name = (f) => f;");
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date(NOW));
      const miss = await visit(page, BASE, target);
      if (miss) { results.push({ ok: false, name: `${label}: loaded`, detail: miss }); await ctx.close(); continue; }
      await page.locator('[data-testid^="amex-paymode-chip-"]').first().click();
      await page.locator('[data-testid="amex-paymode-change"]').first().click();
      await page.waitForSelector('[data-testid="amex-paymode-cadence"]', { timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(500);
      const found = (await page.evaluate(`(() => {
        const out = [];
        const d = document.querySelector('[data-testid="amex-paymode-dialog"]');
        const g = document.querySelector('[data-testid="amex-paymode-cadence"]');
        if (!d || !g) return ["dialog or cadence choice not on screen"];
        const dr = d.getBoundingClientRect();
        for (const b of g.querySelectorAll("button")) {
          const r = b.getBoundingClientRect();
          if (r.left < dr.left - 1 || r.right > dr.right + 1) out.push("choice leaves the dialog: " + (b.textContent || ""));
          const range = document.createRange(); range.selectNodeContents(b);
          if (new Set(Array.from(range.getClientRects()).filter((x) => x.width > 0).map((x) => Math.round(x.top / 4))).size > 1) out.push("choice wraps: " + (b.textContent || ""));
        }
        if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push("page scrolls sideways");
        return out;
      })()`)) as string[];
      await page.screenshot({ path: join(OUT, `paymode-dialog-${w}-${scheme}.png`) });
      results.push(found.length === 0 ? { ok: true, name: label } : { ok: false, name: label, detail: found.join("; ") });
      await ctx.close();
    }
  }
}

/** Every `[data-chip-row]` (the Overview's Checking chips): all its visible children on ONE line (none starts below the first line's lowest edge) and inside the row. */
const CHIP_ROWS = String.raw`(function () {
  const out = [];
  const rows = Array.from(document.querySelectorAll("[data-chip-row]"));
  if (rows.length === 0) return ["no chip row on the page"];
  for (const row of rows) {
    const id = row.getAttribute("data-testid") || "chip-row";
    const kids = Array.from(row.querySelectorAll(":scope > *")).map((el) => ({ el, r: el.getBoundingClientRect(), s: getComputedStyle(el) })).filter((k) => k.r.width > 0 && k.r.height > 0 && k.s.visibility !== "hidden");
    if (kids.length === 0) { out.push(id + ": no chips"); continue; }
    const lowest = Math.min(...kids.map((k) => k.r.bottom));
    const rr = row.getBoundingClientRect();
    for (const k of kids) {
      const name = (k.el.getAttribute("data-testid") || (k.el.textContent || "").trim().slice(0, 24));
      if (k.r.top >= lowest - 1) out.push(id + ": " + name + " is on a second line");
      if (k.r.right > rr.right + 1) out.push(id + ": " + name + " leaves the row (" + Math.round(k.r.right) + " > " + Math.round(rr.right) + ")");
      // inside the card too
      const card = row.closest(".hero-tile, [class*=card]") ; if (card && k.r.right > card.getBoundingClientRect().right + 1) out.push(id + ": " + name + " leaves its card");
    }
    // the full set is present on the fullest household: the matches chip, and (when not moved into the pop-up) the rest
    if (!row.querySelector('[data-testid="overview-matches"]') && id === "overview-checking-chips") out.push(id + ": no matches chip");
  }
  return out;
})()`;

async function chipRowCases(browser: import("@playwright/test").Browser): Promise<void> {
  const home = guard.PAGES.find((p) => p.id === "home");
  if (!home) return;
  for (const scheme of ["light", "dark"] as const) {
    for (const w of [1280, 1366, 1440]) {
      const label = `chip rows @${w} ${scheme}`;
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: TZ, extraHTTPHeaders: { "x-guard-appearance": "none" } });
      await ctx.addInitScript("window.__name = (f) => f;");
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date(NOW));
      const miss = await visit(page, BASE, home);
      if (miss) { results.push({ ok: false, name: `${label}: loaded`, detail: miss }); await ctx.close(); continue; }
      await page.waitForSelector('[data-testid="overview-on-its-way"]', { timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(600);
      const found = (await page.evaluate(CHIP_ROWS)) as string[];
      // what is on the row and what moved into the pop-up, so a pass cannot hide an empty row
      const inRow = (await page.evaluate(`Array.from(document.querySelectorAll('[data-testid="overview-checking-chips"] > *')).map((e) => e.getAttribute("data-testid") || e.getAttribute("data-leaver") || "").filter(Boolean).join(",")`)) as string;
      await page.screenshot({ path: join(OUT, `chip-rows-${w}-${scheme}.png`) });
      results.push(found.length === 0 ? { ok: true, name: `${label} [${inRow}]` } : { ok: false, name: label, detail: found.join("; ") });
      await ctx.close();
    }
  }
}
/** Forecast: the chart's labels clear of the balance line and the markers; the day list with no inner scroll. */
const LABELS_VS_LINE = String.raw`(function () {
  const out = [];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  const hit = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
  const plates = [["Low", "chart-low-plate"], ["Cushion", "chart-cushion-plate"]].map(([name, id]) => [name, document.querySelector('[data-testid="' + id + '"]')]).filter(([, el]) => el);
  if (!plates.find(([n]) => n === "Low")) out.push("no Low label on the chart");
  if (!plates.find(([n]) => n === "Cushion")) out.push("no Cushion label on the chart");
  // The balance line: every drawn curve, sampled every pixel along its length, in screen coordinates.
  const pts = [];
  for (const path of document.querySelectorAll('[data-testid="chart-surface"] .recharts-area-curve')) {
    const m = path.getScreenCTM(); const len = path.getTotalLength();
    if (!m || !(len > 0)) continue;
    for (let l = 0; l <= len; l += 1) { const p = path.getPointAtLength(l); pts.push({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }); }
  }
  if (pts.length === 0) out.push("no balance line found");
  const markers = Array.from(document.querySelectorAll('[data-testid^="marker-"], [data-testid^="big-bill-marker-"], [data-testid^="payday-tick-"]')).map((el) => ({ id: el.getAttribute("data-testid"), r: rect(el) })).filter((m) => m.r.r - m.r.l > 0);
  for (const [name, el] of plates) {
    const r = rect(el.querySelector("rect") || el);
    if (pts.some((p) => p.x >= r.l && p.x <= r.r && p.y >= r.t && p.y <= r.b)) out.push(name + " label covers the balance line");
    for (const m of markers) if (hit(r, m.r)) out.push(name + " label covers " + m.id);
  }
  if (plates.length === 2 && hit(rect(plates[0][1].querySelector("rect") || plates[0][1]), rect(plates[1][1].querySelector("rect") || plates[1][1]))) out.push("the Low and Cushion labels overlap");
  const chart = document.querySelector('[data-testid="chart-surface"]');
  if (chart) { const c = rect(chart); for (const [name, el] of plates) { const r = rect(el); if (r.l < c.l - 1 || r.r > c.r + 1 || r.t < c.t - 1 || r.b > c.b + 1) out.push(name + " label leaves the chart"); } }
  return out;
})()`;
const NEXT_DAYS_NO_SCROLL = String.raw`(function () {
  const out = [];
  const panel = document.querySelector('[data-testid="next-days-panel"]');
  if (!panel) return ["no day list on the page"];
  const list = panel.querySelector('[data-testid="next-days-list"]');
  if (!list) return ["no day list rows"];
  for (const el of [panel, ...panel.querySelectorAll("*")]) {
    const s = getComputedStyle(el);
    if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1) out.push("a scroller inside the card: " + (el.getAttribute("data-testid") || el.tagName.toLowerCase()));
    if (s.maxHeight !== "none") out.push("a max height inside the card: " + (el.getAttribute("data-testid") || el.tagName.toLowerCase()) + " " + s.maxHeight);
  }
  const pr = panel.getBoundingClientRect(), lr = list.getBoundingClientRect();
  if (lr.bottom > pr.bottom + 1) out.push("the list runs past its card (" + Math.round(lr.bottom) + " > " + Math.round(pr.bottom) + ")");
  return out;
})()`;
async function forecastCases(browser: import("@playwright/test").Browser): Promise<void> {
  const target = guard.PAGES.find((p) => p.id === "forecast");
  if (!target) return;
  for (const scheme of ["light", "dark"] as const) {
    for (const w of [1280, 1366, 1440]) {
      for (const bills of [false, true]) {
        const label = `forecast chart labels @${w} ${scheme} ${bills ? "bills on" : "plain"}`;
        const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: TZ, extraHTTPHeaders: { "x-guard-appearance": "none" } });
        await ctx.addInitScript("window.__name = (f) => f;");
        // "Show bills" is remembered in this browser: set the key it reads before the page opens (the page's own switch, no new hook in the app).
        await ctx.addInitScript(`try { localStorage.setItem("h2.forecast.showBills", ${bills ? '"1"' : '"0"'}); } catch (e) {}`);
        const page = await ctx.newPage();
        await page.clock.setFixedTime(new Date(NOW));
        const miss = await visit(page, BASE, target);
        if (miss) { results.push({ ok: false, name: `${label}: loaded`, detail: miss }); await ctx.close(); continue; }
        await page.waitForTimeout(800);
        const found = (await page.evaluate(LABELS_VS_LINE)) as string[];
        const kind = (await page.evaluate(`document.querySelectorAll('[data-testid^="marker-"]').length`)) as number;
        if (bills && kind === 0) found.push("Show bills is on but no marker is drawn");
        await page.screenshot({ path: join(OUT, `forecast-labels-${w}-${scheme}-${bills ? "bills" : "plain"}.png`) });
        results.push(found.length === 0 ? { ok: true, name: label } : { ok: false, name: label, detail: found.slice(0, 4).join("; ") });
        await ctx.close();
      }
      const listLabel = `forecast day list @${w} ${scheme}`;
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: TZ, extraHTTPHeaders: { "x-guard-appearance": "none" } });
      await ctx.addInitScript("window.__name = (f) => f;");
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date(NOW));
      const miss = await visit(page, BASE, target);
      if (miss) { results.push({ ok: false, name: `${listLabel}: loaded`, detail: miss }); await ctx.close(); continue; }
      const bad: string[] = [];
      for (const days of ["14 days", "30 days"]) {
        await page.locator('[data-testid="next-days-panel"]').getByRole("button", { name: days, exact: true }).click();
        await page.waitForTimeout(700);
        const rows = (await page.evaluate(`document.querySelectorAll('[data-testid="next-days-list"] tbody tr').length`)) as number;
        if (rows < 2) bad.push(`${days}: only ${rows} rows`);
        for (const m of (await page.evaluate(NEXT_DAYS_NO_SCROLL)) as string[]) bad.push(`${days}: ${m}`);
        await page.screenshot({ path: join(OUT, `forecast-days-${days.slice(0, 2)}-${w}-${scheme}.png`), fullPage: true });
      }
      results.push(bad.length === 0 ? { ok: true, name: listLabel } : { ok: false, name: listLabel, detail: bad.slice(0, 4).join("; ") });
      await ctx.close();
    }
  }
}
await up();
const browser = await chromium.launch();
try {
  await payModeDialogCases(browser);
  if (!ONLY || ONLY.includes("home")) await chipRowCases(browser);
  if (!ONLY || ONLY.includes("amex")) await cardsCases(browser);
  if (!ONLY || ONLY.includes("forecast")) await forecastCases(browser);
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
