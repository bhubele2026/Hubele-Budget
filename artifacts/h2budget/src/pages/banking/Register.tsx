import { lazyWithPreload } from "@/lib/lazyWithPreload";
import { importRegisterLedger } from "@/lib/routePrefetch";
import { Suspense, useMemo, type CSSProperties, type ReactNode } from "react";
import { useGetSettings, useListPlaidItems } from "@workspace/api-client-react";
import { useUrlState, type UrlCodec } from "@/hooks/useUrlState";
import { useSpine } from "@/hooks/useSpine";
import { useAccountBalances } from "@/lib/accountBalances";
import { cn } from "@/lib/utils";
import { cents, emptyNote } from "@/ui";
import { useRise } from "@/lib/motion";
import { AccountPageSkeleton } from "@/components/account-page/account-page-skeleton";
import { accountViewOf, buildEntries, type AccountEntry } from "@/pages/next/accounts/entries";
import { CardRegister } from "./CardRegister";
import { dayWords } from "./words";
import { nameWithMask } from "@/lib/accountIdentity";
import { cardNamePrefs } from "@/lib/cardName";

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
const TransactionsLedger = lazyWithPreload(importRegisterLedger);

const str: UrlCodec<string> = { read: (raw) => (raw ? raw : null), write: (v) => v || null };

/** "Everyday Checking ••4821": the account's own name (its bank's name, when it starts with it, is left off) and its last four. */
const labelOf = (e: AccountEntry) => {
  const bank = e.institutionName?.trim() ?? "";
  const name = bank && e.identity.label.toLowerCase().startsWith(bank.toLowerCase()) ? e.identity.label.slice(bank.length).trim() : e.identity.label;
  return nameWithMask(name || e.identity.label, e.identity.mask4);
};

/** "$2,275" + ".33": weight 500, tight, the cents a step dimmer; white on the selected (navy) tile. */
function TileFigure({ value, on }: { value: string | null; on?: boolean }) {
  const ink = on ? "text-hero-ink" : "text-foreground";
  if (value == null) return <span className={cn("fig text-medium font-medium tracking-figure", on ? "text-hero-ink-2" : "text-secondary-ink")}>—</span>;
  const dot = value.lastIndexOf(".");
  return (
    <span className={cn("fig inline-flex items-baseline font-medium tracking-figure", ink)}>
      <span className="text-medium">{dot < 0 ? value : value.slice(0, dot)}</span>
      {dot < 0 ? null : <span className={cn("text-label", on ? "opacity-80" : "opacity-55")}>{value.slice(dot)}</span>}
    </span>
  );
}

/** One account tile: the shared soft surface, lifting on the pointer; the picked account's is THE navy tile. It rises once with the row. */
function TileName({ children, on }: { children: ReactNode; on?: boolean }) {
  return <span className={cn("block truncate text-micro font-medium uppercase tracking-label", on ? "text-hero-ink-2" : "text-neutral-700")}>{children}</span>;
}
const TILE = "press surface block min-w-0 rounded-card p-4 text-left ring-1 md:p-5";
function Rise({ children }: { children: (r: { className?: string; style?: CSSProperties }) => ReactNode }) {
  return <>{children(useRise())}</>;
}

export default function RegisterPage() {
  const [accountParam, setAccount] = useUrlState<string>("account", str, "");
  const itemsQ = useListPlaidItems();
  const { data: settings } = useGetSettings();
  const entries = useMemo(() => buildEntries(itemsQ.data, cardNamePrefs(settings)), [itemsQ.data, settings]);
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
            <Rise key={e.rowId}>
              {(r) => (
                <button
                  type="button"
                  onClick={() => setAccount(e.rowId)}
                  aria-current={on ? "true" : undefined}
                  data-testid={`register-tile-${e.plaidAccountId}`}
                  style={r.style}
                  className={cn(TILE, r.className, on ? "hero-tile ring-0" : "surface-lift cursor-pointer ring-brand-line")}
                >
                  <TileName on={on}>{labelOf(e)}</TileName>
                  <div className="mt-2">
                    <TileFigure value={balances[e.rowId]?.figure ?? null} on={on} />
                  </div>
                </button>
              )}
            </Rise>
          );
        })}
        {savings ? (
          <Rise>
            {(r) => (
              <div className={cn(TILE, r.className, "ring-brand-line")} style={r.style} data-testid="register-tile-savings">
                <TileName>{savings.name}</TileName>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
                  <TileFigure value={cents(savings.held)} />
                  {Number(savings.perPaycheck) > 0 && savings.nextOn ? (
                    <span className="fig text-micro text-secondary-ink" data-testid="register-savings-next">
                      {cents(savings.perPaycheck, { signed: true }).replace(/\.00$/, "")} {dayWords(savings.nextOn)}
                    </span>
                  ) : null}
                </div>
              </div>
            )}
          </Rise>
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
