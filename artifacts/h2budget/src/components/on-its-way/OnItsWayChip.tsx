import { useQueryClient } from "@tanstack/react-query";
import { useSetNotFromChecking } from "@workspace/api-client-react/features";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import type { DetailsRow } from "@/components/details/types";
import { Chip, OutsideHero, whole } from "@/ui";
import { onItsWaySource } from "./onItsWaySource";
import { useOnItsWay } from "./useOnItsWay";

/**
 * ⭐ (ON ITS WAY) THE CHIP UNDER THE BALANCE: "On its way −$650". Shown only while a card payment is held against checking
 * (nothing on its way, nothing drawn, no space kept). It is a figure like any other: the click opens its rows, and each
 * row has one action, "Not from checking" (a payment made from somewhere else), which drops that hold. The total and the
 * rows are the server's (`lib/onItsWay.ts`, the same function the forecast's start reads); nothing here adds money up.
 *
 * The pop-up's host stays mounted even when the last row leaves, so it closes by its own glide rather than vanishing with
 * the chip. Its clicks never reach a card that navigates (the wrapper stops them).
 */
export default function OnItsWayChip({ className, "data-testid": testId = "on-its-way-chip" }: { className?: string; "data-testid"?: string }) {
  const q = useOnItsWay();
  const qc = useQueryClient();
  const set = useSetNotFromChecking();
  const details = useDetails();
  const data = q.data;
  const count = data?.count ?? 0;
  const make = () =>
    onItsWaySource({
      expectedCount: count || undefined,
      notFromChecking: async (row: DetailsRow) => {
        await set.mutateAsync({ id: row.id, data: { notFromChecking: true } });
        // The forecast's start moved with the hold: its bundle asks again too (the central write rule marks the rest).
        void qc.invalidateQueries({ queryKey: ["/api/forecast"] });
      },
    });
  return (
    <>
      {data && count > 0 ? (
        <Clickable
          label="Show the payments on their way"
          onOpen={(t) => details.open(make(), t)}
          onWarm={() => details.warm(make())}
          className={className ?? "!min-h-0 !min-w-0 rounded-full hover:bg-transparent hover:ring-2 hover:ring-hero-ink/30 focus-visible:ring-hero-ink/70"}
          data-testid={testId}
        >
          <Chip>On its way {whole(data.total)}</Chip>
        </Clickable>
      ) : null}
      <span className="contents" onClick={(e) => e.stopPropagation()}><OutsideHero>{details.node}</OutsideHero></span>
    </>
  );
}
