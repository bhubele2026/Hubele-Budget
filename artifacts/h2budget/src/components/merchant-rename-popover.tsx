import { useCardNames } from "@/hooks/use-card-names";
import { useState, type ReactNode } from "react";
import { Pencil, Loader2 } from "lucide-react";
import {
  usePutMerchantAlias,
  useDeleteMerchantAlias,
  getListTransactionsQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";

// (#888 — Merchant rename & learn, Phase 2) Shared rename affordance used
// identically on the Chase (transactions.tsx) and Amex (amex.tsx) pages.
//
// A small pencil button next to the merchant title opens a popover where the
// user can rename the merchant. The rename is keyed on the row's stable
// `merchantSignature`, so it applies to every current AND future transaction
// that shares the signature. "Reset to bank default" clears the alias. Both
// mutations invalidate the transactions list so every same-signature row
// re-renders without a manual reload.
export interface MerchantRenamePopoverTx {
  id: string;
  description: string;
  displayName?: string | null;
  merchantSignature?: string | null;
}

export function MerchantRenamePopover({
  tx,
  onSplit,
  triggerLabel,
  triggerNode,
}: {
  tx: MerchantRenamePopoverTx;
  /** (F4) When given, the popover also offers "Split by category…" for the row. */
  onSplit?: () => void;
  /** (P1) A text trigger ("Rename merchant…") in place of the pencil: a row's details, where words fit. */
  triggerLabel?: string;
  /** (Stage 3) The caller's own trigger (the merchant's name in the Register). */
  triggerNode?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const cardNames = useCardNames();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const currentName = (tx.displayName || tx.description || "").trim();
  const [value, setValue] = useState(currentName);

  const putAlias = usePutMerchantAlias();
  const deleteAlias = useDeleteMerchantAlias();

  const busy = putAlias.isPending || deleteAlias.isPending;
  const trimmed = value.trim();
  const canSave = trimmed.length > 0 && trimmed !== currentName && !busy;

  const invalidateList = () =>
    queryClient.invalidateQueries({ queryKey: getListTransactionsQueryKey() });

  // Reset the input to the row's current resolved name whenever the popover
  // opens, so reopening after an external change shows fresh state.
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setValue((tx.displayName || tx.description || "").trim());
    }
    setOpen(next);
  };

  const handleSave = () => {
    const alias = value.trim();
    if (!alias) return;
    putAlias.mutate(
      { data: { description: tx.description, alias } },
      {
        onSuccess: (res) => {
          invalidateList();
          setOpen(false);
          const n = res?.affectedCount ?? 1;
          toast({
            title: `Renamed to "${res?.alias ?? alias}"`,
            description: `Applies to ${n} ${n === 1 ? "transaction" : "transactions"} now, plus any future ones with the same merchant.`,
          });
        },
        onError: (err) => {
          toast({
            title: "Couldn't rename merchant",
            description: err instanceof Error ? err.message : "Please try again.",
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleReset = () => {
    const signature = tx.merchantSignature ?? "";
    if (!signature) {
      toast({
        title: "Nothing to reset",
        description: "This row has no saved custom name.",
      });
      return;
    }
    deleteAlias.mutate(
      { params: { signature } },
      {
        onSuccess: () => {
          invalidateList();
          setOpen(false);
          toast({ title: "Reset to default" });
        },
        onError: (err) => {
          toast({
            title: "Couldn't reset merchant",
            description: err instanceof Error ? err.message : "Please try again.",
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        {triggerNode ? (
          triggerNode
        ) : triggerLabel ? (
          <button
            type="button"
            className="press inline-flex min-h-8 items-center rounded-control px-2 text-label font-medium text-brand-navy ring-1 ring-brand-line hover:bg-platinum-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
            data-testid={`rename-merchant-${tx.id}`}
          >
            {triggerLabel}
          </button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-muted-foreground shrink-0"
            aria-label="Rename merchant"
            data-testid={`rename-merchant-${tx.id}`}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80"
        data-testid={`rename-popover-${tx.id}`}
      >
        <div className="space-y-3">
          <div>
            <h4 className="font-medium text-sm">Rename merchant</h4>
            <p
              className="text-[11px] text-muted-foreground truncate mt-0.5"
              title={cardNames.inLabel(tx.description)}
            >
              {cardNames.inLabel(tx.description)}
            </p>
          </div>

          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Friendly merchant name"
            disabled={busy}
            data-testid={`rename-input-${tx.id}`}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSave) {
                e.preventDefault();
                handleSave();
              }
            }}
          />

          <div className="flex items-center justify-end gap-2">
            <Button
              size="sm"
              onClick={handleSave}
              disabled={!canSave}
              data-testid={`rename-save-${tx.id}`}
            >
              {putAlias.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
              )}
              Save
            </Button>
          </div>

          <button
            type="button"
            className="text-[11px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline disabled:opacity-50"
            onClick={handleReset}
            disabled={busy || !tx.merchantSignature}
            data-testid={`rename-reset-${tx.id}`}
          >
            Reset to bank default
          </button>
          {onSplit && (
            <div className="border-t border-border pt-2">
              <button
                type="button"
                className="text-[11px] font-medium text-brand-navy underline-offset-2 hover:underline"
                onClick={() => {
                  setOpen(false);
                  onSplit();
                }}
                title="Divide this charge between budget categories (not the allowance-bucket split)"
                data-testid={`split-category-${tx.id}`}
              >
                Split by category…
              </button>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
