import {
  useListPlaidItems, getListPlaidItemsQueryKey,
  useGetForecastCashSignal, getGetForecastCashSignalQueryKey,
  useListDebts, getListDebtsQueryKey,
  useGetAmexWeeklyPayoff, getGetAmexWeeklyPayoffQueryKey,
  useListPlaidLiabilityAccounts, getListPlaidLiabilityAccountsQueryKey,
} from "@workspace/api-client-react";

/**
 * Every query the dashboard's FIRST SCREEN reads (header, summary row,
 * accounts), each with an explicit key and staleTime so a panel never invents
 * its own copy. Keys match the pages that own the same data, so navigating
 * here from them (or back) refetches nothing new. The panels that load after
 * first paint read `queriesLazy.ts` (plus these, shared by key).
 */
const MIN = 60_000;
const GC = 30 * MIN;

export const usePlaidItemsQ = () =>
  useListPlaidItems({ query: { queryKey: getListPlaidItemsQueryKey(), staleTime: MIN, gcTime: GC } });

/**
 * `placeholderData` (the lazy panel passes tanstack's `keepPreviousData`) keeps the last horizon's answer
 * on screen while the next one loads; `q.isPlaceholderData` says so. Imported by the caller, not here, so the
 * landing entry does not carry it.
 */
export const useCashSignalQ = (horizonDays: number, opts?: { placeholderData?: <T>(prev: T | undefined) => T | undefined }) => {
  const params = { horizonDays };
  return useGetForecastCashSignal(params, {
    query: { queryKey: getGetForecastCashSignalQueryKey(params), staleTime: 5 * MIN, gcTime: GC, ...(opts?.placeholderData ? { placeholderData: opts.placeholderData } : {}) },
  });
};

export const useDebtsQ = () =>
  useListDebts({ query: { queryKey: getListDebtsQueryKey(), staleTime: 5 * MIN, gcTime: GC } });

/**
 * The weekly payoff, same key as the Amex page. (WP4) The debt tile asks only
 * when a card off the payoff plan exists, for its billing word ("paid in full
 * weekly"): `enabled`.
 */
export const useAmexQ = (enabled = true) =>
  useGetAmexWeeklyPayoff(undefined, { query: { queryKey: getGetAmexWeeklyPayoffQueryKey(), staleTime: 5 * MIN, gcTime: GC, enabled } });

/**
 * The card and loan figures Plaid's liabilities product stored (balance,
 * minimum, due day), for an account that is not on the debt list. Asked ONLY
 * when such an account exists (`enabled`), never with `refresh`, so it reads
 * the stored columns. ⚠️ The endpoint makes one opportunistic liabilities
 * fetch when the household has NEVER had liability data; a household with
 * cards on the debt list never asks.
 */
export const useLiabilityAccountsQ = (enabled: boolean) =>
  useListPlaidLiabilityAccounts(undefined, {
    query: { queryKey: getListPlaidLiabilityAccountsQueryKey(), staleTime: 30 * MIN, gcTime: GC, enabled },
  });
