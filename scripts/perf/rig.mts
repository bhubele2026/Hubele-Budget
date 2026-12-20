/**
 * PERF HARNESS — the server under test, shaped like production: the real server bundle on the seeded `*_perf` database,
 * optionally with (a) a database round trip (`PG_RTT_MS`, a TCP proxy that holds each chunk that long each way) and
 * (b) half a CPU (`CPU=0.5`: the process is stopped and continued in 20 ms slices, like a CFS quota).
 * The limits are approximations: they make the SHAPE of production's waits show (queueing, repeated work); the live
 * Server-Timing header is the only absolute truth.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, connect, type Server } from "node:net";
import { openSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "../..");
export const PERF = process.env.PERF_DIR ?? join(tmpdir(), "h2-perf");
export const seeded = JSON.parse(readFileSync(join(PERF, "households.json"), "utf8")) as {
  databaseUrl: string;
  households: Array<{ scale: number; ownerUserId: string; householdId: string }>;
};

export interface Rig { base: string; user: string; stop: () => Promise<void>; pid: number }

function rttProxy(listen: number, target: { host: string; port: number }, ms: number): Server {
  const srv = createServer((c) => {
    const up = connect(target.port, target.host);
    const pipe = (from: import("node:net").Socket, to: import("node:net").Socket) => {
      from.on("data", (d) => setTimeout(() => { if (!to.destroyed) to.write(d); }, ms));
      from.on("close", () => setTimeout(() => to.destroy(), ms));
      from.on("error", () => to.destroy());
    };
    pipe(c, up); pipe(up, c);
  });
  srv.listen(listen, "127.0.0.1");
  return srv;
}

export async function startRig(o: { port: number; scale: number; label: string; env?: Record<string, string> }): Promise<Rig> {
  const hh = seeded.households.find((h) => h.scale === o.scale)!;
  const base = `http://127.0.0.1:${o.port}`;
  if (await fetch(`${base}/api/healthz`).then(() => true, () => false)) throw new Error(`port ${o.port} already serving`);
  const rtt = Number(process.env.PG_RTT_MS ?? 0);
  const cpu = Number(process.env.CPU ?? 1);
  let dbUrl = seeded.databaseUrl;
  let proxy: Server | null = null;
  if (rtt > 0) {
    const u = new URL(dbUrl);
    proxy = rttProxy(o.port + 1000, { host: u.hostname, port: Number(u.port || 5432) }, rtt / 2);
    u.hostname = "127.0.0.1"; u.port = String(o.port + 1000);
    dbUrl = u.toString();
  }
  const log = openSync(join(PERF, `rig-${o.label}.log`), "w");
  const server: ChildProcess = spawn("node", [join(process.env.SERVER_DIST ?? join(PERF, "server-dist"), "index.mjs")], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: dbUrl, PORT: String(o.port),
      MIGRATE_ON_BOOT: "false", JOBS_MODE: "off", OWNER_EMAIL: "perf-owner@example.com", PERF_USER_ID: hh.ownerUserId,
      WEB_DIST_DIR: join(PERF, "web-dist"), LOG_LEVEL: "warn", APP_BUILD_ID: process.env.APP_BUILD_ID ?? "dev",
      RATE_LIMIT_MAX: "1000000", PERF_CLERK_API_MS: "0", ...o.env,
    },
    stdio: ["ignore", log, log],
  });
  let slicer: NodeJS.Timeout | null = null;
  if (cpu < 1) {
    // 20 ms slices: run `cpu` of it, stopped for the rest.
    const slice = 20; let running = true;
    const step = () => {
      if (server.exitCode !== null || !server.pid) return;
      try { process.kill(server.pid, running ? "SIGSTOP" : "SIGCONT"); } catch { return; }
      const wait = running ? slice * (1 - cpu) : slice * cpu;
      running = !running;
      slicer = setTimeout(step, wait);
    };
    // Start slicing once the server is up (below).
    (server as unknown as { startSlicing: () => void }).startSlicing = () => { running = true; step(); };
  }
  for (let i = 0; i < 160; i++) {
    if (server.exitCode !== null) throw new Error(`server exited ${server.exitCode}`);
    try { if ((await fetch(`${base}/api/healthz`)).ok) break; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  (server as unknown as { startSlicing?: () => void }).startSlicing?.();
  const stop = async () => {
    if (slicer) clearTimeout(slicer);
    if (server.pid && server.exitCode === null) { try { process.kill(server.pid, "SIGCONT"); } catch { /* gone */ } server.kill("SIGTERM"); }
    await new Promise((r) => { server.once("exit", r); setTimeout(r, 4000); });
    proxy?.close();
  };
  process.on("exit", () => { if (server.pid && server.exitCode === null) try { process.kill(server.pid, "SIGCONT"); server.kill("SIGKILL"); } catch { /* gone */ } });
  return { base, user: hh.ownerUserId, stop, pid: server.pid! };
}
