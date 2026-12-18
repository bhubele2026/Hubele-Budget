import { useEffect, useState, type CSSProperties } from "react";
import { reducedMotion } from "@/lib/motion";

/**
 * ⭐ A BAR GROWS FROM ZERO TO ITS SHARE, ONCE (owner, 2026-12-18: "slow down the animations"; one calm move per arrival).
 * It mounts empty, and on the next frame takes its width; `.bar-sweep` (index.css) carries the width on the slow
 * `--ease-move` curve, and `--bar-i` steps a list's bars a small way apart (on the --stagger dial). It never replays:
 * a refetch with the same share changes nothing, a new share simply slides there (no per-row delay once it has grown).
 * Reduced motion, and a test environment with no media queries, draw the bar at its share at once.
 */
export function useGrow(pct: number, index = 0): { style: CSSProperties; onTransitionEnd: () => void } {
  const calm = reducedMotion();
  const [armed, setArmed] = useState(calm);
  const [settled, setSettled] = useState(calm);
  useEffect(() => {
    if (armed) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setArmed(true)); });
    return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
  }, [armed]);
  const style: CSSProperties = { width: `${armed ? pct : 0}%` };
  if (!settled) (style as Record<string, string | number>)["--bar-i"] = Math.min(index, 8);
  return { style, onTransitionEnd: () => setSettled(true) };
}
