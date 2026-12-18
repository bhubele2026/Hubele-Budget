import type { ReactNode, Ref, RefObject } from "react";

/**
 * (Stage 3) THE REGISTER'S FRAME: one white card, the toolbar pinned at its top, the rows under it. The rows sit in a
 * `@container` (as a day group's did), so they take their column grid on the card's own width (`ledger-grid.ts`).
 * `clip`, not `hidden`: a pinned toolbar and the bulk bar stick to `<main>`, which `overflow: hidden` would forbid.
 * Takes the props of `LedgerPanel` it replaces (title, accent and legend have no place on it).
 */
export function RegisterFrame({
  pane,
  paneRef,
  children,
  "data-testid": testId = "ledger-panel",
}: {
  title?: string;
  sub?: string;
  accent?: unknown;
  actions?: ReactNode;
  pane: ReactNode;
  paneRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  legend?: boolean;
  titleRef?: Ref<HTMLHeadingElement>;
  "data-testid"?: string;
}) {
  return (
    <section data-testid={testId} className="span-12 surface relative rounded-card ring-1 ring-brand-line [overflow:clip]">
      <div ref={paneRef} data-testid="ledger-pane" className="sticky top-0 z-30 rounded-t-card bg-card px-5 py-4 md:px-6">
        {pane}
      </div>
      <div data-testid="ledger-body" className="@container pb-2">
        {children}
      </div>
    </section>
  );
}

/** A day group that is not one: the Register lists its rows flat, each with its own date. */
export function RegisterGroup({ columnHeader, children }: { columnHeader?: ReactNode; children: ReactNode; [k: string]: unknown }) {
  return (
    <>
      {columnHeader}
      {children}
    </>
  );
}
