import { useState } from "react";
import {
  useGetMe,
  useRunPlaidMalformedTokenSweep,
  type PlaidMalformedTokenSweepResult,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { btnSecondarySm, fieldLabel } from "@/ui";

const SAMPLE_LIMIT = 5;

function describeAlert(
  alert: PlaidMalformedTokenSweepResult["alert"],
): string {
  if (!alert) {
    return "Alert evaluator threw — sweep counts above are still authoritative.";
  }
  if (alert.channel === "skipped") {
    const reason = alert.reason ?? "no reason given";
    return `No alert dispatched (skipped: ${reason}).`;
  }
  const recipient = alert.recipient ?? "operator";
  if (alert.error) {
    return `Tried to dispatch via ${alert.channel} to ${recipient} but failed: ${alert.error}`;
  }
  return `Alert dispatched via ${alert.channel} to ${recipient}.`;
}

export function OwnerBankHealthSweepSection() {
  const { data: me, isLoading: meLoading } = useGetMe();
  const isOwner = me?.isOwner === true;
  const { toast } = useToast();
  const [result, setResult] = useState<PlaidMalformedTokenSweepResult | null>(
    null,
  );
  const [ranAt, setRanAt] = useState<number | null>(null);
  const runSweep = useRunPlaidMalformedTokenSweep({
    mutation: {
      onSuccess: (data) => {
        setResult(data);
        setRanAt(Date.now());
        toast({
          title: "Bank-login health check complete",
          description: `Scanned ${data.scanned} item${data.scanned === 1 ? "" : "s"}, flagged ${data.flagged}.`,
        });
      },
      onError: (err) => {
        toast({
          title: "Bank-login health check failed",
          description: String(err),
          variant: "destructive",
        });
      },
    },
  });

  if (meLoading) return null;
  if (!isOwner) return null;

  const sample = result?.flaggedItems.slice(0, SAMPLE_LIMIT) ?? [];
  const overflow = result ? Math.max(0, result.flaggedItems.length - SAMPLE_LIMIT) : 0;

  // (C8) A Settings › Banks panel on the h2budget kit; test ids unchanged.
  return (
    <div className="space-y-3" data-testid="card-owner-bank-health-sweep">
      <div className="space-y-3">
        <div className="flex justify-end sm:pr-4">
        <button
          type="button"
          className={btnSecondarySm}
          onClick={() => runSweep.mutate()}
          disabled={runSweep.isPending}
          title="Re-runs the daily malformed-access-token sweep now."
          data-testid="button-run-bank-health-sweep"
        >
          {runSweep.isPending ? "Running…" : "Health check"}
        </button>
        </div>

        {result && (
          <div
            className="space-y-3 border-t border-brand-line pt-3 text-body"
            data-testid="bank-health-sweep-result"
          >
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <div>
                <span className="text-neutral-500">Scanned: </span>
                <span className="fig font-medium text-foreground" data-testid="text-sweep-scanned">
                  {result.scanned}
                </span>
              </div>
              <div>
                <span className="text-neutral-500">Flagged: </span>
                <span className="fig font-medium text-foreground" data-testid="text-sweep-flagged">
                  {result.flagged}
                </span>
              </div>
              {ranAt && (
                <div className="text-neutral-500">Ran {new Date(ranAt).toLocaleTimeString()}</div>
              )}
            </div>

            <div>
              <h4 className={`mb-1 ${fieldLabel}`}>Flagged institutions</h4>
              {result.flaggedItems.length === 0 ? (
                <p className="text-neutral-500" data-testid="text-sweep-no-flagged">
                  None — all access tokens look well-formed.
                </p>
              ) : (
                <ul className="list-disc space-y-0.5 pl-5" data-testid="list-sweep-flagged-items">
                  {sample.map((item) => (
                    <li key={item.itemRowId} data-testid={`row-sweep-flagged-${item.itemRowId}`}>
                      <span className="font-medium text-foreground">
                        {item.institutionName ?? "Unknown bank"}
                      </span>
                      <span className="text-neutral-500"> — item {item.itemId}</span>
                    </li>
                  ))}
                  {overflow > 0 && (
                    <li className="text-neutral-500" data-testid="text-sweep-overflow">
                      …and {overflow} more
                    </li>
                  )}
                </ul>
              )}
            </div>

            <div>
              <h4 className={`mb-1 ${fieldLabel}`}>Spike alert</h4>
              <p className="text-neutral-500" data-testid="text-sweep-alert">
                {describeAlert(result.alert)}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
