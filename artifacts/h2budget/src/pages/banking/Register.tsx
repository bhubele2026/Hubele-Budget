import { lazy, Suspense, useMemo } from "react";
import {
  getListPlaidLiabilityAccountsQueryKey,
  useListDebts,
  useListPlaidItems,
  useListPlaidLiabilityAccounts,
} from "@workspace/api-client-react";
import { useUrlState, type UrlCodec } from "@/hooks/useUrlState";
import { useBankBalanceView } from "@/hooks/useBankBalanceView";
import { isSpineAccount } from "@/lib/bankBalance";
import { cardOwedView, debtForAccount, needsLiability } from "@/lib/cardBalance";
import { cn } from "@/lib/utils";
import { cents, emptyNote, Label } from "@/ui";
import { AccountPageSkeleton } from "@/components/account-page/account-page-skeleton";
import { accountViewOf, buildEntries, type AccountEntry } from "@/pages/next/accounts/entries";

/**
 * ⭐ BANKING › REGISTER (Stage 3) — one tile per account (checking, each card, savings), and the picked account's rows
 * under them. It replaces the Accounts page: the tiles are its selector, the rows are the ledger it embedded.
 *
 *   a bank account  → the Chase ledger, in its Register look (`TransactionsPage presentation="register"`):
 *                     Week / Month / Year, search, Add, rows with a category picker, the running balance, `⋯`
 *   a card          → the card ledger as it is until the Cards page takes it over (Stage 4)
 *
 * The account is `?account=` (an account's row id; an external id from an old link works too). With none, the account the
 * bank balance rolls forward on opens first.
 */
const TransactionsLedger = lazy(() => import("@/pages/transactions"));
const CardLedger = lazy(() => import("@/pages/amex"));

const str: UrlCodec<string> = { read: (raw) => (raw ? raw : null), write: (v) => v || null };

type Tile = { entry: AccountEntry; label: string; figure: string | null; sub: string | null };

const labelOf = (e: AccountEntry) => `${e.identity.label}${e.identity.mask4 ? ` ··${e.identity.mask4}` : ""}`;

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

/** Each account's figure, from the same rules the Accounts page used: a card owed (the one card model), the account the bank balance rolls on (the spine's), any other the last reading. */
function useTiles(entries: AccountEntry[]): { tiles: Tile[]; ready: boolean } {
  const debtsQ = useListDebts();
  const { view: bank } = useBankBalanceView();
  const debts = debtsQ.data;
  const owes = (e: AccountEntry) => e.identity.isCard || e.identity.kind === "loan";
  const debtFor = (rowId: string) => debtForAccount(debts, { id: rowId });
  const needLiabilities = debts !== undefined && entries.some((e) => owes(e) && needsLiability(debtFor(e.rowId)));
  const liabsQ = useListPlaidLiabilityAccounts(undefined, {
    query: { queryKey: getListPlaidLiabilityAccountsQueryKey(), staleTime: 30 * 60_000, enabled: needLiabilities },
  });
  const liabs = liabsQ.data;
  const allKeys = entries.map((e) => ({ id: e.rowId, accountId: e.plaidAccountId, mask: e.identity.mask4 || null }));
  const tiles = entries
    .filter((e) => accountViewOf(e) === "bank" || accountViewOf(e) === "card")
    .map<Tile>((e) => {
      const base = { entry: e, label: labelOf(e) };
      if (owes(e)) {
        const liability = needsLiability(debtFor(e.rowId)) ? ((liabs ?? []).find((l) => l.id === e.rowId) ?? null) : null;
        const v = cardOwedView({ debt: debtFor(e.rowId), liability });
        const figure = v.owed != null ? cents(v.owed) : v.creditorCurrent ? cents(v.creditorCurrent.balance) : null;
        return { ...base, figure, sub: null };
      }
      if (isSpineAccount({ id: e.rowId, accountId: e.plaidAccountId, mask: e.identity.mask4 || null }, bank?.account, allKeys) && bank?.balance != null) {
        return { ...base, figure: cents(bank.balance), sub: null };
      }
      return { ...base, figure: e.snapshot ? cents(e.snapshot.balance) : null, sub: null };
    });
  return { tiles, ready: debts !== undefined };
}

export default function RegisterPage() {
  const [accountParam, setAccount] = useUrlState<string>("account", str, "");
  const itemsQ = useListPlaidItems();
  const entries = useMemo(() => buildEntries(itemsQ.data), [itemsQ.data]);
  const { tiles } = useTiles(entries);
  const { view: bank } = useBankBalanceView();

  const bankEntries = entries.filter((e) => accountViewOf(e) === "bank");
  const rolled = bankEntries.find((e) =>
    isSpineAccount({ id: e.rowId, accountId: e.plaidAccountId, mask: e.identity.mask4 || null }, bank?.account, entries.map((x) => ({ id: x.rowId, accountId: x.plaidAccountId, mask: x.identity.mask4 || null }))),
  );
  const named = entries.find((e) => e.rowId === accountParam || e.plaidAccountId === accountParam) ?? null;
  const selected = named ?? rolled ?? bankEntries[0] ?? null;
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
        {tiles.map((t) => {
          const on = selected?.rowId === t.entry.rowId;
          return (
            <button
              key={t.entry.rowId}
              type="button"
              onClick={() => setAccount(t.entry.rowId)}
              aria-current={on ? "true" : undefined}
              data-testid={`register-tile-${t.entry.plaidAccountId}`}
              className={cn(
                "press surface block min-w-0 rounded-card p-4 text-left ring-1 md:p-5",
                on ? "ring-2 ring-brand-navy" : "ring-brand-line hover:ring-brand-navy/40",
              )}
            >
              <Label className="truncate">{t.label}</Label>
              <div className="mt-2">
                <TileFigure value={t.figure} />
              </div>
            </button>
          );
        })}
      </nav>
      {selected && view === "bank" ? (
        <div data-testid="account-activity">
          <Suspense fallback={<AccountPageSkeleton tiles={3} />}>
            <TransactionsLedger key={selected.rowId} embedded presentation="register" accountKey={selected.rowId} />
          </Suspense>
        </div>
      ) : selected && view === "card" ? (
        <div data-testid="account-activity">
          <Suspense fallback={<AccountPageSkeleton tiles={3} />}>
            <CardLedger key={selected.plaidAccountId} embedded accountId={selected.plaidAccountId} />
          </Suspense>
        </div>
      ) : null}
    </div>
  );
}
