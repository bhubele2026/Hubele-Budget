import { useRef, type ReactNode } from "react";

/**
 * A value that changes (a count, a badge, the category chosen on a row) fades in place instead of swapping: the new
 * value mounts under its own key and takes one soft fade on `--dur-in`. It does not count up to anything and never
 * moves. The value that is on screen when the component first mounts does not animate (nothing re-plays on a refetch or a
 * remount); only a change after that does.
 */
export function FadeSwap({ value, children, className }: { value: string | number; children?: ReactNode; className?: string }) {
  const first = useRef(value);
  return (
    <span key={String(value)} className={`${value === first.current ? "" : "fade-swap"} ${className ?? ""}`}>
      {children ?? value}
    </span>
  );
}
