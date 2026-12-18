import { lazy, Suspense, useMemo } from "react";
import { useListPlaidItems } from "@workspace/api-client-react";
import { useUrlState, type UrlCodec } from "@/hooks/useUrlState";
import { useSpine } from "@/hooks/useSpine";
import { useAccountBalances } from "@/lib/accountBalances";
import { cn } from "@/lib/utils";
import { cents, emptyNote, Label } from "@/ui";
import { AccountPageSkeleton } from "@/components/account-page/account-page-skeleton";
import { accountViewOf, buildEntries, type AccountEntry } from "@/pages/next/accounts/entries";
import { CardRegister } from "./CardRegister";
import { dayWords } from "./words";

/**
 * ⭐ BANKING › REGISTER (Stage 3, mockup 03) — one tile per account (checking, each card, savings) and the picked
 * account's rows under them, in one flat table.
 *
 *   a bank account  → the Chase ledger in its Register look (`TransactionsPage presentation="register"`)
 *   a card          → `CardRegister`: the card's rows in the same table, from the card's own bounded read
 *   savings         → what the app holds: a goal that keeps money out of checking (`spine.savings`): its held
 *                     balance, and the next paycheck's raise going into it. It is not an account with rows.
 *
 * The account is `?account=` (an account's row id; an external id from an old link works too). With none, the account
 * the bank balance rolls forward on opens first. Every tile figure is `useAccountBalances`, the one rule the old Accounts
 * page used; nothing is added up here.
 */
const TransactionsLedger = lazy(() => import("@/pages/transactions"));

const str: UrlCodec<string> = { read: (raw) => (raw ? raw : null), write: (v) => v || null };

/** "Everyday Checking ··4821": the account's own name (its bank's name, when it starts with it, is left off) and its last four. */
const labelOf = (e: AccountEntry) => {
  const bank = e.institutionName?.trim() ?? "";
  const name = bank && e.identity.label.toLowerCase().startsWith(bank.toLowerCase()) ? e.identity.label.slice(bank.length).trim() : e.identity.label;
  return `${name || e.identity.label}${e.identity.mask4 ? ` ··${e.identity.mask4}` : ""}`;
};

/** "$2,275" + ".33": the cents small, as the mockup draws a tile's figure. */
function TileFigure({ value }: { value: string | null }) {
  if (value == null) return <span className="fig text-medium font-bold text-secondary-ink">—</span>;
  const dot = value.lastIndexOf(".");
  return (
    <span className="fig inline-flex items-baseline font-bold text-foreground">
      <span className="text-medium">{dot < 0 ? value : value.slice(0, dot)}</span>
      {dot < 0 ? null : <span className="text-label text-secondary-ink">{value.slice(dot)}</span>}
    </span>
  );
}

const TILE = "press surface block min-w-0 rounded-card p-4 text-left ring-1 md:p-5";

export default function RegisterPage() {
  const [accountParam, setAccount] = useUrlState<string>("account", str, "");
  const itemsQ = useListPlaidItems();
  const entries = useMemo(() => buildEntries(itemsQ.data), [itemsQ.data]);
  const { balances, bankFor } = useAccountBalances(entries);
  const spine = useSpine();
  const savings = spine.data?.savings ?? null;

  const tiled = entries.filter((e) => accountViewOf(e) === "bank" || accountViewOf(e) === "card");
  const bankEntries = entries.filter((e) => accountViewOf(e) === "bank");
  const rolled = bankEntries.find((e) => bankFor(e) != null);
  const named = entries.find((e) => e.rowId === accountParam || e.plaidAccountId === accountParam) ?? null;
  const picked = named && (accountViewOf(named) === "bank" || accountViewOf(named) === "card") ? named : null;
  const selected = picked ?? rolled ?? bankEntries[0] ?? null;
  const view = selected ? accountViewOf(selected) : null;

  if (itemsQ.isLoading) return <AccountPageSkeleton tiles={4} />;
  if (entries.length === 0) {
    return (
      <p className={emptyNote} data-testid="register-none">
        —
      </p>
    );
  }
  return (
    <div className="space-y-4" data-testid="page-register">
      <nav aria-label="Accounts" className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="register-tiles">
        {tiled.map((e) => {
          const on = selected?.rowId === e.rowId;
          return (
            <button
              key={e.rowId}
              type="button"
              onClick={() => setAccount(e.rowId)}
              aria-current={on ? "true" : undefined}
              data-testid={`register-tile-${e.plaidAccountId}`}
              className={cn(TILE, on ? "ring-2 ring-brand-navy" : "ring-brand-line hover:ring-brand-navy/40")}
            >
              <Label className="truncate">{labelOf(e)}</Label>
              <div className="mt-2">
                <TileFigure value={balances[e.rowId]?.figure ?? null} />
              </div>
            </button>
          );
        })}
        {savings ? (
          <div className={cn(TILE, "ring-brand-line")} data-testid="register-tile-savings">
            <Label className="truncate">{savings.name}</Label>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
              <TileFigure value={cents(savings.held)} />
              {Number(savings.perPaycheck) > 0 && savings.nextOn ? (
                <span className="fig text-micro text-secondary-ink" data-testid="register-savings-next">
                  +{cents(savings.perPaycheck).replace(/\.00$/, "")} {dayWords(savings.nextOn)}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </nav>
      {selected && view === "bank" ? (
        <div data-testid="account-activity">
          <Suspense fallback={<AccountPageSkeleton tiles={3} />}>
            <TransactionsLedger key={selected.rowId} embedded presentation="register" accountKey={selected.rowId} />
          </Suspense>
        </div>
      ) : selected && view === "card" ? (
        <div data-testid="account-activity">
          <CardRegister key={selected.plaidAccountId} entry={selected} />
        </div>
      ) : null}
    </div>
  );
}
