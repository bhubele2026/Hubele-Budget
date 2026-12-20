import { FadeSwap } from "@/components/fade-swap";
import { rowExitRef } from "@/lib/motion-page";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListCategorizationReviewQueryKey,
  getListCategoriesQueryKey,
  useListCategories,
  useUpdateTransaction,
  useUpsertForecastResolution,
  type Category,
  type ForecastResolutionReplaced,
  type Transaction,
} from "@workspace/api-client-react";
import {
  undoForecastResolution,
  useAcceptCategorizationDecision,
  useCorrectCategorizationDecision,
  useSkipCategorizationDecision,
  useUndoCategoryDecision,
  type BankingReviewPlanned,
  type ReviewResolution,
} from "@workspace/api-client-react/features";
import { CategoryPickerDialog } from "@/components/review/CategoryPickerDialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toastWithActions } from "@/components/ui/action-toast";
import { toast } from "@/hooks/use-toast";
import { useCategoryFollowUps } from "@/hooks/useCategoryFollowUps";
import { formatDisplayAmount } from "@/lib/amountDisplay";
import { shortDateOfInstant } from "@/lib/dates";
import { householdToday } from "@/lib/householdDay";
import { AddBillFromRowDialog, seedFromBankRow, type AddBillSeed } from "@/components/add-bill-from-row-dialog";
import { isTyping } from "@/lib/reviewQueue";
import { cn } from "@/lib/utils";
import { CategoryChooser } from "@/components/category-chooser";
import { directionOfAmount } from "@/lib/categoryGroups";
import { btnLink, btnSecondarySm, btnSm, Card, cents, ChoiceSelect, Chip, emptyNote } from "@/ui";
import { useCardNames } from "@/hooks/use-card-names";
import { useReviewInboxCount } from "@/hooks/useReviewInboxCount";
import { ProposedFixes } from "./ProposedFixes";
import { getAutoDoneQueryKey, getNeedsYouQueryKey, planOccurrenceOf, useAutoDone, useNeedsYou, type AutoDoneItem, type NeedsYouItem } from "./needsYouApi";
import { TxDrawer, type DrawerRow } from "./TxDrawer";
import { dayWords } from "./words";
import { useReadyMark } from "@/lib/perfMarks";
import { mask as maskOf, nameWithMask } from "@/lib/accountIdentity";

/**
 * ⭐ NEEDS YOU — Banking's one task list (owner, 2026-11-12: "it isn't clear to
 * me how to reconcile and categorize the banking window at all").
 *
 * H2 matches and files the rows it is sure of on its own. What is left is here,
 * oldest first, each with H2's suggested answer and two buttons:
 *   - OK     takes the suggestion: a match writes ONE answer (POST /forecast/resolutions,
 *            matched, with Undo); a category accepts the review item (POST
 *            /categorization/review/:id/accept, with Undo and "Apply to N similar").
 *   - Change opens the right picker: a planned item, "Not a planned payment" or "Add as a
 *            bill" for a match; the category picker for a category.
 * A row with no suggestion has OK off and Change first. Keys: j / k move, Enter = OK,
 * c = Change. A click on the row opens it in place (the drawer): nothing navigates away.
 * An answered row leaves at once; if the server refuses, it comes back with a notice.
 *
 * Every figure is the server's string.
 */

export const NEEDS_YOU_HINT = "Keys: j / k move, a or Enter OK, c change, s skip.";

/** (2026-11-12) The list's columns on a desktop — the head row and every row share this one track list. */
/** The least a row's name gets (px) before the picker takes its width. */
const NY_NAME_MIN = 220;
/** ...and the most it grows to for a long one (px). */
const NY_NAME_MAX = 380;
// Two rows (name and amount, then picker and OK) until the list itself is wide enough (a container query, not the window) to give the picker the width of its longest label beside the name: no picker text is clipped.
const NY_GRID = "grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 @4xl:grid-cols-[3.5rem_minmax(0,1fr)_var(--ny-pick,15rem)_6.5rem_3.5rem] @4xl:gap-x-4";

const accountOf = (i: NeedsYouItem) => nameWithMask(i.accountName, i.mask);
/** The suggestion in words (its label is written to follow "Looks like "), else why it waits — for the drawer and the
 *  OK button's name. */
const thinkWords = (i: NeedsYouItem) => (i.suggestion ? `Looks like ${i.suggestion.label}` : i.reason);
/** (Fewer words, 2026-11-12) The row's own line says only what its columns do not: the planned payment a match points
 *  at, or a category other than the one shown. No suggestion → nothing (the state badge says it waits). */
const rowWords = (i: NeedsYouItem): string | null =>
  !i.suggestion || (i.kind === "category" && i.suggestion.label === i.categoryName) ? null : thinkWords(i);
/** The drawer's lines: the reason in full, and the suggestion only when the reason does not already say it. */
const drawerWords = (i: NeedsYouItem): string[] =>
  i.suggestion && !/looks like/i.test(i.reason) ? [thinkWords(i), i.reason] : [i.reason];

/**
 * "See them": what H2 matched and filed on its own (GET /banking/auto-done), newest first, each with Undo. A match is
 * taken back through its answer's own undo (and the auto-sort never matches that row again); a category goes back to
 * the review queue through its decision's undo.
 */
function AutoDoneList() {
  const q = useAutoDone(true);
  const qc = useQueryClient();
  const undoDecision = useUndoCategoryDecision();
  const [undone, setUndone] = useState<Set<string>>(() => new Set());
  const undo = async (it: AutoDoneItem) => {
    try {
      if (it.kind === "match") await undoForecastResolution(it.undoId, { restore: [] });
      else await undoDecision.mutateAsync({ id: it.undoId });
      setUndone((s) => new Set(s).add(it.undoId));
      toast({ title: it.kind === "match" ? "Undone. It is back in Needs you." : "Put back. It is back in Needs you." });
    } catch {
      toast({ title: "Couldn't undo that. Nothing was changed.", variant: "destructive" });
    }
    void qc.invalidateQueries({ queryKey: getAutoDoneQueryKey() });
    // An answer moves rows on many screens: everything is marked stale, what is on screen refetches.
    void qc.invalidateQueries();
  };
  if (!q.data) {
    return q.isError ? (
      <p className="text-label text-neutral-700" role="alert">
        Couldn't load what H2 sorted.{" "}
        <button type="button" className={btnLink} onClick={() => void q.refetch()}>Try again</button>
      </p>
    ) : (
      <div className="skeleton h-12 w-full rounded-card" aria-busy="true" />
    );
  }
  if (q.data.items.length === 0) return <p className="text-label text-neutral-600" data-testid="ny-autodone-none">Nothing H2 sorted is left to show.</p>;
  return (
    <>
      <ul className="panel list-none divide-y divide-brand-line p-0" data-testid="ny-autodone-items">
        {q.data.items.map((it) => {
          const gone = undone.has(it.undoId);
          return (
            <li key={`${it.kind}:${it.undoId}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2" data-testid="ny-autodone-item">
              <span className="min-w-0">
                <span className="text-body text-foreground">{it.kind === "match" ? `Matched to ${it.label}` : `Filed under ${it.label}`}</span>
                <span className="ml-2 text-micro text-neutral-600">{shortDateOfInstant(it.at)}</span>
              </span>
              {gone ? (
                <span className="chip gray">Undone</span>
              ) : (
                <button type="button" className={btnLink} onClick={() => void undo(it)} data-testid={`ny-autodone-undo-${it.undoId}`}>
                  Undo
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {q.data.truncated ? <p className="mt-1 text-micro text-neutral-600">Showing the newest {q.data.items.length}.</p> : null}
    </>
  );
}
const shortDay = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? dayWords(iso.slice(0, 10)) : iso);

/** The planned occurrences a row may be matched to: those not already paid by another row. */
export function matchCandidates(planned: readonly BankingReviewPlanned[] | undefined, amount: string): BankingReviewPlanned[] {
  const out = Number(amount) < 0;
  return (planned ?? []).filter((p) => {
    if (p.fate === "matched" || p.fate === "partial") return false;
    if (p.planned == null) return true;
    return Number(p.planned) < 0 === out;
  });
}

function canOk(i: NeedsYouItem): boolean {
  const s = i.suggestion;
  if (!s) return false;
  if (i.kind === "match") return planOccurrenceOf(s) != null;
  return !!(s.reviewItemId || s.categoryId);
}

/** "Change" for a match: which planned item it is, or not a planned payment at all. */
function MatchChangeDialog({
  item,
  planned,
  onClose,
  onPick,
  onUnplanned,
}: {
  item: NeedsYouItem | null;
  planned: readonly BankingReviewPlanned[] | undefined;
  onClose: () => void;
  onPick: (p: BankingReviewPlanned) => void;
  onUnplanned: () => void;
}) {
  const options = item ? matchCandidates(planned, item.amount) : [];
  const reviewHref = item ? `/review?month=${item.date.slice(0, 7)}` : "/review";
  return (
    <Dialog open={item != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto" data-testid="ny-match-picker">
        <DialogHeader>
          <DialogTitle>Which planned item is this?</DialogTitle>
          <DialogDescription>
            {item ? `${item.name} · ${formatDisplayAmount(Number(item.amount))} · ${dayWords(item.date)}` : ""}
          </DialogDescription>
        </DialogHeader>
        {options.length ? (
          <ul className="divide-y divide-brand-line" data-testid="ny-plan-options">
            {options.map((p) => (
              <li key={p.key}>
                <button
                  type="button"
                  className="press flex min-h-10 w-full items-center justify-between gap-3 rounded-control px-1 py-2 text-left text-body text-brand-navy hover:bg-platinum-3"
                  onClick={() => onPick(p)}
                  data-testid="ny-plan-option"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.label}</span>
                    <span className="block text-micro text-neutral-600">{p.direction === "in" ? "Expected" : "Due"} {dayWords(p.scheduledDate)}</span>
                  </span>
                  {p.planned != null ? <span className="fig shrink-0 text-label">{formatDisplayAmount(Math.abs(Number(p.planned)))}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={emptyNote} data-testid="ny-plan-none">No planned items are open in this range.</p>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-brand-line pt-3">
          <button type="button" className={btnSecondarySm} onClick={onUnplanned} data-testid="ny-unplanned">
            Not a planned payment
          </button>
          <Link href={reviewHref} className={btnLink} data-testid="ny-add-bill">
            Add as a bill (in Review)
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** (Stage 3) The picker's short name for a planned item: the planned list's label, else read out of the server's sentence. */
export function shortMatchLabel(s: { label: string; planOccurrenceId?: string }, planned: readonly BankingReviewPlanned[] | undefined): string {
  const hit = s.planOccurrenceId ? planned?.find((p) => p.key === s.planOccurrenceId) : undefined;
  if (hit) return hit.label;
  const m = /^the (.+?) (?:payment|deposit), planned/.exec(s.label);
  return m?.[1] ?? s.label;
}

/** "Sure" = the existing confident-match rule: the server's own confidence is high (an exact, uncontested match, or a category it filed under auto). */
export const isSureSuggestion = (i: NeedsYouItem): boolean => canOk(i) && i.suggestion?.confidence === "high";

export function NeedsYou({
  planned,
  hrefOfTx,
}: {
  /** This page's planned occurrences (GET /banking/review): the choices a match's picker offers. */
  planned?: readonly BankingReviewPlanned[];
  /** The register at a row (the one route rule), for the drawer's "Open in register". */
  hrefOfTx?: (tx: Transaction) => string | null;
}) {
  const q = useNeedsYou();
  const cardNames = useCardNames();
  useReadyMark("h2:banking-needs-you-ready", q.data !== undefined); // (PERF-0) the list is real
  const qc = useQueryClient();
  const categories = useListCategories({ query: { queryKey: getListCategoriesQueryKey(), staleTime: 10 * 60_000, gcTime: 30 * 60_000 } });
  const write = useUpsertForecastResolution();
  const accept = useAcceptCategorizationDecision();
  const correct = useCorrectCategorizationDecision();
  const skip = useSkipCategorizationDecision();
  const update = useUpdateTransaction();
  const followUps = useCategoryFollowUps();
  // ⭐ THE ONE COUNT: the same number the bar shows (the spine's, which is this list's `count`).
  const oneCount = useReviewInboxCount();

  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [at, setAt] = useState(0);
  const [changing, setChanging] = useState<NeedsYouItem | null>(null);
  const [opened, setOpened] = useState<NeedsYouItem | null>(null);
  const [seeDone, setSeeDone] = useState(false);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [addBill, setAddBill] = useState<AddBillSeed | null>(null);
  const [confirmAllUnplanned, setConfirmAllUnplanned] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const moved = useRef(false);

  const cats: readonly Category[] = categories.data ?? [];
  const names = useMemo(() => new Map(cats.map((c) => [c.id, c.name] as const)), [cats]);
  const items = useMemo(() => (q.data?.items ?? []).filter((i) => !gone.has(i.id)), [q.data, gone]);
  // ONE picker width for every row: the widest option label any row's picker can show (category names, plan labels,
  // the placeholder), measured once in the picker's own font; the name column takes the rest and stays on one line.
  const [pickCol, setPickCol] = useState<number | null>(null);
  const pickLabels = useMemo(() => {
    const out = new Set<string>(["Pick a match", "Pick a category", "Not a planned payment"]);
    for (const c of cats) out.add(c.name);
    for (const it of items) {
      if (it.kind !== "match") continue;
      if (it.suggestion) out.add(shortMatchLabel(it.suggestion, planned));
      for (const p of matchCandidates(planned, it.amount)) out.add(`${p.label} · ${dayWords(p.scheduledDate)}`);
    }
    return [...out];
  }, [cats, items, planned]);
  useLayoutEffect(() => {
    const ul = listRef.current;
    const sel = ul?.querySelector<HTMLElement>("select");
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ul || !sel || !ctx) return;
    const cs = getComputedStyle(sel);
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    let widest = 0;
    for (const l of pickLabels) widest = Math.max(widest, ctx.measureText(l).width);
    // padding (left 1.5rem with the sure dot, right 2rem for the arrow) plus a little air.
    const want = Math.ceil(widest) + 24 + 32 + 8;
    const fit = () => {
      // The name comes before the picker: its column keeps the widest name on the list (never less than NY_NAME_MIN, never more than NY_NAME_MAX)
      // and the widest account tag beside it; the picker takes what is left of the row (the row's width less the other columns: day 3.5, amount 6.5, OK 3.5 rem, four 1rem gaps, 1.5rem padding each side).
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      let nameNeed = NY_NAME_MIN;
      let tagNeed = 0;
      ul.querySelectorAll<HTMLElement>('[data-testid^="ny-open-"]').forEach((b) => (nameNeed = Math.max(nameNeed, Math.min(NY_NAME_MAX, b.scrollWidth))));
      ul.querySelectorAll<HTMLElement>('[data-testid^="ny-account-"]').forEach((t) => (tagNeed = Math.max(tagNeed, t.scrollWidth)));
      const room = ul.clientWidth - 3 * rem - (3.5 + 6.5 + 3.5 + 4) * rem - nameNeed - tagNeed - 0.5 * rem;
      const next = Math.round(Math.max(10 * rem, Math.min(want, room)));
      setPickCol((c) => (c === next ? c : next));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(ul);
    return () => ro.disconnect();
  }, [pickLabels, items.length]);
  const cursor = Math.min(at, Math.max(0, items.length - 1));
  const count = oneCount ?? Math.max(0, (q.data?.count ?? 0) - ((q.data?.items ?? []).length - items.length));

  const leave = (id: string, on: boolean) =>
    setGone((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getNeedsYouQueryKey() });
    void qc.invalidateQueries({ queryKey: getListCategorizationReviewQueryKey() });
  };

  const undoMatch = async (item: NeedsYouItem, id: string, replaced: ForecastResolutionReplaced[]) => {
    try {
      await undoForecastResolution(id, { restore: replaced });
      leave(item.id, false);
      toast({ title: "Undone" });
    } catch {
      toast({ title: "Could not undo", description: "Nothing was changed.", variant: "destructive" });
    }
    // An answer moves rows on many screens: everything is marked stale, what is on screen refetches.
    void qc.invalidateQueries();
  };

  /** `quiet`: the batch's own writes say nothing and offer no Undo each (one line at the end says how many). */
  const resolve = async (item: NeedsYouItem, data: Parameters<typeof write.mutateAsync>[0]["data"], title: string, quiet = false): Promise<boolean> => {
    leave(item.id, true);
    setOpened(null);
    try {
      const r = await write.mutateAsync({ data });
      refresh();
      if (!quiet) {
        toastWithActions({
          title,
          duration: 15_000,
          actions: [{ label: "Undo", altText: `Undo: ${title}`, onClick: () => void undoMatch(item, r.id, r.replaced ?? []), "data-testid": "ny-undo" }],
        });
      }
      return true;
    } catch (e) {
      leave(item.id, false);
      toast({ title: "Couldn't save that answer. It's still in the list.", description: (e as Error).message, variant: "destructive" });
      return false;
    }
  };

  const fileAs = async (item: NeedsYouItem, categoryId: string, how: "accept" | "correct", quiet = false): Promise<boolean> => {
    leave(item.id, true);
    setOpened(null);
    const name = names.get(categoryId) ?? item.suggestion?.label ?? "the category";
    const reviewId = item.suggestion?.reviewItemId;
    try {
      if (reviewId) {
        const res: ReviewResolution =
          how === "accept" ? await accept.mutateAsync({ decisionId: reviewId }) : await correct.mutateAsync({ decisionId: reviewId, data: { categoryId } });
        refresh();
        if (!quiet) {
          void followUps({ description: item.name }, res, { id: categoryId, name }, () => {
            leave(item.id, false);
            refresh();
          });
        }
      } else {
        // No review item behind it: the same hand pick the register makes (it teaches H2 this merchant too).
        await update.mutateAsync({ id: item.txId, data: { categoryId } });
        refresh();
        if (!quiet) toast({ title: `Filed under ${name}.`, description: "H2 remembers this merchant for next time." });
      }
      return true;
    } catch {
      leave(item.id, false);
      toast({ title: "Couldn't save that answer. It's still in the list.", variant: "destructive" });
      return false;
    }
  };

  /** What the row's picker holds: what the person picked, else H2's own guess ("" = nothing yet). */
  const valueOf = (item: NeedsYouItem): string => {
    const p = picked[item.id];
    if (p !== undefined) return p;
    // Only an answer H2 stands behind is preselected: a "low" one (a queue-band category, an amount-off plan) is not what
    // Register shows either, so the row says "Pick a ..." with the unsure border and OK off. It stays in the list.
    if (item.suggestion?.confidence === "low") return "";
    if (item.kind === "match") return canOk(item) ? "sug" : "";
    return item.suggestion?.categoryId ?? "";
  };
  const canAnswer = (item: NeedsYouItem) => valueOf(item) !== "";
  /** The green dot: H2's guess, still untouched, and one it is sure of. */
  const sureNow = (item: NeedsYouItem) => isSureSuggestion(item) && picked[item.id] === undefined;

  const answer = (item: NeedsYouItem, quiet = false): Promise<boolean> | undefined => {
    const v = valueOf(item);
    if (!v) return undefined;
    if (item.kind === "match") {
      if (v === "sug") {
        const s = item.suggestion!;
        const occ = planOccurrenceOf(s)!;
        return resolve(item, { status: "matched", recurringItemId: occ.recurringItemId, occurrenceDate: occ.occurrenceDate, matchedTxnId: item.txId }, `Matched to ${shortMatchLabel(s, planned)}`, quiet);
      }
      if (v === "none") return resolve(item, { status: "ignored_unforecasted", matchedTxnId: item.txId }, "Not a planned payment", quiet);
      const p = (planned ?? []).find((x) => `plan:${x.key}` === v);
      if (!p) return undefined;
      return resolve(item, { status: "matched", recurringItemId: p.itemId, occurrenceDate: p.occurrenceDate, matchedTxnId: item.txId }, `Matched to ${p.label} · ${dayWords(p.scheduledDate)}`, quiet);
    }
    // A review item is accepted as H2 proposed it; another pick corrects it; without one, the category is written by hand.
    const accepting = !!item.suggestion?.reviewItemId && v === item.suggestion.categoryId;
    return fileAs(item, v, accepting ? "accept" : "correct", quiet);
  };
  const ok = (item: NeedsYouItem) => void answer(item);

  const sure = items.filter(sureNow);
  const okSure = async () => {
    if (busy || sure.length === 0) return;
    setBusy(true);
    let done = 0;
    for (const item of sure) if (await answer(item, true)) done += 1;
    setBusy(false);
    refresh();
    void qc.invalidateQueries();
    if (done > 0) toast({ title: `OK ${done} ${done === 1 ? "row" : "rows"}` });
  };

  /** A bank row that is still unmatched: no planned item is paired with it (the old "Mark all not planned" set). */
  const unmatched = items.filter((i) => i.kind === "match" && !canOk(i));
  const markAllUnplanned = async () => {
    setConfirmAllUnplanned(false);
    if (busy || unmatched.length === 0) return;
    setBusy(true);
    const CONCURRENCY = 6;
    let next = 0;
    let done = 0;
    const failed: string[] = [];
    const worker = async () => {
      while (next < unmatched.length) {
        const item = unmatched[next++]!;
        if (await resolve(item, { status: "ignored_unforecasted", matchedTxnId: item.txId }, "Not a planned payment", true)) done += 1;
        else failed.push(item.id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, unmatched.length) }, worker));
    setBusy(false);
    refresh();
    void qc.invalidateQueries();
    if (failed.length === 0) toast({ title: `Marked ${done} not planned` });
    else toast({ title: `${done} updated, ${failed.length} failed`, variant: "destructive" });
  };

  /** Take a bank row out of the forecast. Past or today: it already moved money, so it is "not a planned payment" (the same
   *  answer as the picker's). Later than today: the row's forecast flag is cleared. (The old embed's `onRemoveFromForecast`.) */
  const removeFromForecast = async (item: NeedsYouItem) => {
    if (item.date <= householdToday()) {
      await resolve(item, { status: "ignored_unforecasted", matchedTxnId: item.txId }, "Marked not planned");
      return;
    }
    setOpened(null);
    leave(item.id, true);
    try {
      await update.mutateAsync({ id: item.txId, data: { forecastFlag: false } });
      refresh();
      void qc.invalidateQueries();
      toast({ title: "Removed from Forecast" });
    } catch {
      leave(item.id, false);
      toast({ title: "Couldn't remove that one. It's still in the list.", variant: "destructive" });
    }
  };

  const skipItem = async (item: NeedsYouItem) => {
    const id = item.suggestion?.reviewItemId;
    if (!id) return;
    leave(item.id, true);
    try {
      await skip.mutateAsync({ decisionId: id });
      refresh();
    } catch {
      leave(item.id, false);
      toast({ title: "Couldn't skip that one. It's still in the list.", variant: "destructive" });
    }
  };

  // j / k move, a or Enter = OK, c = Change, s = Skip — never while typing, on a button or link, or with a dialog open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || changing || opened) return;
      if (document.querySelector('[role="dialog"]')) return;
      const el = e.target as HTMLElement | null;
      if (e.key === "Enter" && el && (el.tagName === "BUTTON" || el.tagName === "A" || el.tagName === "SUMMARY" || el.tagName === "SELECT")) return;
      const item = items[cursor];
      if (e.key === "j") {
        moved.current = true;
        setAt(Math.min(cursor + 1, items.length - 1));
      } else if (e.key === "k") {
        moved.current = true;
        setAt(Math.max(cursor - 1, 0));
      } else if (!item) return;
      else if (e.key === "Enter" || e.key === "a") ok(item);
      else if (e.key === "c") setChanging(item);
      else if (e.key === "s") void skipItem(item);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, cursor, changing, opened, picked]);

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [cursor]);

  const drawerRow: DrawerRow | null = opened
    ? { id: opened.txId, date: opened.date, name: cardNames.inLabel(opened.name), amount: opened.amount, pending: opened.pending, accountLabel: accountOf(opened) }
    : null;

  const okButton = (item: NeedsYouItem, where: "row" | "drawer") => {
    const on = canAnswer(item);
    const strong = sureNow(item);
    return (
      <button
        type="button"
        className={cn(strong || where === "drawer" ? btnSm : btnSecondarySm, "min-w-[3.25rem]")}
        disabled={!on}
        onClick={(e) => {
          e.stopPropagation();
          ok(item);
        }}
        aria-label={on ? `OK: ${item.name}` : "OK (pick an answer first)"}
        aria-keyshortcuts={where === "row" ? "Enter a" : undefined}
        title={where === "row" ? "OK (Enter)" : undefined}
        data-testid={`ny-ok-${item.id}${where === "drawer" ? "-drawer" : ""}`}
      >
        OK
      </button>
    );
  };

  const answerButtons = (item: NeedsYouItem) => (
    <div className="flex flex-wrap gap-2">
      {okButton(item, "drawer")}
      <button
        type="button"
        className={btnSecondarySm}
        onClick={(e) => {
          e.stopPropagation();
          setOpened(null);
          setChanging(item);
        }}
        aria-label={`Change: ${item.name}`}
        data-testid={`ny-change-${item.id}-drawer`}
      >
        Change
      </button>
      {item.kind === "match" ? (
        <>
          <button
            type="button"
            className={btnSecondarySm}
            onClick={(e) => {
              e.stopPropagation();
              setOpened(null);
              setAddBill(seedFromBankRow({ id: item.txId, description: item.name, amount: Number(item.amount), date: item.date }));
            }}
            data-testid={`ny-add-bill-${item.id}`}
          >
            Add as bill
          </button>
          <button
            type="button"
            className={btnSecondarySm}
            onClick={(e) => {
              e.stopPropagation();
              void removeFromForecast(item);
            }}
            data-testid={`ny-remove-forecast-${item.id}`}
          >
            Remove from forecast
          </button>
        </>
      ) : null}
    </div>
  );

  /** The row's picker: a plain select holding H2's best guess; a green dot when H2 is sure, an orange outline when it is not. */
  const picker = (item: NeedsYouItem) => {
    const v = valueOf(item);
    const sureDot = sureNow(item);
    const unsure = v === "";
    const onChange = (next: string) => setPicked((m) => ({ ...m, [item.id]: next }));
    const label = item.kind === "match" ? "Planned item" : "Category";
    const candidates = item.kind === "match" ? matchCandidates(planned, item.amount).filter((p) => p.key !== item.suggestion?.planOccurrenceId) : [];
    return (
      <div className="relative min-w-0" data-testid={`ny-cat-${item.id}`} data-sure={sureDot ? "" : undefined}>
        {sureDot ? <span aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-2 -translate-y-1/2 rounded-full bg-chip-good-ink" data-testid={`ny-sure-${item.id}`} /> : null}
        {item.kind === "match" ? (
          <ChoiceSelect
            value={v}
            onChange={onChange}
            onClick={(e) => e.stopPropagation()}
            ariaLabel={`${label}: ${item.name}`}
            unsure={unsure}
            testId={`ny-pick-${item.id}`}
            className={cn("w-full", sureDot && "pl-6")}
            placeholder="Pick a match"
            options={[
              ...(item.suggestion && canOk(item) ? [{ value: "sug", label: shortMatchLabel(item.suggestion, planned) }] : []),
              ...candidates.map((p) => ({ value: `plan:${p.key}`, label: `${p.label} · ${dayWords(p.scheduledDate)}` })),
              { value: "none", label: "Not a planned payment" },
            ]}
          />
        ) : (
          <CategoryChooser
            value={v}
            onChange={onChange}
            onClick={(e) => e.stopPropagation()}
            ariaLabel={`${label}: ${item.name}`}
            unsure={unsure}
            testId={`ny-pick-${item.id}`}
            className={cn("w-full", sureDot && "pl-6")}
            categories={cats}
            direction={directionOfAmount(item.amount)}
            suggestedIds={item.suggestion?.categoryId ? [item.suggestion.categoryId] : undefined}
            amount={item.amount}
          />
        )}
      </div>
    );
  };

  const autoDone = q.data?.autoDone;
  const autoN = autoDone ? autoDone.matched + autoDone.categorized : 0;
  const cold = !q.data && !q.isError;

  return (
    <>
      {/* The one inbox: date | merchant and account | picker | amount | OK. On a phone the cells wrap into a compact row. */}
      <Card bare data-testid="needs-you" className="scroll-mt-4">
        <section id="needs-you" aria-labelledby="needs-you-title">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pb-3 pt-5 md:px-6">
            <h2 id="needs-you-title" className="flex items-center gap-2.5 text-title font-medium text-foreground">
              Needs you
              {q.data ? <Chip tone="bad" data-testid="ny-count"><FadeSwap value={count} /></Chip> : null}
            </h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {unmatched.length > 0 ? (
              <button type="button" className={btnLink} onClick={() => setConfirmAllUnplanned(true)} disabled={busy} data-testid="ny-all-unplanned">
                Mark all not planned
              </button>
            ) : null}
            {sure.length > 0 ? (
              <button type="button" className={cn(btnSm, "px-3.5 py-2 text-label")} onClick={() => void okSure()} disabled={busy} data-testid="ny-ok-sure">
                OK the {sure.length} sure
              </button>
            ) : null}
            </div>
          </div>
          {cold ? (
            <div className="space-y-2 p-5" aria-busy="true" data-testid="ny-loading">
              {[0, 1, 2].map((i) => <div key={i} className="skeleton h-12 w-full rounded-control" />)}
            </div>
          ) : !q.data ? (
            <p className="px-5 py-4 text-body text-neutral-700" role="alert" data-testid="ny-failed">
              Couldn't load what needs you.{" "}
              <button type="button" className={btnLink} onClick={() => void q.refetch()}>Try again</button>
            </p>
          ) : items.length === 0 ? (
            <div className="px-5 py-5 md:px-6" data-testid="ny-empty">
              <p className="text-body font-medium text-foreground">All caught up through {shortDay(q.data.throughDate)}.</p>
            </div>
          ) : (
            <>
              <ul ref={listRef} className="@container list-none p-0" data-testid="ny-items" style={pickCol ? ({ "--ny-pick": `${pickCol}px` } as CSSProperties) : undefined}>
                {items.map((item, i) => {
                  const here = i === cursor;
                  const amount = Number(item.amount);
                  return (
                    <li
                      key={item.id}
                      ref={rowExitRef}
                      aria-current={here ? "true" : undefined}
                      onClick={() => setAt(i)}
                      className={cn("border-t border-brand-line px-5 py-3 [transition:background-color_var(--dur-in)_var(--ease-out)] hover:bg-brand-tint/60 md:px-6", here && "bg-brand-tint")}
                      data-testid="ny-item"
                      data-kind={item.kind}
                    >
                      <div className={NY_GRID}>
                        <span className="fig pt-px text-label text-secondary-ink">{dayWords(item.date)}</span>
                        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                          <button
                            type="button"
                            className="min-w-0 break-words text-left text-body font-medium text-foreground hover:underline"
                            title={cardNames.inLabel(item.name)}
                            onClick={(e) => {
                              e.stopPropagation();
                              setAt(i);
                              setOpened(item);
                            }}
                            data-testid={`ny-open-${item.id}`}
                          >
                            {cardNames.inLabel(item.name)}
                          </button>
                          <span className="max-w-[11rem] shrink-0 truncate text-micro text-secondary-ink" data-testid={`ny-account-${item.id}`}>
                            {maskOf(item.mask) || item.accountName}{item.pending ? " · pending" : ""}
                          </span>
                        </div>
                        <div className="col-start-2 row-start-2 @4xl:col-span-1 @4xl:col-start-auto @4xl:row-start-auto">{picker(item)}</div>
                        <span
                          className={cn("fig col-start-3 row-start-1 text-right text-body font-medium @4xl:col-start-auto @4xl:row-start-auto", amount > 0 ? "text-chip-good-ink" : "text-foreground")}
                          data-testid={`ny-amount-${item.id}`}
                        >
                          {cents(amount, { signed: true })}
                        </span>
                        <div className="col-start-3 row-start-2 justify-self-end @4xl:col-start-auto @4xl:row-start-auto">{okButton(item, "row")}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {q.data.truncated && count > items.length ? (
                <p className="border-t border-brand-line px-5 py-2 text-micro text-secondary-ink" data-testid="ny-more">
                  First <span className="fig">{items.length}</span> of <span className="fig">{count}</span>.
                </p>
              ) : null}
            </>
          )}
          {autoDone && autoN > 0 ? (
            <div className="border-t border-brand-line px-5 py-2.5 text-micro text-secondary-ink md:px-6" data-testid="ny-autodone">
              <button type="button" className={btnLink} aria-expanded={seeDone} onClick={() => setSeeDone((v) => !v)} data-testid="ny-see-them">
                Sorted <span className="fig">{autoN}</span>
              </button>
              {seeDone ? (
                <div className="mt-2" data-testid="ny-autodone-list">
                  <AutoDoneList />
                </div>
              ) : null}
            </div>
          ) : null}
          <ProposedFixes compact />
        </section>
      </Card>

      <TxDrawer row={drawerRow} onOpenChange={(o) => !o && setOpened(null)} hrefOfTx={hrefOfTx}>
        {opened ? (
          <div className="space-y-2" data-testid="ny-drawer-answer">
            {drawerWords(opened).map((w, i) => (
              <p key={i} className={i === 0 ? "text-label text-neutral-700" : "text-micro text-neutral-600"} data-testid="ny-drawer-words">{w}</p>
            ))}
            {answerButtons(opened)}
          </div>
        ) : null}
      </TxDrawer>

      <AddBillFromRowDialog seed={addBill} onClose={() => setAddBill(null)} />
      <Dialog open={confirmAllUnplanned} onOpenChange={setConfirmAllUnplanned}>
        <DialogContent data-testid="ny-all-unplanned-confirm">
          <DialogHeader>
            <DialogTitle>Mark {unmatched.length} not planned?</DialogTitle>
            <DialogDescription>Rows with no planned match. You can undo each in Planned items.</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondarySm} onClick={() => setConfirmAllUnplanned(false)} data-testid="ny-all-unplanned-cancel">
              Cancel
            </button>
            <button type="button" className={btnSm} onClick={() => void markAllUnplanned()} data-testid="ny-all-unplanned-yes">
              Mark {unmatched.length} not planned
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <MatchChangeDialog
        item={changing?.kind === "match" ? changing : null}
        planned={planned}
        onClose={() => setChanging(null)}
        onPick={(p) => {
          const item = changing!;
          setChanging(null);
          void resolve(item, { status: "matched", recurringItemId: p.itemId, occurrenceDate: p.occurrenceDate, matchedTxnId: item.txId }, `Matched to ${p.label} · ${dayWords(p.scheduledDate)}`);
        }}
        onUnplanned={() => {
          const item = changing!;
          setChanging(null);
          void resolve(item, { status: "ignored_unforecasted", matchedTxnId: item.txId }, "Not a planned payment");
        }}
      />
      <CategoryPickerDialog
        open={changing?.kind === "category"}
        onOpenChange={(o) => !o && setChanging(null)}
        categories={cats}
        currentId={changing?.suggestion?.categoryId}
        title="Change category"
        description={changing?.name}
        onPick={(c) => {
          const item = changing;
          setChanging(null);
          if (item) void fileAs(item, c.id, "correct");
        }}
      />
    </>
  );
}
