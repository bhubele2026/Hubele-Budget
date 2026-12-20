import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { getGetSpineQueryKey, getListDebtsQueryKey } from "@workspace/api-client-react";
import { onWriteSuccess } from "./mutationInvalidation";

const fresh = async () => {
  vi.resetModules();
  return { p: await import("./queryPersist"), save: await import("./queryPersistSave") };
};
const SPINE = getGetSpineQueryKey();
const DEBTS = getListDebtsQueryKey();
const TXNS = ["/api/transactions", { from: "", to: "", limit: 100 }] as const; // open-ended: never kept
const BUDGET = ["/api/budget/months/2026-12-01"] as const;
const stored = (key: string) => JSON.parse(localStorage.getItem(key)!);
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function visit(userId = "user_a") {
  const m = await fresh();
  const qc = client();
  m.p.trackFetched(qc);
  await qc.fetchQuery({ queryKey: SPINE, queryFn: async () => ({ bank: "10" }) });
  await qc.fetchQuery({ queryKey: DEBTS, queryFn: async () => [{ id: 1 }] });
  await qc.fetchQuery({ queryKey: BUDGET, queryFn: async () => ({ lines: [] }) });
  await qc.fetchQuery({ queryKey: TXNS, queryFn: async () => [{ merchant: "x" }] });
  const stop = m.save.persistQueries(qc, userId);
  vi.advanceTimersByTime(3000);
  return { m, qc, stop };
}

describe("what may sit on disk", () => {
  it("allows a page's first screen and nothing else", async () => {
    const { p } = await fresh();
    const yes = [
      ["/api/spine"], ["/api/budget/months/2026-12-01"], ["/api/categorization/review", "count"],
      ["/api/transactions", { from: "2026-12-01", to: "2026-12-31", limit: 100 }],
      ["/api/amex/summary", { accountId: "all", from: "2026-12-13", to: "2026-12-19" }], ["/api/watch"],
    ];
    const no = [
      ["/api/transactions", { from: "", to: "", limit: 100 }], ["/api/transactions", { from: "a", to: "b", limit: 5000 }],
      ["/api/transactions", { from: "a", to: "b", limit: 50, search: "x" }], ["/api/transactions"],
      ["/api/categorization/review"], ["/api/categorization/review", "rows"], ["/api/mapping-rules"],
      ["/api/review/proposals"], ["/api/watch/ask/history"], ["/api/watch/ask"],
      ["/api/whats-new/me"], ["/api/budget/months/2026-12-01/rows"], ["/api/amex/summary/rows"], ["infinite", "/api/transactions/ledger"],
      ["/api/plaid/link-token"], [], [5],
    ];
    for (const k of yes) expect(p.persistable(k), JSON.stringify(k)).toBe(true);
    for (const k of no) expect(p.persistable(k), JSON.stringify(k)).toBe(false);
  });
});

describe("the device's copy of the last visit", () => {
  it("keeps only the allowed first screens, for one person, and never a raw transaction list", async () => {
    const { m, stop } = await visit();
    const s = stored(m.p.PERSIST_KEY);
    expect(s.u).toBe("user_a");
    expect(s.v).toBe(1);
    const urls = s.e.map((e: { k: unknown[] }) => e.k[0]).sort();
    expect(urls).toEqual(["/api/budget/months/2026-12-01", "/api/debts", "/api/spine"]);
    expect(JSON.stringify(s)).not.toContain("merchant");
    stop();
  });

  it("puts the answers back before the first render, marked stale, as old as they are, and does not write them back as fresh", async () => {
    const { m, stop } = await visit();
    stop();
    const before = localStorage.getItem(m.p.PERSIST_KEY);
    const next = await fresh();
    const qc2 = client();
    next.p.trackFetched(qc2);
    expect(next.p.restoreQueries(qc2)).toBe(3);
    expect(qc2.getQueryData(SPINE)).toEqual({ bank: "10" });
    expect(qc2.getQueryState(SPINE)!.isInvalidated).toBe(true);
    expect(next.p.restoredUserId()).toBe("user_a");
    const stop2 = next.save.persistQueries(qc2, "user_a");
    vi.advanceTimersByTime(3000);
    stop2();
    const after = JSON.parse(localStorage.getItem(next.p.PERSIST_KEY)!);
    expect(after.e.map((e: { t: number }) => e.t).sort()).toEqual(JSON.parse(before!).e.map((e: { t: number }) => e.t).sort());
  });

  it("a restored answer is asked for again by the page that mounts it (background refetch)", async () => {
    const { stop } = await visit();
    stop();
    const next = await fresh();
    const qc2 = client();
    next.p.restoreQueries(qc2);
    const fn = vi.fn(async () => ({ bank: "12" }));
    const { QueryObserver } = await import("@tanstack/react-query");
    const o = new QueryObserver(qc2, { queryKey: SPINE, queryFn: fn, staleTime: 60 * 60_000 });
    const seen: unknown[] = [];
    const off = o.subscribe((r) => seen.push(r.data));
    expect(o.getCurrentResult().data).toEqual({ bank: "10" }); // at once
    await vi.waitFor(() => expect(fn).toHaveBeenCalledTimes(1)); // asked again though staleTime is an hour
    await vi.waitFor(() => expect(qc2.getQueryData(SPINE)).toEqual({ bank: "12" }));
    off();
  });

  it("is dropped on sign-out and when the build changes", async () => {
    const { m, stop } = await visit();
    stop();
    const other = await fresh();
    const qc2 = client();
    expect(other.p.restoreQueries(qc2, Date.now(), "another-build")).toBe(0);
    expect(localStorage.getItem(m.p.PERSIST_KEY)).toBeNull();
    const v = await visit();
    v.stop();
    expect(localStorage.getItem(v.m.p.PERSIST_KEY)).not.toBeNull();
    v.m.p.dropPersisted();
    expect(localStorage.getItem(v.m.p.PERSIST_KEY)).toBeNull();
    expect(v.m.p.restoredUserId()).toBeNull();
  });

  it("a tab whose build is no longer the served one wipes the copy and writes nothing more", async () => {
    const { m, qc, stop } = await visit();
    expect(localStorage.getItem(m.p.PERSIST_KEY)).not.toBeNull();
    m.p.retirePersistence();
    expect(localStorage.getItem(m.p.PERSIST_KEY)).toBeNull();
    await qc.fetchQuery({ queryKey: SPINE, queryFn: async () => ({ bank: "11" }), staleTime: 0 });
    vi.advanceTimersByTime(3000);
    expect(localStorage.getItem(m.p.PERSIST_KEY)).toBeNull();
    stop();
  });

  it("never mixes people: another person's store is replaced, not merged into", async () => {
    const a = await visit("user_a");
    a.stop();
    const m = await fresh();
    const qc = client();
    m.p.trackFetched(qc);
    await qc.fetchQuery({ queryKey: SPINE, queryFn: async () => ({ bank: "99" }) });
    const stop = m.save.persistQueries(qc, "user_b");
    vi.advanceTimersByTime(3000);
    stop();
    const s = stored(m.p.PERSIST_KEY);
    expect(s.u).toBe("user_b");
    expect(s.e).toHaveLength(1);
  });

  it("answers older than a day are not restored", async () => {
    const { m, stop } = await visit();
    stop();
    vi.setSystemTime(Date.now() + m.p.MAX_AGE_MS + 1000);
    const next = await fresh();
    const qc2 = client();
    expect(next.p.restoreQueries(qc2)).toBe(0);
    expect(qc2.getQueryData(SPINE)).toBeUndefined();
  });

  it.each([
    ["not json", "{nope"],
    ["wrong shape", JSON.stringify({ v: 1, e: "x" })],
    ["wrong version", JSON.stringify({ v: 2, b: "dev", u: "a", e: [] })],
    ["no person", JSON.stringify({ v: 1, b: "dev", u: "", e: [] })],
    ["entries that are not entries", JSON.stringify({ v: 1, b: "dev", u: "a", w: 1, e: [null, 5, { k: "x" }, { k: ["/api/spine"], d: null, t: 1 }] })],
  ])("a corrupt store (%s) opens as a normal load", async (_n, raw) => {
    const { p } = await fresh();
    localStorage.setItem(p.PERSIST_KEY, raw);
    const qc = client();
    expect(p.restoreQueries(qc)).toBe(0);
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
  });

  it("an over-sized store is not read, and blocked storage never throws", async () => {
    const { p } = await fresh();
    localStorage.setItem(p.PERSIST_KEY, "x".repeat(p.MAX_STORE_BYTES + 1));
    expect(p.restoreQueries(client())).toBe(0);
    expect(localStorage.getItem(p.PERSIST_KEY)).toBeNull();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(p.restoreQueries(client())).toBe(0);
  });

  it("an entry that is a list, not a first screen, is left out, and a full disk drops the copy without throwing", async () => {
    const m = await fresh();
    const qc = client();
    m.p.trackFetched(qc);
    await qc.fetchQuery({ queryKey: DEBTS, queryFn: async () => ({ big: "y".repeat(m.p.MAX_ENTRY_BYTES + 10) }) });
    await qc.fetchQuery({ queryKey: SPINE, queryFn: async () => ({ ok: 1 }) });
    const stop = m.save.persistQueries(qc, "user_a");
    vi.advanceTimersByTime(3000);
    expect(stored(m.p.PERSIST_KEY).e.map((e: { k: string[] }) => e.k[0])).toEqual(["/api/spine"]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    qc.setQueryData(SPINE, { ok: 2 });
    await qc.invalidateQueries({ queryKey: SPINE, refetchType: "none" });
    await qc.fetchQuery({ queryKey: SPINE, queryFn: async () => ({ ok: 3 }), staleTime: 0 });
    expect(() => vi.advanceTimersByTime(3000)).not.toThrow();
    stop();
  });

  it("a hand-set value (an optimistic edit, a painted copy) is never written as if the server said it", async () => {
    const m = await fresh();
    const qc = client();
    m.p.trackFetched(qc);
    qc.setQueryData(SPINE, { bank: "optimistic" });
    const stop = m.save.persistQueries(qc, "user_a");
    vi.advanceTimersByTime(3000);
    stop();
    expect(localStorage.getItem(m.p.PERSIST_KEY)).toBeNull();
  });
});

describe("a write beats what was kept", () => {
  it("a query a write marks stale leaves the copy; a restored answer the server has not confirmed leaves it after ANY write", async () => {
    const { stop } = await visit();
    stop();
    const next = await fresh();
    const qc2 = client();
    next.p.trackFetched(qc2);
    next.p.restoreQueries(qc2);
    const stop2 = next.save.persistQueries(qc2, "user_a");
    // A page confirms one of them this visit.
    await qc2.fetchQuery({ queryKey: DEBTS, queryFn: async () => [{ id: 2 }], staleTime: 0 });
    vi.advanceTimersByTime(3000);
    expect(stored(next.p.PERSIST_KEY).e).toHaveLength(3);
    // A successful write (App.tsx's mutationCache runs the central rule, then the success event follows).
    const mut = new MutationObserver(qc2, { mutationFn: async () => "ok", onSuccess: () => onWriteSuccess(qc2, {}) });
    await mut.mutate();
    await vi.waitFor(() => expect(qc2.getMutationCache().getAll()[0]!.state.status).toBe("success"));
    // The central rule marks the spine stale; the unconfirmed restored budget month is dropped; the confirmed debts stay.
    const left = stored(next.p.PERSIST_KEY).e.map((e: { k: string[] }) => e.k[0]).sort();
    expect(left).toEqual(["/api/debts"]);
    stop2();
  });

  it("a page's own invalidation removes the answer from disk at the next save", async () => {
    const m = await fresh();
    const qc = client();
    m.p.trackFetched(qc);
    await qc.fetchQuery({ queryKey: DEBTS, queryFn: async () => [{ id: 1 }] });
    const stop = m.save.persistQueries(qc, "user_a");
    vi.advanceTimersByTime(3000);
    expect(stored(m.p.PERSIST_KEY).e).toHaveLength(1);
    await qc.invalidateQueries({ queryKey: DEBTS, refetchType: "none" });
    vi.advanceTimersByTime(3000);
    expect(localStorage.getItem(m.p.PERSIST_KEY)).toBeNull();
    stop();
  });

  it("the mutation's own invalidation list still names the spine (a restored spine cannot outlive a write)", () => {
    const qc = client();
    qc.setQueryData(SPINE, { bank: "1" });
    onWriteSuccess(qc, {});
    expect(qc.getQueryState(SPINE)!.isInvalidated).toBe(true);
  });
});
