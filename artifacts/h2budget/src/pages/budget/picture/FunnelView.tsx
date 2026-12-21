import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CHART, CHART_INK, FUNNEL } from "@/lib/chartTokens";
import { funnelModel } from "./funnelModel";
import {
  bandBody, bandBottom, bandTop, dollarsAt, halfAt, liquidAt, rimFront, rimOf, funnelH, shapeFor, spoutEnd, spoutHalf, spoutLiquid, spoutPath, spoutTop,
} from "./funnelGeometry";
import { BEAT_MS, GLIDE_LEN, PUSH, easeOut, fillPlan, rockStill, stepRock, through, unit, type FillPlan, type Rock } from "./funnelMotion";
import { AsTable, Heading, useTip, useWidth } from "./shared";
import { usd, usdCents, type Picture } from "./words";
import { funnelSource, pop, type PictureOpen } from "./pictureClick";

const FOOT = 12;
const TINT = 0.05; // the glass wall: barely there
const NARROW = 560;
const stillWanted = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Pond extends Rock {
  p: number;
  travel: { from: number; to: number; t0: number; len: number } | null;
}
interface Sim {
  st: Pond[];
  raf: number;
  last: number;
  phase: "wait" | "fill" | "rest";
  fillT0: number;
  plan: FillPlan | null;
}
const pond = (): Pond => ({ p: 0, tl: 0, vt: 0, travel: null });
const set = (e: Element | null | undefined, k: string, v: number | string) => e?.setAttribute(k, typeof v === "number" ? v.toFixed(2) : v);
const say = (e: Element | null | undefined, text: string) => {
  if (e && e.textContent !== text) e.textContent = text;
};

export default function FunnelView({ picture, details }: { picture: Picture; details?: PictureOpen }) {
  const m = useMemo(() => funnelModel(picture), [picture]);
  const [wrapRef, w] = useWidth<HTMLDivElement>();
  const { box, node, marks } = useTip();
  const uid = useId().replace(/:/g, "");
  const narrow = w > 0 && w < NARROW;
  const L = narrow ? 88 : 188;
  const R = narrow ? 92 : 196;
  const sw = Math.max(120, w - L - R);
  const s = useMemo(() => shapeFor(sw, m.stages.length, narrow), [sw, m.stages.length, narrow]);
  const H = funnelH(s) + (narrow ? 18 : 0);
  const sp = spoutHalf(s);
  const spMid = (spoutTop(s) + spoutEnd(s)) / 2;
  const [at, setAt] = useState<number | null>(null);

  const levels = useMemo(() => m.stages.map((x) => x.level), [m]);
  const has = useMemo(() => m.stages.map(() => true), [m]);
  const dollarsText = m.stages.map((x) => usd(x.shown));
  const wordsAt = useMemo(() => dollarsText.map((t, i) => dollarsAt(s, i, t.length, levels[i] ?? 0)), [s, levels, dollarsText.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── the one clock: it draws straight into the SVG; React never renders a frame ──
  const svg = useRef<SVGSVGElement>(null);
  const sim = useRef<Sim>({ st: Array.from({ length: Math.max(6, m.stages.length) }, pond), raf: 0, last: 0, phase: "wait", fillT0: 0, plan: null });
  const latest = useRef({ s, levels, has, spout: m.leftOver > 0 });
  latest.current = { s, levels, has, spout: m.leftOver > 0 };

  const draw = useCallback((now: number) => {
    const root = svg.current;
    if (!root) return;
    const sm = sim.current;
    const { s: shape, spout } = latest.current;
    const ft = sm.phase === "fill" ? (now - sm.fillT0) / BEAT_MS : sm.phase === "rest" ? Infinity : -1;
    const lean = Math.max(0.5, shape.k);
    sm.st.forEach((o, i) => {
      const q = (sel: string) => root.querySelector<SVGElement>(`[data-${sel}="${i}"]`);
      const L2 = liquidAt(shape, i, o.p, o.tl * lean);
      const pool = q("pool");
      set(pool, "opacity", unit(o.p / 0.06));
      if (!L2) {
        for (const e of [q("liquid"), q("shade"), q("clip")]) set(e, "d", "");
        const ct = q("clip-top");
        set(ct, "rx", 0);
        set(ct, "ry", 0);
        return;
      }
      for (const e of [q("liquid"), q("shade"), q("clip")]) set(e, "d", L2.body);
      const { cx, cy, rx, ry, deg } = L2.surface;
      const turn = Math.abs(deg) < 0.005 ? null : `rotate(${deg.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})`;
      const place = (el: Element | null | undefined, a: { cx: number; cy: number; rx: number; ry: number }) => {
        set(el, "cx", a.cx);
        set(el, "cy", a.cy);
        set(el, "rx", a.rx);
        set(el, "ry", a.ry);
        if (turn) el?.setAttribute("transform", turn);
        else el?.removeAttribute("transform");
      };
      place(q("surface"), { cx, cy, rx, ry });
      place(q("clip-top"), { cx, cy, rx, ry });
      place(q("light"), { cx: cx - o.tl * lean * 3 - rx * 0.25, cy: cy - ry * 0.3, rx: rx * 0.38, ry: ry * 0.22 });
    });
    const plan = sm.plan;
    const filled = ft < 0 ? 0 : plan && ft !== Infinity ? through(plan.spout, ft) : 1;
    set(root.querySelector("[data-spout]"), "d", spout ? spoutLiquid(shape, easeOut(filled)) : "");
  }, []);

  const tick = useCallback(
    (now: number) => {
      const sm = sim.current;
      const dt = Math.min(0.033, Math.max(0.001, (now - sm.last) / 1000));
      sm.last = now;
      let busy = false;
      sm.st.forEach((o, i) => {
        const tr = o.travel;
        if (tr) {
          const k = (now - tr.t0) / tr.len;
          if (k > 0) o.p = tr.from + (tr.to - tr.from) * easeOut(k);
          if (k >= 1) {
            o.p = tr.to;
            o.travel = null;
          } else busy = true;
        }
        stepRock(o, dt);
        if (!rockStill(o)) busy = true;
        else {
          o.tl = 0;
          o.vt = 0;
        }
        void i;
      });
      if (sm.phase === "fill") {
        if ((now - sm.fillT0) / BEAT_MS < sm.plan!.end) busy = true;
        else sm.phase = "rest";
      }
      draw(now);
      sm.raf = busy ? requestAnimationFrame(tick) : 0;
    },
    [draw],
  );
  const kick = useCallback(() => {
    const sm = sim.current;
    if (sm.raf) return;
    sm.last = performance.now();
    sm.raf = requestAnimationFrame(tick);
  }, [tick]);
  /** The finished frame, at once: reduced motion, and a window that was never seen. */
  const settle = useCallback(() => {
    const sm = sim.current;
    cancelAnimationFrame(sm.raf);
    sm.raf = 0;
    sm.phase = "rest";
    sm.st.forEach((o, i) => Object.assign(o, pond(), { p: latest.current.levels[i]! }));
    draw(performance.now());
  }, [draw]);
  /** The opening: each glass with a plan in turn, the top one first, then the spout. Once. */
  const fill = useCallback(() => {
    const sm = sim.current;
    const now = performance.now();
    const plan = fillPlan(latest.current.has);
    sm.phase = "fill";
    sm.fillT0 = now;
    sm.plan = plan;
    sm.st.forEach((o, i) => {
      Object.assign(o, pond());
      const span = plan.stages[i];
      if (span) o.travel = { from: 0, to: latest.current.levels[i]!, t0: now + span.start * BEAT_MS, len: span.len * BEAT_MS };
    });
    kick();
  }, [kick]);

  // After every render the drawing is what the clock says: React owns the shapes, the clock owns what is in them.
  useLayoutEffect(() => {
    draw(performance.now());
  });
  const ready = w > 0;
  useLayoutEffect(() => {
    const el = wrapRef.current;
    const sm = sim.current;
    if (!el || !ready) return;
    let seen: IntersectionObserver | null = null;
    if (stillWanted()) settle();
    else if (sm.phase !== "wait") kick();
    else {
      const begin = () => {
        seen?.disconnect();
        if (sim.current.phase === "wait") fill();
      };
      const r = el.getBoundingClientRect();
      if (r.height > 0 && Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0) >= r.height * 0.15) begin();
      else {
        seen = new IntersectionObserver((es) => {
          if (es.some((x) => x.isIntersecting)) begin();
        }, { threshold: 0.15 });
        seen.observe(el);
      }
    }
    return () => {
      seen?.disconnect();
      cancelAnimationFrame(sm.raf);
      sm.raf = 0;
    };
  }, [ready, fill, kick, settle, wrapRef]);
  // New figures after the opening never replay it: a level that changed glides to its new place; a glass still waiting is left to the fill.
  const key = levels.join("|");
  const before = useRef(key);
  useEffect(() => {
    if (before.current === key) return;
    before.current = key;
    const sm = sim.current;
    if (sm.phase === "wait") return;
    if (stillWanted()) {
      settle();
      return;
    }
    const now = performance.now();
    sm.st.forEach((o, i) => {
      const to = latest.current.levels[i]!;
      const bound = o.travel ? o.travel.to : o.p;
      if (to !== bound) o.travel = { from: o.p, to, t0: now, len: GLIDE_LEN * BEAT_MS };
    });
    kick();
  }, [key, kick, settle]);

  /** The pointer over a stage: its liquid rocks gently once, away from the side the pointer came in from. */
  const rock = (i: number, fromLeft: boolean) => {
    const o = sim.current.st[i];
    if (!o || stillWanted() || !has[i] || o.p < 0.2) return;
    o.vt += fromLeft ? PUSH : -PUSH;
    kick();
  };

  const glass = FUNNEL.glass;
  const shade = FUNNEL.shade;
  const planFigures = [
    { label: "take-home this month", value: usd(m.takeHome) },
    { label: "to cards and loans", value: usd(m.toCardsAndLoans) },
    { label: m.spoutWords, value: usd(Math.abs(m.leftOver)) },
  ];

  return (
    <div data-testid="picture-funnel" ref={box} className="relative">
      <Heading headline={m.headline} description={m.description} />
      <div ref={wrapRef} className="w-full">
        <div className="relative select-none" style={{ height: H }} onPointerLeave={() => setAt(null)} data-funnel-box>
          {w > 0 ? (
            <>
              {m.stages.map((st, i) => {
                const over = st.over > 0;
                const title = st.name;
                const body = `${st.noPlan ? "no plan" : `${usd(st.plan)} planned`} · paid ${usd(st.paid)}${m.ended ? "" : " so far"}${over ? ` · over by ${usd(st.over)}` : ` · ${st.afterWords}`}`;
                const mk = marks(title, body);
                return (
                  <div
                    key={st.key}
                    {...mk}
                    role={details ? undefined : "group"}
                    {...pop(details, () => funnelSource(picture, st))}
                    aria-label={`${st.name}: ${st.noPlan ? "no plan" : `${usd(st.plan)} planned`}, ${st.share}, paid ${usd(st.paid)}${m.ended ? "" : " so far"}, ${over ? `over by ${usd(st.over)}` : st.afterWords}`}
                    className={`absolute inset-x-0 z-10 flex rounded-control ${details ? "cursor-pointer" : ""} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40`}
                    style={{ top: bandTop(s, i) - 2, height: s.band + 6, }}
                    data-stage={st.key}
                    onPointerEnter={(e) => {
                      details?.warm(funnelSource(picture, st));
                      setAt(i);
                      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      rock(i, e.clientX - r.left < r.width / 2);
                    }}
                    onFocus={(e) => {
                      mk.onFocus(e);
                      setAt(i);
                      rock(i, true);
                    }}
                    onBlur={() => {
                      mk.onBlur();
                      setAt(null);
                    }}
                  >
                    <div className="flex min-w-0 flex-none flex-col justify-center pr-3 text-right" style={{ width: L }}>
                      <span className="text-[13px] font-medium leading-tight text-foreground sm:text-body" data-row-name>{st.name}</span>
                      <span className="fig mt-0.5 text-micro leading-tight text-secondary-ink" data-row-share>{narrow ? st.share.replace(" of take-home", "") : st.share}</span>
                    </div>
                    <div className="min-w-0 flex-1" />
                    <div className="flex min-w-0 flex-none flex-col justify-center pl-3" style={{ width: R }}>
                      <span className="fig text-[13px] font-medium leading-tight sm:text-body" style={{ color: over ? CHART.badInk : "var(--color-foreground)" }} data-row-figure>{st.rightFigure.replace("left after", "left\u00a0after").replace("short after", "short\u00a0after").replace("Over by", "Over\u00a0by")}</span>
                      <span className="fig mt-0.5 text-micro leading-tight text-secondary-ink">{narrow ? st.rightSub.replace(" so far", "") : st.rightSub}</span>
                    </div>
                  </div>
                );
              })}
              <div className="pointer-events-none absolute inset-y-0" style={{ left: L, width: sw }}>
                <svg ref={svg} width={sw} height={H} viewBox={`0 0 ${sw} ${H}`} overflow="visible" role="img" aria-label={`Glass funnel: ${m.headline}`} className="block overflow-visible">
                  <defs>
                    <linearGradient id={`${uid}sh`} x1="0" x2="1">
                      <stop offset="0" stopColor={shade.lit} stopOpacity={shade.litOpacity} />
                      <stop offset="0.35" stopColor={shade.lit} stopOpacity="0" />
                      <stop offset="1" stopColor={shade.deep} stopOpacity={shade.deepOpacity} />
                    </linearGradient>
                    {m.stages.map((_, i) => {
                      const r = rimOf(s, i);
                      return (
                        <clipPath key={`g${i}`} id={`${uid}g${i}`}>
                          <path d={bandBody(s, i)} />
                          <ellipse cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} />
                        </clipPath>
                      );
                    })}
                    {m.stages.map((_, i) => (
                      <clipPath key={`c${i}`} id={`${uid}c${i}`}>
                        <path data-clip={i} />
                        <ellipse data-clip-top={i} />
                      </clipPath>
                    ))}
                    <clipPath id={`${uid}sp`}>
                      <path d={spoutPath(s)} />
                    </clipPath>
                  </defs>
                  {/* Dotted lines from each name to its glass, and on to its figure. */}
                  {m.stages.map((st, i) => {
                    const y = bandTop(s, i) + s.band * 0.5 + 6;
                    const wall = halfAt(s, bandTop(s, i) + s.band * 0.5);
                    return (
                      <g key={st.key} stroke={CHART.grid} strokeWidth={1} strokeDasharray="2 4">
                        <path d={`M-${L - 8} ${y} H${s.cx - wall - 14}`} />
                        <path d={`M${s.cx + wall + 14} ${y} H${sw + R - 8}`} />
                      </g>
                    );
                  })}
                  {m.stages.map((st, i) => {
                    const r = rimOf(s, i);
                    const on = has[i]!;
                    const dash = on ? undefined : "5 4";
                    const tone = FUNNEL.liquid[i]!;
                    const over = st.over > 0;
                    return (
                      <g key={st.key} data-glass={i} data-empty={on ? undefined : ""}>
                        <path d={bandBody(s, i)} fill={glass.tint} fillOpacity={TINT} stroke={glass.rim} strokeWidth={1.2} strokeDasharray={dash} />
                        {!on && <ellipse cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} fill={CHART_INK.plate} />}
                        <ellipse cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} fill={on && i > 0 ? "none" : glass.tint} fillOpacity={TINT} stroke={glass.rim} strokeWidth={1.2} strokeDasharray={dash} />
                        <text x={s.cx} y={wordsAt[i]!.y} fill={glass.muted} fontSize={wordsAt[i]!.size} fontWeight={500} textAnchor="middle" dominantBaseline="central" className="fig">
                          {dollarsText[i]}
                        </text>
                        <g data-pool={i} clipPath={`url(#${uid}g${i})`} opacity="0">
                          <path data-liquid={i} fill={tone.body} />
                          <path data-shade={i} fill={`url(#${uid}sh)`} />
                          <ellipse data-surface={i} fill={tone.surface} stroke={tone.edge} strokeWidth={1} />
                          <ellipse data-light={i} fill={tone.glint} opacity="0.14" />
                        </g>
                        {on && <path d={rimFront(s, i)} fill="none" stroke={tone.glint} strokeOpacity={0.3} strokeWidth={1.2} />}
                        {over && <ellipse data-over-rim={i} cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} fill="none" stroke={CHART.orange} strokeWidth={2} />}
                        <ellipse
                          cx={r.cx}
                          cy={r.cy}
                          rx={r.rx}
                          ry={r.ry}
                          fill="none"
                          stroke={glass.words}
                          strokeWidth={1.5}
                          style={{ opacity: on && at === i ? 0.9 : 0, transition: stillWanted() ? "none" : "opacity 320ms ease" }}
                        />
                        <path d={bandBody(s, i)} fill="none" stroke={glass.words} strokeWidth={1.5} style={{ opacity: on && at === i ? 0.9 : 0, transition: stillWanted() ? "none" : "opacity 320ms ease" }} />
                      </g>
                    );
                  })}
                  {/* The spout: the same glass, and the one orange liquid. */}
                  <path d={spoutPath(s)} fill={glass.tint} fillOpacity={TINT} stroke={glass.rim} strokeWidth={1} />
                  <g clipPath={`url(#${uid}sp)`}>
                    <path data-spout="" fill={glass.spout} />
                  </g>
                  <text
                    x={narrow ? s.cx : s.cx + sp.top + 12}
                    y={narrow ? spoutEnd(s) + 16 : spMid + 1}
                    textAnchor={narrow ? "middle" : "start"}
                    dominantBaseline="central"
                    fontSize={15}
                    fontWeight={500}
                    fill={glass.words}
                    className="fig"
                    data-spout-words
                  >
                    {usd(Math.abs(m.leftOver))}
                    <tspan fontSize={12.5} fontWeight={400} fill={glass.muted}>{` ${m.spoutWords}`}</tspan>
                  </text>
                  {/* The dollars over the liquid, in its own ink, only where the liquid is. */}
                  {m.stages.map((st, i) => st.level > 0 ? (
                    <g key={st.key} clipPath={`url(#${uid}c${i})`}>
                      <text x={s.cx} y={wordsAt[i]!.y} fill={FUNNEL.liquid[i]!.ink} fontSize={wordsAt[i]!.size} fontWeight={500} textAnchor="middle" dominantBaseline="central" className="fig">
                        {dollarsText[i]}
                      </text>
                    </g>
                  ) : null)}
                </svg>
              </div>
            </>
          ) : null}
        </div>
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-secondary-ink">
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="10" aria-hidden><ellipse cx="9" cy="5" rx="8" ry="3.5" fill="none" stroke={CHART.orange} strokeWidth="2" /></svg>
          Orange rim: over its plan
        </span>
        <span>{m.ended ? "The liquid is what was paid" : "The liquid is what has been paid so far"}</span>
      </p>
      <dl className="mt-4 grid grid-cols-3 divide-x divide-brand-line border-t border-brand-line pt-3 text-center">
        {planFigures.map((f) => (
          <div key={f.label} className="min-w-0 px-1">
            <dd className="fig text-medium font-medium leading-tight text-foreground max-sm:text-title">{f.value}</dd>
            <dt className="text-micro text-secondary-ink">{f.label}</dt>
          </div>
        ))}
      </dl>
      {node}
      <AsTable
        testId="picture-funnel-table"
        caption={`This month in ${m.stages.length} layers`}
        head={["Layer", "Planned", m.ended ? "Paid" : "Paid so far", "Left after", "Over or under"]}
        rows={[
          ...m.stages.map((st) => [
            st.name,
            usdCents(st.plan),
            usdCents(st.paid),
            st.leftAfter < 0 ? `Short after ${usdCents(Math.abs(st.leftAfter))}` : usdCents(st.leftAfter),
            st.over > 0 ? `Over by ${usdCents(st.over)}` : st.plan > 0 ? (st.paid > st.plan ? `Ahead by ${usdCents(st.paid - st.plan)}` : st.paid === st.plan ? "On plan" : `Under by ${usdCents(st.plan - st.paid)}`) : "—",
          ]),
          [m.leftOver < 0 ? "Short" : "Left over", "", "", usdCents(Math.abs(m.leftOver)), ""],
        ]}
      />
    </div>
  );
}
