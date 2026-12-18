import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency, formatDate } from "@/lib/utils";

/**
 * "Move occurrence to another day": the one dialog behind every Move (and "Set new date") button. It was inside
 * `pages/forecast.tsx`; Reconcile's Planned items list uses it too. The rules are unchanged: the new day is within
 * today .. today + 30 and not the day it is already on; the write is the caller's (`POST /forecast/resolutions`,
 * status `rescheduled`).
 *
 * `onSave` gets the picked day and rejects with an Error whose message the dialog shows under the field.
 */
export type MoveTarget = { label: string; date: string; amount: number };

const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The message that refuses a day, or null when it is allowed. */
export function moveDateProblem(picked: string, current: string, now: Date = new Date()): string | null {
  if (!picked) return "Pick a date.";
  const max = new Date(now);
  max.setDate(max.getDate() + 30);
  // (#888) Within today (inclusive) .. today + 30 (inclusive), and not the day it is already on.
  if (picked < isoOf(now) || picked > isoOf(max)) return "Pick a day within the next 30 days.";
  if (picked === current) return "That's already its current day.";
  return null;
}

export function MoveOccurrenceDialog({
  target,
  pending = false,
  initialDate,
  onClose,
  onSave,
}: {
  target: MoveTarget | null;
  pending?: boolean;
  /** The day the field opens on: the occurrence's own day ("Move"), or empty ("Set new date" from Missed). */
  initialDate?: string;
  onClose: () => void;
  onSave: (date: string) => Promise<void> | void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(target ? (initialDate ?? target.date) : "");
    setError(null);
  }, [target, initialDate]);

  const save = async () => {
    if (!target) return;
    const problem = moveDateProblem(draft, target.date);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      await onSave(draft);
    } catch (e) {
      setError((e as Error).message ?? "Failed to move occurrence");
    }
  };

  const now = new Date();
  const max = new Date(now);
  max.setDate(max.getDate() + 30);

  return (
    <Dialog open={target !== null} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move occurrence to another day</DialogTitle>
        </DialogHeader>
        {target && (
          <div className="space-y-4">
            <div className="text-body text-neutral-500">
              <div className="truncate font-medium text-neutral-700">{target.label || "—"}</div>
              <div>
                Planned for {formatDate(target.date)} ·{" "}
                <span className={`fig ${target.amount < 0 ? "text-foreground" : "text-brand-navy"}`}>{formatCurrency(target.amount)}</span>
              </div>
            </div>
            <div>
              <Label htmlFor="move-date">New date</Label>
              <Input
                id="move-date"
                type="date"
                value={draft}
                min={isoOf(now)}
                max={isoOf(max)}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setError(null);
                }}
                data-testid="input-move-date"
              />
              <p className="mt-1 text-micro text-neutral-500">Any day in the next 30. Overrides this occurrence only.</p>
              {error && (
                <p className="mt-1 text-micro text-bad" data-testid="move-error">
                  {error}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => void save()} disabled={pending} data-testid="button-save-move">
                Move occurrence
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
