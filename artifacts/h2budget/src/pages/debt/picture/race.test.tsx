import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { whole } from "@/ui";
import { figureAt, shortMonth, type PictureData } from "./pictureData";
import { Race, raceLayout, raceShare } from "./Race";
import { useClock, type Clock } from "./useClock";
import { monthlyPicture, weeklyPicture } from "./household";

afterEach(cleanup);
const both: Array<[string, () => PictureData]> = [
  ["monthly", monthlyPicture],
  ["weekly", weeklyPicture],
];

describe.each(both)("raceLayout (%s plan)", (_n, make) => {
  const p = make();
  it("every dot is at the start at point 0 and on the line from its payoff point on", () => {
    const a = raceLayout(p, 0, 100, 900);
    for (const d of a) {
      expect(d.f).toBe(0);
      expect(d.x).toBe(100);
      expect(d.done).toBe(false);
    }
    p.debts.forEach((d, k) => {
      for (let i = d.payoffIndex; i < p.xs.length; i++) {
        const l = raceLayout(p, i, 100, 900)[k]!;
        expect(l.x).toBe(900);
        expect(l.done).toBe(true);
      }
      if (d.payoffIndex > 0) expect(raceLayout(p, d.payoffIndex - 1, 100, 900)[k]!.done).toBe(false);
    });
  });
  it("a dot never moves backwards, and its distance is the share paid", () => {
    p.debts.forEach((d, k) => {
      let prev = -1;
      for (let i = 0; i < p.xs.length; i++) {
        const l = raceLayout(p, i, 0, 1000)[k]!;
        expect(l.x).toBeGreaterThanOrEqual(prev);
        prev = l.x;
        if (p.real[i] && i < d.payoffIndex && 1 - d.series[i]! / d.balance >= raceShare(d, i - 1 < 0 ? 0 : i - 1, p)) expect(l.f).toBeCloseTo(Math.max(0, 1 - d.series[i]! / d.balance), 9);
      }
    });
  });
  it("a balance that grows for a while does not walk the dot back", () => {
    const d = { ...p.debts[0]!, balance: 100, series: [100, 90, 95, 80, 0], payoffIndex: 4 };
    const f = [0, 1, 2, 3, 4].map((i) => raceShare(d, i));
    [0, 0.1, 0.1, 0.2, 1].forEach((v, i) => expect(f[i]).toBeCloseTo(v, 9));
  });
});

let clock: Clock;
function Harness({ p }: { p: PictureData }) {
  clock = useClock(p);
  return <Race p={p} clock={clock} label="race" />;
}
describe.each(both)("the race card (%s plan)", (_n, make) => {
  const p = make();
  it("a lane per debt in payoff order, the payoff month appears beside a finished dot, and the figures are the plan's", () => {
    render(<Harness p={p} />);
    const labels = () => screen.getAllByRole("img").filter((e) => e.getAttribute("tabindex") === "0").map((e) => e.getAttribute("aria-label")!);
    expect(labels()).toHaveLength(p.debts.length);
    p.xs.forEach((x, i) => {
      act(() => clock.seek(x));
      labels().forEach((l, k) => expect(l.startsWith(`${p.debts[k]!.name}: ${whole(figureAt(p.debts[k]!, p, i))} left`)).toBe(true));
      const months = [...document.querySelectorAll("svg text")].filter((t) => t.getAttribute("opacity") === "1" && /^[A-Z][a-z]{2} ’\d\d$/.test(t.textContent ?? ""));
      expect(months).toHaveLength(p.debts.filter((d) => i >= d.payoffIndex).length);
    });
    act(() => clock.seek(p.xMax));
    expect(screen.getAllByText(shortMonth(p.debts[0]!.payoffDate)).length).toBeGreaterThan(0);
  });
});
