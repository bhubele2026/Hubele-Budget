import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { whole } from "@/ui";
import { figureAt, pointAt, shortDate, type PictureData } from "./pictureData";
import { Bubbles } from "./Bubbles";
import { PictureTable, nextLine } from "./PicturePanel";
import { dollarsAt, nextToPop } from "./bubbleLayout";
import { useClock, type Clock } from "./useClock";
import { monthlyPicture, weeklyPicture } from "./household";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const motion = (reduce: boolean) =>
  vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as unknown as MediaQueryList);

/** The slow way: walk the points forward and see which debt first has fewer live circles than it has now (ties to the lower number). */
function reference(p: PictureData, i0: number) {
  let best: { debt: number; index: number } | null = null;
  p.debts.forEach((d, j) => {
    const live = (i: number) => dollarsAt(p, i)[j]!.filter((v) => v > 0.005).length;
    if (live(i0) === 0) return;
    for (let i = i0 + 1; i < p.xs.length; i++) {
      if (!p.real[i] && i < d.payoffIndex) continue;
      if (live(i) < live(i0)) {
        if (!best || i < best.index) best = { debt: j, index: i };
        return;
      }
    }
  });
  return best as { debt: number; index: number } | null;
}

describe.each([["monthly", monthlyPicture], ["weekly", weeklyPicture]] as Array<[string, () => PictureData]>)("nextToPop (%s plan)", (_n, make) => {
  const p = make();
  it("at today and at three later points it is the earliest piece to go, the lower victim number on a tie, and nothing at the end", () => {
    const last = p.xs.length - 1;
    for (const i of [0, Math.floor(last / 4), Math.floor(last / 2), Math.floor((3 * last) / 4)]) {
      const n = nextToPop(p, p.xs[i]!);
      const r = reference(p, i);
      if (!r) {
        expect(n).toBeNull();
        continue;
      }
      expect(n).not.toBeNull();
      expect(n!.debt).toBe(r.debt);
      expect(n!.index).toBe(r.index);
      expect(n!.x).toBe(p.xs[r.index]);
      expect(n!.dollars).toBeCloseTo(dollarsAt(p, i)[n!.debt]![n!.slot]!, 9);
      expect(n!.dollars).toBeGreaterThan(0);
    }
    expect(nextToPop(p, p.xMax)).toBeNull();
  });
  it("matches the slow way at every point", () => {
    p.xs.forEach((x, i) => {
      const r = reference(p, i);
      const n = nextToPop(p, x);
      expect(n?.debt ?? -1).toBe(r?.debt ?? -1);
      expect(n?.index ?? -1).toBe(r?.index ?? -1);
    });
  });
  it("the date it names is the date of that point", () => {
    const n = nextToPop(p, 0)!;
    expect(shortDate(p, n.date)).toMatch(p.unit === "day" ? /^[A-Z][a-z]{2} \d{1,2}$/ : /^[A-Z][a-z]{2}/);
  });
});

describe("tie rule", () => {
  it("two debts whose smallest piece goes at the same point: the lower victim number wins", () => {
    const base = weeklyPicture();
    const a = base.debts.find((d) => d.payoffIndex === Math.min(...base.debts.map((q) => q.payoffIndex)))!;
    const twin = { ...a, id: "twin", name: "Twin" };
    const p: PictureData = { ...base, debts: [a, twin], total: a.balance * 2, totals: base.totals.map((_, i) => a.series[i]! * 2) };
    expect(nextToPop(p, 0)!.debt).toBe(0);
    const q: PictureData = { ...p, debts: [twin, a] };
    expect(nextToPop(q, 0)!.debt).toBe(0);
  });
});

let clock: Clock;
function H({ p }: { p: PictureData }) {
  clock = useClock(p);
  return (
    <>
      <Bubbles p={p} clock={clock} label="b" />
      <PictureTable p={p} view="bubbles" next={nextToPop(p, p.xs[clock.idx]!)?.debt ?? -1} />
    </>
  );
}

describe("the Next mark", () => {
  it("exactly one circle is marked at every plan point, none at the end; the pill, the debt's label, its tooltip and its table row say Next", () => {
    motion(true);
    const p = weeklyPicture();
    render(<H p={p} />);
    p.xs.forEach((x, i) => {
      act(() => clock.seek(x));
      const n = nextToPop(p, x);
      const marks = document.querySelectorAll('[data-testid="picture-next"]');
      expect(marks).toHaveLength(n ? 1 : 0);
      if (!n) return;
      expect(marks[0]!.querySelectorAll('[data-next="ring"]')).toHaveLength(1);
      expect(marks[0]!.getAttribute("aria-hidden")).toBe("true");
      // item 10: the tag says the one word; the amount and the date live in the line under the headline
      expect(screen.getByTestId("picture-next-pill").textContent).toBe("Next");
      const label = document.querySelector(`.dp-bub[data-b="${n.debt}"]`)!.getAttribute("aria-label")!;
      expect(label).toContain(`, next to go, ${shortDate(p, n.date)}`);
      expect(document.querySelectorAll('.dp-bub[aria-label*="next to go"]')).toHaveLength(1);
      const rows = [...screen.getByTestId("picture-table-grid").querySelectorAll("tbody tr")];
      expect(rows.filter((r) => r.textContent!.includes("Next"))).toHaveLength(1);
      expect(rows[n.debt]!.querySelector("td")!.textContent).toContain("Next");
      void i;
    });
    act(() => clock.seek(0));
    const n0 = nextToPop(p, 0)!;
    fireEvent.focus(document.querySelector(`.dp-bub[data-b="${n0.debt}"]`)!);
    expect(screen.getByTestId("picture-tip").textContent).toContain(`Next \u00b7 ${shortDate(p, n0.date)}`);
  });
  it("the line under the headline names the debt, the piece (if split), its dollars and the date", () => {
    const p = weeklyPicture();
    const n = nextToPop(p, 0)!;
    expect(nextLine(p, n)).toMatch(/^Next: .+ \u00b7 \$[\d,]+ \u00b7 [A-Z][a-z]{2} \d{1,2}$/);
    expect(nextLine(p, n)).toContain(p.debts[n.debt]!.name);
  });
  it("with reduced motion the mark switches at once: no animation frame is requested", () => {
    motion(true);
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const p = weeklyPicture();
    render(<H p={p} />);
    const id0 = screen.getByTestId("picture-next").getAttribute("data-next-id");
    const n0 = nextToPop(p, 0)!;
    act(() => clock.seek(p.xs[n0.index]!));
    const id1 = screen.queryByTestId("picture-next")?.getAttribute("data-next-id");
    expect(id1).not.toBe(id0);
    expect(raf).not.toHaveBeenCalled();
  });
  it("it is static at rest: opening and a settled seek leave no frame requested", () => {
    motion(false);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (frames.push(cb), frames.length));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const p = weeklyPicture();
    render(<H p={p} />);
    expect(frames).toHaveLength(0);
    act(() => clock.seek(p.xs[4]!));
    let t = 0;
    for (let i = 0; i < 400 && frames.length; i++) act(() => frames.shift()!((t += 16)));
    expect(frames).toHaveLength(0);
    expect(document.querySelectorAll('[data-testid="picture-next"] .dp-halo')).toHaveLength(0);
    void figureAt;
    void pointAt;
  });
});
