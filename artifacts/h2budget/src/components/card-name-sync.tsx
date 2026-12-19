import { useEffect } from "react";
import { useCardNames } from "@/hooks/use-card-names";
import { setSavedCardNames } from "@/lib/savedCardNames";

/** Feeds the shell's card names to the category lists (`lib/savedCardNames.ts`). Draws nothing. */
export function CardNameSync() {
  const cards = useCardNames();
  useEffect(() => setSavedCardNames(cards.savedNames), [cards.savedNames]);
  return null;
}
