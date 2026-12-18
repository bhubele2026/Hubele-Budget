import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetPlaidEnvironmentQueryKey,
  getListPlaidItemsQueryKey,
  useCleanupNonProdPlaidItems,
  useGetPlaidEnvironment,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { Card, Chip, btnDanger } from "@/ui";
import { AppearanceRow } from "@/components/appearance-menu";
import { requestWhatsNewOpen, useWhatsNewUnread } from "@/lib/whatsNewSignal";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WorkbookImport } from "./WorkbookImport";

/** SETTINGS · APPEARANCE: each person's pick, the same four as the top bar's button. */
export function AppearanceCard() {
  return (
    <Card title="Appearance" data-testid="panel-appearance">
      <AppearanceRow tone="page" chips />
    </Card>
  );
}

const row = "flex items-center justify-between gap-3 border-t border-brand-line py-3";

/**
 * SETTINGS · DATA: the workbook import (upload, history, restore), then What's new and Privacy.
 * The import's own confirm steps are unchanged. Privacy's words open in a dialog, not on the page.
 */
export function DataCard() {
  const unread = useWhatsNewUnread();
  const [privacy, setPrivacy] = useState(false);
  const { data: plaidEnv } = useGetPlaidEnvironment();
  const cleanupNonProd = useCleanupNonProdPlaidItems();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return (
    <Card bare data-testid="panel-workbook-import">
      <h2 className="px-5 pt-5 text-title font-semibold text-foreground md:px-6 md:pt-6">Data</h2>
      <WorkbookImport />
      <div className="px-5 pb-2 md:px-6">
        {/* Development only, as before: links made in another Plaid environment. */}
        {import.meta.env.DEV && plaidEnv && plaidEnv.nonProdItemCount > 0 && (
          <div className={row} data-testid="panel-non-prod-cleanup">
            <span className="text-body text-foreground" data-testid="banner-non-prod-cleanup">
              {plaidEnv.nonProdItemCount} link{plaidEnv.nonProdItemCount === 1 ? "" : "s"} not from Production
            </span>
            <button
              type="button"
              className={btnDanger}
              disabled={cleanupNonProd.isPending}
              onClick={() => {
                if (
                  !confirm(
                    `Permanently remove ${plaidEnv.nonProdItemCount} non-production Plaid link(s)? Imported transactions stay; new syncs from these institutions will stop.`,
                  )
                )
                  return;
                cleanupNonProd.mutate(undefined, {
                  onSuccess: (res) => {
                    queryClient.invalidateQueries({ queryKey: getListPlaidItemsQueryKey() });
                    queryClient.invalidateQueries({ queryKey: getGetPlaidEnvironmentQueryKey() });
                    toast({ title: "Cleanup complete", description: `Removed ${res.removed} non-production link(s).` });
                  },
                  onError: (err) => toast({ title: "Cleanup failed", description: String(err), variant: "destructive" }),
                });
              }}
              data-testid="button-cleanup-non-prod"
            >
              Remove
            </button>
          </div>
        )}
        <div id="settings-part-whats-new" className={row}>
          <span className="text-body text-foreground">What's new</span>
          <span className="flex items-center gap-2">
            {unread ? <Chip tone="bad">{unread}</Chip> : null}
            <button
              type="button"
              className="press text-label font-semibold text-foreground"
              onClick={requestWhatsNewOpen}
              data-testid="settings-whats-new"
            >
              Open
            </button>
          </span>
        </div>
        <div id="settings-part-privacy" className={row}>
          <span className="text-body text-foreground">Privacy</span>
          <button
            type="button"
            className="press text-label font-semibold text-foreground"
            onClick={() => setPrivacy(true)}
            data-testid="settings-privacy"
          >
            Read →
          </button>
        </div>
      </div>
      <Dialog open={privacy} onOpenChange={setPrivacy}>
        <DialogContent data-testid="panel-privacy">
          <DialogHeader>
            <DialogTitle>Privacy</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-body text-secondary-ink">
            <p>
              <span className="font-medium text-foreground">Plaid brokers the bank connection.</span> Your bank login is
              never seen or stored by this app. We receive transactions and balances only, read-only.
            </p>
            <p>
              <span className="font-medium text-foreground">Your data stays in your household.</span> Every record is
              scoped to your household and visible only to members you invite.
            </p>
            <p className="text-micro">
              H2 Budget is a personal budgeting tool. It does not provide investment, tax, or legal advice.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
