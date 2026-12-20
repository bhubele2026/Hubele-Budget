/**
 * PERF HARNESS — the same endpoints from two server builds on the same seeded database must answer the same bytes
 * (generated-at stamps `asOf` / `computedAt` blanked). Usage:
 *   BASE_DIST=<server-dist of the old build> pnpm --filter @workspace/scripts exec tsx ./perf/compare.mts
 */
import { PERF, startRig } from "./rig.mts";

const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const first = `${today.slice(0, 7)}-01`;
const ws = new Date(Date.parse(`${today}T12:00:00Z`) - new Date(`${today}T12:00:00Z`).getUTCDay() * 86_400_000).toISOString().slice(0, 10);
const paths = ["/spine", "/debts", "/plaid/items", "/settings", "/budget/weekly-split", "/budget/categories", "/avalanche/extra", "/avalanche/settings", "/avalanche/weekly", "/forecast/cash-signal?horizonDays=90", "/forecast?days=90", "/categorization/review/count", "/banking/needs-you", `/banking/review?from=${first}&to=${today}&rowsPerBucket=25`, `/budget/months/${first}`, `/budget/picture?month=${today.slice(0, 7)}`, `/amex/summary?accountId=all&from=${ws}&to=${today}&rowsPerGroup=50`, `/transactions?limit=100&from=${first}&to=${today}`, "/debts/balance-history", "/avalanche/weekly/picture"];
// These two lists order by date only: rows of one day come back in database order, so they are compared as the same rows.
const unordered = (path: string, s: string) => (/^\/(transactions|debts\/balance-history)/.test(path) ? JSON.stringify((JSON.parse(s) as unknown[]).map((r) => JSON.stringify(r)).sort()) : s);
const blank = (s: string) => s.replace(/"(asOf|computedAt)":"[^"]*"/g, '"$1":"-"');
async function grab(dist: string | undefined, port: number, label: string, env: Record<string, string> = {}) {
  if (dist) process.env.SERVER_DIST = dist; else delete process.env.SERVER_DIST;
  const rig = await startRig({ port, scale: 8, label, env });
  try {
    const out = new Map<string, string>();
    for (const round of [0, 1]) for (const p of paths) { // second round = served from the kept body when the cache is on
      const r = await fetch(`${rig.base}/api${p}`, { headers: { "x-perf-user": rig.user } });
      const t = await r.text();
      out.set(`${p} [${round === 0 ? "miss" : "hit"}]`, `${r.status} ${unordered(p, blank(t))}`);
      if (round === 0) await new Promise((x) => setTimeout(x, 30));
    }
    return out;
  } finally { await rig.stop(); }
}
const base = await grab(process.env.BASE_DIST, 3310, "cmp-base");
const next = await grab(undefined, 3311, "cmp-new", { PAGE_WARM: "off" });
let bad = 0;
for (const p of paths.flatMap((x) => [`${x} [miss]`, `${x} [hit]`])) {
  const same = base.get(p) === next.get(p);
  if (!same) bad += 1;
  console.log(same ? "identical" : "DIFFERENT", p, `${(next.get(p)?.length ?? 0)} bytes`);
}
void PERF;
process.exit(bad ? 1 : 0);
