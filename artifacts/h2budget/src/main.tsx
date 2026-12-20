import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { bootTheme } from "./lib/theme";
import { installClosingReleasesClicks } from "./lib/overlayClose";
import { markReady, observeWebVitals } from "./lib/perfMarks";

// (PERF-0) LCP, CLS and INP kept in window.__h2perf; nothing is sent.
observeWebVitals();
markReady("h2:entry-eval");

// Light or dark, before the first render (index.html already put it on <html>
// for the first paint; this takes over and follows the device and the clock).
bootTheme();

// (Every click glides) Lighter motion on a computer that measured slow before (lib/motion-probe.ts): its own small chunk,
// read at once — the landing's entry graph has no room for it.
void import("./lib/motion-probe").then((m) => m.startMotionMode()).catch(() => {});

// (Self-heal) After a deploy the JS chunk filenames change; an already-open tab
// still asks for an OLD chunk that now 404s ("Failed to fetch dynamically
// imported module"). Auto-reload ONCE to pull the fresh build so the user never
// sees a stale-chunk error. A 10s timestamp guard prevents a reload loop if the
// import is genuinely broken (not just stale), while still self-healing future
// deploys.
const RELOAD_KEY = "h2:chunk-reload-at";
function reloadForStaleChunk() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 10_000) return; // just reloaded → don't loop
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    /* sessionStorage unavailable — fall through to a single reload */
  }
  window.location.reload();
}

// Vite fires this when a <link rel="modulepreload"> / dynamic import fails.
window.addEventListener("vite:preloadError", (e) => {
  e.preventDefault();
  reloadForStaleChunk();
});

// React.lazy import() failures surface as unhandled rejections.
window.addEventListener("unhandledrejection", (e) => {
  const msg = String(
    (e.reason && (e.reason.message ?? e.reason)) ?? "",
  );
  if (
    /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
      msg,
    )
  ) {
    reloadForStaleChunk();
  }
});

const container = document.getElementById("root")!;

// The static pre-hydration shell in index.html lives inside #root so it paints
// with zero JavaScript. Clear it explicitly before mounting rather than relying
// on createRoot to tidy up: this is a client render, not a hydration, and
// leaving the placeholder in the container is how you end up with two navy
// bands stacked for a frame.
container.replaceChildren();

installClosingReleasesClicks();
createRoot(container).render(<App />);
