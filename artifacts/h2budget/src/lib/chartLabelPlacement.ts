/**
 * (E4) Where the expanded cash chart puts its low-point label so it never lands on the buffer label.
 * Pure geometry on pixel boxes: no money, no data. The chart measures its plot, this picks a side.
 *
 * The rule: the label sits BELOW the dot when the dot is in the top half of the plot or within
 * `NEAR` px of the buffer label, else ABOVE it; the other side is the fallback. When neither side clears
 * the buffer label, the buffer label is hidden (the legend still names the buffer).
 */
export interface Box { x0: number; x1: number; y0: number; y1: number }

export const NEAR = 20;
/** Average glyph widths (px per character) of the two label fonts, a little generous. */
export const LOW_CHAR_PX = 6.6;
export const BUF_CHAR_PX = 6.5;

export const overlaps = (a: Box, b: Box, pad = 2): boolean =>
  a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.y0 < b.y1 + pad && a.y1 > b.y0 - pad;

export type LowAnchor = "start" | "middle" | "end";

export function lowBox(dotX: number, dotY: number, width: number, anchor: LowAnchor, below: boolean): Box {
  const x0 = anchor === "start" ? dotX : anchor === "end" ? dotX - width : dotX - width / 2;
  // The text baseline is 12 px above the dot or 18 px below it; the font is 11 px.
  return below ? { x0, x1: x0 + width, y0: dotY + 7, y1: dotY + 18 } : { x0, x1: x0 + width, y0: dotY - 23, y1: dotY - 12 };
}

/** The buffer label: right-anchored, just under the buffer line (insideTopRight), or just above it (insideBottomRight). */
export function bufferBox(plotRight: number, bufY: number, width: number, above = false): Box {
  const x1 = plotRight - 5;
  return above ? { x0: x1 - width, x1, y0: bufY - 17, y1: bufY - 5 } : { x0: x1 - width, x1, y0: bufY + 5, y1: bufY + 17 };
}

/** A buffer line this close to the plot's bottom would put its label on the x-axis ticks: the label goes above the line. */
export const bufferLabelAbove = (bufY: number, plotBottom: number): boolean => bufY > plotBottom - 22;

/**
 * Pick the low label's side and anchor. The preferred side first (the default anchor, then the two others that
 * stay inside the plot), then the other side; the first that clears the buffer label wins. None clears: the
 * buffer label is hidden.
 */
export function placeLowLabel(g: {
  dotX: number;
  dotY: number;
  plotTop: number;
  plotH: number;
  plotLeft: number;
  plotRight: number;
  anchor: LowAnchor;
  lowWidth: number;
  buffer: Box | null;
  /** The curve's top and bottom (px) between two x positions. A spot the line runs through is passed over while another clears it. */
  curveSpan?: (x0: number, x1: number) => { y0: number; y1: number } | null;
}): { below: boolean; anchor: LowAnchor; hideBuffer: boolean } {
  const { dotX, dotY, plotTop, plotH, plotLeft, plotRight, anchor, lowWidth, buffer, curveSpan } = g;
  const topHalf = dotY - plotTop < plotH / 2;
  const nearBuffer = buffer != null && dotY >= buffer.y0 - NEAR - 11 && dotY <= buffer.y1 + NEAR;
  const preferBelow = topHalf || nearBuffer;
  const anchors = [anchor, ...(["end", "start", "middle"] as const).filter((a) => a !== anchor)].filter((a) => {
    const b = lowBox(dotX, dotY, lowWidth, a, false);
    return a === anchor || (b.x0 >= plotLeft && b.x1 <= plotRight);
  });
  const offLine = (b: Box) => {
    const span = curveSpan?.(b.x0 - 2, b.x1 + 2);
    return !span || span.y1 < b.y0 - AIR || span.y0 > b.y1 + AIR;
  };
  for (const needClear of curveSpan ? [true, false] : [false]) {
    for (const below of [preferBelow, !preferBelow]) {
      for (const a of anchors) {
        const b = lowBox(dotX, dotY, lowWidth, a, below);
        if ((buffer == null || !overlaps(b, buffer)) && (!needClear || offLine(b))) return { below, anchor: a, hideBuffer: false };
      }
    }
  }
  return { below: preferBelow, anchor, hideBuffer: true };
}

/**
 * ⭐ (Clean forecast line) The calm Forecast chart's THREE plated labels: Today, the low point and the cushion.
 * Same pixel geometry as above, placed together:
 *
 *  - Today sits at the top of the plot, right of its rule (left of it when the rule is at the right edge).
 *  - The low label goes BELOW its dot first: the curve is above the low point everywhere, so nothing crosses the
 *    words. When the cushion rule runs through that spot the label drops just under the rule instead; above the
 *    dot comes last, because there the plate would sit on the curve's own walls. The plate is slid sideways
 *    to stay inside the plot, and it keeps off the payday ticks along the bottom edge.
 *  - The cushion label then takes an end of its rule (right first) and a side of it (below first) that clears
 *    the other two labels and the curve. When no place clears them it is dropped, never overlapped.
 */
export const PLATE_PAD = 4;
/** Clear air kept between a plate and the curve. */
export const AIR = 4;
/** Room kept clear above the plot's bottom edge: the payday ticks stand there. */
export const FOOT = 12;

export type CalmLabels = {
  today: Box | null;
  cushion: { box: Box; above: boolean; end: "left" | "right" } | null;
  /** `dy`: extra px the label is moved down from its usual place under the dot (to sit under the cushion rule). */
  low: { box: Box; below: boolean; anchor: LowAnchor; dy: number; leader: Leader | null } | null;
};

/** A short thin line from the low point to its label, drawn when the label sits away from the point. */
export interface Leader { x0: number; y0: number; x1: number; y1: number }

/** The label is "away" from its point when the nearest edge of its box is further than this (px). */
export const LEADER_FROM = 9;
/** The leader starts this far from the dot's centre (the dot's radius plus its ring). */
const DOT_EDGE = 7;

/** The nearest point of a box to (x, y). */
const nearestOn = (b: Box, x: number, y: number) => ({ x: Math.max(b.x0, Math.min(x, b.x1)), y: Math.max(b.y0, Math.min(y, b.y1)) });

/** A leader from the dot to the label's nearest edge, or null when the label sits right at the dot. */
export function leaderFor(dotX: number, dotY: number, b: Box): Leader | null {
  const n = nearestOn(b, dotX, dotY);
  const d = Math.hypot(n.x - dotX, n.y - dotY);
  if (d <= LEADER_FROM) return null;
  const k = DOT_EDGE / d;
  return { x0: dotX + (n.x - dotX) * k, y0: dotY + (n.y - dotY) * k, x1: n.x, y1: n.y };
}

/** Sample step along a box's width when walking the curve under it (px). */
const SAMPLE_PX = 2;

/** ⭐ The balance line must clear the cushion label by this many px, or the label is not drawn there. */
export const CUSHION_CLEAR = 6;

/**
 * ⭐ Where the "Cushion $750" label goes: only where the balance line clears it by `CUSHION_CLEAR` px (above or below the
 * label's box, across the label's whole width). The right end of the rule first, else the left end, else NOT AT ALL (null):
 * a label is never drawn on the line. At each end the side the rule's label prefers (under it, above it near the plot's
 * bottom) comes first. `blockers` are the other labels; `inside` keeps the box in the plot (clear of the payday ticks).
 * Pure pixel geometry.
 */
export function placeCushionLabel(g: {
  plot: Box;
  /** The cushion rule's y. */
  y: number;
  /** The label's width, plate included. */
  width: number;
  /** The curve's top and bottom (px) between two x positions; null when it is not known (nothing to cross). */
  curveSpan?: (x0: number, x1: number) => { y0: number; y1: number } | null;
  blockers?: ReadonlyArray<Box | null>;
  inside?: (b: Box) => boolean;
}): { box: Box; above: boolean; end: "left" | "right" } | null {
  const { plot, y, width, curveSpan, blockers = [], inside } = g;
  const first = bufferLabelAbove(y, plot.y1);
  const right = (above: boolean) => bufferBox(plot.x1, y, width, above);
  const left = (above: boolean): Box => {
    const r = right(above);
    return { x0: plot.x0 + 5, x1: plot.x0 + 5 + width, y0: r.y0, y1: r.y1 };
  };
  const all = [
    { end: "right" as const, above: first, box: right(first) },
    { end: "right" as const, above: !first, box: right(!first) },
    { end: "left" as const, above: first, box: left(first) },
    { end: "left" as const, above: !first, box: left(!first) },
  ];
  const clearsLine = (b: Box) => {
    const span = curveSpan?.(b.x0 - 2, b.x1 + 2);
    return !span || span.y1 < b.y0 - CUSHION_CLEAR || span.y0 > b.y1 + CUSHION_CLEAR;
  };
  const inPlot = inside ?? ((b: Box) => b.x0 >= plot.x0 && b.x1 <= plot.x1 && b.y0 >= plot.y0 && b.y1 <= plot.y1);
  return all.find((c) => inPlot(c.box) && blockers.every((o) => o == null || !overlaps(c.box, o)) && clearsLine(c.box)) ?? null;
}


/** True when the curve, walked every few px under the box (and the air kept round it), never comes inside it. */
function curveMiss(b: Box, curveAt: (x: number) => number | null): boolean {
  for (let x = b.x0 - 2; x <= b.x1 + 2 + SAMPLE_PX; x += SAMPLE_PX) {
    const y = curveAt(Math.min(x, b.x1 + 2));
    if (y != null && y >= b.y0 - AIR && y <= b.y1 + AIR) return false;
  }
  return true;
}

/** How much of the curve, walked under the box, lies inside it (a count of samples): 0 means clear. */
function curveHits(b: Box, curveAt: ((x: number) => number | null) | undefined): number {
  if (!curveAt) return 0;
  let n = 0;
  for (let x = b.x0 - 2; x <= b.x1 + 2 + SAMPLE_PX; x += SAMPLE_PX) {
    const y = curveAt(Math.min(x, b.x1 + 2));
    if (y != null && y >= b.y0 - AIR && y <= b.y1 + AIR) n++;
  }
  return n;
}

/**
 * ⭐ The low label's far search: when no usual spot clears the line, walk outward from the dot, above and below, shifted
 * left and right, and take the NEAREST plate that is inside the plot, off the other labels and clear of the line. When the
 * plot has no clear plate at all, the one with the fewest samples of the line under it. Pure pixel geometry.
 */
function farSpot(g: {
  plot: Box;
  dotX: number;
  dotY: number;
  width: number;
  inPlot: (b: Box) => boolean;
  free: (b: Box) => boolean;
  offCurve: (b: Box) => boolean;
  offRule: (b: Box) => boolean;
  curveAt?: (x: number) => number | null;
}): Box[] {
  const { plot, dotX, dotY, width, inPlot, free, offCurve, offRule, curveAt } = g;
  const H = 15;
  const ups: number[] = [];
  for (let o = 0; o <= plot.y1 - plot.y0; o += 6) ups.push(o);
  const shifts: number[] = [0];
  for (let o = 12; o <= plot.x1 - plot.x0; o += 12) shifts.push(-o, o);
  const cands: Array<{ box: Box; cost: number }> = [];
  for (const below of [true, false]) {
    for (const off of ups) {
      const y0 = below ? dotY + 5 + off : dotY - 5 - H - off;
      for (const sh of shifts) {
        const x0 = Math.max(plot.x0 + 2, Math.min(dotX - width / 2 + sh, plot.x1 - 2 - width));
        const box = { x0, x1: x0 + width, y0, y1: y0 + H };
        if (!inPlot(box) || !free(box)) continue;
        const near = nearestOn(box, dotX, dotY);
        cands.push({ box, cost: Math.hypot(near.x - dotX, near.y - dotY) + (offRule(box) ? 0 : 40) });
      }
    }
  }
  cands.sort((a, b) => a.cost - b.cost);
  const clear = cands.filter((c) => offCurve(c.box));
  if (clear.length > 0) return clear.slice(0, 40).map((c) => c.box);
  // No plate in the plot is clear of the line: the one with the least of it under, as far from the line as the plot allows.
  const least = [...cands].sort((a, b) => curveHits(a.box, curveAt) - curveHits(b.box, curveAt) || a.cost - b.cost)[0];
  if (least) return [least.box];
  const x0 = Math.max(plot.x0 + 2, Math.min(dotX - width / 2, plot.x1 - 2 - width));
  return [{ x0, x1: x0 + width, y0: dotY + 5, y1: dotY + 5 + H }];
}

export function placeCalmLabels(g: {
  /** The plot rectangle (inside the axes). */
  plot: Box;
  todayX: number | null;
  todayWidth: number;
  low: { dotX: number; dotY: number; width: number; anchor: LowAnchor } | null;
  cushion: { y: number; width: number } | null;
  /** The curve's top and bottom (px) between two x positions; null when it is not known. */
  curveSpan?: (x0: number, x1: number) => { y0: number; y1: number } | null;
  /** The curve's y (px) at one x, null where it has no point. Walked along a box's width when the span alone says "crossed". */
  curveAt?: (x: number) => number | null;
  /** Anything else the labels must keep off: bill markers, rings, the Today words. */
  blockers?: ReadonlyArray<Box | null>;
}): CalmLabels {
  const { plot, todayX, todayWidth, low, cushion, curveSpan, curveAt, blockers = [] } = g;
  let today: Box | null = null;
  if (todayX != null) {
    const right = todayX + 5 + todayWidth <= plot.x1;
    const x0 = right ? todayX + 5 : Math.max(plot.x0, todayX - 5 - todayWidth);
    today = { x0, x1: x0 + todayWidth, y0: plot.y0 + 2, y1: plot.y0 + 16 };
  }
  const inPlot = (b: Box) => b.x0 >= plot.x0 && b.x1 <= plot.x1 && b.y0 >= plot.y0 && b.y1 <= plot.y1 - FOOT;
  const clearOf = (b: Box, other: Box | null) => other == null || !overlaps(b, other);
  const offCurve = (b: Box) => {
    const span = curveSpan?.(b.x0 - 2, b.x1 + 2);
    if (!span || span.y1 < b.y0 - AIR || span.y0 > b.y1 + AIR) return true;
    return curveAt != null && curveMiss(b, curveAt);
  };
  const free = (b: Box) => clearOf(b, today) && blockers.every((o) => clearOf(b, o));
  const offRule = (b: Box) => !cushion || cushion.y < b.y0 - 2 || cushion.y > b.y1 + 2;

  let lowOut: CalmLabels["low"] = null;
  let lowCands: NonNullable<CalmLabels["low"]>[] = [];
  let farLow: (() => NonNullable<CalmLabels["low"]>[]) | null = null;
  if (low) {
    // The plate around the words; slid sideways when it would leave the plot (a low point near an edge).
    const pad = (b: Box, dy = 0): Box => {
      const x0 = Math.max(plot.x0 + 2, Math.min(b.x0 - PLATE_PAD, plot.x1 - 2 - (b.x1 - b.x0 + 2 * PLATE_PAD)));
      return { x0, x1: x0 + (b.x1 - b.x0) + 2 * PLATE_PAD, y0: b.y0 - 2 + dy, y1: b.y1 + 2 + dy };
    };
    const anchors = ["middle", ...(["start", "end"] as const)].sort((a, b) => Number(b === low.anchor) - Number(a === low.anchor)) as LowAnchor[];
    // Under the dot; under the cushion rule when the rule runs through that spot; above the dot.
    const under = lowBox(low.dotX, low.dotY, low.width, "middle", true);
    const drop = cushion && cushion.y >= low.dotY && cushion.y <= under.y1 + 4 ? Math.ceil(cushion.y + 3 - (under.y0 - 2)) : 0;
    const sides: Array<{ below: boolean; dy: number }> = [{ below: true, dy: 0 }, ...(drop > 0 ? [{ below: true, dy: drop }] : []), { below: false, dy: 0 }];
    const all = sides.flatMap(({ below, dy }) =>
      anchors.map((anchor) => ({ below, anchor, dy, box: pad(lowBox(low.dotX, low.dotY, low.width, anchor, below), dy) })),
    );
    const ok = all.filter((c) => inPlot(c.box) && free(c.box));
    const usual = [...ok.filter((c) => offRule(c.box) && offCurve(c.box)), ...ok.filter((c) => !(offRule(c.box) && offCurve(c.box)) && offCurve(c.box))];
    lowCands = usual.map((c) => ({ ...c, leader: leaderFor(low.dotX, low.dotY, c.box) }));
    // ⭐ Nowhere near the dot is clear of the line: look further out (above and below, shifted left and right), keep the
    // plate inside the plot, and let the leader make the link. Never a spot on the line. The far spot also comes last
    // when the near ones leave the cushion label no place.
    farLow = () =>
      farSpot({ plot, dotX: low.dotX, dotY: low.dotY, width: low.width + 2 * PLATE_PAD, inPlot, free, offCurve, offRule, curveAt }).map((box) => ({
        below: box.y0 > low.dotY,
        anchor: "middle" as const,
        dy: 0,
        box,
        leader: leaderFor(low.dotX, low.dotY, box),
      }));
    if (lowCands.length === 0) lowCands = farLow();
  }

  const placeCushion = (lowBoxNow: Box | null) =>
    cushion
      ? placeCushionLabel({ plot, y: cushion.y, width: cushion.width, curveSpan, blockers: [today, lowBoxNow, ...blockers], inside: inPlot })
      : null;
  // The low label first; but when its first choice leaves the cushion label no place, the next spot that clears the line (and
  // lets the cushion label stand) is taken instead. No spot lets it stand: the first choice, and the cushion label yields.
  let cush: CalmLabels["cushion"] = null;
  if (lowCands.length === 0) cush = placeCushion(null);
  else {
    lowOut = lowCands[0]!;
    cush = placeCushion(lowOut.box);
    if (cush == null && cushion) {
      const more = farLow ? [...lowCands.slice(1), ...farLow()] : lowCands.slice(1);
      for (const c of more) {
        const alt = placeCushion(c.box);
        if (alt) {
          lowOut = c;
          cush = alt;
          break;
        }
      }
    }
  }
  return { today, cushion: cush, low: lowOut };
}
