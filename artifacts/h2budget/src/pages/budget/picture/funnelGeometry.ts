// The glass funnel's geometry: four straight cone segments of equal height with a gap between them, a rim ellipse on each, a rounded
// foot, and a spout under the last. Pure; everything scales from the drawing's width (`shapeFor`).

export const RIM_Y = 18; // the mouth
export const GAP = 10;
export const SPOUT_H = 32;
const REF = { r0: 210, r1: 60, ry: 13, rest: 7, spoutIn: 8, spoutEnd: 18 } as const;

/** How tall one band stands: the more stages, the shorter each (a phone keeps room for a three-line name beside it). */
export const bandFor = (n: number, narrow: boolean): number => (narrow ? (n <= 4 ? 70 : n === 5 ? 66 : 62) : n <= 4 ? 70 : n === 5 ? 58 : 50);
export const bandTop = (s: Shape, i: number): number => RIM_Y + i * (s.band + GAP);
export const bandBottom = (s: Shape, i: number): number => bandTop(s, i) + s.band;
export const glassEnd = (s: Shape): number => bandBottom(s, s.n - 1);
export const funnelH = (s: Shape): number => glassEnd(s) + REF.ry + SPOUT_H + 12;

export interface Shape {
  /** How many glasses, and how tall each stands. */
  n: number;
  band: number;
  cx: number;
  k: number;
  r0: number;
  r1: number;
  ry: number;
  rest: number;
}
export const shapeFor = (width: number, n = 4, narrow = false): Shape => {
  const r0 = Math.max(40, Math.min(REF.r0, width / 2 - 8));
  const k = r0 / REF.r0;
  return { n, band: bandFor(n, narrow), cx: width / 2, k, r0, r1: (r0 * REF.r1) / REF.r0, ry: Math.max(5, REF.ry * k), rest: Math.max(4, REF.rest * k) };
};

const unit = (v: number): number => Math.min(1, Math.max(0, v));
export const halfAt = (s: Shape, y: number): number => s.r0 - (s.r0 - s.r1) * unit((y - RIM_Y) / (glassEnd(s) - RIM_Y));
export const footRy = (s: Shape, i: number): number => (s.ry * halfAt(s, bandBottom(s, i))) / halfAt(s, bandTop(s, i));

const f = (n: number): string => n.toFixed(2);
export function bandBody(s: Shape, i: number): string {
  const y0 = bandTop(s, i);
  const y1 = bandBottom(s, i);
  const a = halfAt(s, y0);
  const b = halfAt(s, y1);
  return `M${f(s.cx - a)} ${f(y0)} L${f(s.cx - b)} ${f(y1)} A${f(b)} ${f(footRy(s, i))} 0 0 0 ${f(s.cx + b)} ${f(y1)} L${f(s.cx + a)} ${f(y0)} Z`;
}
export const rimOf = (s: Shape, i: number): { cx: number; cy: number; rx: number; ry: number } => ({ cx: s.cx, cy: bandTop(s, i), rx: halfAt(s, bandTop(s, i)), ry: s.ry });
export const rimFront = (s: Shape, i: number): string => {
  const r = rimOf(s, i);
  return `M${f(r.cx - r.rx)} ${f(r.cy)} A${f(r.rx)} ${f(r.ry)} 0 0 0 ${f(r.cx + r.rx)} ${f(r.cy)}`;
};

/** Where a stage's liquid stands at a level: 1 rests just under the rim, 0 is the foot. */
export const surfaceY = (s: Shape, i: number, level: number): number => bandBottom(s, i) - (s.band - s.rest) * unit(level);

export interface Liquid {
  body: string;
  surface: { cx: number; cy: number; rx: number; ry: number; deg: number };
}
/** The liquid in band `i` at a level; `tilt` tips the surface (px at the wall) for the one gentle rock. Null when empty. */
export function liquidAt(s: Shape, i: number, level: number, tilt = 0): Liquid | null {
  if (level < 0.002) return null;
  const y0 = bandTop(s, i);
  const y1 = bandBottom(s, i);
  const base = surfaceY(s, i, level);
  const lean = tilt * Math.min(1, level * 2.5);
  const keep = (y: number) => Math.max(y0 + 1, Math.min(y1, y));
  const yL = keep(base + lean);
  const yR = keep(base - lean);
  const xL = s.cx - halfAt(s, yL);
  const xR = s.cx + halfAt(s, yR);
  const b = halfAt(s, y1);
  const rx = Math.hypot(xR - xL, yR - yL) / 2;
  return {
    body: `M${f(xL)} ${f(yL)} L${f(s.cx - b)} ${f(y1)} A${f(b)} ${f(footRy(s, i))} 0 0 0 ${f(s.cx + b)} ${f(y1)} L${f(xR)} ${f(yR)} Z`,
    surface: { cx: (xL + xR) / 2, cy: (yL + yR) / 2, rx, ry: (s.ry * rx) / halfAt(s, y0), deg: (Math.atan2(yR - yL, xR - xL) * 180) / Math.PI },
  };
}

export const spoutTop = (s: Shape): number => glassEnd(s) + footRy(s, s.n - 1) * 0.6;
export const spoutEnd = (s: Shape): number => spoutTop(s) + SPOUT_H;
export const spoutHalf = (s: Shape): { top: number; end: number } => ({ top: Math.max(10, s.r1 - REF.spoutIn * s.k), end: Math.max(6, REF.spoutEnd * s.k) });
export function spoutPath(s: Shape): string {
  const y0 = spoutTop(s);
  const y1 = spoutEnd(s);
  const h = spoutHalf(s);
  return `M${f(s.cx - h.top)} ${f(y0)} L${f(s.cx + h.top)} ${f(y0)} L${f(s.cx + h.end)} ${f(y1)} L${f(s.cx - h.end)} ${f(y1)} Z`;
}
/** The spout's liquid, `level` of the way up from its end, drawn wider than the spout (the spout's own shape clips it). */
export function spoutLiquid(s: Shape, level: number): string {
  if (level <= 0) return "";
  const y1 = spoutEnd(s);
  const top = y1 - (SPOUT_H + 6) * Math.min(1, level);
  const a = s.r1;
  return `M${f(s.cx - a)} ${f(y1 + 8)} L${f(s.cx - a)} ${f(top)} L${f(s.cx + a)} ${f(top)} L${f(s.cx + a)} ${f(y1 + 8)} Z`;
}

const DOLLARS_EM = 0.62;
const sizeAt = (s: Shape, y: number, chars: number): number => Math.min(22, Math.max(11, (halfAt(s, y) * 2 - 14) / (Math.max(2, chars) * DOLLARS_EM)));
/**
 * Where a band's dollars stand and how big: 22 px, smaller where the glass is narrow. They stand in the band's middle, unless the
 * liquid's final surface (`level`, 0 to 1) would cut through them: then they stand just below the surface (in the liquid) or just
 * above it (in the empty glass), whichever clears it and fits the band, so a figure is never half in and half out of the liquid.
 */
export function dollarsAt(s: Shape, i: number, chars: number, level = 0): { y: number; size: number } {
  const top = bandTop(s, i);
  const bottom = bandBottom(s, i);
  const mid = (top + bottom) / 2 + 3;
  const size = sizeAt(s, mid, chars);
  if (!(level >= 0.002)) return { y: mid, size };
  const half = size * 0.55;
  const surf = surfaceY(s, i, level);
  const ry = (s.ry * halfAt(s, surf)) / halfAt(s, top);
  if (Math.abs(mid - surf) > ry + half + 2) return { y: mid, size };
  const below = surf + ry + half + 3;
  const above = surf - ry - half - 3;
  const fitsBelow = below + half <= bottom - 2;
  const fitsAbove = above - half >= top + s.ry + 1;
  const y = fitsBelow && (!fitsAbove || Math.abs(below - mid) <= Math.abs(above - mid)) ? below : fitsAbove ? above : mid;
  return { y, size: sizeAt(s, y, chars) };
}
