import { Fragment, useEffect, useMemo, useState } from "react";
import {
  useListPlaidItems,
  useDeletePlaidItem,
  useClearPlaidItemRefreshDisabled,
  useGetPlaidEnvironment,
  getListPlaidItemsQueryKey,
  useRefreshPlaidConsentExpirations,
  useUpdatePlaidImportCutoffDate,
  useDedupeTransactions,
  useGetDuplicateTransactionCount,
  getGetDuplicateTransactionCountQueryKey,
  getListTransactionsQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { usePlaidSync, formatPlaidErrorForDisplay } from "@/hooks/use-plaid-sync";
import { PlaidLinkButton } from "@/components/plaid-link-button";
import { PlaidAddAccountButton } from "@/components/plaid-add-account-button";
import { MainBankChoice } from "@/components/main-bank-choice";
import {
  formatPreparingElapsed,
  formatRelativeTimeFromNow,
  isPreparingStalled,
} from "@/lib/plaidPreparing";
import { formatConsentRefreshAge, isConsentRefreshStale } from "@/lib/plaidConsentFreshness";
import {
  PlaidReconnectButton,
  isPlaidReauthCode,
  isSyntheticPlaidItem,
  plaidReauthReason,
} from "@/components/plaid-reconnect-button";
import { PlaidSyncHistory } from "@/components/plaid-sync-history";
import { OwnerBankHealthSweepSection } from "@/components/owner-bank-health-sweep";
import { invalidateForecastFamily } from "@/lib/invalidateForecast";
import { cardOrderOf, identityOf, nameWithMask } from "@/lib/accountIdentity";
import { Card, Chip } from "@/ui";
import { btnLink, btnLinkDanger, btnSecondarySm, errorBanner, fieldLabel, input, table, td, th } from "@/ui";
import { stampDate } from "@/lib/dates";

/**
 * SETTINGS · BANKS (Stage 8). One card: a row per bank (name, accounts, when it synced, Sync) and under the rows the
 * two facts about the ledger (duplicates, sign-in check) with their buttons. A bank's row opens in place for what is
 * rarely pressed: import start date, history, reconnect, force refresh, unlink.
 *
 * Every handler below is the old Banks tab's, unchanged: Sync is Plaid's free cursor pull; Force refresh is the
 * paid pull and now asks first, in words about the cost; Unlink and Merge keep their confirms.
 */

const FORCE_REFRESH_COST =
  "Pulls fresh from your bank. This uses a paid Plaid refresh. Use it when a pending charge hasn't shown up yet.";

function clock(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : stampDate(d);
}

export function BanksCard() {
  const { data: plaidItems } = useListPlaidItems({
    query: {
      queryKey: getListPlaidItemsQueryKey(),
      // While any linked item is still in Plaid's historical-staging phase, refetch every 90s so the
      // "Still preparing" chip clears on its own; stop once none is.
      refetchInterval: (query) => {
        const items = query.state.data;
        if (items?.some((it) => it.stillPreparing)) return 90_000;
        return false;
      },
    },
  });
  const [nowTick, setNowTick] = useState(() => Date.now());
  const hasPreparingItem = (plaidItems ?? []).some((it) => it.stillPreparing);
  useEffect(() => {
    if (!hasPreparingItem) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [hasPreparingItem]);

  const deletePlaidItem = useDeletePlaidItem();
  const clearRefreshDisabled = useClearPlaidItemRefreshDisabled();
  const refreshConsentExpirations = useRefreshPlaidConsentExpirations();
  const dedupeTransactions = useDedupeTransactions();
  const { data: duplicateCountData } = useGetDuplicateTransactionCount();
  const duplicateCount = duplicateCountData?.duplicateCount ?? 0;
  const { runSync, isPending: isSyncPending } = usePlaidSync();
  const [syncingItemId, setSyncingItemId] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [disconnectGuardItem, setDisconnectGuardItem] = useState<{ id: string; institutionName: string | null } | null>(null);
  const { data: plaidEnv } = useGetPlaidEnvironment();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // (#707) Once a reconnect from inside the guard dialog clears the reauth code, close the dialog.
  useEffect(() => {
    if (!disconnectGuardItem) return;
    const stillNeedsReauth = (plaidItems ?? []).some(
      (it) => it.id === disconnectGuardItem.id && isPlaidReauthCode(it.lastSyncErrorCode),
    );
    const stillExists = (plaidItems ?? []).some((it) => it.id === disconnectGuardItem.id);
    if (stillExists && !stillNeedsReauth) setDisconnectGuardItem(null);
  }, [plaidItems, disconnectGuardItem]);

  const handleSync = (itemId?: string, opts?: { force?: boolean }) => {
    if (itemId) setSyncingItemId(itemId);
    void runSync({
      ...(itemId ? { itemId } : {}),
      ...(opts?.force ? { force: true } : {}),
    }).finally(() => {
      if (itemId) setSyncingItemId((curr) => (curr === itemId ? null : curr));
    });
  };

  // The paid pull. It asks first, and says what it costs.
  const handleForceRefresh = (itemId: string) => {
    if (!confirm(FORCE_REFRESH_COST)) return;
    handleSync(itemId, { force: true });
  };

  const handleRefreshConsentExpirations = () => {
    refreshConsentExpirations.mutate(undefined, {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getListPlaidItemsQueryKey() });
        const failedItems = (res.items ?? []).filter((it) => !!it.error);
        const parts = [
          `Checked ${res.scanned} ${res.scanned === 1 ? "bank" : "banks"}`,
          `${res.updated} cutoff${res.updated === 1 ? "" : "s"} updated`,
        ];
        let description = parts.join(" · ");
        if (failedItems.length > 0) {
          const names = failedItems.map((it) => it.institutionName ?? "Unnamed institution").join(", ");
          description += `. Failed: ${names}.`;
        }
        toast({
          title: failedItems.length > 0 ? "Disconnect dates refreshed (with errors)" : "Disconnect dates refreshed",
          description,
          variant: failedItems.length > 0 ? "destructive" : undefined,
        });
      },
      onError: (err) => {
        toast({
          title: "Refresh failed",
          description: err instanceof Error ? err.message : String(err),
          variant: "destructive",
        });
      },
    });
  };

  const handleDedupeTransactions = () => {
    if (
      !confirm(
        "Scan all linked accounts and merge duplicate transactions into one row? This can't be undone, but it's safe to run more than once.",
      )
    )
      return;
    dedupeTransactions.mutate(undefined, {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
        invalidateForecastFamily(queryClient);
        queryClient.invalidateQueries({ queryKey: getGetDuplicateTransactionCountQueryKey() });
        const removed = res.duplicatesRemoved;
        const accounts = res.accountsScanned;
        toast({
          title: removed === 0 ? "No duplicates found" : `Merged ${removed} duplicate${removed === 1 ? "" : "s"}`,
          description:
            removed === 0
              ? `Scanned ${accounts} account${accounts === 1 ? "" : "s"} — your ledger is already clean.`
              : `Scanned ${accounts} account${accounts === 1 ? "" : "s"} and repointed ${res.resolutionsRepointed} forecast match${res.resolutionsRepointed === 1 ? "" : "es"}.`,
        });
      },
      onError: (err) => {
        toast({
          title: "Cleanup failed",
          description: err instanceof Error ? err.message : String(err),
          variant: "destructive",
        });
      },
    });
  };

  const performUnlink = (id: string) => {
    deletePlaidItem.mutate(
      { id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListPlaidItemsQueryKey() });
          toast({ title: "Account unlinked" });
        },
      },
    );
  };

  const handleUnlink = (id: string, name: string | null | undefined, needsReconnect: boolean) => {
    // (#707) A bank in a reauth state gets the dialog that steers to Reconnect: removing it drops Plaid's cursor.
    if (needsReconnect) {
      setDisconnectGuardItem({ id, institutionName: name ?? null });
      return;
    }
    if (!confirm(`Unlink ${name || "this institution"}? Already-synced transactions stay; new ones will stop.`)) return;
    performUnlink(id);
  };

  const accountIdentities = useMemo(() => {
    const out = new Map<string, ReturnType<typeof identityOf>>();
    const rows = (plaidItems ?? []).flatMap((item) =>
      item.accounts.map((a) => ({
        id: a.id,
        name: a.name ?? a.officialName ?? null,
        mask: a.mask,
        type: a.type,
        subtype: a.subtype,
        institutionName: item.institutionName,
        institutionSlug: item.institutionSlug,
      })),
    );
    const cardOrder = cardOrderOf(rows);
    for (const r of rows) out.set(r.id, identityOf(r, { cardOrder }));
    return out;
  }, [plaidItems]);

  const items = plaidItems ?? [];
  // The newest "sign-ins checked" date across banks: the chip beside Check.
  const checkedAt = items
    .map((it) => it.consentExpirationLastRefreshedAt)
    .filter((v): v is string => !!v)
    .sort()
    .pop();

  return (
    <Card
      title="Banks"
      aside={
        <span className="flex items-center gap-2">
          {/* (Owner, 2026-12-18) Only a test environment is worth a chip; "production" is the normal state and says nothing. */}
          {plaidEnv?.env && plaidEnv.env !== "production" ? (
            <span data-testid="badge-plaid-env" title={`Plaid is running in ${plaidEnv.env} mode`}>
              <Chip tone="bad">{plaidEnv.env}</Chip>
            </span>
          ) : null}
          <PlaidLinkButton label="Link a bank" />
        </span>
      }
      data-testid="panel-banks"
      className="overflow-visible"
    >
      {plaidEnv && !plaidEnv.configured && (
        <p className={errorBanner} data-testid="text-plaid-not-configured">
          Bank linking is off.
        </p>
      )}
      {plaidEnv?.configError && <p className={errorBanner}>{plaidEnv.configError}</p>}

      {items.length > 0 ? <MainBankChoice className="mb-4 border-b border-brand-line pb-4" /> : null}

      {items.length === 0 ? (
        <p className="py-3 text-body text-secondary-ink">No banks linked yet.</p>
      ) : (
        <div className="-mx-2 overflow-x-auto px-2 max-sm:overflow-visible">
          <table className={`${table} max-sm:block`}>
            <thead className="max-sm:sr-only">
              <tr>
                <th className={th}>Bank</th>
                <th className={`${th} hidden sm:table-cell`}>Accounts</th>
                <th className={th}>Synced</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {items.map((item) => {
                const isSyncing = isSyncPending && syncingItemId === item.id;
                const isAnySyncing = isSyncPending;
                const needsReconnect =
                  isPlaidReauthCode(item.lastSyncErrorCode) && !isSyntheticPlaidItem({ itemId: item.itemId });
                const isOpen = open === item.id;
                const accounts = item.accounts
                  .map((a) => nameWithMask(a.name || a.officialName || "Account", a.mask))
                  .join(" · ");
                return (
                  <Fragment key={item.id}>
                    <tr data-testid={`plaid-item-${item.id}`} className="max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:border-b max-sm:border-brand-line max-sm:py-2 max-sm:[&>td]:!border-0">
                      <td className={`${td} whitespace-nowrap font-medium text-foreground max-sm:col-start-1 max-sm:row-start-1 max-sm:!pb-0`}>
                        <button
                          type="button"
                          className="press text-left font-medium"
                          aria-expanded={isOpen}
                          aria-label={`${item.institutionName || "Linked institution"} details`}
                          onClick={() => setOpen(isOpen ? null : item.id)}
                          data-testid={`button-bank-open-${item.id}`}
                        >
                          {item.institutionName || "Linked institution"}
                        </button>
                        <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                          {needsReconnect && (
                            <span
                              data-testid={`badge-needs-reconnect-${item.id}`}
                              title={`${plaidReauthReason(item.lastSyncErrorCode, {
                                consentExpirationAt: item.consentExpirationAt,
                                institutionName: item.institutionName,
                              })} Click Reconnect to fix it.`}
                            >
                              <Chip tone="bad">Reconnect</Chip>
                            </span>
                          )}
                          {item.stillPreparing && (
                            <span data-testid={`badge-still-preparing-${item.id}`}>
                              <Chip>
                                {(() => {
                                  const elapsed = formatPreparingElapsed(item.stillPreparingSince, nowTick);
                                  return elapsed ? `Preparing · ${elapsed}` : "Preparing";
                                })()}
                              </Chip>
                            </span>
                          )}
                        </span>
                      </td>
                      <td className={`${td} hidden text-secondary-ink sm:table-cell`}>{accounts || "—"}</td>
                      <td className={`${td} fig text-secondary-ink max-sm:col-start-1 max-sm:row-start-2 max-sm:!pt-0`} data-testid={`text-last-synced-${item.id}`}>
                        <span
                          title={
                            item.lastSyncedAt
                              ? `${stampDate(item.lastSyncedAt, { time: true })} · ${formatRelativeTimeFromNow(new Date(item.lastSyncedAt), nowTick)}`
                              : undefined
                          }
                        >
                          {item.lastSyncedAt ? clock(item.lastSyncedAt) : "Not yet synced"}
                        </span>
                      </td>
                      <td className={`${td} whitespace-nowrap text-right max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1 max-sm:flex max-sm:items-center max-sm:justify-end`}>
                        {needsReconnect && (
                          <span className="mr-2 inline-block align-middle">
                            <PlaidReconnectButton
                              itemId={item.id}
                              institutionName={item.institutionName ?? null}
                              size="sm"
                            />
                          </span>
                        )}
                        {isSyntheticPlaidItem({ itemId: item.itemId }) ? null : (
                          <span className="mr-3 inline-block align-middle">
                            <PlaidAddAccountButton
                              itemId={item.id}
                              institutionName={item.institutionName}
                              className="press min-h-9 text-label font-medium text-brand-navy underline-offset-2 hover:underline disabled:opacity-55"
                            />
                          </span>
                        )}
                        <button
                          type="button"
                          className="press min-h-9 min-w-9 text-label font-medium text-foreground disabled:opacity-55"
                          onClick={() => handleSync(item.id)}
                          disabled={isAnySyncing}
                          data-testid={`button-sync-${item.id}`}
                        >
                          {isSyncing ? "Syncing…" : "Sync"}
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr data-testid={`bank-open-${item.id}`} className="max-sm:block">
                        <td colSpan={4} className="border-b border-brand-line bg-chrome-hover/40 px-4 py-3 max-sm:block">
                          <div className="space-y-2">
                            {item.lastSyncError && (
                              <div className="text-micro text-bad-ink" data-testid={`text-last-sync-error-${item.id}`}>
                                {formatPlaidErrorForDisplay(item.lastSyncError)}
                              </div>
                            )}
                            {item.stillPreparing && isPreparingStalled(item.stillPreparingSince, nowTick) && (
                              <div className="text-micro text-secondary-ink" data-testid={`text-preparing-stalled-${item.id}`}>
                                Taking longer than usual. Try unlinking and relinking this bank.
                              </div>
                            )}
                            {item.consentExpirationLastRefreshedAt &&
                              (() => {
                                const isStale = isConsentRefreshStale(item.consentExpirationLastRefreshedAt, nowTick);
                                const age = formatConsentRefreshAge(item.consentExpirationLastRefreshedAt, nowTick);
                                return (
                                  <div
                                    className="flex flex-wrap items-center gap-2 text-micro text-secondary-ink"
                                    data-testid={`text-consent-refreshed-${item.id}`}
                                    title={
                                      item.consentExpirationAt
                                        ? `Disconnect date on file: ${stampDate(item.consentExpirationAt, { time: true })}`
                                        : "Plaid does not report a disconnect date for this item."
                                    }
                                  >
                                    <span>
                                      Disconnect date checked {stampDate(item.consentExpirationLastRefreshedAt, { time: true })}
                                    </span>
                                    {isStale && (
                                      <span
                                        data-testid={`badge-consent-refresh-stale-${item.id}`}
                                        title={`The daily check hasn't advanced this timestamp in ${age ?? "several days"}. The disconnect date may be out of date — click Sync to re-verify with Plaid.`}
                                      >
                                        <Chip tone="bad">Stale</Chip>
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            {item.consentExpirationLastRefreshError && (
                              <div className="text-micro text-bad-ink" data-testid={`text-consent-refresh-error-${item.id}`}>
                                Couldn't verify disconnect date:{" "}
                                {formatPlaidErrorForDisplay(item.consentExpirationLastRefreshError)}
                              </div>
                            )}
                            {item.refreshProductDisabledAt && (
                              <div
                                className="flex items-center gap-2 text-micro text-secondary-ink"
                                data-testid={`text-refresh-disabled-${item.id}`}
                              >
                                <span>Real-time refresh paused</span>
                                <button
                                  type="button"
                                  className={btnLink}
                                  disabled={clearRefreshDisabled.isPending || isAnySyncing}
                                  data-testid={`button-reenable-refresh-${item.id}`}
                                  onClick={async () => {
                                    try {
                                      await clearRefreshDisabled.mutateAsync({ id: item.id });
                                      await queryClient.invalidateQueries({ queryKey: getListPlaidItemsQueryKey() });
                                      // Re-enabling is a deliberate "pull fresh now": the billable refresh, as before.
                                      await handleSync(item.id, { force: true });
                                    } catch (e) {
                                      toast({
                                        title: "Couldn't re-enable refresh",
                                        description: e instanceof Error ? e.message : "Try again in a moment.",
                                        variant: "destructive",
                                      });
                                    }
                                  }}
                                >
                                  Re-enable
                                </button>
                              </div>
                            )}

                            {item.accounts.map((a) => {
                              const identity = accountIdentities.get(a.id);
                              return (
                                <div key={a.id} className="flex flex-wrap items-center gap-2" data-testid={`bank-account-${a.id}`}>
                                  <span className="text-label text-foreground">
                                    {identity?.label ?? a.name ?? a.officialName ?? "Account"}
                                  </span>
                                  {!a.firstSyncCompletedAt && (
                                    <PlaidImportCutoffPicker accountId={a.id} initialValue={a.importCutoffDate ?? null} />
                                  )}
                                </div>
                              );
                            })}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                className={btnLink}
                                onClick={() => handleForceRefresh(item.id)}
                                disabled={isAnySyncing}
                                title={FORCE_REFRESH_COST}
                                data-testid={`button-force-refresh-${item.id}`}
                              >
                                Force refresh
                              </button>
                              <button
                                type="button"
                                className={btnLinkDanger}
                                onClick={() => handleUnlink(item.id, item.institutionName, needsReconnect)}
                                disabled={deletePlaidItem.isPending}
                                aria-label="Unlink bank connection"
                                title="Unlink — stops new transactions, keeps synced ones"
                                data-testid={`button-unlink-${item.id}`}
                              >
                                Unlink
                              </button>
                            </div>
                            <PlaidSyncHistory itemId={item.id} institutionName={item.institutionName} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {items.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-brand-line pt-3" data-testid="row-bank-upkeep">
          <div className="flex flex-wrap items-center gap-2">
            {duplicateCount > 0 && (
              <span data-testid="badge-duplicate-transaction-count" title="Approximate number of rows the cleanup would merge into their twins.">
                <Chip tone="bad">
                  {duplicateCount} duplicate{duplicateCount === 1 ? "" : "s"}
                </Chip>
              </span>
            )}
            {checkedAt && (
              <Chip data-testid="chip-signins-checked">
                Sign-ins checked {stampDate(checkedAt)}
              </Chip>
            )}
          </div>
          <div className="ml-auto flex items-center gap-2 sm:pr-4" data-testid="row-bank-upkeep-actions">
            {duplicateCount > 0 && (
              <button
                type="button"
                className={btnSecondarySm}
                onClick={handleDedupeTransactions}
                disabled={dedupeTransactions.isPending}
                data-testid="button-dedupe-transactions"
              >
                Merge
              </button>
            )}
            <button
              type="button"
              className={btnSecondarySm}
              onClick={handleRefreshConsentExpirations}
              disabled={refreshConsentExpirations.isPending}
              data-testid="button-refresh-consent-expirations"
            >
              Check
            </button>
          </div>
        </div>
      )}

      <div className="mt-2">
        <OwnerBankHealthSweepSection />
      </div>

      <AlertDialog
        open={disconnectGuardItem !== null}
        onOpenChange={(v) => {
          if (!v) setDisconnectGuardItem(null);
        }}
      >
        <AlertDialogContent data-testid="dialog-disconnect-guard">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Reconnect {disconnectGuardItem?.institutionName || "this bank"} via Plaid instead?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Removing this bank drops Plaid's transaction cursor, so a future sync would start from scratch.
              Reconnecting keeps your history and resumes where the broken connection left off.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-disconnect-guard-cancel">Cancel</AlertDialogCancel>
            {disconnectGuardItem && (
              <PlaidReconnectButton itemId={disconnectGuardItem.id} institutionName={disconnectGuardItem.institutionName} />
            )}
            <AlertDialogAction
              onClick={() => {
                if (disconnectGuardItem) {
                  performUnlink(disconnectGuardItem.id);
                  setDisconnectGuardItem(null);
                }
              }}
              data-testid="button-disconnect-guard-remove-anyway"
            >
              Remove anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function PlaidImportCutoffPicker({ accountId, initialValue }: { accountId: string; initialValue: string | null }) {
  const [value, setValue] = useState<string>(initialValue ?? "");
  useEffect(() => {
    setValue(initialValue ?? "");
  }, [initialValue]);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const mutation = useUpdatePlaidImportCutoffDate();
  const dirty = (initialValue ?? "") !== value;
  const onSave = () => {
    mutation.mutate(
      { id: accountId, data: { importCutoffDate: value === "" ? null : value } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListPlaidItemsQueryKey() });
          toast({ title: "Import cutoff updated" });
        },
        onError: (e: unknown) => {
          toast({
            title: "Couldn't update cutoff",
            description: e instanceof Error ? e.message : "Please try again.",
            variant: "destructive",
          });
        },
      },
    );
  };
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={`cutoff-${accountId}`} className={`${fieldLabel} whitespace-nowrap`}>
        Import after
      </label>
      <input
        id={`cutoff-${accountId}`}
        type="date"
        className={`${input} max-w-[10rem] py-1 text-micro`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button type="button" className={btnLink} disabled={!dirty || mutation.isPending} onClick={onSave}>
        Save
      </button>
    </div>
  );
}
