/**
 * (D6) Old deep links used `/forecast#bucket` (the Review bucket) and `/forecast#register`. The review list now lives on
 * Reconcile (`/banking`, "Planned items"); `#bucket` goes there. (2026-12-18: the `/review` page is gone.) Returns the
 * route to send the address to, or null when the hash names nothing that moved.
 */
export function hashTabRedirect(hash: string): string | null {
  return hash === "#bucket" ? "/banking" : null;
}
