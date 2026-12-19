// The funnel's one clock: each glass fills ONCE, top first, slowly, then everything is still. Under the pointer the liquid rocks gently
// once on a spring. Pure maths here; FunnelView.tsx draws it. Reduced motion never reaches this file's clock (it draws the finished frame).
import { SPEED } from "@/lib/chartTokens";

/** One of the reference's seconds, at the app's one speed knob. */
export const BEAT_MS = 1000 * SPEED;
export const FILL_START_GAP = 0.7; // beats between one glass starting and the next
export const FILL_LEN = 1.5; // beats one glass takes to fill
export const SPOUT_LEN = 0.9;
export const GLIDE_LEN = 0.6; // a changed level after the opening

export const unit = (v: number): number => Math.min(1, Math.max(0, v));
export const easeOut = (t: number): number => 1 - (1 - unit(t)) ** 3;

export interface FillPlan {
  stages: Array<{ start: number; len: number } | null>;
  spout: { start: number; len: number };
  end: number;
}
/** Which glass fills when (in beats): only a glass with a plan fills; the spout follows the last. */
export function fillPlan(has: boolean[]): FillPlan {
  let t = 0;
  const stages = has.map((h) => {
    if (!h) return null;
    const span = { start: t, len: FILL_LEN };
    t += FILL_START_GAP;
    return span;
  });
  const lastEnd = stages.reduce((m, s) => (s ? Math.max(m, s.start + s.len) : m), 0);
  return { stages, spout: { start: lastEnd, len: SPOUT_LEN }, end: lastEnd + SPOUT_LEN };
}
export const through = (span: { start: number; len: number }, t: number): number => unit((t - span.start) / span.len);

/** One gentle rock: a damped spring on the surface's tilt (px at the wall). */
export interface Rock {
  tl: number;
  vt: number;
}
export const PUSH = 38; // px/s given to the liquid when the pointer enters
const K = 70;
const C = 8;
export function stepRock(o: Rock, dt: number): void {
  o.vt += (-K * o.tl - C * o.vt) * dt;
  o.tl += o.vt * dt;
}
export const rockStill = (o: Rock): boolean => Math.abs(o.tl) < 0.03 && Math.abs(o.vt) < 0.3;
