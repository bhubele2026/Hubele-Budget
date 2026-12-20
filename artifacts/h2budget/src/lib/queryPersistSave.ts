import type { QueryClient } from "@tanstack/react-query";
import {
  MAX_AGE_MS,
  MAX_ENTRY_BYTES,
  MAX_STORE_BYTES,
  PERSIST_KEY,
  goodEntry,
  isFetchedAnswer,
  isRestoredUnconfirmed,
  persistable,
  persistenceRetired,
  readStore,
  type PersistedEntry,
  type PersistedStore,
} from "./queryPersist";
import { householdToday } from "@/lib/householdDay";
import { readHintedUser } from "./queryPersist";
import { APP_VERSION } from "./version";

/**
 * (PERF) THE WRITING HALF of `queryPersist.ts` (lazy: the landing never carries it).
 *
 * `persistQueries(qc, userId)` keeps the device's copy in step with the query cache, for `userId`:
 *   - an answer is written only when a FETCH produced it (not `setQueryData`, an optimistic edit or a painted copy),
 *     it is allowed (`persistable`), it is not marked stale, and it is small enough to be a first screen;
 *   - a query that a write marked stale is REMOVED from the copy: a value a mutation invalidated never comes back;
 *   - after ANY successful write (mutation), every restored answer the server has not confirmed this visit is
 *     removed too (it may be what the write changed), and the page's own invalidations do the rest;
 *   - answers older than a day are removed, and the store never grows past its cap (oldest answers go first);
 *   - saves are batched (a few seconds after the last change) and flushed when the tab is hidden or closed;
 *   - another person's copy is never merged into: a store for someone else is replaced.
 * Returns the unsubscribe (which also flushes once).
 */
const SAVE_DELAY_MS = 2_500;

export function persistQueries(
  qc: QueryClient,
  userId: string,
  now: () => number = Date.now,
  /** Who is signed in on this device RIGHT NOW (another tab may have signed out or switched): the copy is written only for them. */
  currentUser: () => string | null = readHintedUser,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A write has succeeded since this page opened: unconfirmed restored answers are no longer trusted on disk. */
  let wrote = false;
  let stopped = false;
  const flush = () => {
    timer = undefined;
    if (stopped || persistenceRetired()) return;
    // Two tabs: tab 2 signed out (or became someone else); this tab's hide/close flush must not write person A back.
    if (currentUser() !== userId) {
      stopped = true;
      return;
    }
    try {
      const t = now();
      const prior = readStore(localStorage.getItem(PERSIST_KEY), t, APP_VERSION);
      const mine = prior && prior.u === userId ? prior : null;
      const byHash = new Map<string, PersistedEntry>();
      // What is already kept (this person, this build): age-checked and allow-checked again.
      for (const e of mine?.e ?? []) {
        if (!goodEntry(e, t)) continue;
        const q = qc.getQueryCache().find({ queryKey: e.k, exact: true });
        // Marked stale by a write (not by being restored), or a restored answer after a write: gone.
        if (q) {
          const unconfirmed = isRestoredUnconfirmed(q.queryHash, q.state.dataUpdatedAt);
          if (q.state.isInvalidated && !unconfirmed) continue;
          if (unconfirmed && wrote) continue;
        } else if (wrote) {
          continue; // not in memory and a write has happened: nothing says it is still true
        }
        byHash.set(q?.queryHash ?? JSON.stringify(e.k), e);
      }
      // What the cache holds now.
      for (const q of qc.getQueryCache().getAll()) {
        const s = q.state;
        const stored = byHash.get(q.queryHash);
        if (!persistable(q.queryKey)) continue;
        if (s.status !== "success" || s.data === undefined || s.data === null) continue;
        if (s.isInvalidated) {
          if (!isRestoredUnconfirmed(q.queryHash, s.dataUpdatedAt)) byHash.delete(q.queryHash);
          continue;
        }
        if (isRestoredUnconfirmed(q.queryHash, s.dataUpdatedAt)) continue;
        if (t - s.dataUpdatedAt >= MAX_AGE_MS) continue;
        if (stored && stored.t >= s.dataUpdatedAt) continue;
        // Only an answer the server gave: a copy painted by hand (setQueryData) or an optimistic edit has no fetch behind it.
        if (!isFetchedAnswer(q.queryHash, s.dataUpdatedAt)) {
          // …and a key hand-set AFTER the stored copy (a "We paid it" write) makes the stored copy a lie: it goes.
          if (stored && s.dataUpdatedAt > stored.t) byHash.delete(q.queryHash);
          continue;
        }
        let size = 0;
        try {
          size = JSON.stringify(s.data).length;
        } catch {
          continue;
        }
        if (size > MAX_ENTRY_BYTES) {
          byHash.delete(q.queryHash);
          continue;
        }
        byHash.set(q.queryHash, { k: q.queryKey as PersistedEntry["k"], d: s.data, t: s.dataUpdatedAt });
      }
      // Newest first; stop adding at the cap.
      const entries = [...byHash.values()].sort((a, b) => b.t - a.t);
      const kept: PersistedEntry[] = [];
      let total = 200;
      for (const e of entries) {
        const len = JSON.stringify(e).length + 1;
        if (total + len > MAX_STORE_BYTES - 50_000) continue;
        total += len;
        kept.push(e);
      }
      const store: PersistedStore = { v: 1, b: APP_VERSION, u: userId, w: t, d: householdToday(new Date(t)), e: kept };
      if (kept.length === 0) localStorage.removeItem(PERSIST_KEY);
      else localStorage.setItem(PERSIST_KEY, JSON.stringify(store));
    } catch {
      // Full or blocked: drop our copy rather than leave a half one; the next open simply waits for the server.
      try {
        localStorage.removeItem(PERSIST_KEY);
      } catch {
        /* nothing kept */
      }
    }
  };
  const later = () => {
    if (stopped || timer !== undefined) return;
    timer = setTimeout(flush, SAVE_DELAY_MS);
  };
  const flushNow = () => {
    if (timer !== undefined) clearTimeout(timer);
    flush();
  };

  const offQueries = qc.getQueryCache().subscribe((e) => {
    if (e.type === "removed") return later();
    if (e.type !== "updated") return;
    const a = e.action.type;
    if (a === "success" || a === "invalidate") later();
  });
  const offMutations = qc.getMutationCache().subscribe((e) => {
    if (e.type === "updated" && e.action.type === "success") {
      wrote = true;
      // The write's own invalidations land next; drop what is unconfirmed straight away, so a closed tab keeps none of it.
      flushNow();
    }
  });
  const onHide = () => {
    if (document.visibilityState === "hidden") flushNow();
  };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", flushNow);
  later();

  return () => {
    offQueries();
    offMutations();
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", flushNow);
    if (timer !== undefined) clearTimeout(timer);
    stopped = true;
  };
}
