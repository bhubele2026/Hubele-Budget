// (PERF) THE PAGES' ANSWERS, BUILT IN THE BACKGROUND (see lib/responseCache.ts and lib/ledgerRewarm.ts).
//
// After the ledger re-warm (boot, a write that went quiet, the day turning over) the server asks ITS OWN API for what the
// pages ask first, once per household member, so the first open finds each answer already kept. It goes through the
// real routes (same code, same key, same bytes) over loopback with the in-memory internal identity
// (lib/internalCaller.ts). It stops the moment a live request arrives. `PAGE_WARM=off` turns it off.
import { pool } from "@workspace/db";
import { householdTodayISO } from "./householdClock";
import { internalHeaders } from "./internalCaller";
import { liveRequestsInFlight } from "./requestTiming";

export const pageWarmEnabled = (): boolean =>
  (process.env.PAGE_WARM ?? "").trim().toLowerCase() !== "off" && !process.env.VITEST && !!process.env.PORT;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The GETs the pages open with, for the household's today (the same parameters the web app builds). */
export function pageWarmPaths(today: string): string[] {
  const t = new Date(`${today}T12:00:00Z`);
  const first = `${today.slice(0, 7)}-01`;
  const sunday = new Date(t.getTime() - t.getUTCDay() * 86_400_000);
  const saturday = new Date(sunday.getTime() + 6 * 86_400_000);
  const weeks = [...new Set([iso(t), iso(saturday)])];
  const src = "source=amex%2Cplaid%3Aamex%2Cplaid%3Aapple-card%2Capple-card";
  return [
    "/spine",
    "/plaid/items",
    "/settings",
    "/budget/weekly-split",
    "/budget/categories",
    "/avalanche/extra",
    "/avalanche/settings",
    "/avalanche/weekly",
    "/forecast/cash-signal?horizonDays=90",
    "/forecast?days=90",
    "/categorization/review/count",
    "/banking/needs-you",
    `/banking/review?from=${first}&to=${today}&rowsPerBucket=25`,
    `/budget/months/${first}`,
    `/budget/picture?month=${today.slice(0, 7)}`,
    ...weeks.flatMap((to) => [
      `/amex/summary?accountId=all&from=${iso(sunday)}&to=${to}&rowsPerGroup=50`,
      `/transactions?limit=100&from=${iso(sunday)}&to=${to}&${src}`,
    ]),
  ];
}

/** Ask for each page answer for each member of the household; returns how many were asked. Gives up when a request arrives. */
export async function warmPages(householdId: string): Promise<boolean> {
  if (!pageWarmEnabled()) return true;
  const { rows } = await pool.query<{ user_id: string }>("SELECT user_id FROM household_members WHERE household_id = $1", [householdId]);
  const paths = pageWarmPaths(householdTodayISO());
  for (const m of rows) {
    for (const p of paths) {
      if (liveRequestsInFlight() > 0) return false;
      try {
        const r = await fetch(`http://127.0.0.1:${process.env.PORT}/api${p}`, { headers: internalHeaders(m.user_id), signal: AbortSignal.timeout(30_000), redirect: "error" });
        await r.arrayBuffer();
      } catch {
        return true; // the server is not reachable on its own port (tests, shutdown): nothing to warm
      }
    }
  }
  return true;
}
