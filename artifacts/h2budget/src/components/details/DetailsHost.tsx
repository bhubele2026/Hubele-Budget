import type { ReactNode } from "react";

/**
 * ⭐ (click-in 2b) WHERE A POP-UP IS MOUNTED WHEN ITS FIGURE SITS INSIDE A CARD THAT NAVIGATES. The pop-up is drawn in a
 * portal, but a React event still bubbles through the tree it was rendered in: a click on the pop-up's blank part would
 * reach the card's own "go to that page". This stops the click and the key at the host, so the pop-up never also
 * navigates. It draws no box of its own (`display: contents`).
 */
export function DetailsHost({ node }: { node: ReactNode }) {
  return (
    <div style={{ display: "contents" }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {node}
    </div>
  );
}
