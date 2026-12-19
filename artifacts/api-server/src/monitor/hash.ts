import { createHash } from "node:crypto";

/** A short stable token for a merchant signature: findings key on it, so no merchant string is stored in a key. */
export function shortHash(s: string): string {
  return createHash("sha1").update(s).digest("hex").slice(0, 10);
}
