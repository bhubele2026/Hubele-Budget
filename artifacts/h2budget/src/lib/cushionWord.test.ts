import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * (Polish Q2, item 8) The cushion is called "Cushion" everywhere on screen. Nothing the app prints (a string literal or JSX
 * text, not a comment or a code name) says "Cash buffer" or "cash buffer".
 */
const SRC = join(import.meta.dirname, "..");

function files(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, acc);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) acc.push(p);
  }
  return acc;
}
/** Code only: comments (which keep the old words as history) are taken out. */
const code = (path: string) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the cushion's one word", () => {
  it("no on-screen string under src says 'Cash buffer'", () => {
    const hits = files(SRC).filter((f) => /cash buffer/i.test(code(f))).map((f) => relative(SRC, f));
    expect(hits).toEqual([]);
  });
});
