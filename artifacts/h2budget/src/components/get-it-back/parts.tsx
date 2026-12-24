import { createContext, useContext, type ReactNode } from "react";
import { Clickable } from "@/components/details/Clickable";
import type { RowsSource } from "@/components/details/types";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { CardId } from "./model";

export interface Opener {
  open: (source: RowsSource, trigger?: HTMLElement | null) => void;
  warm: (source: RowsSource) => void;
  removeMark?: (id: string) => Promise<unknown>;
}
export const OpenerCtx = createContext<Opener>({ open: () => {}, warm: () => {} });

/** A figure that opens its rows. `source` is built when asked, so the page holds no list it does not show. */
export function Fig({ label, source, children, className, ...rest }: { label: string; source: () => RowsSource; children: ReactNode; className?: string; "data-testid"?: string; title?: string }) {
  const opener = useContext(OpenerCtx);
  return (
    <Clickable {...rest} label={label} onOpen={(el) => opener.open(source(), el)} onWarm={() => opener.warm(source())} className={className}>
      {children}
    </Clickable>
  );
}

/** The card's name beside its accent dot. A long name is cut and kept whole in the title. */
export function CardChip({ card, className }: { card: CardId; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-chip-bg px-2.5 py-0.5 text-micro font-medium text-foreground", className)} title={card.label}>
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: card.color }} />
      <span className="min-w-0 truncate" title={card.label}>
        {card.label}
      </span>
    </span>
  );
}

/** Skeleton lines at the height the rows will take, so the frame holds still when they land. */
export function Bones({ rows, height, className }: { rows: number; height: number; className?: string }) {
  return (
    <div className={className} aria-busy="true" data-testid="gib-loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center" style={{ height }}>
          <Skeleton className="h-3 w-full rounded-full" />
        </div>
      ))}
    </div>
  );
}
