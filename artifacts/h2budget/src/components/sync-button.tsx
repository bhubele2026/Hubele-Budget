import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  useListPlaidItems,
  type PlaidItemDetail,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { btnSecondarySm } from "@/ui";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { RefreshCw, AlertTriangle, Link2 } from "lucide-react";
import { format, formatDistanceToNowStrict, isToday } from "date-fns";
import { usePlaidSync, formatPlaidErrorForDisplay } from "@/hooks/use-plaid-sync";
import { PlaidReconnectButton } from "@/components/plaid-reconnect-button";
import { findPlaidItemsNeedingReauth } from "@/components/plaid-reauth-banner";

const PHONE_QUERY = "(max-width: 639.98px)";
const subscribePhone = (cb: () => void) => {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mql = window.matchMedia(PHONE_QUERY);
  mql.addEventListener?.("change", cb);
  return () => mql.removeEventListener?.("change", cb);
};
const isPhone = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(PHONE_QUERY).matches;

/** The shell's phone slot for the failed-sync line, or null (wider than a phone, or no shell around). */
function usePhoneNoteSlot(enabled: boolean): HTMLElement | null {
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  return enabled && phone && typeof document !== "undefined" ? document.getElementById("shell-sync-note") : null;
}

type BankTime = { name: string; at: Date | null };

/** "9:06 AM" for a sync today, "Dec 15" for an older day: the top bar's stamp and its tooltip use the same format. */
const stampTime = (d: Date) => (isToday(d) ? format(d, "h:mm a") : format(d, "MMM d"));

export function SyncButton({
  size = "sm",
  variant = "outline",
  relevantItemIds,
  compact = false,
  asKit = false,
  row = false,
}: {
  size?: "default" | "sm" | "lg" | "icon";
  variant?: "default" | "outline" | "ghost" | "secondary" | "destructive" | "link";
  /**
   * Hide the visible "Last synced …" line (it stays in the button's tooltip).
   * For heads that already carry a freshness label — two timestamps stacked on
   * top of each other read as a duplicate, not as two facts.
   */
  compact?: boolean;
  /** Render as the kit's `btnSecondarySm` instead of the shadcn Button. */
  asKit?: boolean;
  /**
   * (Rebuild, Stage 1) THE ONE SYNC. The thin tab row under the top bar carries
   * `Synced 9:06 AM` and `Sync` on its right, on every page, and nowhere else:
   * this is that pair (used by `shell-sync.tsx`, never by a page).
   */
  row?: boolean;
  /**
   * (#357) Optional allow-list of Plaid item ids this Sync chip should
   * surface inline error / Reconnect state for. When provided, only items
   * whose `id` is in the set contribute to the error chip and reauth
   * popover — used by the Transactions page to suppress unrelated bank
   * errors while the user is viewing a Manual account (the failing item
   * isn't this view's data, so showing its error here is misleading).
   * When omitted, behaves exactly as before (every item counts).
   */
  relevantItemIds?: string[];
}) {
  const { data: plaidItems } = useListPlaidItems();
  const phoneNote = usePhoneNoteSlot(row === true);
  const { runSync, isPending } = usePlaidSync();

  // (#speed) Elapsed-time progress while a sync is in flight. The sync is a
  // single request (no per-account stream), so this is an honest "live bank
  // refresh takes ~30s" indicator: the bar fills toward ~95% over 30s and the
  // seconds tick up, so it never looks frozen. Resets when the sync ends.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!isPending) {
      setElapsed(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(
      () => setElapsed((Date.now() - start) / 1000),
      250,
    );
    return () => window.clearInterval(id);
  }, [isPending]);
  const syncPct = Math.min(95, (elapsed / 30) * 100);

  const { mostRecent, oldest, bankTimes, hasAnyItems, hasFilteredItems, latestError, reauthItems } =
    useMemo(() => {
      const allItems = plaidItems ?? [];
      const filter = relevantItemIds ? new Set(relevantItemIds) : null;
      const items = filter
        ? allItems.filter((it) => filter.has(it.id))
        : allItems;
      // (#214) Compute the *full* set of items that need re-authentication so the
      // header chip's popover can list every broken bank, not just the first one
      // we happened to iterate to. Power users with two simultaneously-broken
      // banks now get a per-item Reconnect button for each, all from one place.
      // (#357) Scope the reauth popover to the filtered set as well — on a
      // Manual transactions view the user shouldn't see "reconnect Chase"
      // attached to a Cash account header.
      const { items: reauth } = findPlaidItemsNeedingReauth(items);
      if (items.length === 0) {
        return {
          mostRecent: null as Date | null,
          oldest: null as Date | null,
          bankTimes: [] as BankTime[],
          // (#357) Distinguish "user has zero linked banks" (truly hide
          // the Sync button) from "filter excluded everything" (still
          // render the button so global sync remains a click away on
          // the Manual transactions view) — the reviewer flagged the
          // latter case being missing.
          hasAnyItems: allItems.length > 0,
          hasFilteredItems: false,
          latestError: null as string | null,
          reauthItems: reauth,
        };
      }
      let recent: Date | null = null;
      let recentForError: Date | null = null;
      let latest: string | null = null;
      // (Fix 2, item 4) The top bar's stamp is the OLDEST sync among the banks: a bank never synced is the oldest.
      let oldestAt: Date | null = null;
      let anyNever = false;
      const times: BankTime[] = [];
      for (const it of items) {
        let at: Date | null = null;
        if (it.lastSyncedAt) {
          const d = new Date(it.lastSyncedAt);
          if (!Number.isNaN(d.getTime())) {
            at = d;
            if (!recent || d > recent) recent = d;
            if (!oldestAt || d < oldestAt) oldestAt = d;
          }
        }
        if (!at) anyNever = true;
        times.push({ name: it.institutionName?.trim() || "Bank", at });
        if (it.lastSyncError) {
          // Prefer the freshest error; fall back to first one we see.
          const stamp = it.lastSyncedAt ? new Date(it.lastSyncedAt) : null;
          if (!latest || (stamp && (!recentForError || stamp > recentForError))) {
            latest = it.lastSyncError;
            if (stamp) recentForError = stamp;
          }
        }
      }
      return {
        mostRecent: recent,
        oldest: anyNever ? null : oldestAt,
        bankTimes: times,
        hasAnyItems: true,
        hasFilteredItems: true,
        latestError: latest,
        reauthItems: reauth,
      };
    }, [plaidItems, relevantItemIds]);

  // (#357) Only short-circuit when the user has NO linked banks at all.
  // When a filter is supplied but matches nothing (Manual transactions
  // view), the button is still rendered so global sync remains
  // available — we only suppress the bank-attributed error chip /
  // reauth popover, since those would mislead the user on a Manual
  // account view.
  if (!hasAnyItems) return null;

  const relative = hasFilteredItems
    ? mostRecent
      ? `Last synced ${formatDistanceToNowStrict(mostRecent, { addSuffix: true })}`
      : "Not yet synced"
    : // (#357) Manual transactions view: show a neutral hint instead of
      // "Not yet synced" (which implies *this* account hasn't synced)
      // so the global Sync button still reads sensibly.
      "Sync linked banks";

  // Plaid errors are persisted on the server as the raw `error_message`
  // returned by Plaid. Prefix with "Plaid: " here so the chip / tooltip make
  // it obvious where the message came from. (#357) Only surface the chip
  // for the filtered set so unrelated bank failures don't bleed onto a
  // Manual account view.
  const displayError =
    hasFilteredItems && latestError
      ? formatPlaidErrorForDisplay(latestError)
      : null;

  // Phone (under 640 px): the failed-sync words sit on their own line under the tab row (the slot `layout.tsx` leaves
  // there), so the row keeps Reconnect and Sync unclipped. From 640 px up the line stays inline in the row. One element
  // either way, so a screen reader meets it once.
  const errorNote = (rootClass: string, textClass: string) => (
    <span className={rootClass} title={displayError ?? undefined} data-testid="text-sync-error">
      <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden />
      <span className={textClass}>{displayError}</span>
    </span>
  );

  if (row) {
    // "Synced 9:06 AM" today, "Synced Dec 15" on an older day; the exact words stay in the tooltip.
    const stamp = hasFilteredItems ? (oldest ? `Synced ${stampTime(oldest)}` : "Not synced") : null;
    // One bank per line with its own time, in the stamp's format; a bank never synced says so.
    const tip = bankTimes.map((b) => `${b.name} ${b.at ? stampTime(b.at) : "Not synced"}`).join("\n");
    return (
      <div className="flex min-w-0 items-center gap-1 text-micro md:gap-3" data-testid="shell-sync">
        {reauthItems.length > 0 ? <ReauthPopover items={reauthItems} size={size} /> : null}
        {displayError ? (
          phoneNote ? (
            createPortal(errorNote("flex w-full items-start gap-1.5 px-3 py-1 text-micro text-bad-ink", "line-clamp-2 min-w-0"), phoneNote)
          ) : (
            errorNote("flex min-w-0 max-w-[40vw] shrink items-center gap-1 truncate text-bad-ink", "truncate")
          )
        ) : null}
        {stamp ? (
          <span className={`fig whitespace-nowrap text-secondary-ink ${reauthItems.length > 0 ? "max-sm:hidden" : ""}`} title={tip || relative} data-testid="shell-synced">
            {isPending ? `Syncing… ${Math.round(elapsed)}s` : stamp}
          </span>
        ) : null}
        <button
          type="button"
          className="press -mr-1 flex min-h-9 min-w-9 flex-none items-center justify-center rounded-control px-2 py-0.5 text-micro font-medium text-brand-navy hover:bg-chrome-press disabled:pointer-events-none disabled:opacity-55"
          onClick={() => {
            void runSync();
          }}
          disabled={isPending}
          title={displayError ?? (tip || relative)}
          data-testid="button-sync-plaid"
        >
          Sync
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end leading-tight">
      <div className="flex items-center gap-1.5">
        {reauthItems.length > 0 ? (
          <ReauthPopover items={reauthItems} size={size} />
        ) : null}
        {asKit ? (
          <button
            type="button"
            className={`${btnSecondarySm} inline-flex items-center`}
            onClick={() => {
              void runSync();
            }}
            disabled={isPending}
            title={displayError ?? relative}
            data-testid="button-sync-plaid"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isPending ? "animate-spin" : ""}`} />
            {isPending ? "Syncing…" : "Sync"}
          </button>
        ) : (
          <Button
            type="button"
            variant={variant}
            size={size}
            onClick={() => {
              void runSync();
            }}
            disabled={isPending}
            title={displayError ?? relative}
            data-testid="button-sync-plaid"
          >
            <RefreshCw className={`w-4 h-4 mr-1.5 ${isPending ? "animate-spin" : ""}`} />
            {isPending ? "Syncing…" : "Sync"}
          </Button>
        )}
      </div>
      {isPending ? (
        <div className="w-[180px] mt-1" data-testid="sync-progress">
          <div className="h-1 w-full rounded-full bg-muted overflow-hidden">
            <div
              className="h-full rounded-full bg-brand-fill transition-[width] duration-[var(--dur-in)] ease-[var(--ease-out)]"
              style={{ width: `${syncPct}%` }}
            />
          </div>
          <span className="text-[10px] text-muted-foreground mt-0.5 block">
            Pulling live from your bank… {Math.round(elapsed)}s
          </span>
        </div>
      ) : compact ? null : (
        <span className="text-[10px] text-muted-foreground mt-1">{relative}</span>
      )}
      {displayError ? (
        <span
          className="text-[10px] text-bad-ink mt-0.5 flex items-center gap-1 max-w-[220px] truncate"
          title={displayError}
          data-testid="text-sync-error"
        >
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span className="truncate">{displayError}</span>
        </span>
      ) : null}
    </div>
  );
}

/**
 * (#214) Popover trigger + per-bank Reconnect list shown next to the Sync
 * chip when one or more Plaid items report a re-auth error code
 * (ITEM_LOGIN_REQUIRED, PENDING_EXPIRATION, PENDING_DISCONNECT). The
 * trigger label always says "Reconnect" so the single-broken-bank case
 * looks identical to the old inline button; a small count badge is added
 * only when there are 2+ banks to reconnect, signalling that more than one
 * is hiding inside.
 *
 * We deliberately keep the popover narrow and list-only — clicking a row's
 * Reconnect button still invokes <PlaidReconnectButton> which fires the
 * existing update-link-token flow for that specific item id, so a user with
 * two broken banks can fix both back-to-back without having to wait for the
 * next sync to surface the second one.
 */
function ReauthPopover({
  items,
  size,
}: {
  items: PlaidItemDetail[];
  size: "default" | "sm" | "lg" | "icon";
}) {
  const count = items.length;
  const triggerTitle =
    count === 1
      ? `Reconnect ${items[0].institutionName ?? "your bank"} via Plaid`
      : `${count} banks need reconnecting`;
  // (#310) The popover is click/keyboard-driven by default (Radix Popover),
  // but on devices that actually support hover (i.e. desktop with a real
  // pointer) we *also* open it when the user hovers the trigger so power
  // users can glance at which banks are broken without an extra click. We
  // gate this on the `(hover: hover)` media query so touch devices keep the
  // existing tap-to-open behavior — opening on touch-hover would feel
  // flickery and trap-focus the popover unexpectedly.
  const [open, setOpen] = useState(false);
  const [hoverCapable, setHoverCapable] = useState(false);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(hover: hover)");
    setHoverCapable(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setHoverCapable(e.matches);
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    return () => {
      if (openTimer.current) window.clearTimeout(openTimer.current);
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    };
  }, []);

  const clearTimers = () => {
    if (openTimer.current) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const handleHoverOpen = () => {
    if (!hoverCapable) return;
    clearTimers();
    // Small open delay so the popover doesn't flicker when the cursor just
    // grazes the trigger on the way somewhere else.
    openTimer.current = window.setTimeout(() => {
      setOpen(true);
    }, 120);
  };

  const handleHoverClose = () => {
    if (!hoverCapable) return;
    clearTimers();
    // A slightly longer close delay gives the user time to move their cursor
    // from the trigger into the popover content without it snapping shut.
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
    }, 150);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size={size}
          title={triggerTitle}
          data-testid="button-plaid-reconnect-trigger"
          className="max-sm:min-h-9 max-sm:px-2.5"
          onMouseEnter={handleHoverOpen}
          onMouseLeave={handleHoverClose}
          onFocus={clearTimers}
        >
          <Link2 className="w-3.5 h-3.5 mr-1 max-sm:hidden" />
          Reconnect
          {count > 1 ? (
            <span
              className="ml-1.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium leading-none text-destructive-foreground"
              data-testid="badge-plaid-reconnect-count"
            >
              {count}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-72 p-2"
        data-testid="popover-plaid-reconnect"
        onMouseEnter={handleHoverOpen}
        onMouseLeave={handleHoverClose}
      >
        <div className="px-2 pb-2 text-xs text-muted-foreground">
          {count === 1
            ? "1 bank needs reconnecting"
            : `${count} banks need reconnecting`}
        </div>
        <ul className="flex flex-col gap-1">
          {items.map((it) => (
            <li
              key={it.id}
              className="flex items-center justify-between gap-2 rounded-control px-2 py-1.5 hover:bg-accent"
              data-testid={`row-plaid-reconnect-${it.id}`}
            >
              <span
                className="truncate text-sm"
                title={it.institutionName ?? "Unnamed bank"}
              >
                {it.institutionName ?? "Unnamed bank"}
              </span>
              <PlaidReconnectButton
                itemId={it.id}
                institutionName={it.institutionName}
                size="sm"
              />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
