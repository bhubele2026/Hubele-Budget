/**
 * PERF HARNESS — the endpoints a page load fires, timed on the seeded perf database (invented data only).
 *   pnpm --filter @workspace/scripts exec tsx ./perf/endpoints.mts [RUNS=20] [PORT=3296] [SCALE=8] [LABEL=before] [PG_RTT_MS=2] [CPU=0.5]
 * 1. FIRST BURST: a fresh server, then every Overview endpoint at once (what a cold open asks), each one's client ms.
 * 2. WARM: each endpoint alone RUNS times: p50 / p95 client ms, and the server's own `total` from Server-Timing.
 * 3. WARM BURST: the Overview set together, RUNS times: p50/p95 of the slowest member.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PERF, startRig } from "./rig.mts";

const PORT = Number(process.env.PORT ?? 3296);
const RUNS = Number(process.env.RUNS ?? 20);
const SCALE = Number(process.env.SCALE ?? 8);
const LABEL = process.env.LABEL ?? "run";
const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const [y, m] = today.split("-");
const monthFirst = `${y}-${m}-01`;
const d = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const weekFrom = d(6);
const last = new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
const EP: Array<[string, string]> = [
  ["spine", "/spine"],
  ["debts", "/debts"],
  ["amex/summary", `/amex/summary?accountId=all&from=${weekFrom}&to=${today}&rowsPerGroup=50`],
  ["budget/months", `/budget/months/${monthFirst}`],
  ["transactions (week amex)", `/transactions?limit=100&from=${weekFrom}&to=${today}&source=amex%2Cplaid%3Aamex%2Cplaid%3Aapple-card%2Capple-card`],
  ["avalanche/extra", "/avalanche/extra"],
  ["me", "/me"],
  ["banking/review", `/banking/review?from=${monthFirst}&to=${today}&rowsPerBucket=25`],
  ["banking/needs-you", "/banking/needs-you"],
  ["avalanche/weekly", "/avalanche/weekly"],
  ["plaid/items", "/plaid/items"],
  ["budget/weekly-split", "/budget/weekly-split"],
  ["settings", "/settings"],
  ["forecast 90", "/forecast?days=90"],
  ["cash-signal 90", "/forecast/cash-signal?horizonDays=90"],
  ["avalanche/settings", "/avalanche/settings"],
  ["review count", "/categorization/review/count"],
  ["budget/categories", "/budget/categories"],
  ["budget/picture", `/budget/picture?month=${y}-${m}`],
  ["transactions (budget >=50)", `/transactions?from=${monthFirst}&to=${y}-${m}-${last}&excludeTransfers=true&minAmount=50&limit=100`],
];
const rig = await startRig({ port: PORT, scale: SCALE, label: "endpoints-" + LABEL });
const get = async (path: string) => {
  const t = performance.now();
  const r = await fetch(`${rig.base}/api${path}`, { headers: { "x-perf-user": rig.user } });
  const body = await r.arrayBuffer();
  const ms = performance.now() - t;
  const st = /total;dur=([\d.]+)/.exec(r.headers.get("server-timing") ?? "")?.[1];
  return { ms, status: r.status, st: st ? Number(st) : NaN, bytes: body.byteLength };
};
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! : NaN; };
const f = (n: number) => (Number.isFinite(n) ? n.toFixed(0) : "-");
try {
  // BURST_DELAY_MS: how long after the server started the person opens the app (the background re-warm needs a few seconds).
  await new Promise((r) => setTimeout(r, Number(process.env.BURST_DELAY_MS ?? 0)));
  const burst = await Promise.all(EP.map(async ([n, p]) => [n, await get(p)] as const));
  const firstBurst = new Map(burst);
  const out: string[] = [];
  out.push(`| endpoint | status | KB | first burst ms | warm p50 ms | warm p95 ms | server total p50 |`, `|---|---|---|---|---|---|---|`);
  for (const [name, path] of EP) {
    const ms: number[] = []; const st: number[] = []; let status = 0; let bytes = 0;
    for (let i = 0; i < RUNS; i++) { const r = await get(path); ms.push(r.ms); st.push(r.st); status = r.status; bytes = r.bytes; }
    out.push(`| ${name} | ${status} | ${(bytes / 1024).toFixed(1)} | ${f(firstBurst.get(name)!.ms)} | ${f(pct(ms, 0.5))} | ${f(pct(ms, 0.95))} | ${f(pct(st, 0.5))} |`);
  }
  const OV = EP.filter(([n]) => !["budget/picture", "transactions (budget >=50)", "budget/categories"].includes(n));
  const slow: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const rs = await Promise.all(OV.map(([, p]) => get(p)));
    slow.push(Math.max(...rs.map((r) => r.ms)));
  }
  // After a write: a row the household's figures read moves, then the same burst (cold) and again after the re-warm.
  const hhId = (await import("./rig.mts")).seeded.households.find((h) => h.scale === SCALE)!.householdId;
  process.env.DATABASE_URL = (await import("./rig.mts")).seeded.databaseUrl;
  const { pool: db } = await import("@workspace/db");
  const burstMs = async () => { const t = performance.now(); const rs = await Promise.all(OV.map(([, p]) => get(p))); return { all: performance.now() - t, worst: Math.max(...rs.map((r) => r.ms)) }; };
  await db.query("update forecast_settings set updated_at = now() where user_id = (select owner_user_id from households where id = $1)", [hhId]);
  const w0 = await burstMs();
  await db.query("update forecast_settings set updated_at = now() where user_id = (select owner_user_id from households where id = $1)", [hhId]);
  await new Promise((r) => setTimeout(r, Number(process.env.REWARM_WAIT_MS ?? 15000)));
  const w1 = await burstMs();
  await db.end();
  out.push("", `Overview set fired together (${OV.length} requests), slowest member: p50 ${f(pct(slow, 0.5))} ms, p95 ${f(pct(slow, 0.95))} ms`);
  out.push(`First burst delay after start: ${process.env.BURST_DELAY_MS ?? 0} ms. After a write, burst at once: slowest ${f(w0.worst)} ms; after a write and ${process.env.REWARM_WAIT_MS ?? 15000} ms of quiet: slowest ${f(w1.worst)} ms`);
  const md = out.join("\n");
  console.log(md);
  writeFileSync(join(PERF, `endpoints-${LABEL}.md`), md);
} finally {
  await rig.stop();
}
