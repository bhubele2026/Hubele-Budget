import { Card } from "@/ui";
import { MainBankChoice } from "@/components/main-bank-choice";

/**
 * ⭐ "PICK YOUR MAIN BANK": two bank accounts are linked and none is chosen, so Banking shows no balance at all (a frozen or
 * guessed one would read as current). The choice is the Settings → Banks one; choosing it moves the pointer and the page
 * comes back with that account's own figures.
 */
export function PickMainBank() {
  return (
    <Card title="Pick your main bank" data-testid="br-pick-main-bank">
      <p className="mb-4 text-label text-secondary-ink">No balance shows until you pick.</p>
      <MainBankChoice pickChip={false} />
    </Card>
  );
}
