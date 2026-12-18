// ⭐ STAGE 6 — THE PLAN SETTINGS under the chips of "Pay this Friday": how the
// avalanche goes out (weekly or monthly, and the pay day), the extra per month
// (its source and amount) and where the figures come from (the plan, or what was
// paid). The controls and their writes are the page's own, moved here as they
// were: same settings endpoint, same options, same $5,000 slider cap. Weekly /
// monthly and the pay day are the owner's (a member sees them read-only; the
// server refuses a member's change too).

import type { AvalancheSettings, AvalancheSettingsInput, Category } from "@workspace/api-client-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Skeleton } from "@/components/ui/skeleton";
import { useOwner } from "@/hooks/useOwner";
import { ChoiceChips, Label, cents, td, tdNum, whole } from "@/ui";
import { cn } from "@/lib/utils";
import { dayName } from "@/lib/avalancheWeekPay";
import { MANUAL_EXTRA_CAP } from "./usePayoffPlan";

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

type ResolvedExtra = {
  amount?: string | number;
  availableMoney?: string | number;
  mode?: string;
  monthStart?: string;
  breakdown?: { planned?: unknown; actual?: unknown; categoryName?: unknown; income?: unknown; expenses?: unknown } | null;
} | undefined;

const field = "min-w-0";

export function PlanSettings({
  settings,
  resolvedExtra,
  categories,
  extra,
  liveManualExtra,
  onDraft,
  onUpdate,
  saving,
}: {
  settings: AvalancheSettings | undefined;
  resolvedExtra: ResolvedExtra;
  categories: Category[] | undefined;
  /** The extra the plan is using now (resolved). */
  extra: number;
  /** The slider's live value (drag draft, else the saved amount). */
  liveManualExtra: number;
  onDraft: (n: number | null) => void;
  onUpdate: (data: AvalancheSettingsInput) => void;
  saving: boolean;
}) {
  const owner = useOwner();
  const cadence = settings?.extraCadence === "weekly" ? "weekly" : "monthly";
  const weekday = settings?.extraWeekday ?? 5;
  const source = settings?.extraSource ?? "manual";
  const budgetMode = (settings?.budgetMode ?? "budgeted") as "budgeted" | "actual";
  const availableMoney = Number(resolvedExtra?.availableMoney ?? 0);
  const roomLeft = availableMoney - liveManualExtra;
  const overBudget = roomLeft < 0;

  return (
    <div className="mt-4 grid gap-5 border-t border-brand-line pt-4 md:grid-cols-2" data-testid="plan-settings">
      <div className="space-y-4">
        <div className={field}>
          <Label>Paid</Label>
          {owner === true ? (
            <ChoiceChips
              className="mt-1.5"
              ariaLabel="Paid weekly or monthly"
              value={cadence}
              onChange={(v) => v !== cadence && onUpdate({ extraCadence: v })}
              options={[
                { value: "weekly", label: "Weekly" },
                { value: "monthly", label: "Monthly" },
              ]}
            />
          ) : owner === false ? (
            <div className="mt-1.5 text-body text-foreground" data-testid="avalanche-cadence-member">
              {cadence === "weekly" ? "Weekly" : "Monthly"}
            </div>
          ) : (
            <Skeleton className="mt-1.5 h-7 w-40" />
          )}
        </div>

        {cadence === "weekly" ? (
          <div className={field}>
            <Label>Pay day</Label>
            {owner === true ? (
              <Select
                value={String(weekday)}
                onValueChange={(v) => Number(v) !== weekday && onUpdate({ extraWeekday: Number(v) })}
                disabled={saving}
              >
                <SelectTrigger aria-label="Payment day" className="mt-1.5">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DAYS.map((i) => (
                    <SelectItem key={i} value={String(i)}>
                      {dayName(i)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="mt-1.5 text-body text-foreground">{dayName(weekday)}</div>
            )}
          </div>
        ) : null}

        <div className={field}>
          <Label>Figures from</Label>
          <ChoiceChips
            className="mt-1.5"
            ariaLabel="Figures from the plan or from what was paid"
            value={budgetMode}
            onChange={(v) => v !== budgetMode && onUpdate({ budgetMode: v })}
            options={[
              { value: "budgeted", label: "Plan" },
              { value: "actual", label: "Paid" },
            ]}
          />
        </div>
      </div>

      <div className="space-y-4">
        <div className={field}>
          <Label>{cadence === "weekly" ? "Target a month" : "Extra a month"}</Label>
          <Select
            value={source}
            onValueChange={(v) => onUpdate({ extraSource: v as "budget_net" | "budget_line" | "manual" })}
          >
            <SelectTrigger aria-label="Extra payment source" className="mt-1.5">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="manual">Set amount</SelectItem>
              <SelectItem value="budget_net">Budget net</SelectItem>
              <SelectItem value="budget_line">Budget line</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {source === "budget_line" ? (
          <>
            <Select
              value={settings?.extraBudgetCategoryId ?? ""}
              onValueChange={(v) => onUpdate({ extraBudgetCategoryId: v || null })}
            >
              <SelectTrigger aria-label="Budget category">
                <SelectValue placeholder="Pick a category" />
              </SelectTrigger>
              <SelectContent>
                {(categories ?? []).map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <table className="w-full">
              <tbody>
                <tr>
                  <td className={cn(td, "text-secondary-ink")}>Planned</td>
                  <td className={tdNum}>
                    {resolvedExtra?.breakdown?.planned != null ? cents(Number(resolvedExtra.breakdown.planned)) : "—"}
                  </td>
                </tr>
                <tr>
                  <td className={cn(td, "text-secondary-ink")}>Paid</td>
                  <td className={tdNum}>
                    {resolvedExtra?.breakdown?.actual != null ? cents(Number(resolvedExtra.breakdown.actual)) : "—"}
                  </td>
                </tr>
              </tbody>
            </table>
          </>
        ) : null}

        {source === "budget_net" ? (
          <table className="w-full">
            <tbody>
              <tr>
                <td className={cn(td, "text-secondary-ink")}>Income</td>
                <td className={tdNum}>{cents(Number(resolvedExtra?.breakdown?.income ?? 0))}</td>
              </tr>
              <tr>
                <td className={cn(td, "text-secondary-ink")}>− Expenses</td>
                <td className={tdNum}>{cents(Number(resolvedExtra?.breakdown?.expenses ?? 0))}</td>
              </tr>
              <tr>
                <td className={cn(td, "font-medium")}>Net</td>
                <td className={cn(tdNum, "font-semibold")}>{cents(extra)}</td>
              </tr>
            </tbody>
          </table>
        ) : null}

        {source === "manual" ? (
          <div>
            <div className="mb-2 flex items-baseline justify-between">
              <span className="fig text-label font-semibold text-foreground" data-testid="text-avalanche-budget-live">
                {whole(Math.min(liveManualExtra, MANUAL_EXTRA_CAP))}
                <span className="font-normal text-secondary-ink">
                  {" / "}
                  {whole(MANUAL_EXTRA_CAP)}
                </span>
              </span>
              <button
                type="button"
                className="press text-micro font-semibold text-secondary-ink hover:text-foreground"
                onClick={() => onUpdate({ manualExtra: "0" })}
              >
                Reset
              </button>
            </div>
            <Slider
              aria-label="Extra payment"
              value={[Math.min(liveManualExtra, MANUAL_EXTRA_CAP)]}
              min={0}
              max={MANUAL_EXTRA_CAP}
              step={25}
              onValueChange={(v) => onDraft(v[0] ?? 0)}
              onValueCommit={(v) => {
                const next = v[0] ?? 0;
                onDraft(next);
                onUpdate({ manualExtra: next.toFixed(2) });
              }}
            />
            <div
              className={cn("mt-2 text-micro", overBudget ? "font-medium text-bad-ink" : "text-secondary-ink")}
              data-testid="text-room-left"
            >
              {overBudget ? (
                <>
                  Over by <span className="fig">{cents(Math.abs(roomLeft))}</span>
                </>
              ) : (
                <>
                  Room left <span className="fig">{cents(roomLeft)}</span>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
