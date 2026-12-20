import { swapUntilReady } from "@/lib/motion";
import { useSwapDim } from "@/lib/motion-page";
import { Collapse, CollapseRow, GlideHeight } from "@/components/collapse";
import { useCardNames } from "@/hooks/use-card-names";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useBulkUpdateTransactions,
  useGetAmexWeeklyPayoff,
  useListCategories,
  useListDebtBalanceHistory,
  useListDebts,
  useListPlaidItems,
  useListTransactions,
  useUpdateTransaction,
  listTransactions,
  getListTransactionsQueryKey,
  getGetBudgetMonthQueryKey,
  getListDebtsQueryKey,
  getGetAmexWeeklyPayoffQueryKey,
  type RepointedRule,
  type Transaction,
} from "@workspace/api-client-react";
import { useGetAmexSummary, getGetAmexSummaryQueryKey } from "@workspace/api-client-react/features";
import { Checkbox } from "@/components/ui/checkbox";
import { CategoryChooser } from "@/components/category-chooser";
import { directionOfAmount } from "@/lib/categoryGroups";
import { Card, Chip, ChoiceChips, Label, BigNumber, MediumNumber, table, td, tdNum, th, whole, cents } from "@/ui";
import { ChargeBars, BalanceHistory, OwedCardLine, RowMore } from "@/components/cards-parts";
import { AddToAvalanche } from "@/components/add-card-to-avalanche";
import { PlaidLinkButton } from "@/components/plaid-link-button";
import { PostLinkProgressBanner } from "@/components/post-link-progress";
import { PlaidReauthBannerView } from "@/components/plaid-reauth-banner";
import { SplitByCategoryHost } from "@/components/splits/SplitByCategoryHost";
import { useBulkRecategorizePrompt, bulkRuleFromRepointed, bulkRuleFromRuleAction } from "@/hooks/use-bulk-recategorize-prompt";
import { ledgerLoaded, useTxDeepLink } from "@/hooks/useTxDeepLink";
import { currentRowDeepLink } from "@/lib/rowDeepLink";
import { TRACKING_START } from "@/pages/spending/periodDates";
import { useReviewInboxSplit } from "@/hooks/useReviewInboxCount";
import { useNeedsYouMark } from "@/hooks/useNeedsYouMark";
import { needsYouWords } from "@/lib/needsYouWords";
import { useToast } from "@/hooks/use-toast";
import { useUrlState } from "@/hooks/useUrlState";
import { useReadyMark } from "@/lib/perfMarks";
import { ruleActionMessage } from "@/lib/ruleActionMessage";
import { useRuleActionUndo } from "@/lib/useRuleActionUndo";
import { scoped, amexSummaryMatches } from "@/lib/queryState";
import { amexSummaryParams, amexAllScope, CARDS_LIST_LIMIT } from "@/pages/amexQueries";
import { relevantAmexPlaidItemIds } from "@/pages/amexPlaidScope";
import { modeParam, monthParam, pickParam } from "@/lib/ledgerUrl";
import { monthFirstISO } from "@/components/account-page";
import { addDaysISO, householdDayOfAt, householdToday } from "@/lib/householdDay";
import { cardsPeriodOf, cardsPeriodLabel, chargeBars, shiftCardsAnchor } from "@/lib/cardsPeriod";
import { displayAmount, formatDisplayAmount } from "@/lib/amountDisplay";
import type { RangeMode } from "@/lib/timeRange";
import { shortDate } from "@/lib/dates";
import { Clickable } from "@/components/details/Clickable";
import { useDetails } from "@/components/details/useDetails";
import { amexRowsSource, dayTitle, type AmexRowsBucket } from "@/components/details/amexRowsSource";
import { needsYouRowsSource, noun, piecesSource, withRemainder } from "@/components/details/clickInSources";
import { nameWithMask } from "@/lib/accountIdentity";
import { PlaidAddAccountButton } from "@/components/plaid-add-account-button";
import { cardChipOptions, distinctCardNames } from "@/lib/cardsLayout";

/**
 * ⭐ CARDS (Stage 4, mockup 04): one page for every card, in place of the per-card pages.
 *
 * Left: what is owed (the combined figure and each card: balance, APR, statement or minimum, how it is paid), and what
 * was charged this period by day. Right: the charges of both cards in one list, with a Both / each-card filter.
 *
 * Every figure is an existing answer: `GET /amex/summary` (owed, charged, charged per day, paid, refunds, the cards and
 * their pay modes), the debt rows (APR, statement, minimum), the transaction list (bounded: one period, 100 rows at most).
 * No tag is shown or asked for; a row takes a category and nothing else.
 */

const LIST_LIMIT = CARDS_LIST_LIMIT;
/** Phone: tighter cells (the table stays whole at 390 px); from `sm` up the shared table padding. */
const cell = `${td} !px-1.5 sm:!px-4 md:!px-3`;
/** Phone: the category cell keeps room for a whole category name (the select fills it), so it never clips. */
const catCell = `${cell} min-w-[7.5rem] min-[380px]:min-w-[8.5rem] sm:min-w-0 md:!px-2`;
const cellNum = `${tdNum} !px-1.5 sm:!px-4 md:!px-3`;
const head = `${th} !px-1.5 sm:!px-4 md:!px-3`;
const SHOWN_FIRST = 13;
const MODES: ReadonlyArray<{ value: RangeMode; label: string }> = [
  { value: "wk", label: "Week" },
  { value: "mo", label: "Month" },
  { value: "yr", label: "Year" },
];
const MODE_WORD: Record<RangeMode, string> = { wk: "week", mo: "month", yr: "year" };

export default function CardsPage() {
  const cardNames = useCardNames();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { offerBulkRecategorize, previewDialog } = useBulkRecategorizePrompt();
  const buildRuleUndoAction = useRuleActionUndo();
  const [splitTx, setSplitTx] = useState<Transaction | null>(null);
  const today = householdToday();

  // The view lives in the address: Week / Month / Year and the card (`?card=` from the old per-card links).
  // A link to one row (`?tx=`, with its `?month=` and `?card=`) opens that month: a week would hide an earlier row.
  const [rowLink] = useState(currentRowDeepLink);
  const [mode, setMode] = useUrlState<RangeMode>("mode", modeParam, () => (rowLink.tx ? "mo" : "wk"));
  const [cardFilter, setCardFilter] = useUrlState<string>("card", pickParam, "all", { push: true });
  // A link from Budget (`?month=YYYY-MM-01`) opens that month.
  const [anchor, setAnchor] = useState<string>(() => {
    const raw = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("month");
    const m = monthParam.read(raw);
    return m ? monthFirstISO(m) : today;
  });
  const period = useMemo(() => cardsPeriodOf(mode, anchor), [mode, anchor]);
  // The left arrow stops at the first period the summary can answer (it refuses one ending before tracking began).
  const prevBlocked = cardsPeriodOf(mode, shiftCardsAnchor(mode, anchor, -1)).to < TRACKING_START;
  const nextBlocked = shiftCardsAnchor(mode, anchor, 1) > today && cardsPeriodOf(mode, shiftCardsAnchor(mode, anchor, 1)).from > today;

  // ── Figures: the summary of every card (the cards, owed) and, with one card picked, that card's own.
  const paramsAll = amexSummaryParams("all", period);
  const allRaw = useGetAmexSummary(paramsAll, { query: { queryKey: getGetAmexSummaryQueryKey(paramsAll) } });
  const all = scoped(allRaw, (s) => amexSummaryMatches(s, paramsAll)).data;
  const paramsOne = amexSummaryParams(cardFilter, period);
  const oneRaw = useGetAmexSummary(paramsOne, {
    query: { queryKey: getGetAmexSummaryQueryKey(paramsOne), enabled: cardFilter !== "all" },
  });
  const one = cardFilter === "all" ? undefined : scoped(oneRaw, (s) => amexSummaryMatches(s, paramsOne)).data;
  const charged = cardFilter === "all" ? all : one;
  useReadyMark("h2:page-ready:/amex", all !== undefined);

  // Largest balance first (an unknown balance last), as the mockup lists them.
  const cards = useMemo(
    () => [...(all?.scope.cards ?? [])].sort((a, b) => (b.owed == null ? -1 : Number(b.owed)) - (a.owed == null ? -1 : Number(a.owed))),
    [all],
  );
  const { data: debts } = useListDebts();
  const { data: payoff } = useGetAmexWeeklyPayoff();
  const { data: plaidItems } = useListPlaidItems();
  const { data: categories } = useListCategories();
  const debtById = useMemo(() => new Map((debts ?? []).map((d) => [d.id, d] as const)), [debts]);
  const maxOwed = cards.reduce((m, c) => Math.max(m, c.owed == null ? 0 : Number(c.owed)), 0);
  // Two cards can share a last four: every place that names a card uses its NAME (told apart if two read alike).
  const cardName = useMemo(() => distinctCardNames(cards), [cards]);
  const nameOf = (c: (typeof cards)[number]) => cardName.get(c.accountId) ?? c.name;
  // The Card column keeps its small width for short names; a long name gets a wider (still capped) column, the merchant gives way.
  const wideCardCol = [...cardName.values()].some((n) => n.length > 6);

  // ── The charges: one bounded read of the period (newest first), by card when one is picked.
  const listParams = useMemo(
    () => ({
      limit: LIST_LIMIT,
      from: period.from,
      to: period.to,
      ...(cardFilter === "all" ? (amexAllScope() as { source: string }) : { plaidAccountId: cardFilter }),
    }),
    [period, cardFilter],
  );
  const listQ = useListTransactions(listParams, { query: { queryKey: getListTransactionsQueryKey(listParams) } });
  const rows = listQ.isPlaceholderData ? undefined : listQ.data;
  // (Every click glides) a period or card switch holds the old picture until this page's answers land, then cross-fades.
  const everShown = useRef(false);
  if (all !== undefined && rows !== undefined) everShown.current = true;
  useSwapDim(everShown.current && (all === undefined || rows === undefined));
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [mode, anchor, cardFilter]);

  const shown = rows ? (showAll ? rows : rows.slice(0, SHOWN_FIRST)) : [];

  // ── The row a link names: in the list (opened to "Show all" when it is past the first 13); if the month's 100 rows
  // do not hold it, look for it a week at a time (each a bounded read) and open the week that does.
  const linkTx = rowLink.tx;
  const linkIdx = linkTx && rows ? rows.findIndex((t) => t.id === linkTx) : -1;
  useEffect(() => {
    if (linkIdx >= SHOWN_FIRST) setShowAll(true);
  }, [linkIdx]);
  const [searching, setSearching] = useState(false);
  const searchedRef = useRef(false);
  useEffect(() => {
    if (!linkTx || !rows || linkIdx >= 0 || rows.length < LIST_LIMIT || searchedRef.current) return;
    searchedRef.current = true;
    setSearching(true);
    void (async () => {
      try {
        const scope = cardFilter === "all" ? (amexAllScope() as { source: string }) : { plaidAccountId: cardFilter };
        for (let from = period.from; from <= period.to; from = addDaysISO(from, 7)) {
          const to = addDaysISO(from, 6) > period.to ? period.to : addDaysISO(from, 6);
          const params = { limit: LIST_LIMIT, from, to, ...scope };
          const got = await qc.fetchQuery({ queryKey: getListTransactionsQueryKey(params), queryFn: () => listTransactions(params) });
          const hit = got.find((t) => t.id === linkTx);
          if (hit) {
            setMode("wk");
            setAnchor(hit.occurredOn.slice(0, 10));
            return;
          }
        }
      } catch {
        /* the link is dropped by the hook once the list has loaded and the row is not there */
      } finally {
        setSearching(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkTx, rows, linkIdx]);
  const focusId = useTxDeepLink({
    ready: rows !== undefined,
    rowTestIds: (id) => [`row-amex-${id}`],
    loaded: ledgerLoaded(listQ) && !searching,
    scopeKey: cardFilter,
    deps: [shown.length],
  });

  // ── Needs you: this page's own share of the inbox (the card rows); the top bar keeps the whole count.
  const needsYou = useReviewInboxSplit()?.card ?? null;
  // The orange "Pick a category" is the count's own set, never a row's own fields (`useNeedsYouMark`).
  const counted = useNeedsYouMark();

  // ── Writes (the existing mutations).
  const updateTx = useUpdateTransaction();
  const bulkUpdateTx = useBulkUpdateTransactions();
  const categoryById = useMemo(() => new Map((categories ?? []).map((c) => [c.id, c] as const)), [categories]);
  const uncategorizedId = useMemo(() => (categories ?? []).find((c) => c.name === "Uncategorized")?.id ?? null, [categories]);
  const invalidate = (months: Iterable<string> = []) => {
    void qc.invalidateQueries({ queryKey: ["/api/amex/summary"] });
    void qc.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
    for (const m of new Set(months)) void qc.invalidateQueries({ queryKey: getGetBudgetMonthQueryKey(m) });
  };
  const monthOf = (d: string) => `${d.slice(0, 7)}-01`;

  const setCategory = async (t: Transaction, categoryId: string | null) => {
    try {
      const updated = await updateTx.mutateAsync({ id: t.id, data: { categoryId } });
      invalidate([monthOf(t.occurredOn)]);
      if (!categoryId) return;
      const words = ruleActionMessage(updated.ruleAction);
      if (words) {
        const made = toast({ title: "Categorized", description: words });
        const undo = buildRuleUndoAction(updated.ruleAction, made.id);
        if (undo) made.update({ id: made.id, action: undo });
      }
      // The auto-learn flow may offer "apply to past charges?" (the same prompt as Register).
      const repointed: RepointedRule[] = updated.repointedRules ?? [];
      for (const rule of repointed) {
        const r = bulkRuleFromRepointed(rule, rule.toCategoryId ? categoryById.get(rule.toCategoryId)?.name : undefined);
        if (r) offerBulkRecategorize(r);
      }
      const created = bulkRuleFromRuleAction(
        updated.ruleAction,
        updated.ruleAction?.toCategoryId ? categoryById.get(updated.ruleAction.toCategoryId)?.name : undefined,
      );
      if (created) offerBulkRecategorize(created);
    } catch (e) {
      toast({ title: "Couldn't update category", description: (e as Error).message, variant: "destructive" });
    }
  };
  const setFlag = (t: Transaction, data: { isTransfer: false } | { isExternalCardPayment: boolean }) =>
    updateTx.mutate({ id: t.id, data }, { onSuccess: () => invalidate([monthOf(t.occurredOn)]) });
  const setReviewed = async (t: Transaction, next: boolean) => {
    try {
      await bulkUpdateTx.mutateAsync({ data: { ids: [t.id], patch: { reviewed: next } } });
      invalidate();
    } catch (e) {
      toast({ title: "Couldn't update", description: (e as Error).message, variant: "destructive" });
    }
  };

  // Bulk category change.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const visible = new Set(shown.map((t) => t.id));
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [shown]);
  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allShownSelected = shown.length > 0 && shown.every((t) => selected.has(t.id));
  const bulkCategory = async (categoryId: string) => {
    const ids = [...selected];
    if (ids.length === 0 || !categoryId) return;
    try {
      const res = await bulkUpdateTx.mutateAsync({ data: { ids, patch: { categoryId } } });
      const ok = new Set(res.results.filter((r) => r.ok).map((r) => r.id));
      const failed = ids.length - ok.size;
      invalidate(shown.filter((t) => ok.has(t.id)).map((t) => monthOf(t.occurredOn)));
      setSelected(new Set(ids.filter((id) => !ok.has(id))));
      toast({
        title: failed === 0 ? `Updated ${ok.size}` : `Updated ${ok.size}, ${failed} failed`,
        ...(failed > 0 ? { variant: "destructive" as const } : {}),
      });
    } catch (e) {
      toast({ title: "Couldn't update", description: (e as Error).message, variant: "destructive" });
    }
  };

  // Row details and the balance history open in place.
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [historyCard, setHistoryCard] = useState<string | null>(null);
  const { data: historyAll } = useListDebtBalanceHistory({ query: { enabled: historyCard != null } as never });

  // The card's reconnect banner, scoped to the items that own these cards.
  const scopedItems = useMemo(() => {
    const debtRows = cards.map((c) => debtById.get(c.debtId ?? "")?.plaidAccountId).filter((x): x is string => !!x);
    const ids = new Set(relevantAmexPlaidItemIds(plaidItems, cards.map((c) => c.accountId), debtRows));
    return (plaidItems ?? []).filter((it) => ids.has(it.id));
  }, [plaidItems, cards, debtById]);

  const refreshAfterAdd = async () => {
    await qc.invalidateQueries({ queryKey: getListDebtsQueryKey() });
    await qc.invalidateQueries({ queryKey: getGetAmexWeeklyPayoffQueryKey() });
    void qc.invalidateQueries({ queryKey: ["/api/amex/summary"] });
  };

  const bars = charged ? chargeBars(mode, charged.purchasesByDay) : [];
  // ⭐ Click-in: each figure of "Charged this week" opens the rows it is made of (GET /amex/summary/rows).
  const details = useDetails();
  const chargedSource = (bucket: AmexRowsBucket, day?: string) =>
    amexRowsSource({
      accountId: cardFilter,
      period,
      mode,
      bucket,
      ...(day ? { day } : {}),
      expectedCount: day
        ? charged?.purchasesByDay.find((d) => d.date === day)?.count
        : charged?.[bucket === "purchases" ? "purchases" : bucket === "payments" ? "payments" : "refunds"].count,
    });
  const owedTotal = all?.owed.current ?? null;
  // (click-in 2) The owed figure opens the cards it is made of (each card's own balance); a balance the page could not read is a
  // plainly named piece, so the list always adds up to the figure.
  const owedSource = () =>
    piecesSource({
      id: `cards-owed:${owedTotal}`,
      title: "What makes the owed figure",
      noun: noun("card"),
      empty: "No card balance is read yet.",
      pieces: withRemainder(
        // A card's own balance, or a plain dash when it could not be read (never $0.00).
        cards.map((c) =>
          c.owed == null
            ? { key: c.accountId, label: `${nameWithMask(nameOf(c), c.mask)}: balance not read`, value: null }
            : { key: c.accountId, label: nameWithMask(nameOf(c), c.mask), value: String(c.owed) },
        ),
        owedTotal ?? "0",
        // The gap is only ever a card's credit taken off the combined total (each card shows what it owes, never below zero), or an unread balance.
        cards.some((c) => c.owed == null) ? "Balance not read on a card" : "Card credit, taken off the total",
      ),
      columns: { amount: "Owed" },
      total: owedTotal ?? "0",
    });
  const owedOn = all?.owed.asOf ? shortDate(householdDayOfAt(all.owed.asOf)) : null;

  const dataTestId = "amex-page";
  return (
    <div className="space-y-4" data-testid={dataTestId}>
      <Collapse open={scopedItems.length > 0}>
        <PlaidReauthBannerView items={scopedItems} />
      </Collapse>
      <PostLinkProgressBanner viewTransactionsPath="/amex" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        {/* ── Left: owed, then charged this period. */}
        <div className="grid content-start gap-4">
          <Card hero data-testid="cards-owed">
            <Label>Owed</Label>
            {owedTotal != null ? (
              <Clickable
                label={"Show the cards behind it"}
                onOpen={(el) => details.open(owedSource(), el)}
                onWarm={() => details.warm(owedSource())}
                className="-mx-2 mb-4 mt-2.5 min-h-0 min-w-0 justify-start px-2 hover:bg-hero-chip focus-visible:ring-hero-ink/70"
                data-testid="cards-owed-open"
              >
                <BigNumber as="span" value={whole(owedTotal)} unit={owedOn} data-testid="cards-owed-total" />
              </Clickable>
            ) : (
              <BigNumber className="mb-4 mt-2.5" value={whole(owedTotal)} unit={owedOn} data-testid="cards-owed-total" />
            )}
            <GlideHeight hold={all === undefined}>
            <div className="space-y-4">
              {cards.map((c) => {
                const debt = c.debtId ? debtById.get(c.debtId) : undefined;
                const payoffCard = payoff?.cards?.find((p) => p.accountId === c.accountId);
                return (
                  <OwedCardLine
                    key={c.accountId}
                    card={c}
                    name={nameOf(c)}
                    debt={debt}
                    max={maxOwed}
                    historyOpen={historyCard === c.accountId}
                    onToggleHistory={() => setHistoryCard((h) => (h === c.accountId ? null : c.accountId))}
                    addNode={payoffCard ? <AddToAvalanche card={payoffCard} onCreated={refreshAfterAdd} /> : undefined}
                    history={
                      <BalanceHistory
                        entries={c.debtId ? (historyAll ?? []).filter((e) => e.debtId === c.debtId) : []}
                        current={c.owed}
                      />
                    }
                  />
                );
              })}
            </div>
            </GlideHeight>
            <div className={`${cards.length > 0 ? "mt-4 border-t border-hero-grid pt-4" : "mt-4"}`}>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2" data-testid="cards-connect">
                <PlaidLinkButton label="Connect a card" viewTransactionsPath="/amex" inlineProgress={false} />
                {/* A bank that is already linked: add its new card or account to the SAME link (update mode). */}
                {scopedItems.map((it) => (
                  <PlaidAddAccountButton
                    key={it.id}
                    itemId={it.id}
                    institutionName={it.institutionName}
                    label={scopedItems.length > 1 && it.institutionName ? `Add another account from ${it.institutionName}` : "Add another account from this bank"}
                    className="press text-label font-medium text-hero-ink underline underline-offset-4 disabled:opacity-55"
                    data-testid={`cards-add-account-${it.id}`}
                  />
                ))}
              </div>
            </div>
          </Card>

          <Card data-testid="cards-charged">
            <Label>Charged this {MODE_WORD[mode]}</Label>
            {(() => {
              const n = charged?.purchases.count ?? 0;
              return (
                <Clickable
                  label={`Show the ${n} ${n === 1 ? "charge" : "charges"} this ${MODE_WORD[mode]}`}
                  onOpen={(el) => details.open(chargedSource("purchases"), el)}
                  onWarm={() => details.warm(chargedSource("purchases"))}
                  className="-mx-2 mb-3 mt-1.5 justify-start px-2 py-1"
                  data-testid="cards-charged-open"
                >
                  <MediumNumber
                    as="span"
                    value={whole(charged?.purchases.amount)}
                    unit={charged ? `${charged.purchases.count} ${charged.purchases.count === 1 ? "charge" : "charges"}` : null}
                  />
                </Clickable>
              );
            })()}
            <ChargeBars
              bars={bars}
              onOpenDay={(bar, el) => details.open(chargedSource("purchases", bar.key), el)}
              onWarmDay={(bar) => details.warm(chargedSource("purchases", bar.key))}
              dayLabel={(bar) => `Show the charges on ${dayTitle(bar.key)}`}
            />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {(["payments", "refunds"] as const).map((bucket) => {
                const n = charged?.[bucket].count ?? 0;
                const noun = bucket === "payments" ? (n === 1 ? "payment" : "payments") : n === 1 ? "refund" : "refunds";
                return (
                  <Clickable
                    key={bucket}
                    label={`Show the ${n} ${noun} this ${MODE_WORD[mode]}`}
                    onOpen={(el) => details.open(chargedSource(bucket), el)}
                    onWarm={() => details.warm(chargedSource(bucket))}
                    className="rounded-full"
                    data-testid={`cards-${bucket}-open`}
                  >
                    <Chip>
                      {bucket === "payments" ? "Paid" : "Refunds"} {whole(charged?.[bucket].amount)}
                    </Chip>
                  </Clickable>
                );
              })}
            </div>
          </Card>
        </div>

        {/* ── Right: the charges of both cards. */}
        <Card bare className="px-3 pb-2 pt-4 md:px-6" data-testid="cards-list">
          <div className="flex items-start justify-between gap-x-3 pb-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
              <ChoiceChips
                ariaLabel="Card"
                value={cardFilter}
                onChange={(v) => swapUntilReady(() => setCardFilter(v))}
                options={cardChipOptions(cards).map((o) => ({
                  value: o.value,
                  label: (
                    <span title={o.label} className="block max-w-[11rem] truncate">
                      {o.label}
                    </span>
                  ),
                }))}
              />
              <ChoiceChips ariaLabel="Range" value={mode} onChange={(v) => swapUntilReady(() => setMode(v))} options={MODES} />
              <div className="flex items-center gap-1" role="group" aria-label="Period">
                <button
                  type="button"
                  aria-label="Earlier"
                  disabled={prevBlocked}
                  onClick={() => swapUntilReady(() => setAnchor((a) => shiftCardsAnchor(mode, a, -1)))}
                  className="press rounded-full bg-chip-bg px-2.5 py-1 text-micro font-medium text-foreground hover:bg-chrome-press disabled:opacity-40"
                >
                  ‹
                </button>
                <span className="fig px-1 text-micro font-medium text-foreground" data-testid="cards-period">
                  {cardsPeriodLabel(mode, period)}
                </span>
                <button
                  type="button"
                  aria-label="Later"
                  disabled={nextBlocked}
                  onClick={() => swapUntilReady(() => setAnchor((a) => shiftCardsAnchor(mode, a, 1)))}
                  className="press rounded-full bg-chip-bg px-2.5 py-1 text-micro font-medium text-foreground hover:bg-chrome-press disabled:opacity-40"
                >
                  ›
                </button>
              </div>
            </div>
            {needsYou != null && needsYou > 0 ? (
              <Clickable
                label={"Show the charges"}
                onOpen={(el) => details.open(needsYouRowsSource({ expectedCount: needsYou }), el)}
                onWarm={() => details.warm(needsYouRowsSource({ expectedCount: needsYou }))}
                className="min-h-0 min-w-0 shrink-0 rounded-full hover:bg-transparent hover:ring-2 hover:ring-brand-navy/25"
                data-testid="cards-needs-you-open"
              >
                <Chip tone="bad" data-testid="cards-needs-you">
                  {needsYouWords(needsYou)}
                </Chip>
              </Clickable>
            ) : null}
          </div>

          <Collapse open={selected.size > 0}>
            <div className="mb-2 flex flex-wrap items-center gap-3 rounded-full bg-chip-bg px-4 py-2" data-testid="amex-bulk-bar">
              <span className="fig text-micro font-medium text-foreground">{selected.size} selected</span>
              <CategoryChooser
                value=""
                placeholder="Set category"
                ariaLabel="Set category for the selected charges"
                categories={categories}
                onChange={(v) => void bulkCategory(v)}
              />
              <button type="button" className="press text-micro font-medium text-brand-navy underline" onClick={() => setSelected(new Set())}>
                Clear
              </button>
            </div>
          </Collapse>

          <div className="overflow-x-auto">
            <table className={`${table} table-fixed`}>
              <thead>
                <tr>
                  <th scope="col" className={`${th} w-6 !px-1 sm:w-8`}>
                    <Checkbox
                      aria-label="Select all shown"
                      checked={allShownSelected}
                      onCheckedChange={(v) => setSelected(v === true ? new Set(shown.map((t) => t.id)) : new Set())}
                    />
                  </th>
                  <th scope="col" className={`${head} hidden sm:table-cell sm:w-24 md:w-20`}>Date</th>
                  <th scope="col" className={head}>Merchant</th>
                  <th scope="col" className={`${head} hidden md:table-cell ${wideCardCol ? "md:w-28" : "md:w-20"}`}>Card</th>
                  <th scope="col" className={`${head} min-[380px]:w-40 sm:w-48 md:w-72`}>Category</th>
                  <th scope="col" className={`${head} w-24 text-right sm:w-28 ${wideCardCol ? "md:w-24" : ""}`}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows === undefined && listQ.isLoading ? (
                  <tr>
                    <td colSpan={6} className={`${td} text-secondary-ink`}>…</td>
                  </tr>
                ) : shown.length === 0 ? (
                  <tr>
                    <td colSpan={6} className={`${td} text-secondary-ink`}>{rows ? "No charges" : "—"}</td>
                  </tr>
                ) : (
                  shown.map((t) => {
                    const day = shortDate(t.occurredOn.slice(0, 10));
                    const merchant = cardNames.inLabel(t.displayName || t.description);
                    const noCategory = !t.categoryId || t.categoryId === uncategorizedId;
                    const open = openRow === t.id;
                    return (
                      <Fragment key={t.id}>
                        <tr
                          data-testid={`row-amex-${t.id}`}
                          data-focused={focusId === t.id ? "true" : undefined}
                          className={focusId === t.id ? "outline outline-2 -outline-offset-2 outline-brand-fill" : undefined}
                        >
                          <td className={`${td} !px-1`}>
                            <Checkbox
                              aria-label={`Select ${merchant}`}
                              checked={selected.has(t.id)}
                              onCheckedChange={() => toggleOne(t.id)}
                            />
                          </td>
                          <td className={`${cell} hidden whitespace-nowrap sm:table-cell`}>{day}</td>
                          <td className={cell}>
                            <button
                              type="button"
                              aria-expanded={open}
                              onClick={() => setOpenRow(open ? null : t.id)}
                              data-testid={`cards-row-toggle-${t.id}`}
                              title={merchant}
                              className="press block max-w-[6rem] truncate text-left font-medium text-foreground sm:max-w-full"
                            >
                              {merchant}
                            </button>
                            {t.pending ? <span className="mt-0.5 hidden sm:block"><Chip>Pending</Chip></span> : null}
                            <span className="block text-micro text-secondary-ink sm:hidden">
                              {day}
                              {t.pending ? " · Pending" : ""}
                            </span>
                          </td>
                          <td
                            className={`${cell} hidden overflow-hidden text-ellipsis whitespace-nowrap text-secondary-ink md:table-cell`}
                            title={(t.plaidAccountId && cardName.get(t.plaidAccountId)) || undefined}
                            data-testid={`card-cell-${t.id}`}
                          >
                            {(t.plaidAccountId && cardName.get(t.plaidAccountId)) || ""}
                          </td>
                          <td className={catCell}>
                            <CategoryChooser
                              value={noCategory ? "" : (t.categoryId ?? "")}
                              unsure={counted(t.id)}
                              ariaLabel={`Category for ${merchant}`}
                              categories={categories}
                              direction={directionOfAmount(displayAmount(t.amount, null, t.source))}
                              amount={displayAmount(t.amount, null, t.source)}
                              onChange={(v) => void setCategory(t, v || null)}
                              className={`w-full sm:w-36 md:w-full ${counted(t.id) ? "!ring-bad" : ""}`}
                            />
                          </td>
                          <td className={`${cellNum} whitespace-nowrap font-medium`} data-testid={`amount-${t.id}`}>
                            {formatDisplayAmount(displayAmount(t.amount, null, t.source))}
                          </td>
                        </tr>
                        <CollapseRow open={open} colSpan={5} cellClassName="border-b border-brand-line">
                          <RowMore
                            t={t}
                            disabled={updateTx.isPending}
                            onSplit={() => setSplitTx(t)}
                            onClearTransfer={() => setFlag(t, { isTransfer: false })}
                            onSetExternal={(v) => setFlag(t, { isExternalCardPayment: v })}
                            onSetReviewed={(next) => void setReviewed(t, next)}
                          />
                        </CollapseRow>
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {rows && rows.length > 0 ? (
            <div className="flex items-center justify-between border-t border-brand-line py-3 text-micro text-secondary-ink">
              <span className="fig">
                {shown.length} of {rows.length}
                {rows.length >= LIST_LIMIT ? "+" : ""}
              </span>
              {rows.length > SHOWN_FIRST ? (
                <button type="button" className="press font-medium text-brand-navy" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? "Show fewer" : "Show all"}
                </button>
              ) : null}
            </div>
          ) : null}
        </Card>
      </div>
      {details.node}
      <SplitByCategoryHost tx={splitTx} categories={categories ?? []} onClose={() => setSplitTx(null)} />
      {previewDialog}
    </div>
  );
}

