import { useCallback, useEffect, useRef, useState } from "react";
import { usePlaidLink } from "react-plaid-link";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAmexWeeklyPayoffQueryKey,
  getListDebtsQueryKey,
  getListPlaidItemsQueryKey,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAccountsAdded, useAddAccountsToken } from "@/lib/newBankApi";
import { btnLink } from "@/ui";

/**
 * ⭐ "Add another account from this bank": Plaid Link in UPDATE mode with account selection, for THIS bank's item
 * (`itemId`), so a new card or a new checking account joins the bank that is already linked instead of becoming a
 * second link to it. A brand-new bank keeps "Link a bank" / "Connect a card".
 *
 * Flow: link token for the item (`addAccounts: true`) → Link opens → on success the server reads the item's accounts
 * and pulls the new ones; the lists that show accounts are marked stale. Existing accounts keep their ids and history.
 */
export function PlaidAddAccountButton({
  itemId,
  institutionName,
  label = "Add another account",
  className,
  "data-testid": testId,
}: {
  itemId: string;
  institutionName?: string | null;
  label?: string;
  className?: string;
  "data-testid"?: string;
}) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const token = useAddAccountsToken();
  const added = useAccountsAdded();
  const qc = useQueryClient();
  const { toast } = useToast();
  const openedRef = useRef<string | null>(null);

  const onSuccess = useCallback(async () => {
    setLinkToken(null);
    openedRef.current = null;
    try {
      await added.mutateAsync(itemId);
      void qc.invalidateQueries({ queryKey: getListPlaidItemsQueryKey() });
      void qc.invalidateQueries({ queryKey: getListDebtsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetAmexWeeklyPayoffQueryKey() });
      toast({ title: "Accounts added" });
    } catch (e) {
      toast({ title: "Couldn't add the accounts", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    }
  }, [added, itemId, qc, toast]);

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess,
    onExit: () => {
      setLinkToken(null);
      openedRef.current = null;
    },
  });

  useEffect(() => {
    if (!linkToken || !ready || openedRef.current === linkToken) return;
    openedRef.current = linkToken;
    requestAnimationFrame(() => open());
  }, [linkToken, ready, open]);

  const busy = token.isPending || added.isPending;
  return (
    <button
      type="button"
      className={className ?? btnLink}
      disabled={busy}
      title={institutionName ? `Add another account from ${institutionName}` : "Add another account from this bank"}
      data-testid={testId ?? `button-add-account-${itemId}`}
      onClick={() =>
        token.mutate(itemId, {
          onSuccess: setLinkToken,
          onError: (e) => toast({ title: "Could not start Plaid Link", description: e instanceof Error ? e.message : String(e), variant: "destructive" }),
        })
      }
    >
      {busy ? "Working…" : label}
    </button>
  );
}
