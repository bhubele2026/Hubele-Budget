// ⭐ (2026-12-19) "Clicking buttons is jumpy and choppy": every click is ONE soft cross-fade in place. These pin the rule:
// nothing arrives one after another, nothing travels with a page, and a switch with no View Transitions just updates.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { swapBusy, swapTransition, swapUntilReady, swapWaiting } from "./motion";

const CSS = readFileSync(resolve(__dirname, "../index.css"), "utf8");

describe("one soft cross-fade, in place", () => {
  it("no keyframe of a page, a section or a figure carries a transform", () => {
    for (const name of ["vtPageOut", "vtPageFade", "pageIn", "pageFade", "pageOut", "riseIn", "riseSoft", "rollIn", "rollOut", "settleIn", "markIn"]) {
      const m = new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\s*\\}`).exec(CSS) ?? new RegExp(`@keyframes ${name} \\{([^}]*(?:\\{[^}]*\\}[^}]*)*)\\}`).exec(CSS);
      expect(m, name).not.toBeNull();
      expect(m![1], name).not.toMatch(/transform/);
    }
  });

  it("no stagger and no literal delay on an arrival", () => {
    expect(CSS).toMatch(/--stagger:\s*0ms;/);
    expect(CSS).not.toMatch(/\.fill-fade \{[^}]*var\(--ease-out\) calc/);
    expect(CSS).not.toMatch(/\.mark-in \{[^}]*var\(--ease-out\) calc/);
    expect(CSS).not.toMatch(/view-transition-[^{]*\{[^}]*animation-delay/);
  });

  it("a press changes colour only, never size", () => {
    expect(CSS).toMatch(/\.press:active \{ filter: brightness/);
    expect(CSS).not.toMatch(/\.press:active \{[^}]*scale/);
  });

  it("without View Transitions a swap or a held switch simply updates, once, at once", () => {
    let n = 0;
    swapTransition(() => n++);
    expect(n).toBe(1);
    swapUntilReady(() => n++);
    expect(n).toBe(2);
    expect(swapWaiting()).toBe(false);
    swapBusy(true);
    swapBusy(false);
    expect(swapWaiting()).toBe(false);
  });
});
