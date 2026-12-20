// (PERF) The server's own background page-warming (lib/pageWarm.ts) asks its own API the way a browser would, so the
// answers it builds are the very ones a person's request is served. It signs in as a household member with a secret that
// exists only in this process's memory (never logged, never written, new at every boot) AND only over the loopback
// interface: Render's proxy and every other client reach the server from another address, so a request from outside can
// never be treated as internal, even one that guessed the header names.
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

const SECRET = randomBytes(32).toString("hex");
export const INTERNAL_HEADER = "x-h2-internal";
export const INTERNAL_USER_HEADER = "x-h2-internal-user";

/** The headers an in-process warm sends for `userId`. */
export function internalHeaders(userId: string): Record<string, string> {
  return { [INTERNAL_HEADER]: SECRET, [INTERNAL_USER_HEADER]: userId };
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** The member this request acts as when it is the server's own warm; null for every other request. */
export function internalCaller(req: Request): string | null {
  const given = req.headers?.[INTERNAL_HEADER];
  const user = req.headers?.[INTERNAL_USER_HEADER];
  if (typeof given !== "string" || typeof user !== "string" || !user) return null;
  if (!LOOPBACK.has(req.socket?.remoteAddress ?? "")) return null;
  const a = Buffer.from(given);
  const b = Buffer.from(SECRET);
  return a.length === b.length && timingSafeEqual(a, b) ? user : null;
}
