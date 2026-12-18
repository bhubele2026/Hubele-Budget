// (AI-2) One law, enforced by reading source (the memory law left with Ask, Stage 12).
//   The model never reaches a plan writer: nothing under src/ai names a plan
//   writer or the writers it calls.

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, "..");

const tsFiles = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : [];
      });

describe("⚠️ the model never reaches a plan writer", () => {
  const WRITERS = /proposalApply|allowancePlanWriter|writeOwnerAllowancePlan|allowancePlansTable|allowance_plans|syncAvalanchePaymentCategory/;
  it("no file under src/ai names the applier or a writer it calls", () => {
    const files = tsFiles(join(SRC, "ai"));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(WRITERS.test(readFileSync(f, "utf8")), f.slice(SRC.length + 1)).toBe(false);
  });
});
