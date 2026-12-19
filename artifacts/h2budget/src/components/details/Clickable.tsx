import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * ⭐ A FIGURE YOU CAN CLICK INTO. A real `<button>` (keyboard and screen reader for free) whose `label` says what opens
 * ("Show the 37 charges this week"). It looks like the figure it wraps: a quiet wash on hover and a ring on focus (tokens
 * only), a pointer, a hit area of at least 32 px. `onOpen` gets the button so the pop-up can return focus to it, and the
 * click stops there: a figure inside a card that navigates never also navigates (the card's own check ignores buttons, and
 * this stops the click for any other ancestor).
 */
export function Clickable({
  label,
  onOpen,
  onWarm,
  children,
  className,
  ...rest
}: {
  /** What opens, for assistive tech and the tooltip: "Show the 37 charges this week". */
  label: string;
  onOpen: (trigger: HTMLButtonElement) => void;
  /** Hover or focus: warm the pop-up's chunk and its rows. */
  onWarm?: () => void;
  children: ReactNode;
  className?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children" | "aria-label">) {
  return (
    <button
      type="button"
      {...rest}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        onOpen(e.currentTarget);
      }}
      onPointerEnter={onWarm}
      onFocus={onWarm}
      className={cn(
        "press inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-control text-left hover:bg-chrome-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40",
        className,
      )}
    >
      {children}
      {/* The accessible name is the figure as it reads, then what opens (WCAG 2.5.3: the name contains the visible text). */}
      <span className="sr-only">, {label}</span>
    </button>
  );
}
