import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAvalancheExtraQueryKey,
  getGetAvalancheSettingsQueryKey,
  getGetBillsSummaryQueryKey,
  getGetForecastSettingsQueryKey,
  getGetMeQueryKey,
  useGetAvalancheExtra,
  useGetAvalancheSettings,
  useGetForecastSettings,
  useGetMe,
  useUpdateAvalancheSettings,
  useUpdateForecastSettings,
} from "@workspace/api-client-react";
import {
  getGetCategorizationSettingsQueryKey,
  useGetCategorizationSettings,
  useRunCategorization,
  useUpdateCategorizationSettings,
  type CategorizationSettings,
} from "@workspace/api-client-react/features";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { invalidateForecastFamily } from "@/lib/invalidateForecast";
import { OWN_INVALIDATION } from "@/lib/mutationInvalidation";
import { ownerOnlyOr } from "@/lib/apiMessage";
import { BACKLOG } from "@/lib/automationWords";
import { Card, Chip, btnSecondarySm, cents, categorySelect } from "@/ui";

/**
 * SETTINGS · MONEY (Stage 8): the cushion, the extra to debt, auto-categorize and its backlog.
 *
 * Nothing here has a new write. The cushion is `PUT /forecast/settings { cashBuffer }`, the extra is
 * `PUT /avalanche/settings { manualExtra }` with the invalidations the Debt page's slider runs, auto-categorize
 * is `PUT /categorization/settings { autoCategorize }` (the server still enforces its spend cap) and Categorize all is
 * the backlog run `{ scope: "all" }` the old Automation tab sent. The owner's switches stay the owner's: a member sees
 * them off, the server refuses their write.
 */

const SLOW = { staleTime: 30 * 60_000, gcTime: 60 * 60_000 } as const;
const CACHE = { staleTime: 60_000, gcTime: 30 * 60_000 } as const;
const MANUAL_EXTRA_CAP = 5000; // the Debt page's slider ceiling
const CUSHIONS = [0, 250, 500, 750, 1000, 1500, 2000, 3000];

const row = "flex items-center justify-between gap-3 border-b border-brand-line py-3 last:border-b-0";

/** The choices plus the saved value when it is not one of them. */
function withCurrent(options: number[], current: number): number[] {
  return options.includes(current) ? options : [...options, current].sort((a, b) => a - b);
}

export function MoneyCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const me = useGetMe({ query: { queryKey: getGetMeQueryKey(), ...SLOW } });
  const isOwner = me.data ? me.data.isOwner === true : null;

  // Cushion
  const fc = useGetForecastSettings({ query: { queryKey: getGetForecastSettingsQueryKey(), ...CACHE } });
  const updateForecast = useUpdateForecastSettings();
  const cushion = Number(fc.data?.cashBuffer ?? NaN);
  const putCushion = (next: number) =>
    updateForecast.mutate(
      { data: { cashBuffer: next.toFixed(2) } },
      {
        onSuccess: () => {
          void qc.invalidateQueries({ queryKey: getGetForecastSettingsQueryKey() });
          invalidateForecastFamily(qc);
        },
        onError: (e) => toast({ title: ownerOnlyOr(e, "Couldn't save the cushion."), variant: "destructive" }),
      },
    );

  // Extra to debt
  const av = useGetAvalancheSettings({ query: { queryKey: getGetAvalancheSettingsQueryKey(), ...CACHE } });
  const resolved = useGetAvalancheExtra({ query: { queryKey: getGetAvalancheExtraQueryKey(), ...CACHE } });
  const updateAvalanche = useUpdateAvalancheSettings({
    mutation: {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getGetAvalancheSettingsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetAvalancheExtraQueryKey() });
        qc.invalidateQueries({ queryKey: getGetBillsSummaryQueryKey() });
        invalidateForecastFamily(qc);
        qc.invalidateQueries({
          predicate: (q) => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/budget/months/"),
        });
      },
    },
  });
  const manual = av.data?.extraSource === "manual";
  const manualExtra = Math.max(0, Math.min(MANUAL_EXTRA_CAP, Number(av.data?.manualExtra ?? 0) || 0));
  const putExtra = (next: number) =>
    updateAvalanche.mutate(
      { data: { manualExtra: next.toFixed(2) } },
      { onError: (e) => toast({ title: ownerOnlyOr(e, "Couldn't save the extra."), variant: "destructive" }) },
    );

  // Auto-categorize and the backlog
  const cat = useGetCategorizationSettings({ query: { queryKey: getGetCategorizationSettingsQueryKey(), ...CACHE } });
  const s = cat.data;
  const save = useUpdateCategorizationSettings({ mutation: { meta: OWN_INVALIDATION } });
  const run = useRunCategorization();
  const [ranNote, setRanNote] = useState<string | null>(null);
  const canSwitch = isOwner === true && !!s && !save.isPending;
  const putAuto = (next: boolean) =>
    save.mutate(
      { data: { autoCategorize: next } },
      {
        onSuccess: (view: CategorizationSettings) => {
          qc.setQueryData(getGetCategorizationSettingsQueryKey(), view);
          void qc.invalidateQueries({ queryKey: getGetCategorizationSettingsQueryKey() });
        },
        onError: (e) => toast({ title: ownerOnlyOr(e, "Couldn't save that. It's as it was."), variant: "destructive" }),
      },
    );
  const categorizeAll = () =>
    run.mutate(
      { data: { scope: "all" } },
      {
        onSuccess: (out) => {
          setRanNote(`Filed ${out.filed}`);
          void qc.invalidateQueries({ queryKey: getGetCategorizationSettingsQueryKey() });
          void qc.invalidateQueries({
            predicate: (q) => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/transactions"),
          });
        },
        onError: (e) => toast({ title: ownerOnlyOr(e, BACKLOG.failed), variant: "destructive" }),
      },
    );
  const unfiled = s?.backlog.unfiled ?? 0;

  return (
    <Card title="Money" data-testid="settings-money">
      <div className={row}>
        <label htmlFor="set-cushion" className="text-body text-foreground">
          Cushion in checking
        </label>
        <select
          id="set-cushion"
          className={categorySelect}
          value={Number.isFinite(cushion) ? String(cushion) : ""}
          disabled={!Number.isFinite(cushion) || updateForecast.isPending}
          onChange={(e) => putCushion(Number(e.target.value))}
          data-testid="select-cushion"
        >
          {Number.isFinite(cushion)
            ? withCurrent(CUSHIONS, cushion).map((n) => (
                <option key={n} value={n}>
                  {cents(n)}
                </option>
              ))
            : null}
        </select>
      </div>

      <div className={row}>
        <label htmlFor="set-extra" className="text-body text-foreground">
          Extra to debt
        </label>
        {manual ? (
          <select
            id="set-extra"
            className={categorySelect}
            value={String(manualExtra)}
            disabled={updateAvalanche.isPending}
            onChange={(e) => putExtra(Number(e.target.value))}
            data-testid="select-extra-to-debt"
          >
            {withCurrent(
              Array.from({ length: MANUAL_EXTRA_CAP / 250 + 1 }, (_, i) => i * 250),
              manualExtra,
            ).map((n) => (
              <option key={n} value={n}>
                {cents(n)} a month
              </option>
            ))}
          </select>
        ) : (
          <Link href="/debt" className="text-body font-medium text-foreground" data-testid="link-extra-to-debt">
            {resolved.data ? `${cents(resolved.data.amount)} a month` : "—"}
          </Link>
        )}
      </div>

      <div className={row}>
        <label htmlFor="set-auto" className="text-body text-foreground">
          Auto-categorize
        </label>
        <span className="flex items-center gap-2">
          {s ? (
            <Switch
              id="set-auto"
              checked={s.autoCategorize === true}
              onCheckedChange={(v) => putAuto(v === true)}
              disabled={!canSwitch}
              aria-label="Auto-categorize"
              data-testid="auto-file"
            />
          ) : (
            // While the setting loads there is no state to show: the same "—" as the Backlog chip, never a switch that reads "off".
            <Chip data-testid="auto-file-loading">—</Chip>
          )}
        </span>
      </div>

      <div className={row}>
        <span className="text-body text-foreground">Backlog</span>
        <span className="flex items-center gap-2">
          {ranNote ? <span className="text-micro text-secondary-ink" data-testid="backlog-result">{ranNote}</span> : null}
          <Chip tone={unfiled > 0 ? "bad" : "plain"} data-testid="backlog-line">
            {s ? unfiled : "—"}
          </Chip>
          <button
            type="button"
            className={btnSecondarySm}
            onClick={categorizeAll}
            disabled={isOwner !== true || run.isPending || !s}
            data-testid="backlog-run"
          >
            {run.isPending ? "Filing…" : "Categorize all"}
          </button>
        </span>
      </div>
    </Card>
  );
}
