// BUBBLES: a debt under $2,000 is one circle; a bigger one is split into pieces that stay together as a cluster (see bubbleLayout). Area
// follows each circle's own dollars at the clock's point, colour is the rate (heatColor). The figures are the plan's own at the last plan
// point at or before the clock, so they change when the clock crosses a point, never in between; the shapes ease toward them. Nothing
// here is simulated: sizes are `bubbleLayout`'s reading of `PictureData`, and the loop below only carries the circles from one reading to
// the next (packing, a drag, closing in). It runs only while Play runs, while a cluster is held, or while the pack is still settling; at
// rest no frame is requested. Reduced motion and lite: no loop at all, the picture steps from point to point.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { whole } from "@/ui";
import { aprWords, figureAt, longMonth, shortDate, type PictureData, type PictureDebt } from "./pictureData";
import { TipBox, heatColor, textWidth, useFontsReady, useTip, useWidth, victimTitle, wrapLines } from "./chartKit";
import { pieceName } from "./pieceNames";
import { fitSingle } from "./fitText";
import { CLUSTER_GAP, EDGE, bubbleDebts, bubbleFrameHeight, bubbleK, bubbleLayout, dollarsAt, PILL_H, TAG_H, tagWidth, nextToPop, piecePlan, piecesOfBalance, radiusOf, ringCaps, type BubbleLayout } from "./bubbleLayout";
import { stepsOnly, type Clock } from "./useClock";
import { SETTLE_MS, TAU_GONE_MS, TAU_MOVE_MS, TAU_SHAPE_MS } from "./motion";

/** One circle: where it sits inside its cluster (`lx,ly`, from the cluster's centre), its drawn radius, and what it is easing toward. */
type Node = { id: string; g: number; lx: number; ly: number; r: number; tlx: number; tly: number; target: number; x: number; y: number; px: number; py: number; pr: number };
/** One debt's cluster: its centre, the circle that encloses its circles right now, and its place at rest. Clusters move as whole groups. */
type Cl = { g: number; X: number; Y: number; R: number; tx: number; ty: number; ox?: number; oy?: number };
type Meta = { R0: number; capR: number; fs: number; lines: string[]; needName: number; needAmt: number };
type Els = { g: SVGGElement; main: SVGGElement; slot: Element; disc: SVGGElement; ring: Element; text: Element; nms: Element[]; amt: Element };
type Ripple = { key: number; x: number; y: number; r: number };

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const LH = 1.16;
/** The settle ends when no circle moves farther than this (px) in a frame. */
const MOVE_EPS = 0.05;

/** One relaxation step over the CLUSTERS: each is pushed off the others (CLUSTER_GAP apart, by enclosing circle) and kept inside the frame.
 * A piece never leaves its cluster, so a debt stays one group. Returns how far the farthest cluster moved. */
function relax(cs: Cl[], W: number, H: number, held: ReadonlySet<Cl>): number {
  const before = cs.map((c) => [c.X, c.Y] as const);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i]!;
      if (a.R <= 0) continue;
      for (let j = i + 1; j < cs.length; j++) {
        const b = cs[j]!;
        if (b.R <= 0) continue;
        const min = a.R + b.R + CLUSTER_GAP;
        const dx = b.X - a.X;
        const dy = b.Y - a.Y;
        if (Math.abs(dx) >= min || Math.abs(dy) >= min) continue;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d >= min) continue;
        const ha = held.has(a);
        const hb = held.has(b);
        if (ha && hb) continue;
        const ov = (min - d) / d;
        const ma = a.R * a.R;
        const mb = b.R * b.R;
        let fa = mb / (ma + mb);
        let fb = ma / (ma + mb);
        if (ha) [fa, fb] = [0, 1];
        else if (hb) [fa, fb] = [1, 0];
        a.X -= dx * ov * fa;
        a.Y -= dy * ov * fa;
        b.X += dx * ov * fb;
        b.Y += dy * ov * fb;
      }
    }
    for (const c of cs) {
      if (c.R <= 0) continue;
      c.X = clamp(c.X, EDGE + c.R, W - EDGE - c.R);
      c.Y = clamp(c.Y, EDGE + c.R, H - EDGE - c.R);
    }
  }
  let moved = 0;
  cs.forEach((c, i) => (moved = Math.max(moved, Math.hypot(c.X - before[i]![0], c.Y - before[i]![1]))));
  return moved;
}

const TXT = { fontFamily: "var(--font-figure, inherit)", fill: "var(--dp-on-heat)" } as const;

/** One circle. It re-renders only when its own words or rings change (the loop moves it through refs), so a plan point costs a few circles, not all of them. */
const Piece = memo(function Piece({ c, R0, capR, fs, lines, color, amt, ring, pulse, hide, gid, paid }: { c: number; R0: number; capR: number; fs: number; lines: string[]; color: string; amt: string; ring: boolean; pulse: boolean; hide: boolean; gid: string; paid: boolean }) {
  const L = lines.length;
  return (
    <g data-c={c}>
      <circle data-r="slot" r={capR} fill={paid ? "transparent" : "none"} strokeWidth={1.5} opacity={0} pointerEvents={paid ? "all" : "none"} aria-hidden="true" style={{ stroke: "var(--color-secondary-ink)" }} />
      <g className="dp-bub-in">
        <g data-r="disc" style={{ transformOrigin: "0 0" }}>
          <circle className="dp-disc" r={R0} style={{ fill: color }} />
          <circle r={R0} fill={`url(#${gid})`} pointerEvents="none" />
          <circle data-r="ring" fill="none" strokeWidth={1.6} vectorEffect="non-scaling-stroke" opacity={ring ? 0.7 : 0} style={{ stroke: "var(--dp-on-heat)" }} pointerEvents="none" r={Math.max(1, R0 - 4)} />
          <circle data-r="halo" className={pulse ? "dp-halo" : undefined} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke" opacity={ring ? 0.45 : 0} style={{ stroke: "var(--color-secondary-ink)" }} pointerEvents="none" r={R0 + 3} />
          <circle className="dp-focus" r={R0 + 7} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        </g>
        <g data-r="text" pointerEvents="none" textAnchor="middle" style={TXT} aria-hidden={hide ? true : undefined}>
          {lines.map((ln, i) => (
            <text key={i} data-r="nm" y={(i - L / 2) * fs * LH + fs * 0.35} fontSize={fs} fontWeight={500}>
              {ln}
            </text>
          ))}
          <text data-r="amt" y={fs * 0.35} fontSize={fs * 0.95} opacity={0.9}>
            {amt}
          </text>
        </g>
      </g>
    </g>
  );
});

/** The frame: measured first, and nothing is laid out until it has a width (a guessed width would cost a whole search for a size that never shows). */
export function Bubbles({ p, clock, label }: { p: PictureData; clock: Clock; label: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const measured = useWidth(frame, 0);
  // where nothing is ever measured (a test's jsdom), the phone-safe guess the other views start from
  const [blind, setBlind] = useState(false);
  useLayoutEffect(() => {
    if (!frame.current || frame.current.clientWidth <= 0) setBlind(true);
  }, []);
  const width = measured > 0 ? measured : blind ? 640 : 0;
  return (
    <div ref={frame} className="relative w-full" data-testid="picture-bubbles">
      {width > 0 ? <BubblesBody p={p} clock={clock} label={label} width={width} frame={frame} /> : null}
    </div>
  );
}

function BubblesBody({ p, clock, label, width, frame }: { p: PictureData; clock: Clock; label: string; width: number; frame: React.RefObject<HTMLDivElement | null> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const fonts = useFontsReady();
  const { tip, bind, clear } = useTip(frame);
  const uid = useId().replace(/:/g, "");
  const height = bubbleFrameHeight(width);
  const k = useMemo(() => bubbleK(p, width, height), [p, width, height]);
  const { idx, playing } = clock;
  const x = p.xs[idx]!;
  const planKey = `${p.unit}|${p.xMax}|${p.xs.length}|${p.total}`;
  const last = p.xs.length - 1;
  const stepped = stepsOnly();

  const plan = useMemo(() => piecePlan(p), [p]);
  /** The plan's debts, then the finished ones (outline-only clusters, never numbered). */
  const ds = useMemo(() => bubbleDebts(p), [p]);
  /** Every circle in `p.debts` order, then the order they go. */
  const slots = useMemo(() => ds.flatMap((d, g) => Array.from({ length: plan.count[g]! }, (_, q) => ({ id: `${d.id}:${q}`, g, q }))), [ds, plan]);
  const flat = useMemo(() => dollarsAt(p, idx).flat(), [p, idx]);
  const perDebt = useMemo(() => dollarsAt(p, idx), [p, idx]);
  // The one circle that goes next: marked with an orange ring and a pill, drawn on top.
  const nxt = useMemo(() => nextToPop(p, p.xs[idx]!), [p, idx]);
  const markC = nxt ? slots.findIndex((s) => s.g === nxt.debt && s.q === nxt.slot) : -1;
  const nextText = "Next";
  const nextW = tagWidth();

  const metaBase = useMemo<Meta[]>(
    () => {
      // a circle never holds more than it does today, so today's reading is the size it is drawn at
      const biggest = slots.map(() => 0);
      for (let i = 0; i < p.xs.length; i++) dollarsAt(p, i).flat().forEach((v, c) => (biggest[c] = Math.max(biggest[c]!, v)));
      // the faint ring a paid-down circle leaves: cut from what the debt held before any growth, so a growing debt has none (a ring means paid)
      const caps = ds.map((d, g) => ringCaps(d, plan.piece[g]!, plan.count[g]!));
      return slots.map((s, c) => {
        const d = ds[s.g]!;
        const R0 = Math.max(radiusOf(k, biggest[c]!), 1);
        const single = plan.count[s.g]! < 2;
        let fs = single ? clamp(R0 / 5.4, 10, 15) : clamp(R0 / 3.8, 9, 13);
        let lines: string[] = [];
        if (single) {
          for (let f = fs; f >= 10; f--) {
            const l = wrapLines(d.name, Math.max(20, R0 * 1.5), f, 500);
            if (l.length <= 2) {
              lines = l;
              fs = f;
              break;
            }
          }
        } else lines = [pieceName(s.q, plan.count[s.g]!) ?? ""];
        const lw = lines.reduce((w, l) => Math.max(w, textWidth(l, fs, 500)), 0);
        const blockH = (lines.length + 1) * fs * LH;
        const aw = textWidth(whole(biggest[c]!), fs * 0.95, 400);
        return { R0, capR: radiusOf(k, caps[s.g]![s.q]!), fs, lines, needName: lines.length ? Math.hypot(lw / 2, blockH / 2) + 3 : Infinity, needAmt: Math.hypot(aw / 2, fs * 0.58) + 3 };
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p, k, fonts, slots],
  );
  // A single circle's words are fitted to the radius it is drawn at THIS point (its balance, not today's); split pieces keep their piece names.
  const lay = useMemo(() => bubbleLayout(p, x, width, height), [p, x, width, height]);
  const meta = useMemo<Meta[]>(
    () =>
      metaBase.map((mt, c) => {
        const s = slots[c]!;
        if (plan.count[s.g]! > 1) return mt;
        const f = fitSingle(ds[s.g]!.name, whole(flat[c]!), lay.circles[c]?.r ?? 0);
        return { ...mt, fs: f.fs, lines: f.lines, needName: f.mode === "name" ? f.needName : Infinity, needAmt: f.needAmt };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [metaBase, lay, flat, fonts],
  );

  // ── the live state: positions and drawn radii live here, not in React ──
  // Clusters are the unit that moves: each has a centre, and its circles sit at fixed offsets from it (easing toward the layout's), so a
  // debt stays one compact group at every point; clusters push each other aside as whole groups.
  const nodes = useRef<Node[]>([]);
  const cls = useRef<Cl[]>([]);
  const els = useRef<Els[]>([]);
  const pills = useRef<Array<SVGGElement | null>>([]);
  const raf = useRef(0);
  const lastT = useRef(0);
  const held = useRef<Set<Cl>>(new Set());
  const pending = useRef<{ g: number; x0: number; y0: number; x: number; y: number; pid: number; timer: number } | null>(null);
  const pillText = useMemo(
    () =>
      ds.map((d, j) => {
        const left = perDebt[j]!.filter((v) => v > 0.005).length;
        const tail = d.paid ? "\u00b7  Paid" : plan.count[j]! > 1 ? (left === 0 ? "Paid" : `${whole(figureAt(d, p, idx))}  \u00b7  ${left} of ${piecesOfBalance(d, plan.piece[j]!, plan.count[j]!, left)} left`) : whole(figureAt(d, p, idx));
        const nm = lay.clusters[j]?.label ?? d.name;
        return { name: nm, tail, w: Math.ceil(textWidth(nm, 12, 500) + 8 + textWidth(tail, 12, 400)) + 24 };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p, idx, fonts, perDebt, plan, lay],
  );
  const pillW = useMemo(() => pillText.map((t) => t.w), [pillText]);
  const nextEls = useRef<{ gap: SVGGElement | null; ring: SVGGElement | null; pill: SVGGElement | null }>({ gap: null, ring: null, pill: null });
  const live = useRef({ p, k, width, height, idx, playing, meta, flat, pillW, slots, markC, nextW });
  live.current = { p, k, width, height, idx, playing, meta, flat, pillW, slots, markC, nextW };
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const rippleKey = useRef(0);

  // The plan's reading for the clock's point: where every cluster and circle belongs at rest (memoised on what it depends on).
  const tgt = useRef<{ key: string; lay: BubbleLayout } | null>(null);
  const layoutNow = (): BubbleLayout => {
    const { p: q, width: W, height: H, idx: i, k: kk } = live.current;
    const key = `${planKey}|${W}|${H}|${i}|${kk}`;
    if (tgt.current?.key !== key) tgt.current = { key, lay: bubbleLayout(q, q.xs[i]!, W, H) };
    return tgt.current.lay;
  };

  /** Each cluster's pill: just outside its own enclosing circle (above, else below), never covering another cluster's circles or pill. */
  const placePills = useCallback(() => {
    const ns = nodes.current;
    const cs = cls.current;
    const lay = layoutNow();
    // Each pill stands where the plan's reading reserved it, at the same offset from its cluster's centre (so it travels with the cluster).
    cs.forEach((c, j) => {
      const el = pills.current[j];
      if (!el) return;
      const lc = lay.clusters[j]!;
      const pb = lc.pill;
      if (!pb || c.R <= 0) return void el.setAttribute("opacity", "0");
      el.setAttribute("transform", `translate(${(c.X + pb.x - lc.cx).toFixed(1)} ${(c.Y + pb.y - lc.cy).toFixed(1)})`);
      el.setAttribute("opacity", "1");
    });
    // The "Next" tag: the reserved offset from the marked circle.
    const np = nextEls.current.pill;
    const mc = live.current.markC;
    const mark = mc >= 0 ? ns[mc] : undefined;
    const tg = lay.tag;
    if (np && mark && tg && mark.r >= 0.6) {
      const mb = lay.circles[tg.circle]!;
      np.setAttribute("transform", `translate(${(mark.x + tg.x - mb.cx).toFixed(1)} ${(mark.y + tg.y - mb.cy).toFixed(1)})`);
      np.setAttribute("opacity", "1");
    } else if (np) np.setAttribute("opacity", "0");
  }, []);

  const paint = useCallback(() => {
    const { meta: m } = live.current;
    nodes.current.forEach((n, c) => {
      const e = els.current[c];
      const mt = m[c];
      const cl = cls.current[n.g];
      if (!e || !mt || !cl) return;
      n.x = cl.X + n.lx;
      n.y = cl.Y + n.ly;
      if (Math.abs(n.x - n.px) < 0.02 && Math.abs(n.y - n.py) < 0.02 && Math.abs(n.r - n.pr) < 0.01) return;
      n.px = n.x;
      n.py = n.y;
      n.pr = n.r;
      const r = Math.max(0, n.r);
      e.g.setAttribute("transform", `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
      e.main.setAttribute("opacity", r < 0.6 ? "0" : "1");
      e.slot.setAttribute("opacity", r < mt.capR - 0.5 ? "0.35" : "0");
      (e.g as unknown as SVGElement).style.pointerEvents = r < 3 ? "none" : "";
      e.disc.style.transform = `scale(${(r / mt.R0).toFixed(4)})`;
      e.ring.setAttribute("visibility", r > 10 ? "visible" : "hidden");
      const showName = r >= mt.needName;
      const showAmt = r >= mt.needAmt;
      e.text.setAttribute("opacity", showAmt ? "1" : "0");
      e.nms.forEach((t) => t.setAttribute("opacity", showName ? "1" : "0"));
      const L = mt.lines.length;
      e.amt.setAttribute("y", (showName ? (L - L / 2) * mt.fs * LH + mt.fs * 0.35 : mt.fs * 0.35).toFixed(1));
    });
    const mc = live.current.markC;
    const mn = mc >= 0 ? nodes.current[mc] : undefined;
    const ne = nextEls.current;
    if (mn && ne.ring && ne.gap) {
      // the ring is one 100-unit circle scaled to the marked circle (transform only; strokes keep their width)
      const tf = (rad: number) => `translate(${mn.x.toFixed(1)} ${mn.y.toFixed(1)}) scale(${(Math.max(rad, 0.1) / 100).toFixed(4)})`;
      const on = mn.r >= 0.6;
      ne.gap.setAttribute("transform", tf(mn.r + 1));
      ne.ring.setAttribute("transform", tf(mn.r + 3.5));
      ne.gap.setAttribute("opacity", on ? "1" : "0");
      ne.ring.setAttribute("opacity", on ? "1" : "0");
    }
    placePills();
  }, [placePills]);

  /** Every cluster and circle stands exactly on the plan's reading for the clock's point (no easing). */
  const snapToTarget = useCallback(() => {
    const lay = layoutNow();
    cls.current.forEach((c, g) => {
      c.X = c.tx = lay.clusters[g]!.cx;
      c.Y = c.ty = lay.clusters[g]!.cy;
      c.R = lay.clusters[g]!.r;
    });
    nodes.current.forEach((n, i) => {
      const t = lay.circles[i]!;
      const c = lay.clusters[n.g]!;
      n.r = n.target = t.r;
      n.lx = n.tlx = t.cx - c.cx;
      n.ly = n.tly = t.cy - c.cy;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initNodes = useCallback(() => {
    const lay = layoutNow();
    cls.current = lay.clusters.map((c, g) => ({ g, X: c.cx, Y: c.cy, R: c.r, tx: c.cx, ty: c.cy }));
    nodes.current = lay.circles.map((b, i) => ({ id: b.id, g: live.current.slots[i]!.g, lx: 0, ly: 0, r: 0, tlx: 0, tly: 0, target: 0, x: b.cx, y: b.cy, px: NaN, py: NaN, pr: NaN }));
    snapToTarget();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The loop. While Play runs the CLOCK's own frame drives it (`clock.subscribe`); this file's own requestAnimationFrame runs only for a held
  // cluster or the short settle after a press, a release or a plan point (at most SETTLE_MS, then everything snaps to rest and it stops).
  const armed = useRef(false);
  const settleUntil = useRef(0);
  const driven = useRef(false);
  const step = useCallback(
    (now: number, own: boolean) => {
      if (own) raf.current = 0;
      const { width: W, height: H, playing: run } = live.current;
      if (armed.current) {
        armed.current = false;
        settleUntil.current = now + SETTLE_MS;
      }
      const lay = layoutNow();
      const dt = lastT.current ? clamp(now - lastT.current, 1, 64) : 16;
      lastT.current = now;
      const a = 1 - Math.exp(-dt / TAU_SHAPE_MS);
      const ag = 1 - Math.exp(-dt / TAU_GONE_MS);
      const al = 1 - Math.exp(-dt / TAU_MOVE_MS);
      let busy = false;
      const ease = (cur: number, to: number, f: number, eps: number): number => {
        if (Math.abs(to - cur) < eps) return to;
        busy = true;
        return cur + (to - cur) * f;
      };
      cls.current.forEach((c, g) => {
        c.tx = lay.clusters[g]!.cx;
        c.ty = lay.clusters[g]!.cy;
        c.R = lay.clusters[g]!.r;
      });
      nodes.current.forEach((n, i) => {
        const t = lay.circles[i]!;
        const lc = lay.clusters[n.g]!;
        n.target = t.r;
        n.tlx = t.cx - lc.cx;
        n.tly = t.cy - lc.cy;
        n.r = ease(n.r, n.target, n.target <= 0 ? ag : a, 0.12);
        n.lx = ease(n.lx, n.tlx, al, 0.05);
        n.ly = ease(n.ly, n.tly, al, 0.05);
      });
      for (const c of cls.current) {
        if (held.current.has(c)) continue;
        c.X = ease(c.X, c.tx, al, 0.05);
        c.Y = ease(c.Y, c.ty, al, 0.05);
      }
      let moved = 0;
      for (let s = 0, c = clamp(Math.round(dt / 16.7), 1, 3); s < c; s++) moved = Math.max(moved, relax(cls.current, W, H, held.current));
      if (moved > MOVE_EPS) busy = true;
      if (!run && held.current.size === 0 && (!busy || now >= settleUntil.current)) {
        // At rest: everything stands on its reading and nothing is written or requested any more.
        snapToTarget();
        lastT.current = 0;
        paint();
        return;
      }
      paint();
      if (own && !driven.current) raf.current = requestAnimationFrame((t) => step(t, true));
    },
    [paint, snapToTarget],
  );
  const kick = useCallback(() => {
    armed.current = true;
    if (!raf.current && !driven.current) raf.current = requestAnimationFrame((t) => step(t, true));
  }, [step]);

  // The elements the loop writes to, found once (not per frame).
  useLayoutEffect(() => {
    const root = svgRef.current;
    if (!root) return;
    els.current = slots.map((_, c) => {
      const g = root.querySelector<SVGGElement>(`[data-c="${c}"]`)!;
      return {
        g,
        main: g.querySelector<SVGGElement>(".dp-bub-in")!,
        slot: g.querySelector('[data-r="slot"]')!,
        disc: g.querySelector<SVGGElement>('[data-r="disc"]')!,
        ring: g.querySelector('[data-r="ring"]')!,
        text: g.querySelector('[data-r="text"]')!,
        nms: [...g.querySelectorAll('[data-r="nm"]')],
        amt: g.querySelector('[data-r="amt"]')!,
      };
    });
    pills.current = ds.map((_, j) => root.querySelector<SVGGElement>(`[data-pill="${j}"]`));
    nodes.current.forEach((n) => (n.px = NaN));
  }, [slots, p, metaBase]);

  // A new plan or a new frame size: the circles are laid out again, at rest, no easing.
  useLayoutEffect(() => {
    initNodes();
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, width, height, k, metaBase]);
  // The words changed (a new point, a new fit): redraw every circle's text at its current radius.
  useLayoutEffect(() => {
    nodes.current.forEach((n) => (n.px = NaN));
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);

  // The clock crossed a plan point (or was dragged): stepped pictures redraw at once, the rest ease there.
  const prevIdx = useRef(idx);
  useLayoutEffect(() => {
    const before = prevIdx.current;
    prevIdx.current = idx;
    if (before === idx) return;
    // A focused debt that has just been paid off cannot keep focus while it is hidden: focus moves to Play.
    const ae = document.activeElement as HTMLElement | null;
    if (ae && svgRef.current?.contains(ae) && ae.classList.contains("dp-bub") && figureAt(ds[Number(ae.dataset["b"])]!, p, idx) <= 0 && !ds[Number(ae.dataset["b"])]!.paid) document.querySelector<HTMLElement>('[data-testid="picture-play"]')?.focus();
    if (stepsOnly()) {
      snapToTarget();
      paint();
      return;
    }
    if (idx > before) {
      // One ring per debt for each step: where its biggest vanished circle was.
      const was = dollarsAt(p, before).flat();
      const now = flat;
      const born = new Map<number, Ripple>();
      nodes.current.forEach((n, c) => {
        if (was[c]! > 0 && now[c]! <= 0 && n.r > 3) {
          const cur = born.get(n.g);
          if (!cur || n.r > cur.r) born.set(n.g, { key: ++rippleKey.current, x: n.x, y: n.y, r: Math.max(8, n.r) });
        }
      });
      if (born.size) setRipples((cur) => [...cur, ...born.values()]);
    }
    kick();
  }, [idx, p, width, height, paint, kick, flat, snapToTarget]);
  // Play started: the loop runs for as long as it runs.
  useEffect(() => {
    if (!playing || stepsOnly()) return;
    driven.current = true;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    lastT.current = 0;
    const off = clock.subscribe((_x, now) => step(now ?? performance.now(), false));
    return () => {
      off();
      driven.current = false;
      lastT.current = 0;
      kick(); // Play ended or was paused: the circles settle for a moment and stop
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);
  useEffect(
    () => () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
    },
    [],
  );
  useEffect(() => paint());

  // ── dragging a cluster (any of its circles) ──
  const toFrame = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const startHold = (g: number, e: { clientX: number; clientY: number; pointerId: number }) => {
    const cl = cls.current[g];
    if (!cl || cl.R < 3 || stepsOnly()) return;
    const f = toFrame(e);
    held.current = new Set([cl]);
    cl.ox = cl.X - f.x;
    cl.oy = cl.Y - f.y;
    try {
      svgRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer that is already gone */
    }
    svgRef.current!.querySelector(`[data-b="${g}"]`)?.classList.add("is-drag");
    clear();
    kick();
  };
  const onDown = (g: number) => (e: React.PointerEvent) => {
    if (e.pointerType === "touch") {
      const timer = window.setTimeout(() => {
        const pd = pending.current;
        if (pd) {
          pending.current = null;
          startHold(g, { clientX: pd.x, clientY: pd.y, pointerId: pd.pid });
        }
      }, 220);
      pending.current = { g, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, timer };
    } else if (e.button === 0) startHold(g, e);
  };
  const onMove = (e: React.PointerEvent) => {
    const pd = pending.current;
    if (pd) {
      pd.x = e.clientX;
      pd.y = e.clientY;
      return;
    }
    if (held.current.size === 0) return;
    const f = toFrame(e);
    // the cluster moves as one, kept inside the frame
    for (const c of held.current) {
      c.X = clamp(f.x + (c.ox ?? 0), EDGE + c.R, live.current.width - EDGE - c.R);
      c.Y = clamp(f.y + (c.oy ?? 0), EDGE + c.R, live.current.height - EDGE - c.R);
    }
    kick();
  };
  const release = () => {
    if (pending.current) {
      window.clearTimeout(pending.current.timer);
      pending.current = null;
    }
    if (held.current.size) {
      held.current = new Set();
      svgRef.current?.querySelectorAll(".is-drag").forEach((e) => e.classList.remove("is-drag"));
      kick();
    }
  };
  // A touch that has not yet become a drag keeps scrolling the page; once a cluster is held the page stays put.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const stop = (e: TouchEvent) => {
      if (held.current.size) e.preventDefault();
    };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, []);
  // Moving across before the hold counts as a scroll: a hold only starts if the finger stayed put (checked on move).
  const onMoveTouchGuard = (e: React.PointerEvent) => {
    const pd = pending.current;
    if (pd && e.pointerType === "touch") {
      const dx = e.clientX - pd.x0;
      const dy = e.clientY - pd.y0;
      if (Math.hypot(dx, dy) > 10) {
        window.clearTimeout(pd.timer);
        pending.current = null;
        if (Math.abs(dx) > Math.abs(dy) * 1.5) {
          startHold(pd.g, { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId });
          return;
        }
      }
    }
    onMove(e);
  };

  const tipOf = (d: PictureDebt, j: number) =>
    d.paid
      ? { title: d.name, lines: ["Paid"] }
      : {
    title: victimTitle(j, d.name),
    lines: [whole(figureAt(d, p, idx)), ...(plan.count[j]! > 1 ? [`${perDebt[j]!.filter((v) => v > 0.005).length} of ${piecesOfBalance(d, plan.piece[j]!, plan.count[j]!, perDebt[j]!.filter((v) => v > 0.005).length)} left`] : []), aprWords(d.apr) === "No interest" ? "No interest" : `${aprWords(d.apr)} APR`, `Gone ${longMonth(d.payoffDate)}`, ...(nxt && nxt.debt === j ? [`Next \u00b7 ${shortDate(p, nxt.date)}`] : [])],
  };
  const resolveTip = (key: string) => {
    const j = ds.findIndex((q) => q.id === key);
    return j >= 0 ? tipOf(ds[j]!, j) : null;
  };
  const gid = `dp-hi-${uid}`;
  const free = idx === last;
  return (
    <>
      <svg
        ref={svgRef}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
        className="block select-none overflow-visible"
        onPointerMove={onMoveTouchGuard}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        <defs>
          <radialGradient id={gid} cx=".32" cy=".26" r=".8">
            <stop offset="0" style={{ stopColor: "var(--dp-on-heat)", stopOpacity: 0.24 }} />
            <stop offset=".55" style={{ stopColor: "var(--dp-on-heat)", stopOpacity: 0 }} />
          </radialGradient>
        </defs>
        <g className="dp-free" opacity={free ? 1 : 0} pointerEvents="none" data-testid="picture-free">
          <text x={width / 2} y={height / 2 - 2} textAnchor="middle" fontSize={40} fontWeight={500} letterSpacing={-0.8} style={{ fontFamily: "var(--font-figure, inherit)", fill: "var(--color-foreground)" }}>
            Debt-free
          </text>
          <text x={width / 2} y={height / 2 + 26} textAnchor="middle" fontSize={15} style={{ fontFamily: "var(--font-figure, inherit)", fill: "var(--color-secondary-ink)" }}>
            {longMonth(p.debtFreeDate)}
          </text>
        </g>
        {ripples.map((r) => (
          <circle key={r.key} className="dp-ripple" cx={r.x} cy={r.y} r={r.r} fill="none" strokeWidth={2.5} style={{ stroke: "var(--color-secondary-ink)" }} onAnimationEnd={() => setRipples((cur) => cur.filter((c) => c.key !== r.key))} />
        ))}
        {ds.map((d, j) => {
          const bal = figureAt(d, p, idx);
          const gone = bal <= 0 && !d.paid;
          const active = !gone && d.firstExtraX !== null && x >= d.firstExtraX;
          const color = heatColor(d.apr);
          const tp = tipOf(d, j);
          const handlers = bind(tp.title, tp.lines, d.id);
          const shrinking = perDebt[j]!.findIndex((v) => v > 0.005);
          return (
            <g
              key={d.id}
              data-b={j}
              className="dp-bub"
              tabIndex={gone ? -1 : 0}
              role="img"
              aria-hidden={gone ? true : undefined}
              aria-label={d.paid ? `${d.name}: paid` : `${d.name}: ${whole(bal)} left, gone ${longMonth(d.payoffDate)}${nxt && nxt.debt === j ? `, next to go, ${shortDate(p, nxt.date)}` : ""}`}
              style={{ touchAction: "pan-y" }}
              onPointerDown={onDown(j)}
              onMouseMove={(e) => (held.current.size ? undefined : handlers.onMouseMove(e))}
              onMouseLeave={handlers.onMouseLeave}
              onFocus={handlers.onFocus}
              onBlur={handlers.onBlur}
            >
              {slots.map((s, c) => {
                if (s.g !== j) return null;
                const mt = meta[c]!;
                const ring = active && s.q === shrinking;
                return <Piece key={s.id} c={c} R0={mt.R0} capR={mt.capR} fs={mt.fs} lines={mt.lines} color={color} amt={whole(flat[c]!)} ring={ring} pulse={playing && ring && !stepped} hide={plan.count[j]! > 1} gid={gid} paid={!!d.paid} />;
              })}
            </g>
          );
        })}
        {nxt && markC >= 0 ? (
          <g key={slots[markC]!.id} className="dp-next-in" pointerEvents="none" aria-hidden="true" data-testid="picture-next" data-next-id={slots[markC]!.id}>
            <g ref={(el) => void (nextEls.current.gap = el)} opacity={0}>
              <circle r={100} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke" style={{ stroke: "var(--color-card)" }} />
            </g>
            <g ref={(el) => void (nextEls.current.ring = el)} opacity={0} data-next="ring">
              <circle r={100} fill="none" strokeWidth={3} vectorEffect="non-scaling-stroke" style={{ stroke: "var(--dp-next)" }} />
              {playing && !stepped ? <circle className="dp-halo" r={100} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke" opacity={0.45} style={{ stroke: "var(--dp-next)" }} /> : null}
            </g>
            <g ref={(el) => void (nextEls.current.pill = el)} data-testid="picture-next-pill">
              <rect x={-nextW / 2} y={-TAG_H / 2} width={nextW} height={TAG_H} rx={TAG_H / 2} style={{ fill: "var(--dp-next)" }} />
              <text y={4} textAnchor="middle" fontSize={12} fontWeight={500} style={{ fontFamily: "var(--font-figure, inherit)", fill: "var(--dp-on-next)" }}>
                {nextText}
              </text>
            </g>
          </g>
        ) : null}
        <g pointerEvents="none" aria-hidden="true">
          {ds.map((d, j) =>
            plan.count[j]! > 1 || d.paid ? (
              <g key={d.id} data-pill={j} opacity={0} data-testid="picture-cluster-pill">
                <rect x={-pillW[j]! / 2} y={-PILL_H / 2} width={pillW[j]} height={PILL_H} rx={PILL_H / 2} style={{ fill: "var(--color-foreground)" }} />
                <text y={4} textAnchor="middle" fontSize={12} style={{ fontFamily: "var(--font-figure, inherit)", fill: "var(--color-card)" }}>
                  <tspan fontWeight={500}>{pillText[j]!.name}</tspan>
                  <tspan dx={8} opacity={0.8} style={{ whiteSpace: "pre" }}>
                    {pillText[j]!.tail}
                  </tspan>
                </text>
              </g>
            ) : null,
          )}
        </g>
      </svg>
      <TipBox tip={tip} width={width} resolve={resolveTip} />
    </>
  );
}
