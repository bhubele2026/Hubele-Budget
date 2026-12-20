import type { MainBank, MainBankAccount } from "@/lib/newBankApi";
import { nameWithMask } from "@/lib/accountIdentity";

/**
 * What the main-bank screens read of the server's answer. Pure: no fetch, no figure.
 *  - `choices`: every depository account, as "Name ••1234" (never a credit card; the server lists none).
 *  - `needsPick`: two or more accounts and none chosen: the screens say "Pick your main bank" and show no balance.
 *  - exactly one choice is `on`: the account the server says is main, and none when it says none.
 */
export interface MainBankChoice {
  id: string;
  label: string;
  institution: string;
  on: boolean;
}

export function accountLabel(a: Pick<MainBankAccount, "name" | "mask">): string {
  return nameWithMask(a.name?.trim() || "Account", a.mask);
}

export function mainBankChoices(mb: MainBank | undefined | null): MainBankChoice[] {
  if (!mb) return [];
  let taken = false;
  return mb.accounts.map((a) => {
    // One at a time, whatever the answer carries: the pointer's account first, and no second one.
    const on = !taken && mb.mainBankId != null ? a.id === mb.mainBankId : false;
    if (on) taken = true;
    return { id: a.id, label: accountLabel(a), institution: a.institutionName ?? "", on };
  });
}

export const needsPick = (mb: MainBank | undefined | null): boolean => mb?.state === "pick";

/**
 * The Forecast's small "Main bank" picker shows the account the snapshot reads: the checking account whose Plaid id the
 * bank snapshot names. Same pointer the Settings choice moves, so the two always say the same. "" when none is named.
 */
export function snapshotMainBankId(
  checking: ReadonlyArray<{ id: string; accountId: string }> | null | undefined,
  snapshotAccountId: string | null | undefined,
): string {
  if (!snapshotAccountId) return "";
  return checking?.find((a) => a.accountId === snapshotAccountId)?.id ?? "";
}
