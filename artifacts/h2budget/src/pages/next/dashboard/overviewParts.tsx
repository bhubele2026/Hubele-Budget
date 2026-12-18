import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { useLocation } from "wouter";
import { cn } from "@/lib/utils";
import { GhostDiv } from "@/components/ui/skeleton";

/**
 * ⭐ STAGE 2: a whole card that opens its page on click (and on Enter / Space for a keyboard).
 * The card is a region with the page's name as its label; nothing inside it is a button of its own, except an
 * explicit `a` or `button` (a click on one of those does its own thing and does not also navigate).
 */
export function GoCard({
  href,
  label,
  children,
  className,
  "data-testid": testId,
}: {
  href: string;
  label: string;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  const [, navigate] = useLocation();
  const go = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("a,button,select,input")) return;
    navigate(href);
  };
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      navigate(href);
    }
  };
  return (
    <div
      role="link"
      tabIndex={0}
      aria-label={label}
      onClick={go}
      onKeyDown={key}
      data-testid={testId}
      data-href={href}
      className={cn("go-card cursor-pointer rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40", className)}
    >
      {children}
    </div>
  );
}

/** A card-sized placeholder that holds a lazy card's place, so nothing moves when it arrives; it fades out over the card. */
export function CardSkeleton({ className, "data-testid": testId }: { className?: string; "data-testid"?: string }) {
  return <GhostDiv className={cn("skeleton w-full rounded-card", className)} data-testid={testId} aria-busy="true" />;
}
