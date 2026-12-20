import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { reducedMotion, sinceNav } from "@/lib/motion";
import { ARRIVE, cssMs } from "@/lib/motion-extra";

/**
 * ⭐ (Every click glides) A row's details open and shut on the collapse glide — the height eases and the content fades
 * on `--dur-in` — instead of mounting and vanishing on the frame. Nothing moves on first paint; what it held stays on
 * screen until the close has played, then unmounts. Reduced motion: an instant swap, as before.
 */
export function Collapse({ open, children, className, onClosed }: { open: boolean; children: ReactNode; className?: string; onClosed?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  const kept = useRef<ReactNode>(null);
  if (open) kept.current = children;
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (open && !mounted) {
      setMounted(true);
      return;
    }
    const el = ref.current;
    if (!el || reducedMotion() || typeof el.animate !== "function") {
      if (!open) {
        setMounted(false);
        onClosed?.();
      }
      return;
    }
    const h = el.scrollHeight;
    el.style.overflow = "hidden";
    // `auto` as the far end (where the browser can interpolate it) follows content that lands while the box is opening
    // (charges that load into an opened row), so nothing snaps when the glide ends.
    const live = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("interpolate-size", "allow-keywords");
    if (live) el.style.setProperty("interpolate-size", "allow-keywords");
    const frames = [
      { height: "0px", opacity: 0 },
      { height: live ? "auto" : `${h}px`, opacity: 1 },
    ];
    const a = el.animate(open ? frames : frames.reverse(), { duration: cssMs("--dur-in", 320), easing: ARRIVE });
    a.onfinish = () => {
      el.style.overflow = "";
      el.style.removeProperty("interpolate-size");
      if (!open) {
        setMounted(false);
        onClosed?.();
      }
    };
    return () => a.cancel();
  }, [open, mounted]);
  if (!mounted && !open) return null;
  return (
    <div ref={ref} className={cn(className)}>
      {open ? children : kept.current}
    </div>
  );
}

/**
 * ⭐ A RESULT THAT ARRIVES NEVER SNAPS THE PAGE (owner, 2026-12-19: "smooth no matter what I click"). Wraps a region whose
 * height changes by itself (charges that load into an opened row, a list that grows): when its content settles at a new
 * height, the box eases from the old height to the new on `--dur-in`, so everything below it glides instead of jumping.
 * The content is laid out at its final size from the first frame; only the box reveals it. First paint never animates.
 */
export function GlideHeight({ children, className, hold = false }: { children: ReactNode; className?: string; hold?: boolean }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const glide = useRef<(from: number, to: number) => void>(() => {});
  const last = useRef(0);
  useLayoutEffect(() => {
    const box = outer.current;
    const body = inner.current;
    if (!box || !body) return;
    last.current = body.offsetHeight;
    let anim: Animation | null = null;
    glide.current = (from, to) => {
      if (reducedMotion() || typeof box.animate !== "function" || Math.abs(to - from) < 2) return;
      anim?.cancel();
      box.style.overflow = "clip";
      const a = box.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: cssMs("--dur-in", 320), easing: ARRIVE });
      anim = a;
      const end = () => {
        if (anim === a) {
          anim = null;
          box.style.overflow = "";
        }
      };
      a.onfinish = end;
      a.oncancel = end;
    };
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const h = body.offsetHeight;
      const from = anim ? box.getBoundingClientRect().height : Math.max(last.current, box.style.minHeight ? box.offsetHeight : 0);
      last.current = h;
      glide.current(from, Math.max(h, box.style.minHeight ? Number.parseFloat(box.style.minHeight) : 0));
    });
    ro.observe(body);
    return () => {
      ro.disconnect();
      anim?.cancel();
    };
  }, []);
  // After every commit of its parent, before anything is painted or read: the new height is already known, so the glide
  // starts in the same frame (the observer above catches changes that come from inside the children).
  useLayoutEffect(() => {
    const box = outer.current;
    const body = inner.current;
    if (!box || !body || box.style.minHeight) return;
    const h = body.offsetHeight;
    if (h === last.current) return;
    const from = box.getAnimations().length ? box.getBoundingClientRect().height : last.current;
    last.current = h;
    glide.current(from, h);
  });
  // While an answer is on its way the box keeps the height it had, so nothing below it jumps; when it lands the box eases to the new height.
  useLayoutEffect(() => {
    const box = outer.current;
    const body = inner.current;
    if (!box || !body) return;
    if (hold) {
      box.style.minHeight = `${box.offsetHeight}px`;
      return;
    }
    if (box.style.minHeight) {
      const from = box.offsetHeight;
      box.style.minHeight = "";
      glide.current(from, body.offsetHeight);
    }
  }, [hold]);
  return (
    <div ref={outer} className={className}>
      <div ref={inner}>{children}</div>
    </div>
  );
}

/**
 * A table row of detail that glides open and shut under its row (a `<tr>` cannot animate its own height, so the
 * glide lives in a block inside its cell). The row stays in the table until the close has played.
 */
export function CollapseRow({ open, colSpan, lead = 1, children, cellClassName }: { open: boolean; colSpan: number; lead?: number; children: ReactNode; cellClassName?: string }) {
  const [alive, setAlive] = useState(open);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    if (open) setAlive(true);
    setShown(open);
  }, [open]);
  if (!alive && !open) return null;
  return (
    <tr>
      {Array.from({ length: lead }, (_, i) => (
        <td key={i} />
      ))}
      <td colSpan={colSpan} className={cellClassName}>
        <Collapse open={shown} onClosed={() => setAlive(false)}>
          {children}
        </Collapse>
      </td>
    </tr>
  );
}

/**
 * ⭐ A BOX THAT ARRIVES AFTER ITS PAGE IS UP (a banner when the bank answers) opens its height and fades in on `--dur-in`
 * instead of appearing at full strength and pushing the page down in one frame. One that is there as the page opens
 * (cached data, a click into the page) simply shows: the page's own fade covers it. Reduced motion: it just shows.
 */
export function ArriveGlide({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion() || typeof el.animate !== "function") return;
    if (sinceNav() < 160) {
      // arrives with its page: no height to open, but it still fades in (a box never appears at full strength)
      const f = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: cssMs("--dur-fade", 400), easing: ARRIVE });
      return () => f.cancel();
    }
    const h = el.getBoundingClientRect().height;
    if (h < 2) return;
    el.style.overflow = "clip";
    const a = el.animate([{ height: "0px", opacity: 0 }, { height: `${h}px`, opacity: 1 }], { duration: cssMs("--dur-in", 320), easing: ARRIVE });
    const end = () => { el.style.overflow = ""; };
    a.onfinish = end;
    a.oncancel = end;
    return () => a.cancel();
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
