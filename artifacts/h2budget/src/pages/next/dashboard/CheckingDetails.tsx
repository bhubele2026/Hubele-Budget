import { useEffect } from "react";
import type { Spine } from "@workspace/api-client-react";
import { useDetails } from "@/components/details/useDetails";
import { piecesSource } from "@/components/details/piecesSource";
import { checkingPieces } from "@/lib/clickIn/checking";

/**
 * ⭐ (click-in 2b) The Checking figure's pop-up, in its own chunk so the landing path carries only the button that asks for it.
 * Mounted when the figure is clicked; it opens at once with the parts that add up to the figure (`checkingPieces`).
 */
export default function CheckingDetails({ spine, trigger }: { spine: Pick<Spine, "bank" | "savings">; trigger: HTMLElement | null }) {
  const details = useDetails();
  useEffect(() => {
    const parts = checkingPieces(spine);
    details.open(
      piecesSource({
        id: "overview-checking",
        title: "Checking",
        noun: { one: "part", many: "parts" },
        empty: "No bank balance yet.",
        pieces: parts.pieces,
        labelHead: "Part",
        subHead: "Day",
      }),
      trigger,
    );
    // Opened once per click (the parent re-keys it for the next one).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <>{details.node}</>;
}
