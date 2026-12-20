// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { AsTable } from "./budget/picture/shared";
import { TableDisclosure } from "./debt/picture/chartKit";

describe("one 'View as table' line on Budget and Debt", () => {
  it("both summaries carry the same classes (the browser's arrow, flush with the card text, no inset)", () => {
    const a = render(<AsTable testId="t" caption="c" head={["A", "B"]} rows={[["x", "1"]]} />).container.querySelector("summary")!;
    const d = render(<TableDisclosure label="debts"><p>x</p></TableDisclosure>).container.querySelector("summary")!;
    expect(a.className).toBe(d.className);
    expect(a.className).not.toMatch(/inline-flex|\bpx-1\b/);
  });
});

describe("the Bills status chips", () => {
  it("'Paid $X' takes the same good tone as 'Paid'; orange stays for Late", () => {
    const src = readFileSync(resolve(process.cwd(), "src/pages/bills.tsx"), "utf8");
    expect(src).toMatch(/s\.kind === "paid"\) return <Chip tone="good">/);
    expect(src).toMatch(/s\.kind === "off"\) return <Chip tone="good">Paid/);
    expect(src).toMatch(/s\.kind === "late"\) return <Chip tone="bad">/);
  });
});
