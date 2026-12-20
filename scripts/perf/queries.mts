/**
 * PERF HARNESS — which queries an endpoint runs and which are slow (PERF_QUERY_LOG, see lib/requestTiming.ts).
 *   pnpm --filter @workspace/scripts exec tsx ./perf/queries.mts "/debts" "/budget/months/2026-12-01" …
 * Each path is requested twice (the second is the warm one) and its queries are listed, slowest first.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PERF, startRig } from "./rig.mts";

const log = join(PERF, "query-log.tsv");
writeFileSync(log, "");
const rig = await startRig({ port: Number(process.env.PORT ?? 3298), scale: Number(process.env.SCALE ?? 8), label: "queries", env: { PERF_QUERY_LOG: log, ...(process.env.NOCACHE ? { LEDGER_CACHE: "off", RESPONSE_CACHE: "off" } : {}) } });
try {
  for (const p of process.argv.slice(2)) {
    if (!process.env.NOCACHE) await (await fetch(`${rig.base}/api${p}`, { headers: { "x-perf-user": rig.user } })).arrayBuffer();
    writeFileSync(log, "");
    const t = performance.now();
    const r = await fetch(`${rig.base}/api${p}`, { headers: { "x-perf-user": rig.user } });
    await r.arrayBuffer();
    const ms = performance.now() - t;
    const lines = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => { const [d, ...q] = l.split("\t"); return { d: Number(d), q: q.join("\t") }; });
    const sum = lines.reduce((a, b) => a + b.d, 0);
    console.log(`\n== ${p}  ${ms.toFixed(0)} ms, ${lines.length} queries, ${sum.toFixed(0)} ms in queries`);
    for (const l of lines.sort((a, b) => b.d - a.d).slice(0, Number(process.env.TOP ?? 6))) console.log(`${l.d.toFixed(1).padStart(7)}  ${l.q.slice(0, 200)}`);
  }
  if (process.env.TABLES) {
    // Every table read by the paths asked (all of them, cold): for the revision-trigger proof.
  }
} finally { await rig.stop(); }
