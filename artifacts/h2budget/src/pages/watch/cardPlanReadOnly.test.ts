import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

// (Get it back) The card-plan rules carry fee, reward and credit fields. The web only reads the plan: nothing in the app
// writes rules or accounts back, so no screen can drop a field. A writer added later must round-trip them and change this.
const WRITERS = /\b(use)?(Replace|Upsert|replace|upsert)WatchCardPlanRules\b|watch\/card-plan\/rules/;

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe("the card plan editor", () => {
  it("does not exist: no app source writes card-plan rules or accounts", () => {
    const files = sources(resolve(__dirname, "../.."));
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => WRITERS.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
