import {
  useCreatePlaidUpdateLinkToken,
  useGetMainBank,
  usePullPlaidAccountsAdded,
  useSetForecastBankSnapshot,
  type MainBank,
  type MainBankAccount,
} from "@workspace/api-client-react";

/**
 * THE ONE FILE the main-bank and add-an-account screens talk to the server through. Everything the screens need from
 * the API is named here, so a change on the server side is a change in this file only.
 *
 *   read    GET  /forecast/main-bank                      `useMainBank()`
 *   choose  POST /forecast/bank-snapshot { plaidAccountId } `useChooseMainBank()`
 *   add     POST /plaid/link-token/update { itemId, addAccounts: true }, then POST /plaid/accounts-added { itemId }
 *
 * Writes go through the app's mutation cache, which marks the spine, the cash signal, Banking and the rest stale
 * (`lib/mutationInvalidation.ts`, `MAIN_BANK_KEY` is in its list): nothing here invalidates by hand.
 */
export type { MainBank, MainBankAccount };

const MIN = 60_000;

/** The depository accounts and which one is main. `state`: ok · pick (two or more, none chosen) · none. */
export function useMainBank() {
  return useGetMainBank({ query: { staleTime: MIN } as never });
}

/** Choose the main bank (moves the one pointer). `choose(id)` takes the account row id. */
export function useChooseMainBank() {
  const m = useSetForecastBankSnapshot();
  return {
    choose: (plaidAccountId: string, opts?: { onSuccess?: () => void; onError?: (e: unknown) => void }) =>
      m.mutate({ data: { plaidAccountId } }, { onSuccess: () => opts?.onSuccess?.(), onError: (e) => opts?.onError?.(e) }),
    isPending: m.isPending,
  };
}

/** Link-token call for "Add another account from this bank" (update mode with account selection). */
export function useAddAccountsToken() {
  const m = useCreatePlaidUpdateLinkToken();
  return {
    mutate: (itemId: string, opts: { onSuccess: (linkToken: string) => void; onError: (e: unknown) => void }) =>
      m.mutate({ data: { itemId, addAccounts: true } }, { onSuccess: (d) => opts.onSuccess(d.linkToken), onError: opts.onError }),
    isPending: m.isPending,
  };
}

/** After Link closes with new accounts ticked: the server reads the item's accounts and pulls them. */
export function useAccountsAdded() {
  const m = usePullPlaidAccountsAdded();
  return {
    mutateAsync: (itemId: string) => m.mutateAsync({ data: { itemId } }),
    isPending: m.isPending,
  };
}
