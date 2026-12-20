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

/** What each slot's faint ring is cut from: what the slot held when the debt stood at its `ringBasis` (its original or today's balance, before any growth). A slot the debt
 * only grows into has none, so a ring is never drawn for growth: it means paid. A debt that does not grow has the same rings as `slotCaps` (its `basis` is its `ringBasis`). */
export function ringCaps(d: { basis: number; ringBasis?: number }, piece: number, count: number): number[] {
  return d.ringBasis == null || d.ringBasis >= d.basis ? slotCaps(d.basis, piece, count) : pieceDollars(d.ringBasis, piece, count);
}

/** The second number in "n of m left": the pieces the balance as it stands fills (its `ringBasis`, no growth peak), and never fewer than the `left` showing now. */
export function piecesOfBalance(d: { basis: number; ringBasis?: number }, piece: number, count: number, left: number): number {
  const own = pieceDollars(d.ringBasis == null ? d.basis : Math.min(d.ringBasis, d.basis), piece, count).filter((v) => v > 0.005).length;
  return Math.min(count, Math.max(own, left));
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
  // Circles of one size are interchangeable: the one that goes first takes the rightmost place, so the one marked "Next" always has open air to its right for the tag.
  const byR = new Map<number, number[]>();
  for (const i of live) {
    const key = Math.round(radii[i]! * 1e4);
    byR.set(key, [...(byR.get(key) ?? []), i]);
  }
  for (const ids of byR.values()) {
    if (ids.length < 2) continue;
    const spots = ids.map((i) => pos[i]!).sort((a, b) => b[0] - a[0] || Math.abs(a[1] - ey) - Math.abs(b[1] - ey));
    ids.slice().sort((a, b) => a - b).forEach((i, n) => (pos[i] = spots[n]!));
  }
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

const MASK = /\s*([\u00b7\u2022]{2}\s*\d+)\s*$/;
/** The name a pill shows when the room is short: cut with an ellipsis at a word where there is one (never ending on a space, comma or opening bracket), and a
 * trailing card mask ("\u00b7\u00b7 1234") always stays, so debts that differ only there still read differently. The full name stays in the hover. */
export function shortName(name: string, limit: number): string {
  if (name.length <= limit) return name;
  const m = MASK.exec(name);
  const mask = m ? m[1]!.replace(/\s+/g, "") : "";
  const base = m ? name.slice(0, m.index) : name;
  const room = Math.max(4, limit - 1);
  if (base.length <= room) return name;
  // a word boundary near the limit (a little under it, else a little past it); never one that leaves under the floor's worth of letters
  let cut = base.slice(0, room);
  const back = cut.lastIndexOf(" ");
  const fwd = base.indexOf(" ", room);
  if (back >= room - 5) cut = cut.slice(0, back);
  else if (fwd > 0 && fwd <= room + 6) cut = base.slice(0, fwd);
  cut = cut.replace(/[\s,;:.\-\u2013\u2014(\[/&]+$/, "");
  return `${cut}\u2026${mask ? ` ${mask}` : ""}`;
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
/** Operations counters, read by the speed test: packing attempts (one full pass placing every cluster), and plan points laid out (the scale search visits none). */
export const perf = { packs: 0, points: 0 };
/** The most pack attempts one scale search may spend; then the best fit so far is used. A count, never a clock: the same book lays out the same on a slow machine and a fast one. */
export const PACK_CAP = 40;
let packBudget = Infinity;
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
/** The room a name brought back after the fit was found keeps from every other debt's circles: a "Next" tag (TAG_H) and its gaps either side. */
/** How many packings the name-restoring step may spend (a count, never a clock): the first layout stays near its old cost. */
const RESTORE_PACKS = 1;
/** How many of the shortest cut names that packing tries to bring back whole. */
const RESTORE_NAMES = 2;
const PILL_WIDE = PILL_AIR + TAG_H + 4;
const NONE: ReadonlySet<number> = new Set();
/** How far above (or below) its cluster's circle a pill's edge sits. */
const PILL_STAND = 4;
/** Two pills of different clusters that overlap sideways keep this much between them vertically. */
const PILL_STACK = 12;
/** The room kept to the right of every cluster for the "Next" tag of its rightmost circle. */
const tagBox = (cx: number, cy: number, R: number): Box => {
  const w = tagWidth() + 5;
  return { x: cx + R + w / 2, y: cy, w, h: TAG_H };
};
/** Name lengths a pill may be cut to, in order, before the scale gives way (never under 18 letters). */
const NAME_LIMITS = [Infinity, 28, 24, 21, 18];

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
export function staticArr(p: PictureData, k: number, W: number, H: number, quick = false): Static | null {
  let m = staticCache.get(p);
  if (!m) staticCache.set(p, (m = new Map()));
  const key = `${k}|${Math.round(W)}|${Math.round(H)}${quick ? "|q" : ""}`;
  if (m.has(key)) return m.get(key)!;
  const capR = capsOf(p).map((cs) => cs.map((v) => radiusOf(k, v)));
  const locals = capR.map((r) => localPack(r));
  const ds = bubbleDebts(p);
  let out: Static | null = null;
  const order = orderOf(p).filter((j) => locals[j]!.R > 0);
  const grid = gridOf(W, H);
  const hasPill = (j: number) => locals[j]!.R > 0 && (ds[j]!.paid || piecePlan(p).count[j]! > 1);
  /** The labels for these cut levels; two pills that would read the same (and are not the same name) are each lengthened until they differ. */
  const labelsFor = (lvl: number[]): string[] => {
    const eff = lvl.slice();
    let labels = ds.map((d, j) => shortName(d.name, NAME_LIMITS[eff[j]!]!));
    for (let it = 0; it < 8; it++) {
      const seen = new Map<string, number[]>();
      ds.forEach((_, j) => {
        if (!hasPill(j)) return;
        const g = seen.get(labels[j]!) ?? [];
        g.push(j);
        seen.set(labels[j]!, g);
      });
      let changed = false;
      for (const g of seen.values()) {
        if (g.length < 2 || new Set(g.map((j) => ds[j]!.name)).size < 2) continue;
        for (const j of g) if (eff[j]! > 0) ((eff[j] = eff[j]! - 1), (changed = true));
      }
      if (!changed) break;
      labels = ds.map((d, j) => shortName(d.name, NAME_LIMITS[eff[j]!]!));
    }
    return labels;
  };
  type Try = { ok: true; centre: Array<[number, number]>; pill: Array<Box | null>; label: string[] } | { ok: false; fail: number };
  const attempt = (label: string[], wide: ReadonlySet<number> = NONE): Try => {
    perf.packs++;
    packBudget--;
    const pw = locals.map((l, j) => (hasPill(j) ? pillBoxWidth(p, j, label[j]) : 0));
    const centre: Array<[number, number]> = locals.map(() => [W / 2, H / 2]);
    const pill: Array<Box | null> = locals.map(() => null);
    const done: number[] = [];
    const tagOf: Array<Box | null> = locals.map(() => null);
    const tw = tagWidth() + 5;
    for (const j of order) {
      const R = locals[j]!.R;
      const w = pw[j]!;
      let hit = false;
      let blocker = -1;
      let blocker2 = -1;
      for (const [cx, cy] of grid) {
        if (cx - R < EDGE || cx + R > W - EDGE || cy - R < EDGE || cy + R > H - EDGE) continue;
        if (R > 0 && cx + R + tw > W - EDGE) continue;
        {
          // neighbouring candidates meet the same blocker: ask the last one that blocked first
          let near = false;
          if (blocker >= 0) {
            const dx0 = cx - centre[blocker]![0];
            const dy0 = cy - centre[blocker]![1];
            const need = R + locals[blocker]!.R + CLUSTER_GAP;
            near = dx0 * dx0 + dy0 * dy0 < need * need;
          }
          if (!near) {
            for (const o of done) {
              const dx0 = cx - centre[o]![0];
              const dy0 = cy - centre[o]![1];
              const need = R + locals[o]!.R + CLUSTER_GAP;
              if (dx0 * dx0 + dy0 * dy0 < need * need) {
                near = true;
                blocker = o;
                break;
              }
            }
          }
          if (near) continue;
        }
        let box: Box | null = null;
        if (w > 0) {
          const x = Math.max(EDGE + w / 2, Math.min(W - EDGE - w / 2, cx));
          let y = cy - R - PILL_STAND - PILL_H / 2;
          if (y - PILL_H / 2 < EDGE) y = cy + R + PILL_STAND + PILL_H / 2;
          if (y + PILL_H / 2 > H - EDGE || y - PILL_H / 2 < EDGE) continue;
          box = { x, y, w, h: PILL_H };
        }
        const tb = tagBox(cx, cy, R);
        const clashes = (o: number): boolean => {
          const [ox, oy] = centre[o]!;
          const Ro = locals[o]!.R;
          const dx0 = cx - ox;
          const dy0 = cy - oy;
          const need = R + Ro + CLUSTER_GAP;
          if (dx0 * dx0 + dy0 * dy0 < need * need) return true;
          if (Math.abs(dx0) > 700 + R + Ro) return false; // too far for any pill or tag strip to reach
          const to = tagOf[o]!;
          const po = pill[o];
          if (circleRectGap(ox, oy, Ro, tb) < 2 || circleRectGap(cx, cy, R, to) < 2) return true;
          if (rectGap(tb, to) < 2) return true;
          if ((po && rectGap(tb, po) < 2) || (box && rectGap(to, box) < 2)) return true;
          // a name brought back after the fit was found keeps a tag's height clear of every other debt's circles, so the "Next" tag always has a place beside them
          if (box && circleRectGap(ox, oy, Ro, box) < (wide.has(j) ? PILL_WIDE : PILL_AIR)) return true;
          if (po && circleRectGap(cx, cy, R, po) < (wide.has(o) ? PILL_WIDE : PILL_AIR)) return true;
          if (box && po) {
            // two pills of different clusters: never touching, and never stacked within PILL_STACK of each other where they overlap sideways (that reads as one two-line label)
            const dx = Math.abs(box.x - po.x) - (box.w + po.w) / 2;
            const dy = Math.abs(box.y - po.y) - (box.h + po.h) / 2;
            const air = wide.has(j) || wide.has(o) ? PILL_WIDE : PILL_AIR;
            if (Math.max(dx, dy) < air || (dx < 0 && dy < PILL_STACK)) return true;
          }
          return false;
        };
        // neighbouring candidates meet the same blocker: ask the last one that blocked first
        let clash = blocker2 >= 0 && clashes(blocker2);
        if (!clash) {
          for (const o of done) {
            if (clashes(o)) {
              clash = true;
              blocker2 = o;
              break;
            }
          }
        }
        if (clash) continue;
        centre[j] = [cx, cy];
        tagOf[j] = tb;
        pill[j] = box;
        done.push(j);
        hit = true;
        break;
      }
      if (!hit) return { ok: false, fail: j };
    }
    return { ok: true, centre, pill, label };
  };
  const floor = ds.map((_, j) => (hasPill(j) ? NAME_LIMITS.length - 1 : 0));
  const sure = attempt(labelsFor(floor));
  if (sure.ok && quick) {
    const { centre, pill, label } = sure;
    const cpos = locals.map((lc, j) => lc.pos.map((q) => [centre[j]![0] + q[0] - lc.cx, centre[j]![1] + q[1] - lc.cy] as [number, number]));
    out = { locals, capR, centre, cpos, pill, label };
  } else if (sure.ok) {
    // It fits with every long name cut to the floor: now cut as little as possible. First every name whole; when that does not fit, bring back the SHORTEST of
    // the cut names first (they cost the least room): one more packing, never one per name and never one per plan point. The room at a name's spot is measured by the packing itself (no overlap, inside the frame), and a name brought back keeps a tag's
    // height clear of the other debts' circles and pills (PILL_WIDE), so the "Next" tag still has a place at every point.
    let use: Try = sure;
    const whole = packBudget > 0 ? attempt(labelsFor(ds.map(() => 0))) : sure;
    if (whole.ok) use = whole;
    else {
      const cut = ds
        .map((_, j) => j)
        .filter((j) => hasPill(j) && shortName(ds[j]!.name, NAME_LIMITS[NAME_LIMITS.length - 1]!) !== ds[j]!.name)
        .sort((x, y) => ds[x]!.name.length - ds[y]!.name.length || x - y);
      // One packing, fixed: the shortest RESTORE_NAMES of the cut names come back together. Where they do not fit, the floor stands.
      for (let probe = 0; probe < RESTORE_PACKS && cut.length > 0 && packBudget > 0; probe++) {
        const back = cut.slice(0, Math.min(cut.length, RESTORE_NAMES));
        const lv = floor.slice();
        for (const j of back) lv[j] = 0;
        const r = attempt(labelsFor(lv), new Set(back));
        if (r.ok) use = r;
      }
    }
    if (use.ok) {
      const { centre, pill, label } = use;
      const cpos = locals.map((lc, j) => lc.pos.map((q) => [centre[j]![0] + q[0] - lc.cx, centre[j]![1] + q[1] - lc.cy] as [number, number]));
      out = { locals, capR, centre, cpos, pill, label };
    }
  }
  m.set(key, out);
  return out;
}

/** The circles at one plan point, on the static arrangement. */
export function arrange(p: PictureData, dollars: number[][], k: number, W: number, H: number): (Static & { radii: number[][] }) | null {
  const st = staticArr(p, k, W, H);
  return st ? { ...st, radii: dollars.map((ds) => ds.map((v) => radiusOf(k, v))) } : null;
}

const marksCache = new WeakMap<object, Map<number, NextToPop | null>>();
/** The next circle to go at plan point `i`, read when that point is shown (never all points up front). */
const markAt = (p: PictureData, i: number): NextToPop | null => {
  let m = marksCache.get(p);
  if (!m) marksCache.set(p, (m = new Map()));
  if (!m.has(i)) m.set(i, nextToPop(p, p.xs[i]!));
  return m.get(i)!;
};
/** The width of the "Next" tag (the one word). */
export const tagWidth = () => Math.ceil(textWidth("Next", 12, 500)) + 20;

/** The tag's place: touching the marked circle (4 to 10 px off its ring), and nearer to it than to any other circle, ring or pill; clear of every filled circle,
 * every other debt's ring, every pill and the frame. Null when there is no such place (then the scale gives way, see `bubbleK`). */
export function placeTag(p: PictureData, res: Static & { radii: number[][] }, mark: NextToPop, W: number, H: number): NextTag | null {
  const pl = piecePlan(p);
  let circle = 0;
  for (let j = 0; j < mark.debt; j++) circle += pl.count[j]!;
  circle += mark.slot;
  const [mx, my] = res.cpos[mark.debt]![mark.slot]!;
  const mr = res.radii[mark.debt]![mark.slot]!;
  if (mr <= 0) return null;
  const w = tagWidth();
  const h = TAG_H;
  const gapC = (b: Box, x: number, y: number, r: number) => circleRectGap(x, y, r, b);
  const bad = (t: Box, own: number) => {
    if (t.x - w / 2 < EDGE || t.x + w / 2 > W - EDGE || t.y - h / 2 < EDGE || t.y + h / 2 > H - EDGE) return true;
    for (const pb of res.pill) if (pb && (rectGap(t, pb) < 3 || rectGap(t, pb) <= own)) return true;
    for (let j = 0; j < res.radii.length; j++) {
      for (let q = 0; q < res.radii[j]!.length; q++) {
        const r = res.radii[j]![q]!;
        const [x, y] = res.cpos[j]![q]!;
        if (j === mark.debt && q === mark.slot) continue;
        if (r > 0 && (gapC(t, x, y, r) < 2 || gapC(t, x, y, r) <= own)) return true;
        if (j !== mark.debt && res.capR[j]![q]! > 0 && gapC(t, x, y, res.capR[j]![q]!) < 2) return true;
      }
    }
    return false;
  };
  const angles = [-90, 0, 90, 180, -45, 45, 135, -135, -67.5, -22.5, 22.5, 67.5, 112.5, 157.5, -157.5, -112.5, -78.75, -101.25, -33.75, 33.75, 78.75, 101.25, 146.25, 168.75, -168.75, -146.25, -123.75, -56.25, -11.25, 11.25, 123.75, 56.25];
  for (const gap of [5, 7, 9]) {
    for (const deg of angles) {
      const ux = Math.cos((deg * Math.PI) / 180);
      const uy = Math.sin((deg * Math.PI) / 180);
      const d = mr + gap + (Math.abs(ux) * w) / 2 + (Math.abs(uy) * h) / 2;
      const t = { x: mx + ux * d, y: my + uy * d, w, h };
      const own = gapC(t, mx, my, mr);
      if (own <= 10 && !bad(t, own)) return { ...t, circle };
    }
  }
  return null;
}

const kCache = new WeakMap<object, Map<string, number>>();

/** The card's one scale: the LARGEST k (up to the biggest circle being about 60% of the frame's height) at which every cluster's box, its pill and its
 * reserved "Next" tag fit the frame, found by bisection on that fit. Areas stay proportional; nothing is dropped to make room. */
export function bubbleK(p: PictureData, width: number, height: number): number {
  width = Math.round(width);
  height = Math.round(height);
  const key = `${Math.round(width)}x${Math.round(height)}`;
  let m = kCache.get(p);
  if (!m) kCache.set(p, (m = new Map()));
  const hit = m.get(key);
  if (hit !== undefined) return hit;
  const max = Math.max(...capsOf(p).flat(), 1);
  const kMax = Math.min((0.3 * height) / Math.sqrt(max), (0.5 * Math.min(width, height) - EDGE) / Math.sqrt(max));
  // One search, a fixed small number of pack attempts; no plan point is visited. Whether a scale fits is decided by the static arrangement alone
  // (every cluster's circle, pill and reserved tag strip); the tag itself is placed lazily for the point shown.
  packBudget = PACK_CAP;
  const over = () => packBudget <= 0;
  const fits = (kk: number) => staticArr(p, kk, width, height, true) !== null;
  // No scale can pack more circle area than the frame holds (circles never fill more than ~80% of it): start the search under that, not at the top.
  const areaCaps = capsOf(p).flat().reduce((t, v) => t + v, 0);
  const kArea = Math.sqrt((0.8 * width * height) / (Math.PI * Math.max(areaCaps, 1)));
  const top = Math.min(kMax, kArea);
  let k = top;
  if (!fits(top)) {
    let hi = top;
    let lo = top * 0.7;
    // down in 30% steps to the first fit (a failed scale costs one pack: the sure attempt), then four bisections between it and the one above
    for (let t = 0; t < 40 && !fits(lo); t++) {
      hi = lo;
      lo *= t < 3 ? 0.7 : 0.5;
    }
    for (let t = 0; t < 4 && !over(); t++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    k = lo;
    // the fit is only nearly monotone: a few probes above, the largest that fits stays
    for (let t = 1; t <= 1 && !over(); t++) {
      const kk = Math.min(top, lo * (1 + 0.04 * t));
      if (fits(kk)) k = kk;
    }
  }
  staticArr(p, k, width, height); // the names cut only as far as they must, once, at the chosen scale
  packBudget = Infinity;
  m.set(key, k);
  return k;
}

const layoutCache = new WeakMap<object, Map<string, BubbleLayout>>();

/** Every circle at clock point `x`: its debt, dollars, centre and radius at rest (a circle with nothing left has radius 0), each debt's cluster with its
 * pill's box, and the box of the "Next" tag. Circles are in `p.debts` order, then the order they go. */
export function bubbleLayout(p: PictureData, x: number, width: number, height: number): BubbleLayout {
  width = Math.round(width);
  height = Math.round(height);
  const i0 = pointAt(p, x);
  const ck = `${i0}|${Math.round(width)}|${Math.round(height)}`;
  let cm = layoutCache.get(p);
  if (!cm) layoutCache.set(p, (cm = new Map()));
  const got = cm.get(ck);
  if (got) return got;
  const k = bubbleK(p, width, height);
  const pl = piecePlan(p);
  const dollars = dollarsAt(p, i0);
  perf.points++;
  const mark = markAt(p, i0);
  let res = arrange(p, dollars, k, width, height);
  // Not expected (k is chosen so the boxes fit), but never return circles that overlap: one smaller k for all of them.
  for (let t = 1; !res && t <= 8; t++) res = arrange(p, dollars, k * 0.8 ** t, width, height);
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
