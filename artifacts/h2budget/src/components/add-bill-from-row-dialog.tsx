import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetBillsSummaryQueryKey,
  getGetDashboardQueryKey,
  getGetForecastCashSignalQueryKey,
  getGetForecastQueryKey,
  getListRecurringItemsQueryKey,
  useCreateRecurringItem,
  type RecurringItemInput,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

/**
 * "Add as recurring bill": turns a bank row into a recurring bill or income (`POST /recurring-items`), seeded from the
 * row's description, amount and day. It was the old Review inbox's button (`pages/forecast.tsx`, "Add as recurring
 * bill"); the form and its rules are moved here unchanged so Reconcile's Needs you can offer it on a bank row
 * (`seedFromBankRow(row)`, then `<AddBillFromRowDialog seed={...} onClose={...} />`).
 */
export type AddBillSeed = {
  txnId: string;
  name: string;
  amount: string;
  kind: "bill" | "income";
  frequency: "monthly" | "biweekly" | "weekly" | "semimonthly" | "onetime";
  dayOfMonth: string;
  anchorDate: string;
};

/** The dialog's starting values for a bank row: its description, the amount unsigned, its day. `amount` is signed (income > 0). */
export function seedFromBankRow(row: { id: string; description?: string | null; amount: number; date: string }): AddBillSeed {
  const dom = row.date ? Number(row.date.slice(8, 10)) : NaN;
  return {
    txnId: row.id,
    name: (row.description ?? "").trim() || "Untitled",
    amount: Math.abs(row.amount).toFixed(2),
    kind: row.amount > 0 ? "income" : "bill",
    frequency: "monthly",
    dayOfMonth: Number.isFinite(dom) && dom >= 1 && dom <= 31 ? String(dom) : "1",
    anchorDate: row.date || "",
  };
}

export function AddBillFromRowDialog({ seed: initial, onClose }: { seed: AddBillSeed | null; onClose: () => void }) {
  const [seed, setSeedState] = useState<AddBillSeed | null>(initial);
  useEffect(() => setSeedState(initial), [initial]);
  const setSeed = (next: AddBillSeed) => setSeedState(next);
  const qc = useQueryClient();
  const { toast } = useToast();
  const createRecurring = useCreateRecurringItem();

  const submitAddAsBill = () => {
    if (!seed) return;
    const name = seed.name.trim();
    if (!name) {
      toast({ title: "Name is required", variant: "destructive" });
      return;
    }
    const amt = parseFloat(seed.amount);
    if (!Number.isFinite(amt) || amt < 0) {
      toast({ title: "Amount must be a positive number", variant: "destructive" });
      return;
    }
    if (seed.frequency === "onetime" && !seed.anchorDate) {
      toast({
        title: "Pick a date for the one-time item",
        variant: "destructive",
      });
      return;
    }
    const payload: RecurringItemInput = {
      name,
      kind: seed.kind,
      amount: amt.toFixed(2),
      frequency: seed.frequency,
      active: "true",
      dayOfMonth: null,
      anchorDate: null,
    };
    if (
      seed.frequency === "monthly" ||
      seed.frequency === "semimonthly"
    ) {
      const day = parseInt(seed.dayOfMonth, 10);
      payload.dayOfMonth =
        Number.isFinite(day) && day >= 1 && day <= 31 ? day : 1;
      payload.anchorDate = seed.anchorDate || null;
    } else if (seed.frequency === "onetime") {
      payload.anchorDate = seed.anchorDate || null;
    } else {
      payload.anchorDate = seed.anchorDate || null;
    }
    createRecurring.mutate(
      { data: payload },
      {
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: getGetForecastQueryKey() });
          qc.invalidateQueries({ queryKey: getGetForecastCashSignalQueryKey() });
          qc.invalidateQueries({ queryKey: getListRecurringItemsQueryKey() });
          qc.invalidateQueries({ queryKey: getGetBillsSummaryQueryKey() });
          qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
          onClose();
          toast({
            title: `Added "${name}" as a recurring ${seed.kind}`,
            description:
              "It now shows up in Planned forecast items so you can match this transaction to it.",
          });
        },
        onError: (err) => {
          toast({
            title: "Couldn't add bill",
            description: (err as Error).message,
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
      <Dialog
        open={initial !== null}
        onOpenChange={(o) => {
          if (!o) onClose();
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          data-testid="dialog-add-as-bill"
        >
          <DialogHeader>
            <DialogTitle>Add as recurring bill</DialogTitle>
          </DialogHeader>
          {seed && (
            <div className="space-y-3">
              <div>
                <Label className="text-xs">Name</Label>
                <Input
                  value={seed.name}
                  onChange={(e) =>
                    setSeed({ ...seed, name: e.target.value })
                  }
                  data-testid="input-add-bill-name"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Amount</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={seed.amount}
                    onChange={(e) =>
                      setSeed({ ...seed, amount: e.target.value })
                    }
                    data-testid="input-add-bill-amount"
                  />
                </div>
                <div>
                  <Label className="text-xs">Type</Label>
                  <Select
                    value={seed.kind}
                    onValueChange={(v) =>
                      setSeed({
                        ...seed,
                        kind: v as "bill" | "income",
                      })
                    }
                  >
                    <SelectTrigger data-testid="select-add-bill-kind">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bill">Bill (expense)</SelectItem>
                      <SelectItem value="income">Income</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Frequency</Label>
                  <Select
                    value={seed.frequency}
                    onValueChange={(v) =>
                      setSeed({
                        ...seed,
                        frequency: v as AddBillSeed["frequency"],
                      })
                    }
                  >
                    <SelectTrigger data-testid="select-add-bill-frequency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="semimonthly">Semi-monthly</SelectItem>
                      <SelectItem value="biweekly">Biweekly</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                      <SelectItem value="onetime">One-time</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {(seed.frequency === "monthly" ||
                  seed.frequency === "semimonthly") && (
                  <div>
                    <Label className="text-xs">Day of month</Label>
                    <Input
                      type="number"
                      min="1"
                      max="31"
                      value={seed.dayOfMonth}
                      onChange={(e) =>
                        setSeed({
                          ...seed,
                          dayOfMonth: e.target.value,
                        })
                      }
                      data-testid="input-add-bill-day"
                    />
                  </div>
                )}
                {(seed.frequency === "biweekly" ||
                  seed.frequency === "weekly" ||
                  seed.frequency === "onetime") && (
                  <div>
                    <Label className="text-xs">
                      {seed.frequency === "onetime"
                        ? "Date"
                        : "Anchor date"}
                    </Label>
                    <Input
                      type="date"
                      value={seed.anchorDate}
                      onChange={(e) =>
                        setSeed({
                          ...seed,
                          anchorDate: e.target.value,
                        })
                      }
                      data-testid="input-add-bill-anchor"
                    />
                  </div>
                )}
              </div>
              <p className="text-micro text-neutral-500">
                Appears in Planned items, ready to match this transaction to.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onClose()}
              disabled={createRecurring.isPending}
            >
              Cancel
            </Button>
            <Button
              onClick={submitAddAsBill}
              disabled={createRecurring.isPending}
              data-testid="button-add-bill-save"
            >
              {createRecurring.isPending ? "Adding…" : "Add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  );
}
