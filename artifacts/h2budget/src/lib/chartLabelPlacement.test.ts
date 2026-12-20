import { describe, expect, it } from "vitest";
import { AIR, CUSHION_CLEAR, placeCushionLabel, BUF_CHAR_PX, bufferBox, bufferLabelAbove, FOOT, LOW_CHAR_PX, lowBox, overlaps, PLATE_PAD, placeCalmLabels, placeLowLabel, LEADER_FROM, leaderFor, type Box } from "./chartLabelPlacement";

const plot = { plotTop: 14, plotH: 300, plotLeft: 56, plotRight: 380 };
const buf = (y: number) => bufferBox(380, y, 110);

describe("(E4) low-point label placement", () => {
  it("below the dot in the top half", () => {
    expect(placeLowLabel({ ...plot, dotX: 200, dotY: 60, anchor: "middle", lowWidth: 150, buffer: buf(250) }).below).toBe(true);
  });
  it("above the dot in the bottom half, clear of the buffer label", () => {
    const r = placeLowLabel({ ...plot, dotX: 120, dotY: 280, anchor: "middle", lowWidth: 150, buffer: buf(100) });
    expect(r).toEqual({ below: false, anchor: "middle", hideBuffer: false });
  });
  it("a dot at the buffer line near the right edge: the label never overlaps the buffer label, or the buffer label yields", () => {
    for (const dotY of [150, 190, 200, 212, 230]) {
      for (const anchor of ["start", "middle", "end"] as const) {
        const b = buf(200);
        const r = placeLowLabel({ ...plot, dotX: 350, dotY, anchor, lowWidth: 150, buffer: b });
        if (!r.hideBuffer) expect(overlaps(lowBox(350, dotY, 150, anchor, r.below), b)).toBe(false);
      }
    }
  });
  it("hides the buffer label when neither side clears it", () => {
    const b = { x0: 0, x1: 400, y0: 0, y1: 400 };
    expect(placeLowLabel({ ...plot, dotX: 200, dotY: 200, anchor: "middle", lowWidth: 150, buffer: b }).hideBuffer).toBe(true);
  });
  it("below, the other way round: when the buffer label sits to the right the label turns left", () => {
    const b = buf(200);
    const r = placeLowLabel({ ...plot, dotX: 200, dotY: 200, anchor: "middle", lowWidth: 170, buffer: b });
    expect(r.hideBuffer).toBe(false);
    expect(overlaps(lowBox(200, 200, 170, r.anchor, r.below), b)).toBe(false);
  });
  it("a buffer line at the plot's bottom puts its label above the line, off the x ticks", () => {
    expect(bufferLabelAbove(305, 314)).toBe(true);
    expect(bufferLabelAbove(200, 314)).toBe(false);
    const box = bufferBox(380, 305, 100, true);
    expect(box.y1).toBeLessThan(305);
  });
  it("no buffer label: nothing to avoid", () => {
    expect(placeLowLabel({ ...plot, dotX: 200, dotY: 200, anchor: "middle", lowWidth: 150, buffer: null }).hideBuffer).toBe(false);
  });
});

describe("(Clean forecast line) the calm chart's three plated labels", () => {
  // A 390 px phone: the chart is about 326 px wide, so the plot runs x 56…310, y 14…314.
  const phone: Box = { x0: 56, x1: 310, y0: 14, y1: 314 };
  const desktop: Box = { x0: 56, x1: 878, y0: 14, y1: 414 };
  const lowW = "Low $1,542.90 · Dec 31".length * LOW_CHAR_PX;
  const cushW = "Cushion $1,500.00".length * BUF_CHAR_PX + 2 * PLATE_PAD;
  const todayW = "Today".length * BUF_CHAR_PX + 2 * PLATE_PAD;
  /** A curve that sits `gap` px above the low dot everywhere except at the dot itself. */
  const vee = (dotX: number, dotY: number) => (x0: number, x1: number) =>
    x0 <= dotX && x1 >= dotX ? { y0: dotY - 120, y1: dotY } : { y0: dotY - 160, y1: dotY - 40 };
  const hit = (a: Box | null | undefined, b: Box | null | undefined) => !!a && !!b && overlaps(a, b, 0);

  it("Today sits at the top, right of its rule; left of it at the right edge", () => {
    const a = placeCalmLabels({ plot: phone, todayX: 56, todayWidth: todayW, low: null, cushion: null });
    expect(a.today).toEqual({ x0: 61, x1: 61 + todayW, y0: 16, y1: 30 });
    const b = placeCalmLabels({ plot: phone, todayX: 305, todayWidth: todayW, low: null, cushion: null });
    expect(b.today!.x1).toBeLessThanOrEqual(300);
  });

  it("the low label goes under its dot when nothing is in the way", () => {
    const r = placeCalmLabels({ plot: desktop, todayX: 56, todayWidth: todayW, low: { dotX: 400, dotY: 200, width: lowW, anchor: "middle" }, cushion: { y: 380, width: cushW }, curveSpan: vee(400, 200) });
    expect(r.low).toMatchObject({ below: true, anchor: "middle", dy: 0 });
    expect(r.cushion).toMatchObject({ end: "right", above: false });
  });

  it("a low point just over the cushion: the label drops under the rule, never on it", () => {
    const r = placeCalmLabels({ plot: desktop, todayX: 56, todayWidth: todayW, low: { dotX: 400, dotY: 300, width: lowW, anchor: "middle" }, cushion: { y: 304, width: cushW }, curveSpan: vee(400, 300) });
    expect(r.low!.below).toBe(true);
    expect(r.low!.dy).toBeGreaterThan(0);
    expect(r.low!.box.y0).toBeGreaterThan(304 + 2);
    expect(hit(r.low!.box, r.cushion?.box)).toBe(false);
  });

  it("390 px: the low label and the cushion label never collide, wherever the low point falls", () => {
    for (const cushionY of [120, 200, 260, 290, 300]) {
      for (const dotY of [40, 150, cushionY - 30, cushionY - 4, cushionY + 8]) {
        for (const frac of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
          const dotX = phone.x0 + frac * (phone.x1 - phone.x0);
          const anchor = frac <= 0.2 ? "start" : frac >= 0.8 ? "end" : "middle";
          const r = placeCalmLabels({ plot: phone, todayX: 56, todayWidth: todayW, low: { dotX, dotY, width: lowW, anchor }, cushion: { y: cushionY, width: cushW }, curveSpan: vee(dotX, dotY) });
          const at = `cushion ${cushionY}, dot ${dotY}, x ${frac}`;
          expect(hit(r.low!.box, r.cushion?.box), at).toBe(false);
          expect(hit(r.low!.box, r.today), at).toBe(false);
          expect(hit(r.cushion?.box, r.today), at).toBe(false);
          // Every plate stays inside the plot, off the payday ticks along the bottom edge.
          for (const b of [r.low!.box, r.cushion?.box, r.today]) {
            if (!b) continue;
            expect(b.x0, at).toBeGreaterThanOrEqual(phone.x0);
            expect(b.x1, at).toBeLessThanOrEqual(phone.x1);
          }
          if (r.cushion) expect(r.cushion.box.y1, at).toBeLessThanOrEqual(phone.y1 - FOOT);
        }
      }
    }
  });

  it("the cushion label keeps clear air from the curve: it changes side, then end, then yields", () => {
    // The curve runs right through the spot under the rule at the right end: the label goes above the rule.
    const through = (y: number) => () => ({ y0: y, y1: y + 6 });
    const a = placeCalmLabels({ plot: desktop, todayX: 56, todayWidth: todayW, low: null, cushion: { y: 200, width: cushW }, curveSpan: through(210) });
    expect(a.cushion).toMatchObject({ end: "right", above: true });
    expect(a.cushion!.box.y1).toBeLessThanOrEqual(210 - AIR);
    // A narrow plot, the rule near the bottom edge, the low label just above it: the low label's first spot leaves the cushion
    // label no place, so (Polish Q2) the low label takes another spot that clears the line and the cushion label stands. They
    // never overlap. (It used to drop the cushion label here.)
    const tight = placeCalmLabels({ plot: { x0: 56, x1: 180, y0: 14, y1: 314 }, todayX: 56, todayWidth: todayW, low: { dotX: 118, dotY: 270, width: 110, anchor: "middle" }, cushion: { y: 300, width: 110 } });
    expect(tight.cushion).not.toBeNull();
    expect(hit(tight.low!.box, tight.cushion!.box)).toBe(false);
    // And when no spot at all lets it stand (the plot is too small for both), it is dropped, never overlapped.
    const cramped = placeCalmLabels({ plot: { x0: 56, x1: 150, y0: 14, y1: 80 }, todayX: 56, todayWidth: todayW, low: { dotX: 100, dotY: 50, width: 110, anchor: "middle" }, cushion: { y: 60, width: 110 } });
    expect(cramped.cushion == null || !hit(cramped.low!.box, cramped.cushion.box)).toBe(true);
  });
});

describe("⭐ the cushion label is drawn only where the balance line clears it by 6 px", () => {
  const P: Box = { x0: 56, x1: 878, y0: 14, y1: 414 };
  const W = "Cushion $750".length * BUF_CHAR_PX + 2 * PLATE_PAD;
  const Y = 200;
  const right = bufferBox(P.x1, Y, W, false);
  const left = { x0: P.x0 + 5, x1: P.x0 + 5 + W, y0: right.y0, y1: right.y1 };
  /** The balance line crosses the given x ranges at the label's height; everywhere else it is far above. */
  const lineThrough = (ranges: Array<[number, number]>) => (x0: number, x1: number) =>
    ranges.some(([a, b]) => x0 < b && x1 > a) ? { y0: Y - 30, y1: Y + 30 } : { y0: 20, y1: 60 };
  const spot = (curveSpan?: (a: number, b: number) => { y0: number; y1: number } | null) => placeCushionLabel({ plot: P, y: Y, width: W, curveSpan });

  it("clear of the line: the right end", () => {
    expect(spot(lineThrough([]))).toMatchObject({ end: "right" });
    expect(spot()).toMatchObject({ end: "right" });
  });
  it("the line runs through the right end: the left end", () => {
    const r = spot(lineThrough([[right.x0, right.x1]]));
    expect(r).toMatchObject({ end: "left" });
    expect(r!.box.x0).toBeGreaterThanOrEqual(P.x0);
  });
  it("the line runs through both ends: no label at all", () => {
    expect(spot(lineThrough([[right.x0, right.x1], [left.x0, left.x1]]))).toBeNull();
  });
  it("the gap is 6 px: a line 5 px off the label does not clear it, a line 7 px off does", () => {
    expect(CUSHION_CLEAR).toBe(6);
    // The line sits wholly above the label under the rule (box.y0 = Y + 5); the label above the rule is blocked by it too.
    const under = bufferBox(P.x1, Y, W, false);
    const above = bufferBox(P.x1, Y, W, true);
    const line = (gap: number) => (x0: number, x1: number) => (x0 < P.x1 && x1 > P.x0 ? { y0: above.y0 - 40, y1: under.y0 - gap } : null);
    // gap 5: the line is within 6 px of the label under the rule (and crosses the one above): nowhere clears at either end.
    expect(placeCushionLabel({ plot: P, y: Y, width: W, curveSpan: line(5) })).toBeNull();
    // gap 7: under the rule clears it.
    expect(placeCushionLabel({ plot: P, y: Y, width: W, curveSpan: line(7) })).toMatchObject({ end: "right", above: false });
  });
});

// (Polish Q2, items 7 and 8) The low label never covers the balance line, whatever shape the line has.
describe("⭐ the low label's plate is clear of the balance line, with a leader when it sits away from the dot", () => {
  const P: Box = { x0: 56, x1: 878, y0: 14, y1: 414 };
  const N = 31;
  const xAt = (i: number) => P.x0 + (i / (N - 1)) * (P.x1 - P.x0);
  /** A balance line from one y (px) per day: its span between two x's (whole segments) and its y at one x (the chord). */
  const curve = (ys: number[]) => ({
    curveSpan: (x0: number, x1: number) => {
      const a = Math.max(0, Math.floor(((x0 - P.x0) / (P.x1 - P.x0)) * (N - 1)));
      const b = Math.min(N - 1, Math.ceil(((x1 - P.x0) / (P.x1 - P.x0)) * (N - 1)));
      const seg = ys.slice(a, b + 1);
      return { y0: Math.min(...seg), y1: Math.max(...seg) };
    },
    curveAt: (x: number) => {
      const f = ((x - P.x0) / (P.x1 - P.x0)) * (N - 1);
      if (f < 0 || f > N - 1) return null;
      const i = Math.min(N - 2, Math.floor(f));
      return ys[i]! + (ys[i + 1]! - ys[i]!) * (f - i);
    },
  });
  /** True when the plate (no air) meets the line anywhere along its width, walked every pixel. */
  const meetsLine = (b: Box, at: (x: number) => number | null) => {
    for (let x = Math.ceil(b.x0); x <= b.x1; x++) {
      const y = at(x);
      if (y != null && y >= b.y0 && y <= b.y1) return true;
    }
    return false;
  };
  const lowW = "Low $420.00 · Mar 3".length * LOW_CHAR_PX;
  const todayW = 5 * BUF_CHAR_PX + 2 * PLATE_PAD;
  const run = (ys: number[], lowI: number, cushionY: number | null = 100) => {
    const c = curve(ys);
    const r = placeCalmLabels({ plot: P, todayX: xAt(2), todayWidth: todayW, low: { dotX: xAt(lowI), dotY: ys[lowI]!, width: lowW, anchor: lowI <= 6 ? "start" : lowI >= 24 ? "end" : "middle" }, cushion: cushionY == null ? null : { y: cushionY, width: 100 }, ...c });
    return { r, c, dot: { x: xAt(lowI), y: ys[lowI]! } };
  };
  const inside = (b: Box) => b.x0 >= P.x0 && b.x1 <= P.x1 && b.y0 >= P.y0 && b.y1 <= P.y1;
  const shapes: Record<string, { ys: number[]; low: number }> = {
    "flat low": { ys: Array.from({ length: N }, () => 300), low: 15 },
    "a V dip": { ys: Array.from({ length: N }, (_, i) => 60 + Math.abs(i - 15) * -0 + (15 - Math.abs(i - 15)) * -0 + (i === 15 ? 330 : Math.max(60, 330 - Math.abs(i - 15) * 70))), low: 15 },
    "a long flat stretch after the low": { ys: Array.from({ length: N }, (_, i) => (i < 8 ? 100 + i * 5 : i === 8 ? 390 : 388)), low: 8 },
    "the low at the left edge": { ys: Array.from({ length: N }, (_, i) => Math.max(120, 380 - i * 40)), low: 0 },
    "the low at the right edge": { ys: Array.from({ length: N }, (_, i) => Math.max(120, 380 - (N - 1 - i) * 40)), low: N - 1 },
    "the low hard against the floor of the plot": { ys: Array.from({ length: N }, (_, i) => (i === 12 ? 408 : Math.max(40, 408 - Math.abs(i - 12) * 90))), low: 12 },
  };
  for (const [name, { ys, low }] of Object.entries(shapes)) {
    it(`${name}: the plate never meets the line, stays in the plot, and a leader joins it to the dot when it sits away`, () => {
      const { r, c, dot } = run(ys, low);
      const l = r.low!;
      expect(inside(l.box)).toBe(true);
      expect(meetsLine(l.box, c.curveAt)).toBe(false);
      const near = { x: Math.max(l.box.x0, Math.min(dot.x, l.box.x1)), y: Math.max(l.box.y0, Math.min(dot.y, l.box.y1)) };
      const gap = Math.hypot(near.x - dot.x, near.y - dot.y);
      if (gap > LEADER_FROM) {
        expect(l.leader).not.toBeNull();
        // The leader runs from beside the dot to the plate's nearest edge.
        expect(l.leader!.x1).toBeCloseTo(near.x, 5);
        expect(l.leader!.y1).toBeCloseTo(near.y, 5);
      } else expect(l.leader).toBeNull();
      // The cushion label, when drawn, is off the low plate too.
      if (r.cushion) expect(overlaps(r.cushion.box, l.box, 0)).toBe(false);
    });
  }
  it("a low point in a narrow V against the floor sits away from its dot, with a leader", () => {
    const { r } = run(shapes["the low hard against the floor of the plot"]!.ys, 12);
    expect(r.low!.leader).not.toBeNull();
  });
  it("blockers (bill markers) are kept off by the low plate and the cushion label", () => {
    const ys = Array.from({ length: N }, () => 200);
    const c = curve(ys);
    const marker: Box = { x0: P.x1 - 60, x1: P.x1 - 40, y0: 205, y1: 225 };
    const r = placeCalmLabels({ plot: P, todayX: null, todayWidth: todayW, low: { dotX: xAt(5), dotY: 200, width: lowW, anchor: "middle" }, cushion: { y: 207, width: 100 }, blockers: [marker], ...c });
    expect(r.cushion == null || !overlaps(r.cushion.box, marker, 0)).toBe(true);
    expect(overlaps(r.low!.box, marker, 0)).toBe(false);
  });
  it("leaderFor: none beside the dot, a short line from the dot's edge to the nearest plate edge when away", () => {
    const near: Box = { x0: 100, x1: 200, y0: 105, y1: 120 };
    expect(leaderFor(150, 100, near)).toBeNull();
    const away = leaderFor(150, 100, { x0: 100, x1: 200, y0: 160, y1: 175 })!;
    expect(away).toMatchObject({ x1: 150, y1: 160 });
    expect(away.y0).toBeGreaterThan(100);
    expect(away.y0).toBeLessThan(160);
  });
  it("the legacy low label (bills, no plate) also passes over a side the line runs through when another clears it", () => {
    // The line runs through the spot above the dot (277..288) and the dot is in the bottom half, which prefers above.
    const through = (x0: number, x1: number) => (x0 < 400 && x1 > 100 ? { y0: 270, y1: 290 } : null);
    const r = placeLowLabel({ plotTop: 14, plotH: 300, plotLeft: 56, plotRight: 380, dotX: 200, dotY: 300, anchor: "middle", lowWidth: 150, buffer: null, curveSpan: through });
    expect(r.below).toBe(true);
    expect(placeLowLabel({ plotTop: 14, plotH: 300, plotLeft: 56, plotRight: 380, dotX: 200, dotY: 300, anchor: "middle", lowWidth: 150, buffer: null }).below).toBe(false);
  });
});
