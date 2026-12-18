// A smooth line through real points that NEVER overshoots one of them.
//
// Monotone cubic interpolation (Fritsch–Carlson, the curve d3 calls `curveMonotoneX`): between two neighbouring points
// the curve stays between their two heights, so a low point stays the lowest point and a flat stretch stays flat. A
// plain spline (Catmull-Rom, cardinal) rings past the data and would draw a dip below a balance that never was. Pure:
// pixels in, an SVG path out. Used by the Overview balance line (no chart library on the landing path).

export type Pt = readonly [x: number, y: number];

/** Slope of the curve at every point (Fritsch–Carlson). `xs` must be strictly increasing. */
export function monotoneSlopes(pts: readonly Pt[]): number[] {
  const n = pts.length;
  if (n < 2) return new Array<number>(n).fill(0);
  const d: number[] = [];
  for (let k = 0; k < n - 1; k++) {
    const dx = pts[k + 1]![0] - pts[k]![0];
    d.push(dx === 0 ? 0 : (pts[k + 1]![1] - pts[k]![1]) / dx);
  }
  const m: number[] = new Array<number>(n).fill(0);
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let k = 1; k < n - 1; k++) {
    const a = d[k - 1]!;
    const b = d[k]!;
    m[k] = a * b <= 0 ? 0 : (a + b) / 2;
  }
  for (let k = 0; k < n - 1; k++) {
    const dk = d[k]!;
    if (dk === 0) {
      m[k] = 0;
      m[k + 1] = 0;
      continue;
    }
    const a = m[k]! / dk;
    const b = m[k + 1]! / dk;
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[k] = t * a * dk;
      m[k + 1] = t * b * dk;
    }
  }
  return m;
}

const f = (v: number) => (Math.round(v * 100) / 100).toString();

/** "M x,y C … " through every point; one point is a bare "M", none is "". */
export function monotonePath(pts: readonly Pt[]): string {
  if (pts.length === 0) return "";
  const first = pts[0]!;
  let out = `M${f(first[0])},${f(first[1])}`;
  if (pts.length === 1) return out;
  const m = monotoneSlopes(pts);
  for (let k = 0; k < pts.length - 1; k++) {
    const [x0, y0] = pts[k]!;
    const [x1, y1] = pts[k + 1]!;
    const h = (x1 - x0) / 3;
    out += ` C${f(x0 + h)},${f(y0 + m[k]! * h)} ${f(x1 - h)},${f(y1 - m[k + 1]! * h)} ${f(x1)},${f(y1)}`;
  }
  return out;
}

/** The same curve closed down to `baseY` (the soft fill under the line). */
export function monotoneArea(pts: readonly Pt[], baseY: number): string {
  if (pts.length < 2) return "";
  const last = pts[pts.length - 1]!;
  const first = pts[0]!;
  return `${monotonePath(pts)} L${f(last[0])},${f(baseY)} L${f(first[0])},${f(baseY)} Z`;
}
