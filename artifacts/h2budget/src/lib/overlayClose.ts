/**
 * ⭐ A CLOSING OVERLAY NEVER EATS A CLICK. A modal (Radix dialog, alert dialog, sheet) leaves on a 400 ms fade, and for that whole time
 * Radix keeps `pointer-events: none` on <body> (it lets go only when the content unmounts), so a click on the page behind, such as
 * the very figure that opens it again, was swallowed. The moment a modal says `data-state="closed"` the page is clickable again: the
 * leaving picture itself is already `pointer-events: none` (index.css), and a new open simply reverses the leave (Radix Presence).
 * One observer for every modal in the app; installed once from main.tsx.
 */
let installed = false;
export function installClosingReleasesClicks(): void {
  if (installed || typeof document === "undefined" || typeof MutationObserver === "undefined") return;
  installed = true;
  new MutationObserver((list) => {
    for (const m of list) {
      const t = m.target as HTMLElement;
      if (t.getAttribute("data-state") === "closed" && (t.getAttribute("role") === "dialog" || t.getAttribute("role") === "alertdialog") && document.body.style.pointerEvents === "none" && !document.querySelector('[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"]')) {
        document.body.style.pointerEvents = "";
      }
    }
  }).observe(document.body, { attributes: true, attributeFilter: ["data-state"], subtree: true });
}
