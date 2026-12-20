import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent } from "@testing-library/react";
import { whole } from "@/ui";
import { dateAt, dateWords, evenTicks, figureAt, longMonth, pointAt, readAt, totalAt, type PictureData } from "./pictureData";
import { HEAT_STOPS, heatColor } from "./chartKit";
import { useClock, type Clock } from "./useClock";
import { PictureControls } from "./PictureControls";
import { monthlyPicture, weeklyPicture } from "./household";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const both: Array<[string, () => PictureData]> = [
  ["monthly", monthlyPicture],
  ["weekly", weeklyPicture],
];

describe.each(both)("the readers (%s plan)", (_n, make) => {
  const p = make();
  it("a point reads as itself, and the clock between two points reads the point behind it", () => {
    p.xs.forEach((x, i) => {
      expect(pointAt(p, x)).toBe(i);
      if (i < p.xs.length - 1) {
        const mid = (x + p.xs[i + 1]!) / 2;
        expect(pointAt(p, mid)).toBe(i);
        expect(pointAt(p, p.xs[i + 1]! - 1e-6)).toBe(i);
      }
    });
  });
  it("before the start reads today; at the end reads the last point (every debt at $0)", () => {
    expect(pointAt(p, -5)).toBe(0);
    expect(pointAt(p, p.xMax)).toBe(p.xs.length - 1);
    expect(pointAt(p, p.xMax + 10)).toBe(p.xs.length - 1);
    for (const d of p.debts) {
      expect(readAt(d.series, p, 0)).toBe(d.balance);
      expect(readAt(d.series, p, p.xMax)).toBe(0);
    }
  });
  it("the date at the end is the debt-free date", () => {
    const e = dateAt(p, p.xMax);
    expect(longMonth(e)).toBe(longMonth(p.debtFreeDate));
    if (p.unit === "day") expect(e).toEqual(p.debtFreeDate);
  });
});

describe("dates on the readout", () => {
  it("day unit reads 'Dec 19, 2026', month unit reads 'March 2027'", () => {
    const w = weeklyPicture();
    expect(dateWords(w, 0)).toBe("Nov 10, 2026");
    expect(dateWords(monthlyPicture(), 0)).toBe("Today");
    expect(dateWords(monthlyPicture(), 1)).not.toBe("Today");
    expect(dateWords(w, w.xMax)).toBe("Jan 1, 2027");
    const m = monthlyPicture();
    expect(dateWords(m, m.xMax)).toBe(longMonth(m.debtFreeDate));
    expect(dateWords(m, 3.9)).toBe(dateWords(m, 3));
  });
});

describe("heatColor", () => {
  it("is the stop's own token at each stop, and the last stop above 30%", () => {
    expect(HEAT_STOPS).toEqual([0, 18, 24, 30]);
    expect(heatColor(0)).toBe("var(--dp-heat-0)");
    expect(heatColor(0.18)).toBe("var(--dp-heat-1)");
    expect(heatColor(0.24)).toBe("var(--dp-heat-2)");
    expect(heatColor(0.3)).toBe("var(--dp-heat-3)");
    expect(heatColor(0.45)).toBe("var(--dp-heat-3)");
    expect(heatColor(-1)).toBe("var(--dp-heat-0)");
  });
  it("mixes the two neighbouring tokens between stops, and holds no colour itself", () => {
    expect(heatColor(0.09)).toBe("color-mix(in srgb, var(--dp-heat-0) 50%, var(--dp-heat-1))");
    expect(heatColor(0.21)).toBe("color-mix(in srgb, var(--dp-heat-1) 50%, var(--dp-heat-2))");
    expect(heatColor(0.27)).toBe("color-mix(in srgb, var(--dp-heat-2) 50%, var(--dp-heat-3))");
    for (const a of [0.01, 0.1, 0.2, 0.25, 0.29]) expect(heatColor(a)).not.toMatch(/#[0-9a-f]{3}|[^s]rgb\(|hsl\(/i);
  });
});

let clock: Clock;
function Harness({ p }: { p: PictureData }) {
  clock = useClock(p);
  return <PictureControls p={p} clock={clock} />;
}

describe.each(both)("the control row (%s plan)", (_n, make) => {
  const p = make();
  it("at every plan point the readout's total is the plan's, and the end says Debt-free", () => {
    render(<Harness p={p} />);
    p.xs.forEach((x, i) => {
      act(() => clock.seek(x));
      const text = screen.getByTestId("picture-readout").textContent!;
      expect(text).toContain(i === p.xs.length - 1 ? "Debt-free" : `${whole(totalAt(p, i))} left`);
      expect(screen.getByTestId("picture-timeline").getAttribute("aria-valuetext")).toBe(`${screen.getByTestId("picture-readout").querySelector("span")!.textContent}, ${i === p.xs.length - 1 ? "Debt-free" : `${whole(totalAt(p, i))} left`}`);
    });
  });
  it("the figure changes when the clock crosses a point, not in between", () => {
    render(<Harness p={p} />);
    const a = p.xs[1]!;
    const b = p.xs[2]!;
    act(() => clock.seek(a));
    const at = screen.getByTestId("picture-readout").querySelector("b")!.textContent;
    act(() => clock.seek(a + (b - a) * 0.9));
    expect(screen.getByTestId("picture-readout").querySelector("b")!.textContent).toBe(at);
    act(() => clock.seek(b));
    expect(screen.getByTestId("picture-readout").querySelector("b")!.textContent).toBe(`${whole(totalAt(p, 2))} left`);
  });
  it("Play, Pause and Replay: the label follows, Replay starts from today, a drag pauses", () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (frames.push(cb), frames.length));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    render(<Harness p={p} />);
    const btn = screen.getByTestId("picture-play");
    expect(btn.textContent).toBe("Play");
    fireEvent.click(btn);
    expect(btn.textContent).toBe("Pause");
    let t = 1000;
    const runFrames = (n: number, dt: number) => {
      for (let i = 0; i < n; i++) {
        const f = frames.shift();
        if (!f) break;
        t += dt;
        act(() => f(t));
      }
    };
    runFrames(1, 16);
    runFrames(100, 50); // 5 s of a 40 s run
    expect(clock.getX()).toBeGreaterThan(p.xMax * 0.1);
    expect(clock.getX()).toBeLessThan(p.xMax * 0.16);
    fireEvent.click(btn);
    expect(btn.textContent).toBe("Play");
    fireEvent.click(btn);
    runFrames(1, 16);
    runFrames(1000, 50);
    expect(clock.ended).toBe(true);
    expect(btn.textContent).toBe("Replay");
    fireEvent.click(btn);
    expect(clock.getX()).toBe(0);
    expect(btn.textContent).toBe("Pause");
    fireEvent.change(screen.getByTestId("picture-timeline"), { target: { value: String(p.xMax / 2) } });
    expect(btn.textContent).toBe("Play");
    expect(clock.playing).toBe(false);
    vi.useRealTimers();
  });
  it("the arrow keys step to the next and previous plan point", () => {
    render(<Harness p={p} />);
    const tl = screen.getByTestId("picture-timeline");
    fireEvent.keyDown(tl, { key: "ArrowRight" });
    expect(clock.getX()).toBe(p.xs[1]);
    fireEvent.keyDown(tl, { key: "ArrowRight" });
    expect(clock.getX()).toBe(p.xs[2]);
    fireEvent.keyDown(tl, { key: "ArrowLeft" });
    expect(clock.getX()).toBe(p.xs[1]);
  });
});

describe("figures are the plan's own", () => {
  const w = weeklyPicture();
  it("a point added between two payment days is not real, and no figure is read there", () => {
    expect(w.real[0]).toBe(true);
    expect(w.real.some((r) => !r)).toBe(true);
    w.xs.forEach((_, i) => {
      if (w.real[i]) return;
      for (const d of w.debts) if (i < d.payoffIndex) expect(figureAt(d, w, i)).toBe(figureAt(d, w, i - 1));
    });
  });
  it("at every x each figure is the weekly plan's own `owed` for the last payment day (a paid debt reads $0), and the total is their sum", async () => {
    const { WEEKLY_INPUT } = await import("./household");
    const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
    const t0 = day(WEEKLY_INPUT.today);
    const payX = [0, ...WEEKLY_INPUT.weeks.map((d) => day(d) - t0)];
    w.xs.forEach((x, i) => {
      let sum = 0;
      for (const d of w.debts) {
        const src = WEEKLY_INPUT.debts.find((q) => q.debtId === d.id)!;
        const vals = [src.balance, ...src.owed];
        const k = payX.filter((px) => px <= x).length - 1;
        const want = x >= day(src.payoffDate!) - t0 ? 0 : vals[k]!;
        expect(figureAt(d, w, i), `${d.name} @${x}`).toBe(want);
        sum += want;
      }
      expect(totalAt(w, i)).toBeCloseTo(sum, 6);
    });
  });
  it("the date is never ahead of the point the figures are read from", () => {
    for (let x = 0; x <= w.xMax; x += 0.25) {
      const i = pointAt(w, x);
      const shown = dateAt(w, x).getTime();
      const pointDate = dateAt(w, w.xs[i]!).getTime();
      expect(shown).toBeGreaterThanOrEqual(pointDate);
      if (i + 1 < w.xs.length) expect(shown).toBeLessThan(dateAt(w, w.xs[i + 1]!).getTime());
    }
  });
});

describe("the timeline's month marks", () => {
  it("are evenly spaced: every k-th mark, none skipped in between, none closer than the gap", () => {
    for (const make of [monthlyPicture, weeklyPicture]) {
      const p = make();
      for (const w of [300, 640, 1000, 1240]) {
        const px = (x: number) => 10 + ((w - 20) * x) / p.xMax;
        const t = evenTicks(p.ticks, px, 52, w - 14);
        for (let i = 1; i < t.length; i++) expect(px(t[i]!.x) - px(t[i - 1]!.x)).toBeGreaterThanOrEqual(52);
        const idxs = t.map((m) => p.ticks.findIndex((q) => q.x === m.x));
        const stride = idxs[1]! - idxs[0]!;
        idxs.forEach((v, i) => expect(v).toBe(i * stride));
      }
    }
  });
});

describe("a plan that is one point, or shrinks", () => {
  function Bar({ p }: { p: PictureData }) {
    const c: Clock = useClock(p);
    return <PictureControls p={p} clock={c} />;
  }
  it("a single-point plan draws without NaN", () => {
    const m = monthlyPicture();
    const one: PictureData = { ...m, xs: [0], xMax: 0, ticks: [m.ticks[0]!], totals: [m.totals[0]!], real: [true], debts: m.debts.map((d) => ({ ...d, series: [d.series[0]!], payoffIndex: 5 })) };
    const { container } = render(<Bar p={one} />);
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  });
  it("a plan that gets shorter under a clock sitting at a later point still reads", () => {
    const long = monthlyPicture();
    const short = weeklyPicture();
    const { rerender, container } = render(<Bar p={long} />);
    rerender(<Bar p={short} />);
    expect(container.innerHTML).not.toMatch(/NaN|undefined/);
  });
});
