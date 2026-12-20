/**
 * ⭐ A CLOSING OVERLAY NEVER EATS A CLICK. Radix keeps a modal layer mounted for its whole exit animation, and for that time it
 * holds the page: `pointer-events: none` on <body>, `aria-hidden` on everything outside (and the scrim itself carries an inline
 * `pointer-events: auto`, which is why index.css lets a leaving layer say `none !important`). The moment a layer says
 * `data-state="closed"` this gives the page back: body clicks restored, outside content visible to assistive tech again. If the same
 * layer is opened again before it has left (Radix Presence reverses the leave, it never remounts), the holds come back exactly as
 * they were. One observer for every overlay in the app (dialogs, alert dialogs, sheets, the details pop-up, popovers, menus,
 * the category picker, selects); installed once from main.tsx.
 */
const LAYER = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';
const OPEN_LAYER = LAYER.split(",").map((s) => `${s}[data-state="open"]`).join(",");

let installed = false;
export function installClosingReleasesClicks(): void {
  if (installed || typeof document === "undefined" || typeof MutationObserver === "undefined") return;
  installed = true;
  let releasedPE = false;
  let hidden: Array<{ el: Element; aria: string | null }> = [];
  const release = () => {
    if (document.body.style.pointerEvents === "none") {
      document.body.style.pointerEvents = "";
      releasedPE = true;
    }
    for (const el of Array.from(document.querySelectorAll("[data-aria-hidden]"))) {
      hidden.push({ el, aria: el.getAttribute("aria-hidden") });
      el.removeAttribute("aria-hidden");
    }
  };
  const restore = () => {
    if (releasedPE) document.body.style.pointerEvents = "none";
    releasedPE = false;
    for (const h of hidden) if (h.el.isConnected && h.aria != null) h.el.setAttribute("aria-hidden", h.aria);
    hidden = [];
  };
  new MutationObserver((list) => {
    for (const m of list) {
      const t = m.target as HTMLElement;
      if (!t.matches?.(LAYER)) continue;
      const state = t.getAttribute("data-state");
      if (state === "closed" && !document.querySelector(OPEN_LAYER)) release();
      else if (state === "open" && (releasedPE || hidden.length)) restore();
    }
  }).observe(document.body, { attributes: true, attributeFilter: ["data-state"], subtree: true });
}
