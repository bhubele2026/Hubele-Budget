import { useListDebts, useListPlaidLiabilityAccounts, getListPlaidLiabilityAccountsQueryKey } from "@workspace/api-client-react";
import { formatCurrency } from "@/lib/utils";
import { isSpineAccount, snapshotWords } from "@/lib/bankBalance";
import { useBankBalanceView } from "@/hooks/useBankBalanceView";
import { CARD_WORDS, cardOwedView, creditorLabel, debtForAccount, needsLiability } from "@/lib/cardBalance";
import { NOT_TRACKED, snapshotCaption } from "@/lib/snapshotWords";
import type { BalanceByRow } from "@/pages/next/accounts/AccountSelector";
import type { AccountEntry } from "@/pages/next/accounts/entries";

/**
 * ⭐ THE ONE PLACE EVERY ACCOUNT'S BALANCE IS CHOSEN. A card or loan reads the one card model (`cardOwedView`); the
 * account the bank balance rolls forward on shows the spine's figure; any other depository account shows its last
 * reading, never rolled forward. The Accounts page and the Register's tiles both read this, so they cannot drift.
 * Nothing here adds up money: each figure is an existing answer.
 */
export function useAccountBalances(entries: AccountEntry[]) {
  const debtsQ = useListDebts();
  const debts = debtsQ.data;
  // (WP3b) Until the debts answer, a card's plan state is UNKNOWN: never "Not
  // on the payoff plan" because the list is missing, and a failed read says so.
  const debtsUnknown = debts === undefined;
  const debtsFailed = debtsUnknown && !!debtsQ.isError;
  // (WP3) The checking balance comes from the spine's bank view (WP1) — the
  // figure the dashboard shows, with the snapshot under it — so this page no
  // longer asks for the whole forecast to find one number.
  const { view: bank, state: bankState, refetch: refetchBank } = useBankBalanceView();
  // (WP3b) The spine decides which depository account rolls forward: until it
  // answers, no depository balance is labelled (never "not rolled forward" for
  // the one that is).
  const bankUnknown = bank === null;
  const bankFailed = bankUnknown && bankState === "failed";

  // (WP3) The debt row by the account's INTERNAL row id only, any status —
  // the card model says what an archived row is. The dashboard's own rule.
  const debtFor = (rowId: string) => debtForAccount(debts, { id: rowId });
  const owes = (e: (typeof entries)[number]) => e.identity.isCard || e.identity.kind === "loan";
  // A card or loan with no debt row — or an archived one — reads Plaid's STORED
  // liability figures, as the dashboard does (same key; asked only when such an
  // account exists and never with `refresh`).
  const needLiabilities = debts !== undefined && entries.some((e) => owes(e) && needsLiability(debtFor(e.rowId)));
  const { data: liabs, isError: liabsFailed } = useListPlaidLiabilityAccounts(undefined, {
    query: { queryKey: getListPlaidLiabilityAccountsQueryKey(), staleTime: 30 * 60_000, enabled: needLiabilities },
  });
  // (WP6 live check) An off-plan card's words wait for Plaid's figures too:
  // "Paid off" vs "Archived" depends on its current balance.
  const liabsPending = needLiabilities && liabs === undefined && !liabsFailed;
  const waitsOnLiability = (e: (typeof entries)[number]) => owes(e) && liabsPending && needsLiability(debtFor(e.rowId));
  const liabilityFor = (rowId: string) =>
    needsLiability(debtFor(rowId)) ? (liabs ?? []).find((l) => l.id === rowId) ?? null : null;
  // The account the bank balance rolls forward on — BY ID (`isSpineAccount`),
  // never by mask.
  const allKeys = entries.map((e) => ({ id: e.rowId, accountId: e.plaidAccountId, mask: e.identity.mask4 || null }));
  const isSpine = (e: (typeof entries)[number]) =>
    !owes(e) && isSpineAccount({ id: e.rowId, accountId: e.plaidAccountId, mask: e.identity.mask4 || null }, bank?.account, allKeys);
  const bankFor = (e: (typeof entries)[number]) => (isSpine(e) ? bank : null);
  const pendingFor = (e: (typeof entries)[number]) =>
    owes(e)
      ? debtsUnknown ? { failed: debtsFailed, what: "Debts", onRetry: () => void debtsQ.refetch() }
        : waitsOnLiability(e) ? { failed: false, what: "The card's balance" } : null
      : bankUnknown ? { failed: bankFailed, what: "Your bank balance", onRetry: () => void refetchBank() } : null;
  const balances: BalanceByRow = {};
  for (const e of entries) {
    if (owes(e) ? debtsUnknown || waitsOnLiability(e) : bankUnknown) {
      // Not known yet: a dash, or the words when the read failed.
      const failed = owes(e) ? debtsFailed : bankFailed;
      balances[e.rowId] = { label: null, figure: null, words: failed ? (owes(e) ? "Debts did not load" : "Balance did not load") : null };
    } else if (owes(e)) {
      // ⭐ The ONE card model: the chip prints what the dashboard row prints.
      const v = cardOwedView({ debt: debtFor(e.rowId), liability: liabilityFor(e.rowId) });
      balances[e.rowId] = v.owed != null
        ? { label: CARD_WORDS.owed, figure: formatCurrency(v.owed), balanceAt: v.creditorCurrent?.asOf }
        : {
            label: v.creditorCurrent ? creditorLabel(e.identity.kind === "loan") : null,
            figure: v.creditorCurrent ? formatCurrency(v.creditorCurrent.balance) : null,
            plan: v.status,
            balanceAt: v.creditorCurrent?.asOf,
          };
    } else if (isSpine(e) && bank) {
      // ⭐ The checking balance: the dashboard's figure ("Balance" = the
      // snapshot rolled forward), with the bank's own snapshot under it, dated,
      // and how many entries rolled on top (WP1's `snapshotWords`).
      balances[e.rowId] = {
        label: "Balance",
        figure: bank.balance != null ? formatCurrency(bank.balance) : null,
        sub: snapshotWords(bank),
        balanceAt: bank.snapshot?.at,
      };
    } else {
      // Every other depository account (savings, a second checking account):
      // its last reading, never rolled forward, or words (`lib/snapshotWords.ts`).
      const r = e.snapshot;
      balances[e.rowId] = r
        ? { label: "Snapshot", figure: formatCurrency(r.balance), words: snapshotCaption(r), balanceAt: r.at }
        : { label: null, figure: null, words: e.identity.kind === "savings" ? NOT_TRACKED.savings : NOT_TRACKED.other };
    }
  }
  return { balances, debtsQ, debtsFailed, debtsUnknown, bankFailed, refetchBank, debtFor, liabilityFor, pendingFor, bankFor };
}
