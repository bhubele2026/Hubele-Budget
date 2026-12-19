import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One category picker: no screen offers the categories as a flat native select, a flat Radix select, or a flat
 * command list any more. Every category list is `CategoryChooser` (groups, search, the keyboard).
 */
const SRC = resolve(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "node_modules" ? [] : files(p);
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}
const code = files(SRC).map((p) => ({ p: p.slice(SRC.length + 1), lines: readFileSync(p, "utf8").split("\n") }));

/** Lines within `span` after each line matching `open` that mention categories. */
function near(open: RegExp, mentions: RegExp, span: number): string[] {
  const hits: string[] = [];
  for (const { p, lines } of code) {
    lines.forEach((l, i) => {
      if (!open.test(l)) return;
      if (lines.slice(i, i + span).some((x) => mentions.test(x))) hits.push(`${p}:${i + 1}`);
    });
  }
  return hits;
}

describe("no flat category list is left", () => {
  it("the old CategorySelect and the 'Category?' option are gone", () => {
    const hits = code.flatMap(({ p, lines }) => lines.flatMap((l, i) => (/\bCategorySelect\b|"Category\?"/.test(l) ? [`${p}:${i + 1}`] : [])));
    expect(hits).toEqual([]);
  });
  it("no native <select> lists categories", () => {
    expect(near(/<select\b/, /categories|categoryOptions|\.categoryId|aria-label="Category/i, 14)).toEqual([]);
  });
  it("no Radix <SelectItem> or cmdk <CommandItem> is made from a list of categories", () => {
    expect(near(/<(SelectItem|CommandItem)\b/, /\b(categories|cats)\??\.map|categories\?\.map/, 3)).toEqual([]);
    expect(near(/\b(categories|cats)\??\.map\(/, /<(SelectItem|CommandItem|option)\b/, 4)).toEqual([]);
  });
  it("the one picker exists and the app uses it", () => {
    const users = code.filter(({ lines }) => lines.some((l) => /<CategoryChooser\b/.test(l))).map((c) => c.p);
    expect(users.length).toBeGreaterThanOrEqual(12);
  });
});
