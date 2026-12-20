// THE PICTURE'S CLOCK, shared by the three views. `x` runs from 0 (today) to `p.xMax` (debt-free).
//   - Play runs x at xMax / RUN_SECONDS per second, linear, from where it is (Replay starts from today).
//   - Dragging the timeline (or a key) pauses Play and shows that moment.
//   - The clock's x lives in a ref and is handed to whoever subscribed, so a frame never re-renders React.
//     React state changes only when the clock crosses a plan point (the figures) and on play / pause.
//   - The single requestAnimationFrame loop exists only while playing. At rest nothing is requested.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motionLite, reducedMotion } from "@/lib/motion";
import { pointAt, type PictureData } from "./pictureData";

/** A full run, start to debt-free, in seconds (owner, 2026-12-19: deliberate and smooth). The one place to tune it. */
export const RUN_SECONDS = 40;

/** True when the picture must step from plan point to plan point: no easing, no pulse, no ring. */
export const stepsOnly = (): boolean => reducedMotion() || motionLite();

export type Clock = {
  /** Plan point at or before the clock (the figures read this). */
  idx: number;
  playing: boolean;
  /** The clock stands on the last point (debt-free). */
  ended: boolean;
  /** The clock's exact x (a ref read: not a render input). */
  getX: () => number;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (x: number) => void;
  /** Move to the next (+1) or previous (-1) plan point and pause. */
  step: (dir: 1 | -1) => void;
  /** Called with x on every change. Returns the unsubscribe. */
  subscribe: (fn: (x: number, now?: number) => void) => () => void;
};

export function useClock(p: PictureData): Clock {
  const xRef = useRef(0);
  const playingRef = useRef(false);
  const raf = useRef(0);
  const lastT = useRef(0);
  const pRef = useRef(p);
  pRef.current = p;
  const subs = useRef(new Set<(x: number, now?: number) => void>());
  const [st, setSt] = useState({ idx: 0, playing: false });

  const commit = useCallback(() => {
    const idx = pointAt(pRef.current, xRef.current);
    const playing = playingRef.current;
    setSt((prev) => (prev.idx === idx && prev.playing === playing ? prev : { idx, playing }));
  }, []);
  const emit = useCallback((now?: number) => subs.current.forEach((f) => f(xRef.current, now)), []);
  const halt = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    playingRef.current = false;
  }, []);

  const tick = useCallback(
    (now: number) => {
      raf.current = 0;
      if (!playingRef.current) return;
      const dt = lastT.current ? Math.min(64, now - lastT.current) : 0;
      lastT.current = now;
      const { xMax } = pRef.current;
      xRef.current = Math.min(xMax, xRef.current + (dt / 1000) * (xMax / RUN_SECONDS));
      emit(now);
      if (xRef.current >= xMax) {
        halt();
      } else {
        raf.current = requestAnimationFrame(tick);
      }
      commit();
    },
    [commit, emit, halt],
  );

  const play = useCallback(() => {
    if (playingRef.current) return;
    if (xRef.current >= pRef.current.xMax) {
      xRef.current = 0;
      emit();
    }
    playingRef.current = true;
    lastT.current = 0;
    raf.current = requestAnimationFrame(tick);
    commit();
  }, [commit, emit, tick]);
  const pause = useCallback(() => {
    if (!playingRef.current) return;
    halt();
    commit();
  }, [commit, halt]);
  const seek = useCallback(
    (x: number) => {
      halt();
      xRef.current = Math.min(pRef.current.xMax, Math.max(0, x));
      emit();
      commit();
    },
    [commit, emit, halt],
  );
  const step = useCallback(
    (dir: 1 | -1) => {
      const q = pRef.current;
      const i = pointAt(q, xRef.current);
      // Going back from between two points lands on the point behind; going on lands on the next.
      const at = q.xs[i]!;
      const to = dir === 1 ? Math.min(q.xs.length - 1, i + 1) : xRef.current - at > 1e-9 ? i : Math.max(0, i - 1);
      seek(q.xs[to]!);
    },
    [seek],
  );
  const toggle = useCallback(() => (playingRef.current ? pause() : play()), [pause, play]);
  const subscribe = useCallback((fn: (x: number, now?: number) => void) => {
    subs.current.add(fn);
    return () => void subs.current.delete(fn);
  }, []);
  const getX = useCallback(() => xRef.current, []);

  // A new plan (not just a new object holding the same plan) starts again from today, still.
  const plan = `${p.unit}|${p.xMax}|${p.xs.length}|${p.total}`;
  useEffect(() => {
    halt();
    xRef.current = 0;
    emit();
    commit();
  }, [plan, halt, emit, commit]);
  useEffect(() => halt, [halt]);

  return useMemo(
    () => {
      // A plan that got shorter (extra payment raised) can leave the old point index past the end for one render: clamp it.
      const idx = Math.min(st.idx, p.xs.length - 1);
      return { idx, playing: st.playing, ended: idx >= p.xs.length - 1, getX, play, pause, toggle, seek, step, subscribe };
    },
    [st, p.xs.length, getX, play, pause, toggle, seek, step, subscribe],
  );
}
