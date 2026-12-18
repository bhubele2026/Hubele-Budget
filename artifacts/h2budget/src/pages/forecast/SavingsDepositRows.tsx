import type { CashSignalSavingsDeposit } from "@workspace/api-client-react";
import { shortDate } from "@/lib/dates";
import { formatCurrency } from "@/lib/utils";
import { fmtMoney } from "@/lib/money";
import { Help } from "@/ui";

/**
 * (SAVINGS) Raise deposits that go to Savings, listed on their dates under the planned items. Information only:
 * they are not in the running balance, so they carry no match, skip or move, and no figure here feeds a total.
 * It is not for paying cards.
 */
export function SavingsDepositRows({ deposits }: { deposits: CashSignalSavingsDeposit[] | undefined }) {
  if (!deposits || deposits.length === 0) return null;
  return (
    <div data-testid="savings-deposits" className="border-t border-border">
      <div className="flex items-center gap-1.5 px-4 pt-3 text-label font-medium text-neutral-600">
        Savings
        <Help>Set aside from your pay. Not part of the running balance.</Help>
      </div>
      <ul className="divide-y divide-border">
        {deposits.map((d) => (
          <li key={`${d.date}|${d.label}`} data-testid="savings-deposit" className="flex items-center gap-3 px-4 py-2 text-body text-neutral-600">
            <span className="w-14 shrink-0 text-label">{shortDate(d.date.slice(0, 10))}</span>
            <span className="min-w-0 flex-1 truncate">{d.label}</span>
            <span className="fig shrink-0">{fmtMoney(Number(d.amount), { signed: true })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
