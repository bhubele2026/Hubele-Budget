import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Cascade guards for `index.css`.
 *
 * These assert STRUCTURE, not appearance, because the bug they exist for was
 * invisible in every other kind of check: a `prefers-reduced-motion` block that
 * read correctly, passed review, shipped — and did nothing, because it sat in
 * the wrong half of the cascade. jsdom cannot catch it either (it implements
 * neither `@layer` nor custom-property resolution), so the invariant is pinned
 * against the source text instead.
 */

/** Runs from the package dir under vitest, from the repo root under some IDEs. */
const CSS_PATH = [
  resolve(process.cwd(), "src/index.css"),
  resolve(process.cwd(), "artifacts/h2budget/src/index.css"),
].find(existsSync);

if (!CSS_PATH) throw new Error("index.css not found from cwd " + process.cwd());

const CSS = readFileSync(CSS_PATH, "utf8");

/** Comments are stripped first — several of them QUOTE the declarations below. */
const SRC = CSS.replace(/\/\*[\s\S]*?\*\//g, "");

type Block = { header: string; start: number };

/**
 * Every declaration of `prop`, with the stack of block headers enclosing it.
 * A hand-rolled walk rather than a CSS parser: the whole point is to observe
 * the raw nesting, and a dependency-free guard cannot itself rot.
 */
function declarationsOf(prop: string): { stack: string[]; start: number }[] {
  const out: { stack: string[]; start: number }[] = [];
  const stack: Block[] = [];
  let header = "";
  for (let i = 0; i < SRC.length; i++) {
    const ch = SRC[i]!;
    if (ch === "{") {
      stack.push({ header: header.trim(), start: i });
      header = "";
    } else if (ch === "}") {
      stack.pop();
      header = "";
    } else if (ch === ";") {
      const decl = header.trim();
      if (decl.startsWith(`${prop}:`)) {
        out.push({
          stack: stack.map((b) => b.header),
          start: stack[stack.length - 1]?.start ?? i,
        });
      }
      header = "";
    } else {
      header += ch;
    }
  }
  return out;
}

const isLayered = (stack: string[]) => stack.some((h) => h.startsWith("@layer"));
const inReduceMedia = (stack: string[]) =>
  stack.some((h) => /@media[^{]*prefers-reduced-motion:\s*reduce/.test(h));

describe("index.css — the reduced-motion switch actually reaches the dials", () => {
  const speedDecls = declarationsOf("--anim-speed");

  it("declares the speed dial exactly twice: the default and the reduce override", () => {
    // Sanity/positive control — if this drifts, every assertion below is
    // inspecting something other than what it thinks it is.
    expect(speedDecls).toHaveLength(2);
  });

  it("sets the default dial to 1.3 at top level, outside every @layer", () => {
    const base = speedDecls.find((d) => !inReduceMedia(d.stack))!;
    expect(base).toBeDefined();
    expect(base.stack).toEqual([":root"]);
    expect(isLayered(base.stack)).toBe(false);
    expect(SRC).toMatch(/--anim-speed:\s*1\.3\s*;/);
  });

  /**
   * ⚠️ THE REGRESSION THIS FILE EXISTS FOR.
   *
   * In the CSS cascade, UNLAYERED declarations beat LAYERED ones outright —
   * layer order is consulted only among layered declarations. The reduce
   * override lived inside `@layer utilities`, so it lost to the unlayered
   * `:root` and `--anim-speed` still computed 2.2 under `reduce`. The failure
   * was masked by the `!important` `animation: none` list sitting beside it,
   * which killed the specific classes it happened to name while every
   * `calc(… * var(--anim-speed))` duration elsewhere kept its full length.
   */
  it("puts the reduce override UNLAYERED too, so it is not shadowed", () => {
    const reduce = speedDecls.find((d) => inReduceMedia(d.stack))!;
    expect(reduce).toBeDefined();
    expect(isLayered(reduce.stack)).toBe(false);
    expect(reduce.stack[reduce.stack.length - 1]).toBe(":root");
  });

  it("puts the reduce override AFTER the default, since a tie is settled by source order", () => {
    const base = speedDecls.find((d) => !inReduceMedia(d.stack))!;
    const reduce = speedDecls.find((d) => inReduceMedia(d.stack))!;
    expect(reduce.start).toBeGreaterThan(base.start);
  });

  it("zeroes every dial the motion system is written against, not just the speed", () => {
    for (const dial of [
      "--anim-speed",
      "--dur-press",
      "--dur-in",
      "--dur-rise",
      "--dur-tile",
      "--dur-page",
      "--dur-fade",
      "--dur-pop",
      "--dur-overlay",
      "--dur-out",
      "--dur-travel",
      "--dur-roll",
      "--stagger",
    ]) {
      const decls = declarationsOf(dial).filter((d) => inReduceMedia(d.stack));
      expect(decls, `${dial} has no reduced-motion override`).toHaveLength(1);
      expect(isLayered(decls[0]!.stack), `${dial} override is layered`).toBe(false);
    }
    // Every one of them resolves to zero time.
    const block = SRC.slice(
      SRC.indexOf("@media (prefers-reduced-motion: reduce)"),
    ).slice(0, 600);
    expect(block).toMatch(/--anim-speed:\s*0\s*;/);
    expect(block).toMatch(/--dur-press:\s*0ms\s*;/);
    expect(block).toMatch(/--dur-in:\s*0ms\s*;/);
    expect(block).toMatch(/--dur-page:\s*0ms\s*;/);
    expect(block).toMatch(/--stagger:\s*0ms\s*;/);
    expect(block).toMatch(/--dur-fade:\s*0ms\s*;/);
    expect(block).toMatch(/--dur-overlay:\s*0ms\s*;/);
  });
});

describe("index.css — the literal-duration kills stay, because dials cannot reach them", () => {
  /**
   * Zeroing the dials covers everything written as `calc(… * var(--anim-speed))`
   * — but not durations spelled as literals. The skeleton sweep is exactly
   * that, which is why the `!important` half of the switch is NOT redundant
   * now that the dials work. (2026-11-12) The entrance classes and their
   * literal stagger ladder are gone altogether: nothing enters, so there is
   * nothing left for the switch to kill there.
   */
  it("still kills the classes whose durations are hardcoded", () => {
    expect(SRC).toMatch(/animation:\s*skeletonSweep\s+1\.6s/); // literal, infinite
    const kills = SRC.slice(SRC.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(kills).toMatch(/\.skeleton[^{]*\{[^}]*animation:\s*none\s*!important/s);
  });

  it("the Tailwind `animate-pulse` skeletons are killed under reduced motion (literal loop, no dial reaches it)", () => {
    const kills = SRC.slice(SRC.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(kills).toMatch(/\.animate-pulse\s*\{\s*animation:\s*none\s*!important/);
  });

  it("(Every click glides) the arrival classes are named in the reduced-motion kill list too", () => {
    const kills = SRC.slice(SRC.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    for (const c of [".page-in", ".page-out", ".rise-in", ".roll-in", ".tile-glow"]) {
      expect(kills, c).toMatch(new RegExp(`\\${c}\\b[^{]*\\{[^}]*animation:\\s*none\\s*!important`, "s"));
    }
    // A figure simply shows its new value: the outgoing copy is not drawn at all.
    expect(kills).toMatch(/\.roll-out\s*\{\s*display:\s*none/);
  });

  /**
   * (Every click glides, 2026-11-12) A `<details class="disclose">` GLIDES open AND shut: its content box eases its
   * height and fades on --dur-in both ways. `interpolate-size` is set on the details only, so no other height in the
   * app starts to animate; the pseudo-element is only ever named inside `@supports` (an unknown one voids the whole
   * rule it sits in, which would take the reduced-motion list with it).
   */
  it("a disclosure glides open and shut on the content box, on the --dur-in dial, and not at all under reduced motion", () => {
    const sup = SRC.match(/@supports selector\(::details-content\)\s*\{\s*\.disclose\[open\]\s*>\s*:not\(summary\)\s*\{\s*animation:\s*none;\s*\}\s*\.disclose:is\(details\)\s*\{\s*interpolate-size:\s*allow-keywords;\s*\}\s*\.disclose::details-content\s*\{([^}]*)\}\s*\.disclose\[open\]::details-content\s*\{([^}]*)\}/);
    expect(sup, "the ::details-content rules").not.toBeNull();
    expect(sup![1]).toMatch(/opacity:\s*0;/);
    expect(sup![1]).toMatch(/block-size:\s*0;/);
    expect(sup![1]).toMatch(/transition:\s*block-size var\(--dur-in\) var\(--ease-out\),\s*opacity var\(--dur-in\) var\(--ease-out\),\s*content-visibility var\(--dur-in\) allow-discrete/);
    expect(sup![2]).toMatch(/opacity:\s*1;\s*block-size:\s*auto;/);
    // No literal duration: the dial is the only clock.
    expect(sup![1] + sup![2]).not.toMatch(/\d+m?s\b/);
    // interpolate-size is never set app-wide.
    expect(SRC).not.toMatch(/:root\s*\{[^}]*interpolate-size/);
    const kills = SRC.slice(SRC.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(kills).toMatch(/@supports selector\(::details-content\)\s*\{\s*\.disclose::details-content\s*\{\s*transition:\s*none\s*!important/);
    expect(kills).toMatch(/\.disclose\[open\]\s*>\s*:not\(summary\)[^{]*\{[^}]*animation:\s*none\s*!important/s);
    for (const m of SRC.matchAll(/([^{}]*)::details-content[^{]*\{/g)) expect(m[1]).not.toContain(",");
  });

  it("(Debt Picture) every class that animates or eases is killed under reduced motion and stopped in lite mode", () => {
    const kills = SRC.slice(SRC.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    for (const c of [".dp-halo", ".dp-halo-dot", ".dp-ripple", ".dp-next-in"]) {
      expect(kills, c).toMatch(new RegExp(`\\${c}\\b[^{]*\\{[^}]*animation:\\s*none\\s*!important`, "s"));
      expect(SRC, c).toMatch(new RegExp(`html\\[data-motion="lite"\\][^{]*\\${c}\\b[^{]*\\{[^}]*animation:\\s*none`, "s"));
    }
    for (const c of [".dp-bub-in", ".dp-disc", ".dp-fade", ".dp-free", ".dp-dot", ".dp-trail"]) {
      expect(kills, c).toMatch(new RegExp(`\\${c}\\b[^{]*\\{[^}]*transition:\\s*none\\s*!important`, "s"));
      expect(SRC, c).toMatch(new RegExp(`html\\[data-motion="lite"\\][^{]*\\${c}\\b[^{]*\\{[^}]*transition:\\s*none`, "s"));
    }
    // Every keyframe the card declares belongs to one of the killed classes (no animation is written outside that list).
    const names = [...SRC.matchAll(/@keyframes (dp-[a-z-]+)/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) {
      for (const m of SRC.matchAll(new RegExp(`([^{}]+)\\{[^}]*animation:[^;}]*\\b${n}\\b`, "g"))) expect(m[1], n).toMatch(/\.dp-(halo|halo-dot|ripple|next-in)/);
    }
  });

  it("collapses Radix overlay lifecycles instead of removing them", () => {
    // An animation removed outright never fires `animationend`, so a Radix
    // overlay would stay mounted. Near-instant, not `none`.
    const kills = SRC.slice(SRC.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(kills).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
  });
});

/** Every declaration of `prop` with its value and enclosing block headers. */
function valuesOf(prop: string): { stack: string[]; value: string; at: number }[] {
  const out: { stack: string[]; value: string; at: number }[] = [];
  const stack: string[] = [];
  let header = "";
  for (let i = 0; i < SRC.length; i++) {
    const ch = SRC[i]!;
    if (ch === "{") {
      stack.push(header.trim());
      header = "";
    } else if (ch === "}") {
      stack.pop();
      header = "";
    } else if (ch === ";") {
      const decl = header.trim();
      if (decl.startsWith(`${prop}:`)) out.push({ stack: [...stack], value: decl.slice(prop.length + 1).trim(), at: i });
      header = "";
    } else {
      header += ch;
    }
  }
  return out;
}

/** "0.75rem" → 12, "12px" → 12 (the app's root font size is the browser's 16px). */
const px = (v: string) => (v.endsWith("rem") ? parseFloat(v) * 16 : parseFloat(v));
const MD = /@media\s*\(width >= 48rem\)/;

describe("index.css — the shell scroll contract (C0)", () => {
  const at = (prop: string, md: boolean) => {
    const hits = valuesOf(prop).filter((d) => d.stack[d.stack.length - 1] === ":root" && MD.test(d.stack.join(" ")) === md);
    expect(hits, `${prop} ${md ? "md" : "base"}`).toHaveLength(1);
    expect(isLayered(hits[0]!.stack)).toBe(false);
    return hits[0]!.value;
  };

  it("publishes the shell padding: p-3 below md, md:p-5 from md (Tailwind's 48rem)", () => {
    expect(px(at("--shell-pad-x", false))).toBe(12);
    expect(px(at("--shell-pad-y", false))).toBe(12);
    expect(px(at("--shell-pad-x", true))).toBe(20);
    expect(px(at("--shell-pad-y", true))).toBe(20);
    expect(at("--page-sticky-top", false)).toBe("0px");
  });

  /**
   * (C13) The legacy overshoot is retired. C0 kept the three sticky heads'
   * old 16 px / 32 px bleed (`-mx-4 -mt-4`, `md:-mx-8 md:-mt-8`) as shell pad +
   * a 4/12 px overshoot so no pixel moved; the restyles took those pixels on
   * purpose (D18): Chase and Amex dropped their heads, and the forecast head
   * now bleeds exactly the shell pad — 0 at both sizes.
   */
  it("the overshoot is 0 at both sizes: a head bleeds exactly the shell pad", () => {
    expect(at("--page-head-overshoot", false)).toBe("0px");
    // The md block no longer sets it, so it stays 0 there too.
    const mdHits = valuesOf("--page-head-overshoot").filter((d) => MD.test(d.stack.join(" ")));
    expect(mdHits).toEqual([]);
  });

  it("the head and bleed classes are built from the variables, in @layer utilities (so a parent's space-y-* cannot zero the margin)", () => {
    const of = (cls: string, prop: string) =>
      valuesOf(prop).filter((d) => d.stack[d.stack.length - 1] === cls);
    const bleedX = "calc(var(--shell-pad-x) + var(--page-head-overshoot))";
    for (const cls of [".page-sticky-head", ".page-bleed-x"]) {
      const mi = of(cls, "margin-inline");
      expect(mi, cls).toHaveLength(1);
      expect(mi[0]!.value).toBe(`calc(-1 * (var(--shell-pad-x) + var(--page-head-overshoot)))`);
      expect(of(cls, "padding-inline")[0]!.value).toBe(bleedX);
      expect(mi[0]!.stack.some((h) => h === "@layer utilities")).toBe(true);
    }
    expect(of(".page-sticky-head", "margin-top")[0]!.value).toBe(`calc(-1 * (var(--shell-pad-y) + var(--page-head-overshoot)))`);
    expect(of(".shell-pad", "padding")[0]!.value).toBe("var(--shell-pad-y) var(--shell-pad-x)");
    expect(of(".shell-scroller", "scrollbar-gutter")[0]!.value).toBe("stable");
  });

  it("a sticky-safe panel clips without becoming a scroll container", () => {
    const clip = valuesOf("overflow").filter((d) => d.stack[d.stack.length - 1] === ".panel-sticky-safe");
    expect(clip).toHaveLength(1);
    expect(clip[0]!.value).toBe("clip");
    // Same layer as .panel and AFTER its `overflow: hidden`, so it wins the tie.
    const base = valuesOf("overflow").find((d) => d.stack[d.stack.length - 1] === ".panel")!;
    expect(base.value).toBe("hidden");
    expect(clip[0]!.stack.slice(0, -1)).toEqual(base.stack.slice(0, -1));
    expect(clip[0]!.at).toBeGreaterThan(base.at);
  });

  it("no longer claims html is the scroller", () => {
    expect(CSS).not.toMatch(/`html` IS THE SOLE VERTICAL SCROLLER/);
    expect(CSS).toMatch(/Inside the signed-in shell that scroller is `<main>`/);
  });
});

describe("index.css — the milled surface keeps its depth under a ring (dashboard refinement)", () => {
  const shadowOf = (sel: string) => valuesOf("box-shadow").filter((d) => d.stack[d.stack.length - 1] === sel);

  it(".surface composes the ring variables INTO its shadow, so `ring-1` no longer wipes the depth", () => {
    const decls = shadowOf(".surface");
    expect(decls).toHaveLength(1);
    const v = decls[0]!.value.replace(/\s+/g, " ");
    expect(v).toMatch(/^var\(--tw-ring-offset-shadow, 0 0 #0000\), var\(--tw-ring-shadow, 0 0 #0000\), inset 0 1px 0 var\(--surface-rim\), var\(--shadow-milled\)$/);
    // `--tw-shadow` stays out: one elevation language, no shadow-* on top.
    expect(v).not.toContain("--tw-shadow)");
  });

  it("…and it lives in @layer utilities, after the generated ring utilities, so it wins the tie", () => {
    const decl = shadowOf(".surface")[0]!;
    expect(decl.stack[0]).toBe("@layer utilities");
    // The hover lift composes the ring the same way, or the hairline vanishes under the pointer.
    const lift = shadowOf(".surface-lift:hover");
    expect(lift).toHaveLength(1);
    expect(lift[0]!.stack[0]).toBe("@layer utilities");
    expect(lift[0]!.value).toContain("var(--tw-ring-shadow, 0 0 #0000)");
  });

  // (2026-11-12) Panels are FLAT (owner-approved): --shadow-milled is no shadow at rest; the composition is kept so a
  // picked-up surface can still take the lift step.
  it(".panel takes the shared rest step (flat) and a linked panel the lift step", () => {
    expect(shadowOf(".panel")[0]!.value).toBe("inset 0 1px 0 var(--surface-rim), var(--shadow-milled)");
    expect(shadowOf(".panel-link:hover")[0]!.value).toBe("inset 0 1px 0 var(--surface-rim), var(--shadow-milled-lift)");
  });

  it("declares the KPI step with a written reason, and hero stays a separate step", () => {
    expect(valuesOf("--text-kpi")).toHaveLength(1);
    expect(CSS).toMatch(/--text-kpi[^;]*;/);
    expect(CSS).toMatch(/Why a seventh step/);
    expect(valuesOf("--text-hero")[0]!.value).toBe("3.25rem");
  });
});

describe("index.css — the small-alarm-TEXT rust stays readable and stays rust, never brown (owner, 2026-10-09)", () => {
  const hexOf = (prop: string) => {
    const v = valuesOf(prop).find((d) => d.stack[0] === "@theme")?.value ?? "";
    expect(v, `${prop} is a plain hex token`).toMatch(/^#[0-9a-f]{6}$/i);
    return v;
  };
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
  const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  /** OKLCH lightness, chroma, hue (Björn Ottosson's matrices). */
  const oklch = (h: string) => {
    const [r, g, b] = rgb(h).map(lin) as [number, number, number];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { L, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
  };

  it("clears AA (4.5:1) on the panel, the ground and the raised neutral step (2026-11-12 neutrals)", () => {
    const ink = hexOf("--color-bad-ink");
    for (const ground of ["#ffffff", "#fbfbfc", "#f6f7f9", "#f1f2f5", "#eef0f3"]) {
      expect(contrast(ink, ground), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("is the alarm family at MORE chroma, not a darkened (desaturated) orange: not brown", () => {
    const ink = oklch(hexOf("--color-bad-ink"));
    const bad = oklch(hexOf("--color-bad"));
    expect(ink.C, "chroma at least the alarm orange's").toBeGreaterThanOrEqual(bad.C);
    expect(Math.abs(ink.H - bad.H), "same hue family (within 8°)").toBeLessThanOrEqual(8);
    expect(ink.H, "never drifting toward brown/amber (hue ≤ 45°)").toBeLessThanOrEqual(45);
    expect(ink.L, "not a dark brown (OKLCH L ≥ 0.5)").toBeGreaterThanOrEqual(0.5);
  });

  it("the alarm fill colour is unchanged, and the chart mirror equals the CSS token", async () => {
    expect(hexOf("--color-bad").toLowerCase()).toBe("#e16d3e");
    const { CHART } = await import("./lib/chartTokens");
    expect(CHART.badInk.toLowerCase()).toBe(hexOf("--color-bad-ink").toLowerCase());
    expect(CHART.orangeDeep).toBe("#e16d3e");
  });
});

describe("index.css — a picked-up surface still lifts (review #8)", () => {
  const shadowOf = (sel: string) => valuesOf("box-shadow").filter((d) => d.stack[d.stack.length - 1] === sel);
  it("the raised step (and `.surface.shadow-lift`) compose the ring with the lift shadow, AFTER `.surface` in the same layer", () => {
    const base = shadowOf(".surface")[0]!;
    const raised = shadowOf(".surface-raised,\n  .surface.shadow-lift")[0] ?? shadowOf(".surface-raised, .surface.shadow-lift")[0];
    expect(raised, "the raised rule exists").toBeTruthy();
    expect(raised!.stack[0]).toBe("@layer utilities");
    expect(raised!.stack[0]).toBe(base.stack[0]);
    expect(raised!.at).toBeGreaterThan(base.at);
    const v = raised!.value.replace(/\s+/g, " ");
    expect(v).toBe("var(--tw-ring-offset-shadow, 0 0 #0000), var(--tw-ring-shadow, 0 0 #0000), var(--shadow-milled-lift)");
  });
  it("the drag sites use it", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const root = CSS_PATH!.replace(/index\.css$/, "");
    for (const f of ["pages/mapping-rules.tsx", "pages/mapping-rules/SortableRuleRow.tsx"]) {
      const src = readFileSync(resolve(root, f), "utf8");
      expect(src, f).toContain("surface-raised");
    }
  });
});

/**
 * ⭐⭐ EVERY CLICK GLIDES (owner, 2026-11-12: "every click should be a slower load, animated, professional … no click
 * should ever be abrupt"). The pace is KFI-Housing v220's, number for number; these pins are ported from its
 * index.css.test.ts and App.test.ts, against this app's files.
 */
describe("every click glides — the KFI-Housing v220 pace", () => {
  const read = (p: string) => readFileSync(resolve(CSS_PATH!, "..", p), "utf8");
  const motion = read("lib/motion.ts");
  const extra = read("lib/motion-extra.ts");
  const app = read("App.tsx");
  const layout = read("components/layout.tsx");
  const theme = read("lib/theme.ts");

  it("moves every page together — the shared dials, never one page's own pace", () => {
    const root = CSS.slice(CSS.indexOf("--ease-out:"), CSS.indexOf("--default-transition-duration"));
    for (const [dial, ms] of [
      ["--dur-press", 120], ["--dur-in", 320], ["--dur-rise", 400], ["--dur-tile", 400], ["--dur-page", 400],
      ["--dur-fade", 400], ["--dur-pop", 400], ["--dur-overlay", 450], ["--dur-out", 400], ["--dur-travel", 450],
      ["--dur-roll", 400], ["--stagger", 0],
    ] as const) {
      expect(root, dial).toMatch(new RegExp(`${dial}:\\s*${ms}ms;`));
    }
    // (2026-12-19) One soft cross-fade in place: no page travel, a few pixels at most for a dialog, nothing one after another.
    expect(root).toMatch(/--enter-dist:\s*4px;/);
    expect(root).toMatch(/--page-dist:\s*0px;/);
    expect(root).toContain("--ease-out: cubic-bezier(0.22, 1, 0.36, 1)");
    expect(root).toContain("--ease-travel: cubic-bezier(0.45, 0, 0.55, 1)");
    expect(motion).toContain("export const STAGGER_CAP = 8;");
    // The older names ride the new dials: one system, not two.
    expect(SRC).toMatch(/--ease-enter:\s*var\(--ease-out\);/);
    expect(SRC).toMatch(/--ease-move:\s*var\(--ease-travel\);/);
    expect(SRC).toMatch(/--dur-soft:\s*var\(--dur-in\);/);
  });

  it("arrives SOLID EARLY — a section by 50%, a page by 35%, a dialog, sheet or toast by 18%", () => {
    expect(SRC).toMatch(/@keyframes riseIn \{\s*from \{ opacity: 0; \}\s*to \{ opacity: 1; \}\s*\}/);
    expect(SRC).not.toMatch(/@keyframes (riseIn|riseSoft|rollIn|rollOut|settleIn|pageOut|vtPageOut) \{[^}]*transform/);
    expect(SRC).toMatch(/@keyframes pageIn \{[^}]*\}\s*35% \{ opacity: 1; \}/);
    expect(SRC).toMatch(/@keyframes modalIn \{[^}]*\}\s*18% \{ opacity: 1; \}/);
    expect(SRC).toMatch(/@keyframes sheetInRight \{[^}]*\} 18% \{ opacity: 1; \}/);
    expect(SRC).toMatch(/@keyframes toastIn \{[^}]*\}\s*18% \{ opacity: 1; \}/);
    expect(SRC).toMatch(/\.anim-modal\[data-state="open"\] \{ animation: modalIn var\(--dur-overlay\)/);
    expect(SRC).toMatch(/\.anim-pop\[data-state="open"\] \{ animation: popIn var\(--dur-pop\)/);
    // Leaving is a fade on --dur-out, and a leaving overlay takes no pointer.
    expect(SRC).toMatch(/\.anim-modal\[data-state="closed"\] \{ animation: modalOut var\(--dur-out\) var\(--ease-travel\) forwards; pointer-events: none !important; \}/);
    // No scale anywhere in an overlay's arrival.
    expect(SRC).not.toMatch(/@keyframes (popIn|modalIn|sheetIn\w*) \{[^}]*scale/);
  });

  it("cross-fades a click into another page — and Back — and never leaves a blank beat", () => {
    expect(app).toContain("aroundNav={glideNav}");
    expect(motion).toContain("performance.now() - lastGesture < GESTURE_MS");
    expect(motion).toContain("export const GESTURE_MS = 600;");
    expect(motion).toContain('html.dataset["vt"] = kind;');
    expect(motion).toContain("flushSync(() => navigate(to, opts))");
    // Back / Forward: heard before wouter, handed on inside the cross-fade.
    expect(motion).toContain("e.stopImmediatePropagation();");
    // One soft cross-fade, in place: the old and the new start together on the same dial, no delay, no travel.
    expect(SRC).toMatch(/html\[data-vt="page"\]::view-transition-new\(root\) \{\s*animation: vtPageFade var\(--dur-fade\) var\(--ease-travel\) both;\s*\}/);
    expect(SRC).not.toMatch(/html\[data-vt="page"\]::view-transition[^{]*\{[^}]*animation-delay/);
    expect(SRC).toMatch(/html\[data-vt="page"\]::view-transition-old\(root\) \{\s*animation: vtPageOut var\(--dur-fade\) var\(--ease-travel\) both;/);
    // The top bar and the section tabs dissolve in place, each its own group; the lit underline travels.
    expect(SRC).toContain("[data-vt-bar] { view-transition-name: h2-bar; }");
    expect(SRC).toContain("[data-vt-tabs] { view-transition-name: h2-tabs; }");
    expect(SRC).toContain('[data-vt-line="section"] { view-transition-name: h2-line-section; }');
    expect(layout).toContain('data-vt-bar=""');
    expect(layout).toContain('data-vt-tabs=""');
    // Without the API: the old page out, then the next arrives whole.
    expect(SRC).toMatch(/\.page-out \{ animation: pageOut var\(--dur-out\) var\(--ease-travel\)/);
    expect(SRC).toMatch(/\.page-in\.page-whole \{\s*animation: pageFade var\(--dur-fade\) var\(--ease-out\) backwards;\s*\}/);
    expect(SRC).toMatch(/\.page-in\.page-crossed \{ animation: none; \}/);
    // The frame decides once, and a whole arrival stands down when it lands so nothing replays.
    expect(layout).toMatch(/const \[kind\] = useState\(\(\) => \{\s*const k = takeArrival\(path\);/);
    // The first page of a visit (deep link, reload) is simply there: a fade from zero hid the real numbers (LCP 40 → 1,244 ms).
    expect(motion).toContain('const kind = firstPage ? "first"');
    expect(layout).toContain('kind === "first" ? ""');
    expect(layout).toContain('e.animationName === "pageFade" || e.animationName === "pageIn"');
    // Stage 2: the page itself only fades (its tiles do the rising: one arrival, never two) over a ground, so no white dip.
    expect(SRC).not.toMatch(/html\[data-vt="page"\]::view-transition-new\(root\) \{[^}]*vtPageRise/);
    expect(SRC).toMatch(/html\[data-vt="page"\]::view-transition-group\(root\) \{\s*background: hsl\(var\(--background\)\);/);
  });

  it("opens the first page softly, from a visible start, and glides the lit button's pill", () => {
    // The first open's tiles rise from a visible start (never from nothing: first and largest paint do not wait).
    expect(SRC).toMatch(/@keyframes riseSoft \{\s*from \{ opacity: 0\.55;/);
    expect(SRC).toContain(".rise-in.rise-soft { animation-name: riseSoft; }");
    // Only the first open of a visit fades its sections in (together, no stagger); a click's page is the cross-fade itself.
    expect(motion).toContain('return { className: "rise-in rise-soft" };');
    expect(motion).toContain("if (!firstOpen ||");
    expect(layout).toContain("notePageArrived(k === \"first\")");
    // The pill travels on the travel dial; in a page cross-fade the bar's live picture shows; reduced motion stops both.
    expect(SRC).toMatch(/\.bar-pill\[data-ready\] \{\s*transition:\s*transform var\(--dur-travel\) var\(--ease-travel\)/);
    expect(SRC).toContain('html[data-vt="page"]::view-transition-old(h2-bar) { display: none; }');
    expect(SRC).toMatch(/\.bar-pill, \.tab-link::before, \.bar-btn, \.tab-link,/);
  });

  it("lets sections rise once, capped, never twice", () => {
    expect(SRC).toMatch(/\.rise-in \{ animation: riseIn var\(--dur-rise\) var\(--ease-out\) backwards; \}/);
    expect(SRC).toMatch(/\.rise-in \.rise-in \{ animation: none; \}/);
    expect(motion).toContain("export const RISE_WINDOW_MS = 2000;");
    for (const f of ["components/next/Panel.tsx", "components/next/PageHeader.tsx", "components/next/SummaryGroup.tsx"]) {
      expect(read(f), f).toContain("useRise()");
    }
    // Every arrival is `backwards`, never `both`: a held transform would re-anchor every fixed descendant.
    for (const k of ["page-in", "rise-in"]) expect(SRC).toMatch(new RegExp(`\\.${k} \\{ animation: \\w+ var\\([^)]+\\) var\\([^)]+\\) backwards; \\}`));
  });

  it("hands a skeleton over by fading it, opacity only — no transform over live content", () => {
    expect(extra).toContain("animate([{ opacity: 1 }, { opacity: 0 }]");
    expect(extra).not.toMatch(/ghostOut[\s\S]*?transform[\s\S]*?export function rowExit/);
    expect(read("components/ui/skeleton.tsx")).toContain("useGhostExit(ref)");
  });

  it("never mixes a moved or faded keyframe with a property the graphics chip can't draw", () => {
    const keyframes = [...SRC.matchAll(/@keyframes (\w+) \{([\s\S]*?)\}\s*(?=@keyframes|\.|\[|html|:|$)/g)].map((m) => ({ name: m[1]!, body: m[2]! }));
    expect(keyframes.map((k) => k.name)).toEqual(expect.arrayContaining(["pageIn", "riseIn", "rollIn", "rollOut", "modalIn", "popIn", "toastIn", "vtPageOut"]));
    for (const k of keyframes) {
      if (!/\b(transform|opacity):/.test(k.body)) continue;
      expect(k.body, k.name).not.toMatch(/\b(clip-path|width|height|background-position|top|left|margin|padding):/);
    }
  });

  it("keeps the lighter motion off anyone who asked for none, and never makes it slower than the app", () => {
    const at = CSS.indexOf('html[data-motion="lite"] {');
    const media = CSS.lastIndexOf("@media (prefers-reduced-motion: no-preference) {", at);
    expect(media).toBeGreaterThan(-1);
    const lite = SRC.slice(SRC.indexOf('html[data-motion="lite"] {'), SRC.indexOf("}", SRC.indexOf('html[data-motion="lite"] {')));
    expect(lite).toMatch(/--dur-in: 100ms;/);
    expect(lite).toMatch(/--dur-travel: 0ms;/);
    expect(lite).toMatch(/--stagger: 0ms;/);
    // The single-layer glides keep their full length on an old computer.
    for (const d of ["--dur-out", "--dur-fade", "--dur-page", "--dur-overlay", "--dur-pop", "--enter-dist"]) expect(lite, d).not.toContain(d);
  });

  it("cross-fades light ⇄ dark as one picture, and swaps at once where it can't", () => {
    expect(theme).toContain('pageTransition(() => swap(true), "theme")');
    expect(theme).toContain("flushSync(emit)");
    expect(SRC).toMatch(/::view-transition-group\(\*\),\s*::view-transition-old\(\*\),\s*::view-transition-new\(\*\) \{\s*animation-duration: var\(--dur-fade\);/);
    // pageTransition stands down for a hidden tab, reduced motion and a browser without the API.
    for (const k of ["document.hidden", "reducedMotion()", 'typeof doc.startViewTransition !== "function"']) expect(motion).toContain(k);
    // Nothing re-colours every element frame by frame.
    expect(SRC).not.toMatch(/(^|[{};])\s*\*\s*(,[^{]*)?\{[^}]*transition:[^}]*color/m);
  });

  it("glows navy ink under the pointer on a clickable tile, from a token (light and dark)", () => {
    expect(SRC).toContain("radial-gradient(480px circle at var(--mx, 50%) var(--my, 0%), hsl(var(--primary-ink) / 0.08), transparent 42%)");
    expect(SRC).toContain(".group:hover > .tile-glow { opacity: 1; }");
    const tile = read("pages/next/dashboard/tileParts.tsx");
    expect(tile).toContain("onPointerMove={glowAt}");
    expect(tile).toContain('className="tile-glow pointer-events-none absolute inset-0 -z-10"');
  });
});
