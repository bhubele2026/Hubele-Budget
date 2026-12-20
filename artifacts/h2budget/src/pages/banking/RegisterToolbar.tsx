import type { ReactNode } from "react";
import { needsYouWords } from "@/lib/needsYouWords";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { Chip, ChoiceChips, input } from "@/ui";
import { cn } from "@/lib/utils";
import type { RangeMode } from "@/lib/timeRange";

/**
 * (Stage 3) THE REGISTER'S ONE TOOLBAR, for a bank and for a card alike: Week / Month / Year, `‹ Dec 13 – 19 ›`, Search,
 * and on the right the Needs-you chip (the one count, from the caller), the rows count and the caller's own actions.
 */
export function RegisterToolbar({
  mode,
  onMode,
  label,
  onPrev,
  onNext,
  nextDisabled,
  search,
  onSearch,
  needsYou,
  rows,
  children,
}: {
  mode: RangeMode;
  onMode: (m: RangeMode) => void;
  label: string;
  onPrev: () => void;
  onNext: () => void;
  nextDisabled: boolean;
  search: string;
  onSearch: (v: string) => void;
  needsYou: number | null | undefined;
  rows: string;
  children?: ReactNode;
}) {
  const arrow = "press grid size-7 place-items-center rounded-full text-secondary-ink hover:bg-brand-tint hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 disabled:pointer-events-none disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3" data-testid="register-toolbar">
      <ChoiceChips
        ariaLabel="Time range"
        value={mode}
        onChange={onMode}
        options={[
          { value: "wk", label: "Week" },
          { value: "mo", label: "Month" },
          { value: "yr", label: "Year" },
        ]}
      />
      <span className="inline-flex items-center gap-0.5 rounded-full bg-chip-bg px-1 py-0.5" data-testid="register-range">
        <button type="button" className={arrow} onClick={onPrev} aria-label="Earlier" data-testid="register-prev">
          <ChevronLeft aria-hidden className="size-4" />
        </button>
        <span className="fig inline-block min-w-[8.5rem] px-1 text-center text-label font-medium text-foreground" data-testid="register-range-label">{label}</span>
        <button type="button" className={arrow} onClick={onNext} disabled={nextDisabled} aria-label="Later" data-testid="register-next">
          <ChevronRight aria-hidden className="size-4" />
        </button>
      </span>
      <input
        type="search"
        value={search}
        onChange={(e) => onSearch(e.target.value)}
        placeholder="Search"
        aria-label="Search"
        className={cn(input, "h-9 w-full max-w-[17rem] py-1")}
        data-testid="register-search"
      />
      <div className="ml-auto flex flex-wrap items-center gap-3">
        {needsYou != null && needsYou > 0 ? (
          <Link href="/banking#needs-you" className="press" data-testid="register-needs-you">
            <Chip tone="bad">{needsYouWords(needsYou)}</Chip>
          </Link>
        ) : null}
        <span className="fig inline-block min-w-[7rem] text-right text-micro text-secondary-ink" data-testid="register-rows">{rows}</span>
        {children}
      </div>
    </div>
  );
}
