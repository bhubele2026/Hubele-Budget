import { FadeSwap } from "@/components/fade-swap";
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useClerk } from "@clerk/react";
import { Info, LogOut, UserRound } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { prefetchRouteSpeculatively } from "@/lib/routePrefetch";
import { whenForegroundIdle } from "@/lib/speculative";
import { HOME_MARKS, WARMUP_GIVE_UP_MS, WARMUP_QUIET_MS, useLandingWarmup } from "@/hooks/useLandingWarmup";
import { warmHandlers, warmRoute } from "@/lib/warmRoutes";
import { cn } from "@/lib/utils";
import { loadMotionExtra, notePageArrived, takeArrival } from "@/lib/motion";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useReviewInboxCount } from "@/hooks/useReviewInboxCount";
import { useCategorizationQueueTotal } from "@/hooks/useCategorizationQueue";
import { HomeMark } from "@/components/home-mark";
import { TabRibbon, type RibbonTab } from "@/components/tab-ribbon";
import { VERSION_LABEL, copyVersion, whatsNewMenuLabel } from "@/components/account-menu";
import { APPEARANCE_CHOICES, pickAppearance } from "@/components/appearance-menu";
import { isAppearance, useAppearance } from "@/lib/theme";
import { requestWhatsNewOpen, useWhatsNewUnread } from "@/lib/whatsNewSignal";
import { BAR_SECTIONS, MORE_ITEMS, litTabOf, moreItemOf, pathOf, sectionFor } from "@/lib/navModel";

/**
 * ⭐ THE SHELL (rebuild, Stage 1). The chrome never changes shape:
 *
 *   1. ONE WHITE BAR (54 px) on every route: the H2 mark, SIX BUTTONS —
 *      Overview · Banking · Cards · Budget · Debt · Forecast, the section you
 *      are in a filled navy pill — then `Needs you N` and `···` on the right.
 *      On a phone the six scroll sideways inside the bar; there is no drawer.
 *   2. ONE THIN ROW (40 px) under it: this section's tabs on the left (the
 *      current one underlined in orange), `Synced 9:06 AM` and `Sync` on the
 *      right. Sync lives there and nowhere else.
 *   3. No sidebar, no breadcrumb. `···` opens Rules, Settings, Appearance and
 *      the account (What's new, Manage account, Sign out, the build).
 *
 * The model (which route belongs to which button and tab) is `lib/navModel.ts`,
 * a pure table the tests walk. "Home" is not a label anywhere; the mark and
 * Overview both go to /home.
 */

// Sync is its own chunk (the sync hook and the reconnect popover must not ride
// the landing path); the row reserves its room so nothing shifts when it lands.
const SYNC_NOTE_SLOT = "shell-sync-note";
const ShellSync = lazy(() => import("@/components/shell-sync"));
/** How many of the section's other tabs the idle warm takes. */
const NEXT_LIKELY_TABS = 3;

/**
 * The Needs-you pill's words for a screen reader. The number is the spine's `reviewCount`, which (2026-11-12) already
 * counts the categories to confirm with the charges to match; the queue's own total is named inside it, never added
 * to it: "36 need you, including 34 categories to confirm". An unknown queue is left out, never a zero.
 */
function reviewPillWords(total: number, queue: number | null | undefined): string {
  const q = queue ?? 0;
  return `${total} ${total === 1 ? "needs" : "need"} you${q > 0 ? `, including ${q} categor${q === 1 ? "y" : "ies"} to confirm` : ""}`;
}

/**
 * ⭐ THE LIT BUTTON'S PILL TRAVELS. One pill sits under the six buttons and glides from the button you left to the one
 * you pressed on `--dur-travel` (transform and width only; index.css `.bar-pill`). It is placed before first paint, so the
 * first frame already has it, and it only starts to glide after that. In a page cross-fade the bar's live picture shows (its old copy is hidden), so
 * the same glide plays. Under `···` (no lit button) it is simply hidden. The strip's soft edge fades show
 * only on the side that still has buttons beyond it.
 */
export function useBarPill(navRef: React.RefObject<HTMLElement | null>, pillRef: React.RefObject<HTMLElement | null>, key: string | null) {
  const place = () => {
    const nav = navRef.current;
    const pill = pillRef.current;
    if (!nav || !pill) return;
    const on = nav.querySelector<HTMLElement>("[aria-current=page]");
    if (!on || on.offsetWidth === 0) {
      pill.style.opacity = "0";
      return;
    }
    pill.style.opacity = "1";
    pill.style.width = `${on.offsetWidth}px`;
    pill.style.height = `${on.offsetHeight}px`;
    pill.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  };
  // ⭐ Phone: the strip is trimmed to WHOLE buttons. Six buttons plus the mark, Needs you and `···` do not fit at 390 px,
  // so the strip scrolls; at rest its window ends on a button's edge (never a half-cut word) and starts on one. The
  // soft fades sit over the buttons' own padding, so no glyph is ever dimmed. The lit button is always inside the window.
  const trimming = useRef(false);
  const lastRoom = useRef(0);
  // Where the strip last came to rest (our own set), and whether a person has moved it since the section last changed.
  const prevL = useRef(0);
  const userMoved = useRef(false);
  // `bringLit`: put the lit button fully in view. Only a section change, first mount or a resize does that; after a
  // person's own scroll the strip is only trimmed to whole buttons, toward where they were going, never back.
  const trim = (bringLit: boolean) => {
    const nav = navRef.current;
    if (!nav || trimming.current) return;
    trimming.current = true;
    try {
      const L0 = nav.scrollLeft;
      nav.style.maxWidth = "";
      const W = nav.clientWidth;
      if (nav.scrollWidth <= W + 1) {
        nav.scrollLeft = 0;
        prevL.current = 0;
        return;
      }
      const btns = Array.from(nav.querySelectorAll<HTMLElement>(".bar-btn"));
      const on = nav.querySelector<HTMLElement>("[aria-current=page]");
      const fit = (L: number) => {
        let first = -1;
        let last = -1;
        btns.forEach((b, i) => {
          if (b.offsetLeft >= L - 0.5 && b.offsetLeft + b.offsetWidth <= L + W + 0.5) {
            if (first < 0) first = i;
            last = i;
          }
        });
        return first < 0 ? null : { left: btns[first].offsetLeft, right: btns[last].offsetLeft + btns[last].offsetWidth, first, last };
      };
      let L = bringLit ? nav.scrollLeft : L0;
      if (!bringLit) {
        // A person's own scroll: snap to the whole-button edge in the direction they were going (nearest if still).
        const end = btns[btns.length - 1];
        let jmax = btns.length - 1;
        while (jmax > 0 && end.offsetLeft + end.offsetWidth - btns[jmax - 1].offsetLeft <= W + 0.5) jmax--;
        const d = L0 - prevL.current;
        let j = 0;
        if (Math.abs(d) < 0.5) {
          let best = Infinity;
          btns.forEach((b, i) => {
            const dist = Math.abs(b.offsetLeft - L0);
            if (dist < best) {
              best = dist;
              j = i;
            }
          });
        } else if (d > 0) {
          j = btns.findIndex((b) => b.offsetLeft >= L0 - 0.5);
          if (j < 0) j = btns.length - 1;
        } else {
          btns.forEach((b, i) => {
            if (b.offsetLeft <= L0 + 0.5) j = i;
          });
        }
        L = btns[Math.min(j, jmax)].offsetLeft;
      }
      // Snap L to the start of the first button at or after it, unless that loses the lit button (section change only).
      let w = fit(L);
      if (bringLit && on && (!w || on.offsetLeft < w.left - 0.5 || on.offsetLeft + on.offsetWidth > w.right + 0.5)) {
        L = on.offsetLeft;
        w = fit(L);
      }
      if (!w) return;
      // 10 px of blank past the last whole button (the next button's word starts 14 px on): the fade lives in it.
      const more = w.last < btns.length - 1;
      const mw = `${w.right - w.left + (more ? 10 : 0)}px`;
      if (nav.style.maxWidth !== mw) nav.style.maxWidth = mw;
      nav.scrollLeft = w.left;
      prevL.current = nav.scrollLeft;
    } finally {
      trimming.current = false;
    }
  };
  const fades = () => {
    const nav = navRef.current;
    if (!nav) return;
    // A soft edge shows only where more buttons wait beyond it (over the button's own padding, never over a word).
    const l = nav.scrollLeft;
    nav.style.setProperty("--fade-l", "0px");
    nav.style.setProperty("--fade-r", l + nav.clientWidth < nav.scrollWidth - 1 ? "10px" : "0px");
  };
  let settle = 0;
  const settled = () => {
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      // Our own trim fires a scroll too: only a move away from where we left it is a person's.
      const nav = navRef.current;
      if (nav && Math.abs(nav.scrollLeft - prevL.current) > 0.5) userMoved.current = true;
      trim(!userMoved.current);
      fades();
    }, 140);
  };
  useLayoutEffect(() => {
    trim(true);
    place();
    fades();
    const pill = pillRef.current;
    // After the first placement: from now on a move glides.
    const id = requestAnimationFrame(() => pill?.setAttribute("data-ready", ""));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    // A new section: its lit button comes into view, and the strip is ours again.
    userMoved.current = false;
    trim(true);
    place();
    fades();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    let raf = 0;
    let gone = false;
    // The observed boxes are never the ones this callback resizes: the pill is placed (it is not observed), and a
    // re-trim, which sets the strip's width, is deferred to the next frame and only runs when room or a button changed.
    const retrim = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (gone) return;
        trim(!userMoved.current);
        place();
        fades();
      });
    };
    const btnW = new Map<Element, number>();
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      const room = nav.parentElement?.clientWidth ?? 0;
      if (room !== lastRoom.current) {
        lastRoom.current = room;
        changed = true;
      }
      for (const e of entries) {
        if (e.target === nav || e.target === nav.parentElement) continue;
        const w = (e.target as HTMLElement).offsetWidth;
        if (btnW.get(e.target) !== w) {
          btnW.set(e.target, w);
          changed = true;
        }
      }
      place();
      fades();
      if (changed) retrim();
    });
    ro.observe(nav);
    if (nav.parentElement) ro.observe(nav.parentElement);
    nav.querySelectorAll(".bar-btn").forEach((b) => ro.observe(b));
    // A late web font changes every label's width: place again once fonts are ready.
    void document.fonts?.ready?.then(() => {
      if (gone) return;
      place();
      retrim();
    });
    const onScroll = () => {
      fades();
      settled();
    };
    nav.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.clearTimeout(settle);
      nav.removeEventListener("scroll", onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  // The section this route is in lights its button; the bar itself never
  // changes. Its tabs show in the row beneath.
  const section = sectionFor(location);
  const litTab = litTabOf(section, location);
  const moreItem = section?.id === "more" ? moreItemOf(location) : null;
  // `Needs you N`: the spine's `reviewCount`, read once (never re-derived here). A null count is unknown: no pill, never 0.
  const reviewCount = useReviewInboxCount();
  const queueTotal = useCategorizationQueueTotal();
  const hasReviewCount = reviewCount != null && reviewCount > 0;
  const reviewPillHref = "/banking#needs-you";

  // (P4) Warm a section's REAL first queries on hover, focus and the first touch
  // of a press, so the page renders from cache on click (lib/warmRoutes).
  const qc = useQueryClient();
  const prefetch = (rawHref: string) => warmRoute(qc, rawHref);
  // ⭐ (PERF) After the open has paid for itself, every main page's chunk and first reads are warmed on idle (one pass per
  // document, whichever page was opened first), so a click on any button paints real content from memory.
  useLandingWarmup();

  // (#perf, perf phase 2) The NEXT LIKELY click, on idle: this section's other tabs.
  const sectionId = section?.id ?? null;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHome = sectionId === "overview";
    const tabs = (section?.tabs ?? []).map((t) => pathOf(t.href));
    return whenForegroundIdle(
      qc,
      { marks: onHome ? HOME_MARKS : undefined, quietMs: WARMUP_QUIET_MS, giveUpMs: WARMUP_GIVE_UP_MS },
      () => {
        for (const href of tabs.filter((h) => h !== pathOf(location)).slice(0, NEXT_LIKELY_TABS)) prefetchRouteSpeculatively(href);
      },
    );
    // Per section: moving to another section re-plans (and cancels a wait not yet run).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionId]);

  // ⭐ Scroll: a new page starts at the top, Back/Forward returns to where you
  // were (`lib/scrollRestore.ts`).
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    let off: (() => void) | undefined;
    let live = true;
    void import("@/lib/scrollRestore").then((m) => {
      if (live) off = m.installScrollRestoration(() => mainRef.current, () => !m.pageDataPending(qc));
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // The lit button stays inside the phone's sideways strip (`useBarPill` trims the window around it).
  const barRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  useBarPill(barRef, pillRef, `${sectionId ?? ""}|${hasReviewCount ? 1 : 0}`);

  // Under `···` the row names the open page only (Rules, or Settings): the two are
  // menu entries, not a pair of tabs. A sunset page under `···` shows no tab.
  const rowTabs = section?.id === "more" ? section.tabs.filter((t) => t.href === moreItem?.href) : (section?.tabs ?? []);
  const tabRibbon: RibbonTab[] = rowTabs.map((t) => ({ href: t.href, label: t.name }));

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      {/* ── The top bar: white, 54 px. Mark · six buttons · Needs you · ···. ─ */}
      <header
        data-testid="app-header"
        data-vt-bar=""
        className="sticky top-0 z-30 shrink-0 bg-chrome text-chrome-ink-2 inset-shadow-chrome-edge"
      >
        <div className="flex h-[var(--bar-h)] items-center gap-2 pl-2 pr-2 md:gap-3 md:pl-5 md:pr-5">
          <HomeMark />

          <nav
            ref={barRef}
            aria-label="Sections"
            data-testid="global-nav"
            className="bar-strip scrollbar-none relative -my-2 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-2"
          >
            <span ref={pillRef} aria-hidden className="bar-pill" />
            {BAR_SECTIONS.map((s) => {
              const on = section?.id === s.id;
              return (
                <Link
                  key={s.id}
                  href={s.href}
                  {...warmHandlers(prefetch, s.href)}
                  aria-current={on ? "page" : undefined}
                  data-testid={`topnav-${s.id}`}
                  className={cn(
                    "press bar-btn relative z-[1] flex min-h-9 flex-none items-center whitespace-nowrap rounded-full px-2.5 py-1.5 text-label sm:px-3 md:px-3.5",
                    on
                      ? "font-medium text-choice-on-ink"
                      : "font-medium text-chrome-ink-2 hover:bg-chrome-press hover:text-chrome-ink-hover",
                  )}
                >
                  {s.name}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex flex-none items-center gap-1.5 sm:gap-2">
            {hasReviewCount && (
              <Link
                href={reviewPillHref}
                {...warmHandlers(prefetch, reviewPillHref)}
                aria-label={reviewPillWords(reviewCount, queueTotal)}
                title={reviewPillWords(reviewCount, queueTotal)}
                data-testid="topnav-review-badge"
                className="press flex min-h-9 min-w-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-white px-2.5 py-1.5 sm:px-3 text-label font-medium text-chrome-ink-2 ring-1 ring-brand-line hover:bg-chrome-hover"
              >
                <span className="hidden sm:inline">Needs you</span>
                <span className="fig rounded-full bg-bad px-1.5 py-0.5 text-micro font-medium leading-none text-on-bad">
                  <FadeSwap value={reviewCount} />
                </span>
              </Link>
            )}
            <MoreMenu moreActive={section?.id === "more"} moreHref={moreItem?.href ?? null} prefetch={prefetch} />
          </div>
        </div>
      </header>

      {/* ── The thin row (40 px): this button's tabs, then Synced · Sync. ───── */}
      <div className="shrink-0">
      <div
        data-testid="section-nav"
        data-vt-tabs=""
        className="flex h-[var(--tabrow-h)] shrink-0 items-stretch justify-between gap-2 border-b border-brand-line bg-card pl-2 pr-3 md:gap-3 md:pl-4 md:pr-5"
      >
        <div className="min-w-0 flex-none">
          <TabRibbon
            tabs={tabRibbon}
            activeHref={litTab?.href ?? null}
            onPrefetch={prefetch}
            ariaLabel="Section pages"
            variant="section"
            testIdPrefix="sectionnav"
          />
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-end md:min-w-[7.5rem] md:flex-none">
          <Suspense fallback={null}>
            <ShellSync />
          </Suspense>
        </div>
      </div>
      {/* A failed sync's line on a phone: its own line under the tab row (sync-button.tsx puts it here; empty = hidden). */}
      <div id={SYNC_NOTE_SLOT} className="border-b border-brand-line bg-card empty:hidden sm:hidden" />
      </div>

      {/* ── Body: single full-width content column. ─────────────────────── */}
      <div className="flex min-h-0 flex-1">
        {/* ⚠️ THE ONLY VERTICAL SCROLLER inside the shell (index.css, the
            `html` note). `data-shell-scroller` is how code finds it
            (`shellScrollerOf`, `lib/shellScroll.ts`); `.shell-scroller`
            reserves its gutter. */}
        <main
          data-shell-scroller=""
          className="shell-scroller min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
          ref={mainRef}
        >
          {/* KEYED ON LOCATION: every navigation mounts a fresh page, and
              `PageFrame` decides once how it arrives (lib/motion.ts). */}
          <PageFrame key={location} path={location}>
            {children}
          </PageFrame>
        </main>
      </div>
    </div>
  );
}

/**
 * `···` — Rules and Settings, Appearance, and the account (What's new, Manage
 * account, Sign out, the build). One button in the bar on every screen size.
 * (`testid`s `topnav-more` and `morenav-*` are kept from the old More menu.)
 */
function MoreMenu({
  moreActive,
  moreHref,
  prefetch,
}: {
  moreActive: boolean;
  moreHref: string | null;
  prefetch: (href: string) => void;
}) {
  const clerk = useClerk();
  const unread = useWhatsNewUnread();
  const appearance = useAppearance();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="More"
          data-testid="topnav-more"
          className={cn(
            "press grid h-9 w-9 place-items-center rounded-full bg-white text-label font-medium leading-none ring-1 ring-brand-line hover:bg-chrome-hover data-[state=open]:bg-chrome-press",
            moreActive ? "text-chrome-ink" : "text-chrome-ink-2",
          )}
        >
          <span aria-hidden>···</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {MORE_ITEMS.map((item) => (
          <DropdownMenuItem key={item.href} asChild>
            <Link
              href={item.href}
              {...warmHandlers(prefetch, item.href)}
              aria-current={moreHref === item.href ? "page" : undefined}
              className="flex cursor-pointer items-center gap-2.5 aria-[current=page]:font-medium aria-[current=page]:text-brand-navy"
              data-testid={`morenav-${item.href.slice(1)}`}
            >
              {item.name}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-micro font-medium text-neutral-500">Appearance</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={appearance} onValueChange={(v) => isAppearance(v) && pickAppearance(v)}>
          {APPEARANCE_CHOICES.map(([key, name]) => (
            <DropdownMenuRadioItem
              key={key}
              value={key}
              data-testid={`appearance-${key}`}
              // Stay open: the other choices are one click away after a pick.
              onSelect={(e) => e.preventDefault()}
            >
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-testid="account-whats-new"
          onSelect={() => requestAnimationFrame(() => requestWhatsNewOpen())}
        >
          <Info className="mr-2 size-4" aria-hidden />
          {whatsNewMenuLabel(unread)}
        </DropdownMenuItem>
        <DropdownMenuItem data-testid="account-manage" onSelect={() => clerk.openUserProfile()}>
          <UserRound className="mr-2 size-4" aria-hidden />
          Manage account
        </DropdownMenuItem>
        <DropdownMenuItem data-testid="account-sign-out" onSelect={() => void clerk.signOut()}>
          <LogOut className="mr-2 size-4" aria-hidden />
          Sign out
        </DropdownMenuItem>
        <DropdownMenuItem data-testid="account-version" onSelect={copyVersion}>
          <Info className="mr-2 size-4" aria-hidden />
          {VERSION_LABEL}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * ⭐⭐ THE PAGE'S FRAME, AND HOW IT ARRIVES (lib/motion.ts). A click's View Transition already IS the arrival
 * (`.page-crossed`: no lift of its own); without one the page arrives whole after the old one left (`.page-whole`);
 * the first page of a visit is simply there (lib/motion.ts `takeArrival`); anything else gets the plain `.page-in`. Decided at mount and never again, and the whole arrival drops
 * to `animation: none` when it lands, so nothing re-renders it into replaying. Its sections rise on their own stagger.
 * `.shell-pad` is p-3 md:p-5, read from --shell-pad-x/-y so the pages' sticky heads bleed by the same numbers.
 */
function PageFrame({ path, children }: { path: string; children: React.ReactNode }) {
  const [kind] = useState(() => {
    const k = takeArrival(path);
    // The first page of a visit is simply there (no page fade, so first and largest paint never wait); its sections
    // still take a soft rise from a visible start (`useRise` reads `firstOpen`, index.css `.rise-soft`).
    notePageArrived(k === "first");
    return k;
  });
  useEffect(() => {
    loadMotionExtra();
    void import("@/lib/motion-probe").then((m) => m.sampleArrival(), () => {});
  }, []);
  const cls = kind === "first" ? "" : kind === "crossed" ? "page-in page-crossed" : kind === "whole" ? "page-in page-whole" : "page-in";
  return (
    <div
      data-page=""
      className={`shell-pad mx-auto max-w-[1600px] ${cls}`}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && (e.animationName === "pageFade" || e.animationName === "pageIn")) e.currentTarget.style.animation = "none";
      }}
    >
      {children}
    </div>
  );
}
