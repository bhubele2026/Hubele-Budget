// THE BUBBLES' PLACE AT REST: a pure reading of the plan. A debt of $2,000 or more is split into pieces (`piecePlan`: one size per
// debt, fixed from its balance today); at a plan point its figure B is read as full pieces plus one remainder, and every circle's
// radius is k x sqrt(its own dollars), so area follows dollars with ONE k for the card. A debt's circles are packed together first
// (a cluster), then the clusters are packed in the frame; each pack is a plain greedy one (biggest first, each circle in the free
// spot nearest the middle, never closer than GAP to another or to the frame). Nothing is simulated: the same plan, point and
// frame always give the same circles.
import { dateAt, figureAt, pointAt, type PictureData, type PictureDebt } from "./pictureData";
import { textWidth } from "./chartKit";

/** Space kept between two circles. */
export const GAP = 5;
/** Space kept between a circle and the frame's edge. */
export const EDGE = 6;
/** Space kept between two clusters' enclosing circles (more than GAP, so a debt reads as one group). */
export const CLUSTER_GAP = 14;
/** A cluster's pill: its height, and the space between the pill and the cluster's enclosing circle. */
export const PILL_H = 22;
export const PILL_PAD = 3;
/** The "Next" tag's height and space kept around it. */
export const TAG_H = 20;
export const TAG_GAP = 6;
/** A circle with anything left never draws under this radius. */
export const MIN_R = 4;
/** A debt under this many dollars today stays one circle. */
export const SPLIT_UNDER = 2000;
/** The piece sizes a debt may take (a balance picks from the first five; the rest only when the cap forces a step up). */
export const PIECE_SIZES = [500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000] as const;
/** The most circles the card draws. */
export const CIRCLE_CAP = 120;

/** One circle: its debt, its place in the order they go (0 goes first), its dollars at the clock's point, and where it sits. */
export type Bubble = { id: string; debt: string; slot: number; dollars: number; cx: number; cy: number; r: number; /** the slot's full radius: the faint ring it leaves behind */ cap: number };
/** One debt's cluster: its piece size, how many circles it is drawn as today, where it sits (enclosing circle) and where its pill goes. */
export type Box = { x: number; y: number; w: number; h: number };
export type Cluster = { id: string; piece: number; count: number; cx: number; cy: number; r: number; labelX: number; labelY: number; /** the pill's text name (the debt's name, cut with an ellipsis only when the room is short) */ label: string; /** the pill's box (centre x,y), always set for a split or paid debt */ pill: Box | null };
/** The "Next" tag's box and the circle it stands beside. */
export type NextTag = Box & { circle: number };
export type BubbleLayout = { circles: Bubble[]; clusters: Cluster[]; tag: NextTag | null };
export type PiecePlan = { piece: number[]; count: number[] };

/** The frame's height for a card `width` px wide. */
export function bubbleFrameHeight(width: number): number {
  if (width < 560) return Math.max(300, Math.round(width * 0.95));
  return Math.min(500, Math.max(340, Math.round(width * 0.4)));
}

/** A circle's drawn radius for `dollars`: 0 when it holds nothing, never under MIN_R while it holds anything. */
export const radiusOf = (k: number, dollars: number): number => (dollars > 0.005 ? Math.max(MIN_R, k * Math.sqrt(dollars)) : 0);

/** The debts Bubbles draws: the plan's own, then the finished ones (outline only). The first `p.debts.length` keep their places. */
export const bubbleDebts = (p: PictureData): PictureDebt[] => (p.paidDebts.length ? [...p.debts, ...p.paidDebts] : p.debts);

const planCache = new WeakMap<object, PiecePlan>();

/** Each debt's piece size and circle count: fixed from the debt's starting balance (`basis`), never from the clock. */
export function piecePlan(p: PictureData): PiecePlan {
  const hit = planCache.get(p);
  if (hit) return hit;
  // cut from what the debt started from, so the pieces hold still as payments land (and pieces already paid are not drawn)
  const bal = bubbleDebts(p).map((d) => d.basis);
  const size = bal.map((b) => {
    if (b < SPLIT_UNDER) return -1;
    let best = 0;
    // nearest to a fifth of the balance; a tie goes to the larger
    for (let i = 1; i < 5; i++) if (Math.abs(PIECE_SIZES[i]! - b / 5) <= Math.abs(PIECE_SIZES[best]! - b / 5)) best = i;
    return best;
  });
  // A remainder under $1.00 is folded into the first slot (a cents-sized circle would be a "Next" worth $0): 10,000.37 at 2,500 is four circles, the first 2,500.37.
  const countOf = (i: number) => {
    if (size[i]! < 0) return 1;
    const piece = PIECE_SIZES[size[i]!]!;
    const n = Math.floor(bal[i]! / piece + 1e-9);
    const r = bal[i]! - n * piece;
    return Math.max(1, r > 1e-6 && r >= 1 ? n + 1 : n);
  };
  for (;;) {
    let total = 0;
    let pick = -1;
    let most = 1;
    for (let i = 0; i < bal.length; i++) {
      const c = countOf(i);
      total += c;
      if (size[i]! >= 0 && size[i]! < PIECE_SIZES.length - 1 && c > most) {
        most = c;
        pick = i;
      }
    }
    if (total <= CIRCLE_CAP || pick < 0) break;
    size[pick]!++;
  }
  const plan = { piece: bal.map((b, i) => (size[i]! < 0 ? b : PIECE_SIZES[size[i]!]!)), count: bal.map((_, i) => countOf(i)) };
  planCache.set(p, plan);
  return plan;
}

/** A debt's dollars on each of its circles, in the order they go (slot 0 first). They add up to `figure`: full pieces fill from the last slot
 * up and slot 0 holds the remainder, so slot 0 shrinks to nothing and then slot 1 starts. */
export function pieceDollars(figure: number, piece: number, count: number): number[] {
  const B = Math.max(0, figure);
  if (count < 2) return [B];
  return Array.from({ length: count }, (_, q) => {
    const above = B - (count - 1 - q) * piece;
    return q === 0 ? Math.max(0, above) : Math.min(piece, Math.max(0, above));
  });
}

/** What each slot can hold, in the order they go: the remainder of the debt's starting balance on slot 0, a full piece on the rest. A slot keeps
 * this size as its ring, so a debt keeps its shape as pieces are paid. */
export function slotCaps(basis: number, piece: number, count: number): number[] {
  if (count < 2) return [basis];
  return Array.from({ length: count }, (_, q) => (q === 0 ? Math.max(0, basis - (count - 1) * piece) : piece));
}

/** Every debt's circle dollars at plan point `i`, in `p.debts` order. */
export function dollarsAt(p: PictureData, i: number): number[][] {
  const pl = piecePlan(p);
  return bubbleDebts(p).map((d, j) => pieceDollars(figureAt(d, p, i), pl.piece[j]!, pl.count[j]!));
}

/** Greedy pack of circles with the given radii (0 = skipped). `W`,`H` 0 means no frame (a cluster on its own). Returns centres (centred
 * on the middle of the frame, or on 0,0), or null when one cannot be placed. Only the last `win` placed circles are used to find spots. */
function pack(radii: readonly number[], order: readonly number[], W: number, H: number, win: number): Array<[number, number]> | null {
  const bounded = W > 0;
  const cx = W / 2;
  const cy = H / 2;
  const placed: Array<{ i: number; r: number; x: number; y: number }> = [];
  const out: Array<[number, number]> = radii.map(() => [cx, cy]);
  const free = (x: number, y: number, r: number) => {
    if (bounded && (x < EDGE + r - 1e-6 || x > W - EDGE - r + 1e-6 || y < EDGE + r - 1e-6 || y > H - EDGE - r + 1e-6)) return false;
    for (const q of placed) if (Math.hypot(x - q.x, y - q.y) < q.r + r + GAP - 1e-6) return false;
    return true;
  };
  for (const i of order) {
    const r = radii[i]!;
    if (r <= 0) continue;
    const cand: Array<[number, number]> = [[cx, cy]];
    const xl = EDGE + r;
    const xr = W - EDGE - r;
    const yt = EDGE + r;
    const yb = H - EDGE - r;
    if (bounded) cand.push([xl, yt], [xr, yt], [xl, yb], [xr, yb]);
    const near = placed.length > win ? placed.slice(-win) : placed;
    for (const q of near) {
      const d = q.r + r + GAP;
      for (let a = 0; a < 48; a++) cand.push([q.x + d * Math.cos((a * Math.PI) / 24), q.y + d * Math.sin((a * Math.PI) / 24)]);
      if (!bounded) continue;
      // tangent to this circle and a wall
      for (const wx of [xl, xr]) {
        const dx = wx - q.x;
        if (Math.abs(dx) <= d) {
          const dy = Math.sqrt(d * d - dx * dx);
          cand.push([wx, q.y + dy], [wx, q.y - dy]);
        }
      }
      for (const wy of [yt, yb]) {
        const dy = wy - q.y;
        if (Math.abs(dy) <= d) {
          const dx = Math.sqrt(d * d - dy * dy);
          cand.push([q.x + dx, wy], [q.x - dx, wy]);
        }
      }
    }
    // tangent to two placed circles
    for (let a = 0; a < near.length; a++) {
      for (let b = a + 1; b < near.length; b++) {
        const p1 = near[a]!;
        const p2 = near[b]!;
        const d1 = p1.r + r + GAP;
        const d2 = p2.r + r + GAP;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const D = Math.hypot(dx, dy);
        if (D < 1e-9 || D > d1 + d2 || D < Math.abs(d1 - d2)) continue;
        const t = (d1 * d1 - d2 * d2 + D * D) / (2 * D);
        const h2 = d1 * d1 - t * t;
        if (h2 < 0) continue;
        const h = Math.sqrt(h2);
        const mx = p1.x + (t * dx) / D;
        const my = p1.y + (t * dy) / D;
        cand.push([mx + (h * dy) / D, my - (h * dx) / D], [mx - (h * dy) / D, my + (h * dx) / D]);
      }
    }
    let best: [number, number] | null = null;
    let bd = Infinity;
    for (const [x, y] of cand) {
      if (!free(x, y, r)) continue;
      const d = bounded ? Math.hypot((x - cx) / W, (y - cy) / H) : Math.hypot(x - cx, y - cy);
      if (d < bd - 1e-9) {
        bd = d;
        best = [x, y];
      }
    }
    if (!best) return null;
    placed.push({ i, r, x: best[0], y: best[1] });
    out[i] = best;
  }
  // Centre the group (a shift of its bounding box never leaves the frame).
  if (placed.length) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const q of placed) {
      x0 = Math.min(x0, q.x - q.r);
      x1 = Math.max(x1, q.x + q.r);
      y0 = Math.min(y0, q.y - q.r);
      y1 = Math.max(y1, q.y + q.r);
    }
    const sx = cx - (x0 + x1) / 2;
    const sy = cy - (y0 + y1) / 2;
    for (const q of placed) out[q.i] = [q.x + sx, q.y + sy];
  }
  return out;
}

type Local = { pos: Array<[number, number]>; cx: number; cy: number; R: number };

/** One debt's circles packed on their own, and the circle that encloses them (centred on `cx,cy`, radius `R`). */
function localPack(radii: readonly number[]): Local {
  const live = radii.map((r, i) => (r > 0 ? i : -1)).filter((i) => i >= 0);
  if (live.length === 0) return { pos: radii.map(() => [0, 0] as [number, number]), cx: 0, cy: 0, R: 0 };
  if (live.length === 1) return { pos: radii.map(() => [0, 0] as [number, number]), cx: 0, cy: 0, R: radii[live[0]!]! };
  const order = live.slice().sort((a, b) => radii[b]! - radii[a]! || a - b);
  const pos = pack(radii, order, 0, 0, 14)!;
  // the smallest circle round them all, by walking toward the farthest one
  let ex = 0;
  let ey = 0;
  for (let t = 1; t <= 48; t++) {
    let far = live[0]!;
    let fd = -1;
    for (const i of live) {
      const d = Math.hypot(pos[i]![0] - ex, pos[i]![1] - ey) + radii[i]!;
      if (d > fd) (fd = d), (far = i);
    }
    ex += (pos[far]![0] - ex) / (t + 1);
    ey += (pos[far]![1] - ey) / (t + 1);
  }
  let R = 0;
  for (const i of live) R = Math.max(R, Math.hypot(pos[i]![0] - ex, pos[i]![1] - ey) + radii[i]!);
  return { pos, cx: ex, cy: ey, R };
}

const capsOf = (p: PictureData): number[][] => {
  const pl = piecePlan(p);
  return bubbleDebts(p).map((d, j) => slotCaps(d.basis, pl.piece[j]!, pl.count[j]!));
};

const orderOf = (p: PictureData) => {
  const ds = bubbleDebts(p);
  return ds.map((_, i) => i).sort((a, b) => ds[b]!.series[0]! - ds[a]!.series[0]! || a - b);
};

/** The name a pill shows when the room is short: cut with an ellipsis at a letter limit (never ending on a space or punctuation); the full name stays in the hover. */
export function shortName(name: string, limit: number): string {
  if (name.length <= limit) return name;
  return `${name.slice(0, Math.max(1, limit - 1)).replace(/[\s,;:.\-\u2013\u2014(/&]+$/, "")}\u2026`;
}
/** The widest a cluster's pill ever reads (the whole debt, nothing paid), so its room is reserved once and never changes; 0 when it has no pill. */
export function pillBoxWidth(p: PictureData, j: number, label?: string): number {
  const d = bubbleDebts(p)[j]!;
  const count = piecePlan(p).count[j]!;
  const nm = label ?? d.name;
  if (d.paid) return Math.ceil(textWidth(nm, 12, 500) + 8 + textWidth("\u00b7  Paid", 12, 400)) + 24;
  if (count < 2) return 0;
  const top = Math.max(d.basis, d.balance, ...d.series);
  const tail = `$${Math.round(top).toLocaleString("en-US")}  \u00b7  ${count} of ${count} left`;
  return Math.ceil(textWidth(nm, 12, 500) + 8 + textWidth(tail, 12, 400)) + 24;
}

type Static = { locals: Local[]; capR: number[][]; centre: Array<[number, number]>; cpos: Array<Array<[number, number]>>; pill: Array<Box | null>; label: string[] };
const staticCache = new WeakMap<object, Map<string, Static | null>>();
const gridCache = new Map<string, Array<[number, number]>>();
/** Frame positions, nearest the middle first (the width counts for more than the height, so a wide frame fills sideways). */
const gridOf = (W: number, H: number) => {
  const key = `${Math.round(W)}x${Math.round(H)}`;
  let g = gridCache.get(key);
  if (!g) {
    g = [];
    for (let y = EDGE; y <= H - EDGE; y += 10) for (let x = EDGE; x <= W - EDGE; x += 10) g.push([x, y]);
    g.sort((a, b) => Math.hypot((a[0] - W / 2) / W, (a[1] - H / 2) / H) - Math.hypot((b[0] - W / 2) / W, (b[1] - H / 2) / H));
    gridCache.set(key, g);
  }
  return g;
};
/** The air kept between a pill and anything else. */
const PILL_AIR = 5;
/** How far above (or below) its cluster's circle a pill's edge sits. */
const PILL_STAND = 4;
/** Name lengths a pill may be cut to, in order, before the scale gives way (never under 12 letters). */
const NAME_LIMITS = [Infinity, 28, 24, 20, 17, 14, 12];

const rectGap = (a: Box, b: Box) => Math.max(Math.abs(a.x - b.x) - (a.w + b.w) / 2, Math.abs(a.y - b.y) - (a.h + b.h) / 2);
const circleRectGap = (cx: number, cy: number, r: number, b: Box) => {
  const qx = Math.max(b.x - b.w / 2, Math.min(cx, b.x + b.w / 2));
  const qy = Math.max(b.y - b.h / 2, Math.min(cy, b.y + b.h / 2));
  return Math.hypot(cx - qx, cy - qy) - r;
};

/** Where every cluster, its circles' slots and its pill stand for this k, frame and plan: the same at every plan point (slots hold their size).
 * A cluster's footprint is its enclosing circle PLUS its pill, which stands directly above it (below when there is no room above), centred on it and
 * shifted only as far as the frame's edge needs. Footprints are packed densely (the biggest in the middle), never closer than CLUSTER_GAP (circles) or
 * PILL_AIR (a pill and anything). When the long pills are what costs the room, their NAMES are cut with an ellipsis (to 12 letters at the least) before
 * the scale gives way. Null when the footprints do not fit at this k. */
function staticArr(p: PictureData, k: number, W: number, H: number): Static | null {
  let m = staticCache.get(p);
  if (!m) staticCache.set(p, (m = new Map()));
  const key = `${k}|${Math.round(W)}|${Math.round(H)}`;
  if (m.has(key)) return m.get(key)!;
  const capR = capsOf(p).map((cs) => cs.map((v) => radiusOf(k, v)));
  const locals = capR.map((r) => localPack(r));
  const ds = bubbleDebts(p);
  let out: Static | null = null;
  const order = orderOf(p).filter((j) => locals[j]!.R > 0);
  const grid = gridOf(W, H);
  for (const lim of NAME_LIMITS) {
    const label = ds.map((d) => shortName(d.name, lim));
    const pw = locals.map((l, j) => (l.R > 0 ? pillBoxWidth(p, j, label[j]) : 0));
    const centre: Array<[number, number]> = locals.map(() => [W / 2, H / 2]);
    const pill: Array<Box | null> = locals.map(() => null);
    const done: number[] = [];
    let ok = true;
    for (const j of order) {
      const R = locals[j]!.R;
      const w = pw[j]!;
      let hit = false;
      for (const [cx, cy] of grid) {
        if (cx - R < EDGE || cx + R > W - EDGE || cy - R < EDGE || cy + R > H - EDGE) continue;
        let box: Box | null = null;
        if (w > 0) {
          const x = Math.max(EDGE + w / 2, Math.min(W - EDGE - w / 2, cx));
          let y = cy - R - PILL_STAND - PILL_H / 2;
          if (y - PILL_H / 2 < EDGE) y = cy + R + PILL_STAND + PILL_H / 2;
          if (y + PILL_H / 2 > H - EDGE || y - PILL_H / 2 < EDGE) continue;
          box = { x, y, w, h: PILL_H };
        }
        let clash = false;
        for (const o of done) {
          const [ox, oy] = centre[o]!;
          const Ro = locals[o]!.R;
          if (Math.hypot(cx - ox, cy - oy) < R + Ro + CLUSTER_GAP) clash = true;
          else if (box && circleRectGap(ox, oy, Ro, box) < PILL_AIR) clash = true;
          else if (pill[o] && circleRectGap(cx, cy, R, pill[o]!) < PILL_AIR) clash = true;
          else if (box && pill[o] && rectGap(box, pill[o]!) < PILL_AIR) clash = true;
          if (clash) break;
        }
        if (clash) continue;
        centre[j] = [cx, cy];
        pill[j] = box;
        done.push(j);
        hit = true;
        break;
      }
      if (!hit) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const cpos = locals.map((lc, j) => lc.pos.map((q) => [centre[j]![0] + q[0] - lc.cx, centre[j]![1] + q[1] - lc.cy] as [number, number]));
      out = { locals, capR, centre, cpos, pill, label };
      break;
    }
  }
  m.set(key, out);
  return out;
}

/** The circles at one plan point, on the static arrangement. */
function arrange(p: PictureData, dollars: number[][], k: number, W: number, H: number): (Static & { radii: number[][] }) | null {
  const st = staticArr(p, k, W, H);
  return st ? { ...st, radii: dollars.map((ds) => ds.map((v) => radiusOf(k, v))) } : null;
}

const marksCache = new WeakMap<object, Array<NextToPop | null>>();
const marksOf = (p: PictureData) => {
  let m = marksCache.get(p);
  if (!m) marksCache.set(p, (m = p.xs.map((x) => nextToPop(p, x))));
  return m;
};
/** The width of the "Next" tag (the one word). */
export const tagWidth = () => Math.ceil(textWidth("Next", 12, 500)) + 20;

/** The tag's place: touching the marked circle (6 px off its ring when there is room, further only when there is none), clear of every filled circle, every
 * other debt's ring, every pill and the frame. It never limits the scale. */
function placeTag(p: PictureData, res: Static & { radii: number[][] }, mark: NextToPop, W: number, H: number): NextTag | null {
  const pl = piecePlan(p);
  let circle = 0;
  for (let j = 0; j < mark.debt; j++) circle += pl.count[j]!;
  circle += mark.slot;
  const [mx, my] = res.cpos[mark.debt]![mark.slot]!;
  const mr = res.radii[mark.debt]![mark.slot]!;
  if (mr <= 0) return null;
  const w = tagWidth();
  const h = TAG_H;
  const hit = (b: Box, x: number, y: number, r: number) => {
    const qx = Math.max(b.x - b.w / 2, Math.min(x, b.x + b.w / 2));
    const qy = Math.max(b.y - b.h / 2, Math.min(y, b.y + b.h / 2));
    return Math.hypot(x - qx, y - qy) < r;
  };
  const bad = (t: Box) => {
    if (t.x - w / 2 < EDGE || t.x + w / 2 > W - EDGE || t.y - h / 2 < EDGE || t.y + h / 2 > H - EDGE) return true;
    for (const pb of res.pill) if (pb && rectGap(t, pb) < 3) return true;
    for (let j = 0; j < res.radii.length; j++) {
      for (let q = 0; q < res.radii[j]!.length; q++) {
        const r = res.radii[j]![q]!;
        const [x, y] = res.cpos[j]![q]!;
        if (j === mark.debt && q === mark.slot) {
          if (hit(t, x, y, r + 5)) return true;
          continue;
        }
        if (r > 0 && hit(t, x, y, r + 2)) return true;
        if (j !== mark.debt && res.capR[j]![q]! > 0 && hit(t, x, y, res.capR[j]![q]! + 2)) return true;
      }
    }
    return false;
  };
  const angles = [-90, 0, 90, 180, -45, 45, 135, -135, -67.5, -22.5, 22.5, 67.5, 112.5, 157.5, -157.5, -112.5];
  for (const gap of [6, 8, 14, 24, 40]) {
    for (const deg of angles) {
      const ux = Math.cos((deg * Math.PI) / 180);
      const uy = Math.sin((deg * Math.PI) / 180);
      const d = mr + gap + (Math.abs(ux) * w) / 2 + (Math.abs(uy) * h) / 2;
      const t = { x: mx + ux * d, y: my + uy * d, w, h };
      if (!bad(t)) return { ...t, circle };
    }
  }
  return null;
}

const kCache = new WeakMap<object, Map<string, number>>();

/** The card's one scale: the LARGEST k (up to the biggest circle being about 60% of the frame's height) at which every cluster's box, its pill and its
 * reserved "Next" tag fit the frame, found by bisection on that fit. Areas stay proportional; nothing is dropped to make room. */
export function bubbleK(p: PictureData, width: number, height: number): number {
  const key = `${Math.round(width)}x${Math.round(height)}`;
  let m = kCache.get(p);
  if (!m) kCache.set(p, (m = new Map()));
  const hit = m.get(key);
  if (hit !== undefined) return hit;
  const max = Math.max(...capsOf(p).flat(), 1);
  const kMax = Math.min((0.3 * height) / Math.sqrt(max), (0.5 * Math.min(width, height) - EDGE) / Math.sqrt(max));
  const fits = (kk: number) => staticArr(p, kk, width, height) !== null;
  let k: number;
  if (fits(kMax)) k = kMax;
  else {
    // down from the top in 7% steps to the first k that fits, then bisect between it and the one above (the fit is nearly, not strictly, monotone)
    let hi = kMax;
    let lo = kMax * 0.93;
    for (let t = 0; t < 120 && !fits(lo); t++) {
      hi = lo;
      lo *= 0.93;
    }
    for (let t = 0; t < 10; t++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    // the fit is only nearly monotone: probe a little higher for a k that still fits, and keep the largest
    let best = lo;
    for (let t = 1; t <= 16; t++) {
      const kk = Math.min(kMax, lo * (1 + 0.01 * t));
      if (fits(kk)) best = kk;
    }
    k = best;
  }
  m.set(key, k);
  return k;
}

const layoutCache = new WeakMap<object, Map<string, BubbleLayout>>();

/** Every circle at clock point `x`: its debt, dollars, centre and radius at rest (a circle with nothing left has radius 0), each debt's cluster with its
 * pill's box, and the box of the "Next" tag. Circles are in `p.debts` order, then the order they go. */
export function bubbleLayout(p: PictureData, x: number, width: number, height: number): BubbleLayout {
  const i0 = pointAt(p, x);
  const ck = `${i0}|${Math.round(width)}|${Math.round(height)}`;
  let cm = layoutCache.get(p);
  if (!cm) layoutCache.set(p, (cm = new Map()));
  const got = cm.get(ck);
  if (got) return got;
  const k = bubbleK(p, width, height);
  const pl = piecePlan(p);
  const dollars = dollarsAt(p, i0);
  const mark = marksOf(p)[i0] ?? null;
  let res = arrange(p, dollars, k, width, height);
  // Not expected (k is chosen so the boxes fit), but never return circles that overlap: one smaller k for all of them.
  for (let t = 1; !res && t <= 80; t++) res = arrange(p, dollars, k * 0.95 ** t, width, height);
  let circleIdx = 0;
  if (mark) {
    for (let j = 0; j < mark.debt; j++) circleIdx += pl.count[j]!;
    circleIdx += mark.slot;
  }
  void circleIdx;
  const tag: NextTag | null = res && mark ? placeTag(p, res, mark, width, height) : null;
  const circles: Bubble[] = [];
  const clusters: Cluster[] = [];
  bubbleDebts(p).forEach((d, j) => {
    const lc = res?.locals[j];
    const r = res?.radii[j] ?? dollars[j]!.map(() => 0);
    const [ox, oy] = res?.centre[j] ?? [width / 2, height / 2];
    let top = Infinity;
    let bottom = -Infinity;
    dollars[j]!.forEach((v, q) => {
      const [cx, cy] = res?.cpos[j]![q] ?? [width / 2, height / 2];
      circles.push({ id: `${d.id}:${q}`, debt: d.id, slot: q, dollars: v, cx, cy, r: r[q]!, cap: res?.capR[j]![q] ?? 0 });
      const capQ = res?.capR[j]![q] ?? 0;
      if (capQ > 0) {
        top = Math.min(top, cy - capQ);
        bottom = Math.max(bottom, cy + capQ);
      }
    });
    const above = top - 14;
    const labelY = !Number.isFinite(top) ? oy : above >= EDGE + 10 ? above : Math.min(height - EDGE - 10, bottom + 14);
    clusters.push({ id: d.id, piece: pl.piece[j]!, count: pl.count[j]!, cx: ox, cy: oy, r: lc?.R ?? 0, labelX: ox, labelY, label: res?.label[j] ?? d.name, pill: res?.pill[j] ?? null });
  });
  const out: BubbleLayout = { circles, clusters, tag };
  cm.set(ck, out);
  return out;
}

/** The circle that goes next: which debt, which slot, its dollars at the clock's point, and the plan point where it goes. */
export type NextToPop = { debt: number; slot: number; dollars: number; index: number; x: number; date: Date };

/** A pure reading of the plan: for every debt with a figure above 0 at the clock's point, the first real plan point after it where that debt's
 * smallest live piece (its first slot with dollars) is gone, i.e. its figure is at or under the full pieces left (0 for a single circle).
 * The earliest wins; a tie goes to the lower victim number. Nothing when every debt is paid. */
export function nextToPop(p: PictureData, x: number): NextToPop | null {
  const i0 = pointAt(p, x);
  const pl = piecePlan(p);
  let best: NextToPop | null = null;
  p.debts.forEach((d, j) => {
    const B = figureAt(d, p, i0);
    if (B <= 0.005) return;
    const ds = pieceDollars(B, pl.piece[j]!, pl.count[j]!);
    const slot = ds.findIndex((v) => v > 0.005);
    const below = pl.count[j]! < 2 ? 0 : (pl.count[j]! - 1 - slot) * pl.piece[j]!;
    for (let i = i0 + 1; i < p.xs.length; i++) {
      if (!p.real[i] && i < d.payoffIndex) continue;
      if (figureAt(d, p, i) <= below + 0.005) {
        if (!best || i < best.index) best = { debt: j, slot, dollars: ds[slot]!, index: i, x: p.xs[i]!, date: dateAt(p, p.xs[i]!) };
        return;
      }
    }
  });
  return best;
}
