/**
 * SMOOTH CLICKS — every click in the app measured in a headless browser, pass or fail.
 *
 *   pnpm --filter @workspace/scripts exec tsx ./verify-smooth.mts
 *   [BASE=http://127.0.0.1:5315] [OUT=<dir>] [LABEL=before|after] [ONLY=id,id] [MODE=film FILM=<file.webm>] [THEME=light|dark]
 *
 * Needs the app running against the seeded made-up household "Cedar Hollow" (see the local-run notes: sign-in stub, local
 * API). Headless only. The row actions here WRITE to that local database, so re-seed (or restore a copy) between runs.
 *
 * For each click in CLICKS it: settles the page, starts a recorder inside the page (every animation frame, every
 * animation `document.getAnimations()` knows, layout shifts, the rect of every text / control element), takes a
 * screenshot every ~50 ms for 1.5 s, performs the click, and then judges:
 *   a  BLANK    a screenshot shows the main area almost all ground colour (>97%) while the picture before and the one after
 *               both had content.
 *   b  MOVED    an element that exists before and after, or arrives with the click, travels more than 2 px (8 px inside a
 *               dialog, sheet, menu, popover or toast); a click that pushes content below it (an expander, a row leaving)
 *               may move it, but only one way and never in one frame. Selection pills and the tab underline are the
 *               control's own press feedback and are not counted.
 *   c  DELAY    anything in the main area (or the page's view transition) has a running animation or transition with a
 *               delay above 0, or a computed animation-delay / transition-delay above 0 that belongs to a real duration.
 *   d  LINGER   a finite animation is still running 700 ms after the click (900 ms for the first draw of a chart on a page
 *               change).
 *   e  SHIFT    layout-shift entries add up to more than 0.01 (not for a click that opens or removes content).
 *   f  REPLAY   an element already on screen, with the same text, starts an arrival animation again.
 * Exit code 1 when any click fails. Writes <OUT>/smooth-<LABEL>.md and .json.
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, "../artifacts/h2budget");
const BASE = process.env["BASE"] ?? "http://127.0.0.1:5315";
const OUT = process.env["OUT"] ?? "/private/tmp/claude-501/smooth-run";
const LABEL = process.env["LABEL"] ?? "run";
const ONLY = process.env["ONLY"]?.split(",") ?? null;
const MODE = process.env["MODE"] ?? "measure";
const THEME = process.env["THEME"] === "dark" ? "dark" : "light";
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(BASE)) throw new Error("BASE must be a local server");
mkdirSync(OUT, { recursive: true });

const require = createRequire(join(APP, "package.json"));
const { chromium } = require("@playwright/test") as typeof import("@playwright/test");
type Page = import("@playwright/test").Page;

// ── THE RECORDER, injected before the app ───────────────────────────────────────────────────────────────────────────────────
const RECORDER = String.raw`
(() => {
  const w = window;
  w.__inflight = 0;
  const of = w.fetch.bind(w);
  w.fetch = (...a) => { w.__inflight++; return of(...a).finally(() => { w.__inflight--; }); };
  w.__shifts = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__shifts.push({ t: e.startTime, v: e.value }); }).observe({ type: "layout-shift", buffered: false });
  } catch {}
  const scroller = () => document.querySelector("[data-shell-scroller]");
  const PORTAL = '[role="dialog"],[role="menu"],[role="listbox"],[role="alertdialog"],[data-radix-popper-content-wrapper],[data-sonner-toast],[role="status"],[role="tooltip"]';
  const INDICATOR = ".bar-pill,[data-seg-pill],.tab-underline,[data-exit-ghost]";
  const keyOf = (el) => (el.tagName + "|" + (el.getAttribute("data-testid") || "") + "|" + (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50));
  const tracked = (root) => {
    const out = [];
    for (const el of root.querySelectorAll("*")) {
      if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
      if (el.closest(INDICATOR) || el.closest(".sr-only")) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own || el.hasAttribute("data-testid") || /^(BUTTON|INPUT|H1|H2|H3|SECTION|ARTICLE|LI|TR)$/.test(el.tagName.toUpperCase()) || el.className?.toString().includes("rounded-card")) out.push(el);
    }
    return out;
  };
  let R = null;
  w.__rec = {
    start(opts) {
      const sc = scroller();
      const ids = new WeakMap();
      let n = 0;
      const before = new Set();
      const beforeKeys = new Map();
      for (const el of sc ? tracked(sc) : []) { const k = keyOf(el); beforeKeys.set(k, (beforeKeys.get(k) || 0) + 1); }
      R = { opts, ids, n: 0, nodes: new Map(), before, beforeKeys, frames: [], anims: new Map(), t0: null, begin: performance.now(), shiftFrom: w.__shifts.length, running: {}, stop: false, scrollTop0: sc ? sc.scrollTop : 0 };
      const seen = new Set();
      for (const el of sc ? tracked(sc) : []) { R.before.add(el); }
      const idOf = (el) => { let i = ids.get(el); if (i == null) { i = ++R.n; ids.set(el, i); } return i; };
      const sample = (t) => {
        if (R.stop) return;
        const now = performance.now();
        const fr = { t: now, i: R.frames.length };
        R.frames.push(fr);
        const sc2 = scroller();
        const sr = sc2 ? sc2.getBoundingClientRect() : { left: 0, top: 0 };
        const stc = sc2 ? sc2.scrollTop : 0, slc = sc2 ? sc2.scrollLeft : 0;
        fr.scroll = stc;
        const roots = [];
        if (sc2) roots.push([sc2, "main"]);
        for (const p of document.querySelectorAll(PORTAL)) roots.push([p, "portal"]);
        for (const [root, kind] of roots) {
          const list = root === sc2 ? tracked(root) : [root, ...tracked(root)];
          for (const el of list) {
            if (el.closest("[data-exit-ghost]")) continue;
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            const id = idOf(el);
            let rec = R.nodes.get(id);
            if (!rec) { rec = { id, el, kind, portal: kind === "portal" || !!el.closest(PORTAL), before: R.before.has(el), pts: [], key: keyOf(el) }; R.nodes.set(id, rec); }
            const x = kind === "main" ? r.left - sr.left + slc : r.left;
            const y = kind === "main" ? r.top - sr.top + stc : r.top;
            rec.pts.push([fr.i, x, y, r.width, r.height]);
          }
        }
        for (const a of document.getAnimations()) {
          let info = R.anims.get(a);
          const tg = a.effect && a.effect.target;
          const timing = a.effect ? a.effect.getTiming() : {};
          if (!info) {
            const pseudo = a.effect && a.effect.pseudoElement ? a.effect.pseudoElement : "";
            let kf = [];
            try { kf = a.effect.getKeyframes().map((k) => ({ o: k.opacity, t: k.transform, tr: k.translate })); } catch {}
            info = {
              first: now, type: a.constructor.name, name: a.animationName || a.transitionProperty || "", pseudo,
              delay: timing.delay || 0, duration: typeof timing.duration === "number" ? timing.duration : 0, iterations: timing.iterations, kf,
              inMain: !!(tg && tg.closest && sc2 && tg.closest("[data-shell-scroller]")), inPortal: !!(tg && tg.closest && tg.closest(PORTAL)),
              chrome: !!(tg && tg.closest && tg.closest('[data-testid="app-header"],[data-testid="section-nav"],header')),
              indicator: !!(tg && tg.closest && tg.closest(INDICATOR)), key: tg && tg.nodeType === 1 && !pseudo ? keyOf(tg) : "", tag: tg && tg.tagName ? tg.tagName : "",
              preexisting: !!(tg && R.before.has(tg)),
              cls: tg && tg.className ? tg.className.toString().slice(0, 60) : "",
            };
            R.anims.set(a, info);
          }
          info.last = now; info.state = a.playState;
          if (R.t0 != null) {
            const dt = now - R.t0;
            for (const lim of [700, 900, 1300]) if (dt >= lim && !(R.running[lim])) R.running[lim] = [...document.getAnimations()].filter((x) => x.playState === "running").map((x) => R.anims.get(x) || { name: x.animationName || x.transitionProperty, type: x.constructor.name, key: "" });
          }
        }
        w.requestAnimationFrame(sample);
      };
      w.requestAnimationFrame(sample);
    },
    mark() { if (R) R.t0 = performance.now(); return R ? R.t0 : null; },
    delays() {
      const sc2 = scroller();
      const bad = [];
      if (!sc2) return bad;
      for (const el of sc2.querySelectorAll("*")) {
        const cs = getComputedStyle(el);
        const num = (s) => s.split(",").map((x) => parseFloat(x) * (x.trim().endsWith("ms") ? 1 : 1000));
        const ad = num(cs.animationDelay), adur = num(cs.animationDuration), nm = cs.animationName.split(",");
        ad.forEach((d, i) => { if (d > 0 && nm[i % nm.length].trim() !== "none" && (adur[i % adur.length] || 0) > 0) bad.push(el.tagName + " animation-delay " + d + "ms " + nm[i % nm.length].trim()); });
        const td = num(cs.transitionDelay), tdur = num(cs.transitionDuration);
        td.forEach((d, i) => { if (d > 0 && (tdur[i % tdur.length] || 0) > 0) bad.push(el.tagName + " transition-delay " + d + "ms"); });
      }
      return bad.slice(0, 8);
    },
    stop() {
      if (!R) return null;
      R.stop = true;
      const t0 = R.t0 == null ? R.begin : R.t0;
      const opts = R.opts || {};
      const out = { t0, frames: R.frames.length, maxGap: 0, nodes: [], anims: [], running: {}, shifts: [], dataMotion: document.documentElement.dataset.motion || "" };
      for (let i = 1; i < R.frames.length; i++) if (R.frames[i].t > t0) out.maxGap = Math.max(out.maxGap, R.frames[i].t - R.frames[i - 1].t);
      const lastFrame = R.frames.length - 1;
      // b: movement
      for (const rec of R.nodes.values()) {
        const pts = rec.pts.filter((p) => R.frames[p[0]].t >= t0 - 30 && (!opts.after || R.frames[p[0]].t >= t0 + opts.after));
        if (pts.length < 2) continue;
        const first = pts[0], last = pts[pts.length - 1];
        const limit = rec.portal ? 8 : 2;
        const EARLY = 500; // the cross-fade itself; after it, content that lands may push others, but only by gliding
        const early = pts.filter((p) => R.frames[p[0]].t < t0 + EARLY);
        const late = pts.filter((p) => R.frames[p[0]].t >= t0 + EARLY);
        const settled = late.length ? late[0] : last;
        const ref = rec.before ? first : settled; // an element already there stays where it was; a new one lands where it settles
        let dev = 0, devX = 0;
        for (const p of early) { dev = Math.max(dev, Math.abs(p[2] - ref[2])); devX = Math.max(devX, Math.abs(p[1] - ref[1])); }
        for (const p of late) devX = Math.max(devX, Math.abs(p[1] - settled[1]));
        const total = Math.abs(last[2] - first[2]);
        let jump = 0, over = 0;
        const lt = late.length ? late : pts;
        const ltotal = Math.abs(lt[lt.length - 1][2] - lt[0][2]);
        for (let i = 1; i < lt.length; i++) jump = Math.max(jump, Math.abs(lt[i][2] - lt[i - 1][2]));
        if (ltotal > 24 && jump > ltotal * 0.6) jump = jump; else if (ltotal <= 24) jump = 0;
        const lo = Math.min(first[2], last[2]) - 2, hi = Math.max(first[2], last[2]) + 2;
        for (const p of pts) over = Math.max(over, p[2] < lo ? lo - p[2] : p[2] > hi ? p[2] - hi : 0);
        out.nodes.push({ key: rec.key.slice(0, 50), tag: rec.el.tagName, before: rec.before, portal: rec.portal, dev: +dev.toFixed(1), devX: +devX.toFixed(1), total: +ltotal.toFixed(1), jump: +jump.toFixed(1), over: +over.toFixed(1), limit, still: rec.el.isConnected });
      }
      // f / c / d: animations
      const clickKeys = R.beforeKeys;
      for (const [a, i] of R.anims) {
        if (i.first < t0 - 20 && !opts.includeEarly) { /* started before the click: still counted for linger */ }
        out.anims.push({ type: i.type, name: i.name, pseudo: i.pseudo, delay: i.delay, duration: i.duration, iterations: i.iterations === Infinity ? "inf" : i.iterations, inMain: i.inMain, inPortal: i.inPortal, chrome: i.chrome, indicator: i.indicator, key: i.key.slice(0, 50), tag: i.tag, preexisting: i.preexisting, startAfterClick: i.first >= t0 - 5, firstAt: +(i.first - t0).toFixed(0), kf: i.kf, cls: i.cls, sameKeyBefore: i.key ? (clickKeys.get(i.key) || 0) > 0 : false });
      }
      for (const lim of Object.keys(R.running)) out.running[lim] = R.running[lim].map((x) => ({ type: x.type, name: x.name, pseudo: x.pseudo, iterations: x.iterations === Infinity ? "inf" : x.iterations, duration: x.duration, key: (x.key || "").slice(0, 40), cls: x.cls, indicator: x.indicator, chrome: x.chrome, tag: x.tag, inMain: x.inMain }));
      out.shifts = w.__shifts.slice(R.shiftFrom).filter((s) => s.t >= t0 - 5).map((s) => s.v);
      out.endScroll = R.frames.length ? R.frames[lastFrame].scroll : 0;
      return out;
    },
    busy() {
      const running = document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.getTiming().iterations !== Infinity);
      return { inflight: w.__inflight, running: running.length };
    },
  };
})();
`;

// ── THE CLICKS ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Ctx = {
  page: Page;
  click(sel: string, opts?: { nth?: number; text?: string }): Promise<void>;
  key(k: string): Promise<void>;
  js(fn: () => void): Promise<void>;
  go(route: string): Promise<void>;
  settle(): Promise<void>;
};
type Click = {
  id: string;
  name: string;
  /** page = a different page; swap = rows re-order or re-flow inside a View Transition (judged once it has settled); push = opens or removes content (height changes, content below is pushed); in = same size swap */
  kind: "page" | "push" | "in" | "swap";
  route?: string; // where the page must be BEFORE setup
  setup?: (c: Ctx) => Promise<void>;
  act: (c: Ctx) => Promise<void>;
  /** Moves nothing and replays nothing on purpose: a menu / dialog / toast arrives. */
  overlay?: boolean;
  chart?: boolean;
};
const T = (id: string) => `[data-testid="${id}"]`;
const TP = (id: string) => `[data-testid^="${id}"]`;
const TXT = (tag: string, t: string) => ({ sel: tag, text: t });

const CLICKS: Click[] = [
  // ── page to page
  { id: "nav-overview-banking", name: "Top bar: Overview to Banking", kind: "page", route: "/home", act: (c) => c.click(T("topnav-banking")) },
  { id: "nav-banking-cards", name: "Top bar: Banking to Cards", kind: "page", route: "/banking", act: (c) => c.click(T("topnav-cards")) },
  { id: "nav-cards-budget", name: "Top bar: Cards to Budget", kind: "page", route: "/amex", act: (c) => c.click(T("topnav-budget")) },
  { id: "nav-budget-debt", name: "Top bar: Budget to Debt", kind: "page", route: "/budget", act: (c) => c.click(T("topnav-debt")) },
  { id: "nav-debt-forecast", name: "Top bar: Debt to Forecast", kind: "page", route: "/debt", chart: true, act: (c) => c.click(T("topnav-forecast")) },
  { id: "nav-forecast-overview", name: "Top bar: Forecast to Overview", kind: "page", route: "/forecast", act: (c) => c.click(T("topnav-overview")) },
  { id: "tab-overview-watch", name: "Tab strip: Overview to Watch", kind: "page", route: "/home", act: (c) => c.click(T("sectionnav-watch")) },
  { id: "tab-watch-overview", name: "Tab strip: Watch to Overview", kind: "page", route: "/watch", act: (c) => c.click(T("sectionnav-home")) },
  { id: "tab-banking-register", name: "Tab strip: Reconcile to Register", kind: "page", route: "/banking", act: (c) => c.click(T("sectionnav-transactions")) },
  { id: "tab-forecast-bills", name: "Tab strip: Forecast to Bills", kind: "page", route: "/forecast", act: (c) => c.click(T("sectionnav-bills")) },
  { id: "link-forecast-reconcile", name: "Link: Forecast Reconcile arrow", kind: "page", route: "/forecast", setup: async (c) => { await c.page.locator(T("link-reconcile")).scrollIntoViewIfNeeded(); }, act: (c) => c.click(T("link-reconcile")) },
  { id: "menu-more-settings", name: "More menu: Settings", kind: "page", route: "/home", setup: (c) => c.click(T("topnav-more")), act: (c) => c.click('[role="menuitem"]', { text: "Settings" }) },
  {
    id: "nav-back", name: "Browser Back", kind: "page", route: "/budget",
    setup: async (c) => { await c.click(T("topnav-debt")); await c.settle(); },
    act: (c) => c.js(() => history.back()),
  },
  { id: "nav-forward", name: "Browser Forward", kind: "page", act: (c) => c.js(() => history.forward()) },
  // ── Watch
  { id: "watch-90", name: "Watch: 90 days", kind: "in", route: "/watch", act: (c) => c.click("button", { text: "90 days" }) },
  { id: "watch-30", name: "Watch: 30 days", kind: "in", route: "/watch", act: (c) => c.click("button", { text: "30 days" }) },
  { id: "watch-handled", name: "Watch: Show handled", kind: "push", route: "/watch", act: (c) => c.click(T("watch-handled-toggle")) },
  { id: "watch-look", name: "Watch: Look now", kind: "push", route: "/watch", act: (c) => c.click(T("watch-look-now")) },
  // ── Banking
  { id: "bank-why", name: "Banking: Why this number", kind: "push", overlay: true, route: "/banking", act: (c) => c.click(T("br-why-bank")) },
  { id: "bank-planned", name: "Banking: Planned items expander", kind: "push", route: "/banking", act: (c) => c.click("summary", { text: "Planned items" }) },
  { id: "bank-open-row", name: "Banking: open a Needs-you row (side sheet)", kind: "push", overlay: true, route: "/banking", act: (c) => c.click(TP("ny-open-category")) },
  { id: "bank-ok-row", name: "Banking: OK on a matched row", kind: "push", route: "/banking", act: (c) => c.click('[data-testid^="ny-ok-match"][aria-label^="OK: "]') },
  { id: "bank-sync", name: "Sync button", kind: "in", route: "/banking", act: (c) => c.click(T("button-sync-plaid")) },
  // ── Register
  { id: "reg-period-month", name: "Register: Month period", kind: "swap", route: "/transactions", act: (c) => c.click("button", { text: "Month" }) },
  { id: "reg-earlier", name: "Register: Earlier stepper", kind: "swap", route: "/transactions", act: (c) => c.click(T("register-prev")) },
  { id: "reg-account-chip", name: "Register: account filter chip", kind: "in", route: "/transactions", act: (c) => c.click(TP("register-tile-ext-card-a")) },
  { id: "reg-row-menu", name: "Register: row menu open", kind: "in", overlay: true, route: "/transactions", act: (c) => c.click(TP("button-row-menu")) },
  { id: "reg-row-menu-close", name: "Register: row menu close", kind: "in", overlay: true, route: "/transactions", setup: (c) => c.click(TP("button-row-menu")), act: (c) => c.key("Escape") },
  { id: "reg-add-open", name: "Register: Add dialog open", kind: "in", overlay: true, route: "/transactions", act: (c) => c.click(T("button-add-transaction")) },
  { id: "reg-add-close", name: "Register: Add dialog close", kind: "in", overlay: true, route: "/transactions", setup: (c) => c.click(T("button-add-transaction")), act: (c) => c.key("Escape") },
  // ── Cards
  { id: "cards-chip", name: "Cards: card filter chip", kind: "swap", route: "/amex", act: (c) => c.click("button", { text: "Platinum", nth: 0 }) },
  { id: "cards-month", name: "Cards: Month period", kind: "swap", route: "/amex", act: (c) => c.click("button", { text: "Month" }) },
  { id: "cards-earlier", name: "Cards: Earlier stepper", kind: "swap", route: "/amex", act: (c) => c.click('button[aria-label="Earlier"]') },
  { id: "cards-row-expand", name: "Cards: expand a row", kind: "push", route: "/amex", act: (c) => c.click(TP("cards-row-toggle")) },
  { id: "cards-select", name: "Cards: select a row", kind: "push", route: "/amex", act: (c) => c.click('[role="checkbox"]', { nth: 1 }) },
  { id: "cards-paymode-open", name: "Cards: pay mode panel open", kind: "push", route: "/amex", act: (c) => c.click(TP("amex-paymode-chip")) },
  { id: "cards-paymode-close", name: "Cards: pay mode panel close", kind: "push", route: "/amex", setup: (c) => c.click(TP("amex-paymode-chip")), act: (c) => c.key("Escape") },
  // ── Budget
  { id: "budget-next", name: "Budget: next month", kind: "swap", route: "/budget", act: (c) => c.click(T("button-next-month")) },
  { id: "budget-prev", name: "Budget: previous month", kind: "swap", route: "/budget", act: (c) => c.click(T("button-prev-month")) },
  { id: "budget-all", name: "Budget: All filter chip", kind: "in", route: "/budget", act: (c) => c.click("button", { text: "All" }) },
  { id: "budget-drill", name: "Budget: category drill", kind: "push", route: "/budget", act: (c) => c.click('[data-testid^="row-"]') },
  // ── Debt
  { id: "debt-paid-tab", name: "Debt: Paid off tab", kind: "in", route: "/debt", act: (c) => c.click("button", { text: "Paid off" }) },
  { id: "debt-open-tab", name: "Debt: Open tab", kind: "in", route: "/debt", setup: (c) => c.click("button", { text: "Paid off" }), act: (c) => c.click("button", { text: "Open" }) },
  { id: "debt-extra-chip", name: "Debt: extra chip popover", kind: "push", overlay: true, route: "/debt", act: (c) => c.click(T("chip-extra")) },
  { id: "debt-add-open", name: "Debt: Add debt dialog open", kind: "in", overlay: true, route: "/debt", act: (c) => c.click("button", { text: "Add debt" }) },
  { id: "debt-add-close", name: "Debt: Add debt dialog close", kind: "in", overlay: true, route: "/debt", setup: (c) => c.click("button", { text: "Add debt" }), act: (c) => c.key("Escape") },
  // ── Forecast
  { id: "fc-6m", name: "Forecast: 6 months range", kind: "swap", route: "/forecast", chart: true, act: (c) => c.click("button", { text: "6 months" }) },
  { id: "fc-30", name: "Forecast: 30 days range", kind: "swap", route: "/forecast", chart: true, act: (c) => c.click("button", { text: "30 days", nth: 0 }) },
  { id: "fc-lookback", name: "Forecast: Look back", kind: "push", route: "/forecast", chart: true, act: (c) => c.click(T("toggle-forecast-lookback")) },
  { id: "fc-cushion", name: "Forecast: cushion popover", kind: "push", overlay: true, route: "/forecast", act: (c) => c.click(T("chip-cushion")) },
  { id: "fc-day-select", name: "Forecast: pick a day", kind: "push", route: "/forecast", act: (c) => c.click(T("biggest-ahead-row"), { nth: 1 }) },
  { id: "fc-show-bills", name: "Forecast: Show bills", kind: "push", route: "/forecast", act: (c) => c.click(T("chart-show-bills")) },
  // ── Bills
  { id: "bills-by-size", name: "Bills: sort By size", kind: "swap", route: "/bills", act: (c) => c.click("button", { text: "By size" }) },
  { id: "bills-by-date", name: "Bills: sort By date", kind: "in", route: "/bills", act: (c) => c.click("button", { text: "By date" }) },
  { id: "bills-next", name: "Bills: next month", kind: "swap", route: "/bills", act: (c) => c.click(T("button-next-month")) },
  // ── Settings
  { id: "set-toggle", name: "Settings: Auto-categorize toggle", kind: "in", route: "/settings", act: (c) => c.click(T("auto-file")) },
  { id: "set-whats-new", name: "Settings: What's new Open", kind: "push", overlay: true, route: "/settings", act: (c) => c.click(T("settings-whats-new")) },
  { id: "set-appearance", name: "Settings: Appearance Light pick", kind: "in", route: "/settings", act: (c) => c.click('[role="radio"]', { text: "Light" }) },
];

// ── WALKING ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ROUTES = ["/home", "/watch", "/banking", "/transactions", "/amex", "/budget", "/debt", "/forecast", "/bills", "/settings"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pathOf = (p: Page) => new URL(p.url()).pathname;

async function makeCtx(page: Page, measuring: boolean): Promise<Ctx> {
  const c: Ctx = {
    page,
    async click(sel, opts = {}) {
      const loc = opts.text ? page.locator(sel, { hasText: opts.text }) : page.locator(sel);
      const target = loc.nth(opts.nth ?? 0);
      await target.waitFor({ state: "visible", timeout: 8000 });
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      if (!box) throw new Error(`no box for ${sel}`);
      if (measuring) await page.evaluate(() => (window as any).__rec?.mark?.());
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    },
    async key(k) {
      if (measuring) await page.evaluate(() => (window as any).__rec?.mark?.());
      await page.keyboard.press(k);
    },
    async js(fn) {
      if (measuring) await page.evaluate(() => (window as any).__rec?.mark?.());
      await page.evaluate(fn);
    },
    async go(route) {
      if (pathOf(page) === route) return;
      // reach a page the way a person does: through the links
      const hop = async (sel: string) => {
        const l = page.locator(sel).first();
        if (await l.count()) { await l.click(); await c.settle(); return true; }
        return false;
      };
      const top: Record<string, string> = { "/home": "topnav-overview", "/banking": "topnav-banking", "/amex": "topnav-cards", "/budget": "topnav-budget", "/debt": "topnav-debt", "/forecast": "topnav-forecast" };
      const sec: Record<string, [string, string]> = { "/watch": ["/home", "sectionnav-watch"], "/transactions": ["/banking", "sectionnav-transactions"], "/bills": ["/forecast", "sectionnav-bills"] };
      if (top[route]) { await hop(`[data-testid="${top[route]}"]`); return; }
      if (sec[route]) {
        if (pathOf(page) !== sec[route][0]) await c.go(sec[route][0]);
        await hop(`[data-testid="${sec[route][1]}"]`);
        return;
      }
      if (route === "/settings") {
        await page.locator('[data-testid="topnav-more"]').click();
        await page.locator('[role="menuitem"]', { hasText: "Settings" }).first().click();
        await c.settle();
        return;
      }
      throw new Error("no way to " + route);
    },
    async settle() {
      const start = Date.now();
      let quiet = 0;
      while (Date.now() - start < 9000) {
        const b = await page.evaluate(() => (window as any).__rec?.busy?.() ?? { inflight: 0, running: 0 });
        if (b.inflight === 0 && b.running === 0) quiet += 100; else quiet = 0;
        if (quiet >= 700) break;
        await sleep(100);
      }
    },
  };
  return c;
}

/** Main-area picture: the share of pixels that are the page ground. Decoded in a helper page so no image library is needed. */
async function groundShare(decoder: Page, shots: string[], ground: [number, number, number]): Promise<Array<[number, number]>> {
  return decoder.evaluate(
    async ([imgs, g]) => {
      const out: Array<[number, number]> = [];
      for (const b64 of imgs as string[]) {
        const img = new Image();
        img.src = "data:image/jpeg;base64," + b64;
        await img.decode();
        const cv = document.createElement("canvas");
        cv.width = img.width; cv.height = img.height;
        const cx = cv.getContext("2d")!;
        cx.drawImage(img, 0, 0);
        const d = cx.getImageData(0, 0, cv.width, cv.height).data;
        let n = 0, ink = 0;
        for (let i = 0; i < d.length; i += 16) {
          const dr = Math.abs(d[i]! - (g as number[])[0]!), dg = Math.abs(d[i + 1]! - (g as number[])[1]!), db = Math.abs(d[i + 2]! - (g as number[])[2]!);
          if (dr < 7 && dg < 7 && db < 7) n++;
          if (dr + dg + db > 60) ink++;
        }
        out.push([n / (d.length / 16), ink / (d.length / 16)]);
      }
      return out;
    },
    [shots, ground] as const,
  );
}

type Row = { id: string; name: string; kind: string; pass: boolean; fails: string[]; metrics: Record<string, unknown>; notes: string[] };

async function main() {
  const browser = await chromium.launch({ headless: true });
  const film = MODE === "film";
  const filmDir = join(OUT, "film-tmp");
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: THEME,
    reducedMotion: "no-preference",
    timezoneId: "America/Chicago",
    ...(film ? { recordVideo: { dir: filmDir, size: { width: 1440, height: 900 } } } : {}),
  });
  await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k as string, v as string); } catch { /* */ } }, ["h2:appearance", THEME]);
  await ctx.addInitScript(RECORDER);
  const page = await ctx.newPage();
  const decoder = await ctx.newPage();
  await decoder.goto("about:blank");
  await page.bringToFront();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 140)));
  await page.goto(BASE + "/home", { referer: BASE + "/home" });
  await page.waitForSelector('[data-testid="app-header"]', { timeout: 30000 });
  const c = await makeCtx(page, !film);
  await c.settle();
  // Warm every page once (chunks, data), the way a person who has been around the app finds it.
  for (const r of ROUTES) { await c.go(r); await c.settle(); await sleep(300); }
  await c.go("/home");
  await c.settle();

  const rows: Row[] = [];
  const list = CLICKS.filter((k) => !ONLY || ONLY.includes(k.id));
  for (const k of list) {
    const row: Row = { id: k.id, name: k.name, kind: k.kind, pass: true, fails: [], metrics: {}, notes: [] };
    try {
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      // a fresh page every time: leave and come back (the caches stay, open panels and menus do not)
      if (k.route && k.kind !== "page" && pathOf(page) === k.route) await c.go(k.route === "/home" ? "/watch" : "/home");
      if (k.route) await c.go(k.route);
      await c.settle();
      await page.evaluate(() => { const s = document.querySelector("[data-shell-scroller]"); if (s) (s as HTMLElement).scrollTop = 0; });
      await sleep(200);
      if (k.setup) { await k.setup(c); await c.settle(); await sleep(300); }
      if (film) {
        await k.act(c);
        await sleep(1700);
        rows.push(row);
        continue;
      }
      const shellBox = await page.evaluate(() => {
        const s = document.querySelector("[data-shell-scroller]");
        const r = s ? s.getBoundingClientRect() : { left: 0, top: 120, width: 1440, height: 780 };
        const bg = getComputedStyle(document.body).backgroundColor;
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), bg };
      });
      const clip = { x: shellBox.x, y: shellBox.y, width: shellBox.w, height: Math.min(shellBox.h, 900 - shellBox.y) };
      const m = /rgba?\((\d+), (\d+), (\d+)/.exec(shellBox.bg);
      let ground: [number, number, number] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [238, 240, 243];
      const shoot = async () => (await page.screenshot({ type: "jpeg", quality: 40, clip })).toString("base64");
      const beforeShot = await shoot();
      await page.evaluate((o) => (window as any).__rec.start(o), { kind: k.kind, after: k.kind === "swap" ? 1300 : 0 });
      const shots: Array<{ t: number; b: string }> = [];
      const t00 = Date.now();
      let stop = false;
      const loop = (async () => {
        while (!stop) {
          const b = await shoot();
          shots.push({ t: Date.now() - t00, b });
          await sleep(20);
        }
      })();
      const tClick = Date.now();
      try {
        await k.act(c);
        await sleep(Math.max(0, (k.kind === "swap" ? 2400 : 1500) - (Date.now() - tClick)));
      } finally {
        stop = true;
        await loop;
      }
      const delays: string[] = await page.evaluate(() => (window as any).__rec.delays());
      const rec = await page.evaluate(() => (window as any).__rec.stop());
      const afterShot = await shoot();
      const share = await groundShare(decoder, [beforeShot, afterShot, ...shots.map((s) => s.b)], ground);
      const [[sb, ib], [sa, ia], ...rest] = share as Array<[number, number]>;
      // a: blank = more than 97% ground while the picture before and after both had content. On a page change a DIP counts too:
      // the ink (text, bars, the navy tile) of a frame falling under 60% of the poorer of the two pages is a beat where
      // the old page has gone and the new one has not arrived; a true cross-fade never goes below that line.
      const sm = rest.map((r) => r[0]);
      const blankFrames = sm.filter((s) => s > 0.97).length;
      // (the picture taken just after the click counts as 'before' too: a click on a link far down the page scrolls it first)
      const floor = Math.min(ib, ia, rest[0]?.[1] ?? ib) * 0.6;
      const dipFrames = k.kind === "page" && Math.min(ib, ia, rest[0]?.[1] ?? ib) > 0.05 ? rest.filter((r) => r[1] < floor).length : 0;
      row.metrics["groundMax%"] = Math.round(Math.max(...sm, 0) * 100);
      row.metrics["ink b/a%"] = `${Math.round(ib * 1000) / 10}/${Math.round(ia * 1000) / 10}`;
      row.metrics["inkMin%"] = Math.round(Math.min(...rest.map((r) => r[1]), 1) * 1000) / 10;
      row.metrics["shots"] = sm.length;
      if (sb <= 0.97 && sa <= 0.97 && blankFrames > 0) {
        mkdirSync(join(OUT, "dips", k.id), { recursive: true });
        shots.forEach((sh, i) => writeFileSync(join(OUT, "dips", k.id, `${String(i).padStart(2, "0")}-${sh.t}ms-ground${Math.round(rest[i]![0] * 100)}.jpg`), Buffer.from(sh.b, "base64")));
        row.fails.push("a");
        row.notes.push(`a: ${blankFrames} shot(s) are over 97% page ground`);
      }
      else if (dipFrames > 0) {
        mkdirSync(join(OUT, "dips", k.id), { recursive: true });
        shots.forEach((sh, i) => writeFileSync(join(OUT, "dips", k.id, `${String(i).padStart(2, "0")}-${sh.t}ms-ink${Math.round(rest[i]![1] * 1000) / 10}.jpg`), Buffer.from(sh.b, "base64")));
        row.fails.push("a"); row.notes.push(`a: ${dipFrames} shot(s) below 60% of the pages' content`); }
      row.metrics["blank"] = blankFrames + dipFrames;
      // b
      const push = k.kind === "push";
      const bad: string[] = [];
      let worst = 0;
      for (const n of rec.nodes as any[]) {
        const lim = n.limit;
        const shown = n.still || n.portal;
        if (n.devX > lim) { bad.push(`${n.tag} "${n.key}" sideways ${n.devX}`); worst = Math.max(worst, n.devX); }
        // a click that opens or removes content may push what is below it, but only by gliding: never a snap in one frame
        if (n.total > 24 && n.jump > 24 && n.jump > n.total * 0.6) { bad.push(`${n.tag} "${n.key}" snaps ${n.jump} in one frame`); worst = Math.max(worst, n.jump); }
        if (!push && n.dev > lim && shown) { bad.push(`${n.tag} "${n.key}" ${n.before ? "moved" : "arrived moving"} ${n.dev}`); worst = Math.max(worst, n.dev); }
      }
      // the page you leave and the page you arrive on travel as whole-page pictures: read their keyframes
      for (const a of rec.anims as any[]) {
        if (!(a.pseudo || a.inMain)) continue;
        const moves = (a.kf as any[]).some((f) => [f.t, f.tr].some((v) => typeof v === "string" && /translate/.test(v) && !/translate(Y|X|3d)?\((0|0px|0%)(,\s*0(px)?)?\)/.test(v) && v !== "none"));
        if (moves && !a.indicator && (!a.inPortal || false) && a.duration > 0) { bad.push(`animation ${a.name} ${a.pseudo || a.tag} travels`); worst = Math.max(worst, 9); }
      }
      row.metrics["moveWorstPx"] = worst;
      if (bad.length) { row.fails.push("b"); row.notes.push(...bad.slice(0, 4).map((x) => "b: " + x)); }
      // c
      const dly = (rec.anims as any[]).filter((a) => a.delay > 0 && (a.pseudo || (a.inMain && !a.indicator)) );
      const dl = [...dly.map((a) => `${a.type} ${a.name} ${a.pseudo || a.tag} ${a.delay}ms`), ...delays];
      row.metrics["delays"] = dl.length;
      if (dl.length) { row.fails.push("c"); row.notes.push(...dl.slice(0, 3).map((x) => "c: " + x)); }
      // d
      // a chart's first draw on a page change may run to 900 ms; everything else must be done by 700
      // (a switch that waits for its answer is judged 1300 ms in: the old picture is held until the answer lands, then fades)
      const lim = k.kind === "swap" ? 1300 : 700;
      const CHART = /lineDraw|markIn|areaDraw|draw/i;
      const at900 = new Set(((rec.running[k.kind === "swap" ? "1300" : "900"] ?? []) as any[]).map((x) => `${x.type}|${x.name}|${x.key}|${x.cls}`));
      const run = ((rec.running[String(lim)] ?? []) as any[]).filter((x) => !(k.kind === "page" && CHART.test(x.name || "") && !at900.has(`${x.type}|${x.name}|${x.key}|${x.cls}`)));
      const linger = run.filter((x) => x.iterations !== "inf" && x.iterations !== Infinity && !/spin|pulse|skeleton|shimmer/i.test(`${x.name} ${x.cls}`) && !x.chrome);
      const lingerPage = k.kind === "page" ? linger.filter((x) => x.name || x.pseudo) : linger;
      row.metrics["running@" + lim] = lingerPage.length;
      if (lingerPage.length) { row.fails.push("d"); row.notes.push(...lingerPage.slice(0, 3).map((x) => `d: ${x.type} ${x.name || ""} ${x.pseudo || x.tag || ""}`)); }
      // e
      const cls = (rec.shifts as number[]).reduce((s, v) => s + v, 0);
      row.metrics["CLS"] = +cls.toFixed(3);
      if (cls > 0.01 && !push && k.kind !== "swap") { row.fails.push("e"); }
      // f
      if (k.kind !== "page") {
        const rp = (rec.anims as any[]).filter((a) => a.startAfterClick && a.inMain && !a.indicator && !a.inPortal && a.key && a.sameKeyBefore && a.type !== "CSSTransition" && !/^roll(In|Out)$/.test(a.name) && (a.kf as any[]).some((f) => f.o !== undefined || f.t));
        row.metrics["replays"] = rp.length;
        if (rp.length) { row.fails.push("f"); row.notes.push(...rp.slice(0, 3).map((x) => `f: ${x.name || x.type} on ${x.tag} "${x.key}"`)); }
      }
      row.metrics["maxFrameGapMs"] = Math.round(rec.maxGap);
      row.metrics["motion"] = rec.dataMotion || "full";
    } catch (e) {
      row.fails.push("error");
      row.notes.push(String(e).split("\n")[0]!.slice(0, 160));
    }
    row.pass = row.fails.length === 0;
    rows.push(row);
    console.log(`${row.pass ? "PASS" : "FAIL"} ${k.id.padEnd(26)} ${row.fails.join("") || "-"}  ${JSON.stringify(row.metrics)}`);
    for (const n of row.notes) console.log("      " + n);
  }
  if (film) {
    const v = page.video();
    await ctx.close();
    const p = await v?.path();
    if (p && process.env["FILM"]) { mkdirSync(dirname(process.env["FILM"]), { recursive: true }); renameSync(p, process.env["FILM"]); console.log("film", process.env["FILM"]); }
    await browser.close();
    return;
  }
  await browser.close();
  const fails = rows.filter((r) => !r.pass);
  const md = [
    `# Smooth clicks, ${LABEL} (${THEME}, ${BASE})`,
    "",
    "| click | result | failed rules | worst move px | running@700 | CLS | blank shots | notes |",
    "|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.name} | ${r.pass ? "pass" : "FAIL"} | ${r.fails.join(" ") || "-"} | ${r.metrics["moveWorstPx"] ?? ""} | ${r.metrics["running@700"] ?? r.metrics["running@900"] ?? ""} | ${r.metrics["CLS"] ?? ""} | ${r.metrics["blank"] ?? ""} | ${r.notes.slice(0, 2).join("; ").replace(/\|/g, "/")} |`),
    "",
    `${rows.length - fails.length}/${rows.length} clicks pass.`,
    errors.length ? `page errors: ${errors.slice(0, 3).join(" | ")}` : "",
  ].join("\n");
  writeFileSync(join(OUT, `smooth-${LABEL}.md`), md);
  writeFileSync(join(OUT, `smooth-${LABEL}.json`), JSON.stringify(rows, null, 1));
  console.log(`\n${rows.length - fails.length}/${rows.length} clicks pass`);
  if (fails.length) process.exit(1);
}
void main();
