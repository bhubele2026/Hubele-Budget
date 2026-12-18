import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

/** JSON with object keys sorted, so a digest does not depend on key order. */
export function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, (val as Record<string, unknown>)[k]]))
      : val,
  );
}

export const sha = (v: unknown): string => createHash("sha256").update(canonical(v)).digest("hex");

/** Set ORDER_SNAPSHOT_DIR to also write each full output there (to diff a before run against an after run). */
export function dump(name: string, v: unknown): void {
  const dir = process.env.ORDER_SNAPSHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}.json`, JSON.stringify(JSON.parse(canonical(v)), null, 1) + "\n");
}
