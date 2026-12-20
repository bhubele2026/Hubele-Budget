import { useToast } from "@/hooks/use-toast";
import { useChooseMainBank, useMainBank } from "@/lib/newBankApi";
import { mainBankChoices, needsPick } from "@/lib/mainBankView";
import { cn } from "@/lib/utils";

/**
 * ⭐ MAIN BANK: one radio-style choice over the linked bank accounts (never a card). Exactly one is on. Choosing calls the
 * server (`useChooseMainBank`); the answer, Banking, the Forecast, Overview, Pay this Friday and the Watch then refresh
 * through the app's central write rule. Native radios, so the arrow keys and screen readers work as they should.
 * The frame (its height) is kept while the answer loads, and the rows fade in on it.
 */
export function MainBankChoice({
  className,
  pickChip = true,
}: {
  className?: string;
  pickChip?: boolean;
}) {
  const q = useMainBank();
  const { choose, isPending } = useChooseMainBank();
  const { toast } = useToast();
  const mb = q.data;
  const choices = mainBankChoices(mb);
  const pick = needsPick(mb);
  // Nothing to choose with one bank account (today's household): the control is not there at all, so nothing moves.
  if (mb === undefined || (choices.length < 2 && !pick)) return null;
  const on = choices.find((c) => c.on)?.id ?? "";
  return (
    <div
      className={cn("min-h-[4.5rem]", className)}
      data-testid="main-bank"
      data-state={mb?.state ?? "loading"}
    >
      <div className="mb-2 flex items-center gap-2">
        <h3
          className="text-label font-medium text-foreground"
          id="main-bank-label"
        >
          Main bank
        </h3>
        {pick && pickChip ? (
          <span className="chip bad" data-testid="main-bank-pick">
            Pick your main bank
          </span>
        ) : null}
      </div>
      <div
        role="radiogroup"
        aria-labelledby="main-bank-label"
        className="body-in flex flex-wrap gap-2"
        data-testid="main-bank-list"
      >
        {choices.map((c) => (
          <label
            key={c.id}
            className={cn(
              "press flex min-w-0 max-w-full cursor-pointer items-center gap-2.5 rounded-control px-3 py-2 text-label",
              c.on
                ? "bg-choice-on-bg text-choice-on-ink"
                : "bg-chip-bg text-foreground hover:bg-chrome-press",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-navy/40",
              isPending && "opacity-70",
            )}
            data-testid={`main-bank-option-${c.id}`}
          >
            <input
              type="radio"
              name="main-bank"
              className="peer sr-only"
              checked={c.id === on}
              disabled={isPending}
              onChange={() =>
                choose(c.id, {
                  onError: () =>
                    toast({
                      title: "Couldn't set the main bank",
                      variant: "destructive",
                    }),
                })
              }
              aria-label={`Main bank: ${c.label}`}
            />
            <span
              aria-hidden
              className="grid size-4 shrink-0 place-items-center rounded-full border border-current"
            >
              <span
                className={cn(
                  "size-2 rounded-full bg-current",
                  c.id === on ? "opacity-100" : "opacity-0",
                )}
              />
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {c.label}
              {c.institution ? (
                <span className="ml-2 text-micro opacity-75">
                  {c.institution}
                </span>
              ) : null}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
