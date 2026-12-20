import { RollIf, firstOpenWindow, reducedMotion, useRise } from "@/lib/motion";
import { fmtMoney } from "@/lib/money";
import { useGrow } from "@/lib/useGrow";
import { createContext, useContext, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Link } from "wouter";
import { GlideHeight } from "@/components/collapse";

/**
 * The kit — shared class strings and the four components the whole app builds
 * out of. Ported from KFI-Housing's `src/web/ui.tsx`, which is the lean
 * dependency-free port of the Financial Dashboard's card/button/table language.
 *
 * `press` (index.css) carries the colour/transform transition, so every button
 * in the app answers a click on the frame it happens: one edit, all of them.
 */

/**
 * ⭐ ONE TILE, ON EVERYTHING (rebuild Stage 1; softened 2026-12-18, "not like a pro app" → 20 px, lit and layered):
 * a 20 px corner (`--radius-card`), a barely visible vertical gradient, a 1px soft edge (`--card-edge`, through the
 * `ring-1 ring-brand-line` hook), a lit top rim and ONE two-stop shadow (`--shadow-card`), all via `.surface`.
 * Do not add a `shadow-*` on top. ONE tile per screen is the navy hero (`Card hero`).
 */
export const card =
  "card-bleed surface relative overflow-hidden rounded-card ring-1 ring-brand-line";
/** ⚠️ `relative z-[1]` keeps the head above `.card-bleed::before`, which paints
 *  from the top edge down; without it the hover stain sits over the title. */
export const cardHead =
  "relative z-[1] flex items-center gap-2.5 border-b border-brand-line px-4 py-2.5";

/** Navy is the primary action (owner, 2026-11-12) — never orange. */
export const btn =
  "press rounded-full bg-btn-primary px-3.5 py-1.5 text-body font-medium text-white hover:bg-btn-primary-hover disabled:pointer-events-none disabled:opacity-55";
export const btnSm =
  "press rounded-full bg-btn-primary px-2.5 py-1 text-micro font-medium text-white hover:bg-btn-primary-hover disabled:pointer-events-none disabled:opacity-55";
export const btnSecondary =
  "press rounded-full bg-white px-3.5 py-1.5 text-body font-medium text-neutral-800 ring-1 ring-input hover:bg-neutral-50 disabled:pointer-events-none disabled:opacity-55";
/** The small button on the navy hero tile: white, with navy ink (a navy button would vanish into it). */
export const btnHeroSm =
  "press rounded-full bg-hero-ink px-2.5 py-1 text-micro font-medium text-hero-on-ink hover:bg-hero-ink/90 disabled:pointer-events-none disabled:opacity-55";
export const btnSecondarySm =
  "press rounded-full bg-white px-2.5 py-1 text-micro font-medium text-neutral-800 ring-1 ring-input hover:bg-neutral-50 disabled:pointer-events-none disabled:opacity-55";
/** ⚠️ Hover is a DEEPER ORANGE, not a dark red — `bg-bad` is #e16d3e, and a
 *  crimson hover under an orange rest state reads as two different buttons. */
export const btnDanger =
  "press rounded-full bg-bad px-3.5 py-1.5 text-body font-medium text-on-bad hover:bg-bad-hover disabled:pointer-events-none disabled:opacity-55";
/**
 * ⭐ NOT A LINK. Secondary actions used to render as web-page hypertext — blue,
 * underlined, `edit` / `delete` / `+ add`. They are app controls, so they read
 * as controls: a quiet ghost chip with a hairline ring, uniform height, no
 * blue, no underline. One token, so every call site moves at once.
 */
export const btnLink =
  "press inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-micro font-medium text-neutral-700 ring-1 ring-input hover:bg-neutral-50 hover:text-brand-navy disabled:pointer-events-none disabled:opacity-55";
export const btnLinkDanger =
  "press inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-micro font-medium text-bad-ink ring-1 ring-bad/20 hover:bg-bad-bg disabled:pointer-events-none disabled:opacity-55";

/** A card that lifts on hover and dips on click — landing tiles, row cards. */
export const cardButton =
  "press group relative flex h-full flex-col overflow-hidden rounded-card surface text-left hover:-translate-y-0.5 hover:shadow-lift hover:ring-brand-navy/25";

export const input =
  "w-full rounded-control bg-white px-3 py-2 text-body ring-1 ring-input focus:outline-none focus:ring-2 focus:ring-brand-navy/40";
export const inputInline =
  "fig rounded-control bg-transparent px-1.5 py-0.5 text-label ring-1 ring-transparent transition-colors hover:ring-brand-line focus:bg-white focus:ring-brand-navy/40 focus:outline-none";
/** A form field's label: 12 px, medium, readable grey, sentence case. (The capital label above a big number is `label`.) */
export const fieldLabel =
  "text-micro font-medium text-neutral-600";

/** A figure's label above its number: the same voice as every other label. */
export const figLabel = "text-micro font-medium text-neutral-600";

/**
 * A toggle (range preset, pill, kind chip, horizon): selected is navy ink on a
 * faint navy wash inside a navy hairline, so solid navy stays the primary
 * button (`btn`). Pair with `aria-pressed`. Several side by side read best as
 * ONE segmented control: `Segmented` + `segment()` (components/next/Toolbar).
 */
export const toggle = (on: boolean) =>
  `press rounded-control px-2.5 py-1 text-label font-medium ring-1 ${
    on ? "bg-brand-wash/[0.07] text-brand-navy ring-brand-navy" : "bg-white text-neutral-700 ring-input hover:bg-neutral-50"
  }`;

/** The one "View as table" summary line (Budget's and Debt's pictures): the browser's own arrow, flush with the card's text. */
export const disclosureSummary =
  "press cursor-pointer rounded-control text-micro font-medium text-secondary-ink hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40";

/** ⭐ ONE TABLE STYLE (2026-11-12): a restrained 12 px medium grey head with
 *  one hairline under it, 13 px rows on subtle separators, money
 *  right-aligned in tabular lining figures. */
export const th =
  "whitespace-nowrap border-b border-brand-line px-4 py-2 text-left text-micro font-medium uppercase tracking-label text-secondary-ink";
export const td = "border-b border-brand-line px-4 py-2 text-label";
/** Money and counts: Inter's tabular lining figures (`.fig`), right-aligned.
 *  They line up down a column and never reflow as they update. */
export const tdNum = `${td} fig text-right`;

export const errorBanner =
  "mb-4 rounded-card bg-bad-bg px-4 py-2.5 text-body text-bad-ink ring-1 ring-bad/15";
export const emptyNote = "px-4 py-5 text-center text-body text-neutral-600";

/** A titled page. No padding of its own: the shell's `.shell-pad` already pads
 *  every page, and a second `px-6 py-8` inside it doubled the gutter. */
export function Page(props: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="w-full">
      <h1 className={props.sub ? "text-display font-medium text-foreground" : "mb-4 text-display font-medium text-foreground"}>{props.title}</h1>
      {props.sub && <p className="mb-4 mt-1 text-label text-neutral-500">{props.sub}</p>}
      {props.children}
    </div>
  );
}

/**
 * The trail back up. Muted app text with `›` separators — it used to be blue
 * underlined hypertext sitting on top of every page, which is exactly what made
 * the app read as a web page.
 */
export function Crumbs(props: {
  trail: Array<{ label: string; href?: string }>;
  /** The shell's breadcrumb: darker, so it reads as a path and not as decoration. */
  strong?: boolean;
}) {
  const strong = props.strong === true;
  return (
    <nav
      aria-label="Breadcrumb"
      className={`mb-1 flex flex-wrap items-center gap-1 text-micro ${strong ? "text-muted-foreground" : "text-neutral-500"}`}
    >
      {props.trail.map((c, i) => (
        <span key={`${c.label}-${i}`} className="flex items-center gap-1">
          {i > 0 && (
            <span aria-hidden className={strong ? "text-muted-foreground" : "text-neutral-300"}>
              ›
            </span>
          )}
          {c.href ? (
            <Link
              href={c.href}
              className={`press rounded-control px-1 py-0.5 font-medium hover:bg-neutral-100 hover:text-brand-navy ${strong ? "text-brand-navy" : "text-neutral-500"}`}
            >
              {c.label}
            </Link>
          ) : (
            <span className={strong ? "px-1 py-0.5 font-medium text-brand-navy" : "px-1 py-0.5 text-neutral-500"}>
              {c.label}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

/**
 * A number and what it is — the dashboard's KpiCard geometry, exactly.
 *
 * ⚠️ `ok` AND THE DEFAULT ARE BOTH THE RESTING CHARCOAL, DELIBERATELY. Good is
 * the resting state and does not shout; only `bad` takes a colour (the alarm
 * ink), and `navy` is kept for a call site that asks for it. That means THE
 * LABEL has to say what the number is, because colour no longer does it.
 *
 * ⭐ LABEL ABOVE, VALUE BELOW, FIGURE NUMERALS. `hint` is the third line the old
 * stat shapes had nowhere to put — which is how context ended up as a paragraph
 * somewhere else on the page.
 */
export function Stat(props: {
  value: ReactNode;
  label: string;
  /** Usually a string; a node when a figure inside it needs mono numerals. */
  hint?: ReactNode;
  tone?: "ok" | "bad" | "navy";
  /** Staggers the entrance, one --stagger step apart, like the landing grid. */
  index?: number;
  onClick?: () => void;
  "data-testid"?: string;
}) {
  // `bad` is the alarm colour itself: a figure is large text (3:1 is enough), like the summary figures.
  const tone = props.tone === "bad" ? "text-bad" : props.tone === "navy" ? "text-brand-navy" : "text-foreground";
  // A plain number is rounded; anything pre-formatted ("5 / 12", money)
  // is rendered as given — never re-format someone else's string.
  const shown = typeof props.value === "number" ? Math.round(props.value) : props.value;
  const clickable = props.onClick
    ? "cursor-pointer rounded-control text-left transition-colors duration-[var(--dur-in)] hover:bg-chrome-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40"
    : "";
  const Tag = props.onClick ? "button" : "div";
  return (
    <Tag
      {...(props.onClick ? { type: "button" as const, onClick: props.onClick } : {})}
      data-testid={props["data-testid"]}
      className={`min-w-[132px] border-l border-brand-line px-4 py-2 first:border-l-0 first:pl-0 ${clickable}`}
      style={
        props.index != null
          ? { animationDelay: `calc(${Math.min(props.index, 12)} * var(--stagger))` }
          : undefined
      }
    >
      <div className={fieldLabel}>{props.label}</div>
      <div className={`fig mt-0.5 text-title font-medium ${tone}`}>
        <RollIf value={shown} />
      </div>
      {props.hint ? <div className="mt-0.5 text-micro text-neutral-600">{props.hint}</div> : null}
    </Tag>
  );
}

/**
 * ⭐ WHERE THE PROSE WENT.
 *
 * The explanations do not get deleted, they get demoted: the tile face carries
 * a number and two or three words, and the sentence that says which basis it
 * uses lives one hover away. That matters, because the standing rule is that a
 * drill discloses what it is counting — deleting the disclosure to make the
 * page tidy would trade a real property of this app for a visual one.
 */
export function Help(props: { children: string; className?: string }) {
  return (
    <span
      title={props.children}
      tabIndex={0}
      role="note"
      aria-label={props.children}
      className={`press inline-flex h-4 w-4 shrink-0 cursor-help items-center justify-center rounded-full text-[9px] font-medium text-neutral-500 ring-1 ring-brand-line hover:text-brand-navy hover:ring-brand-navy/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40 ${props.className ?? ""}`}
    >
      ?
    </span>
  );
}

/**
 * ⭐ ONE FOOTNOTE PER CARD, AT THE BOTTOM — the only place a full sentence is
 * allowed on a page. It says where the number came from and defines the one
 * word somebody would otherwise ask about. Two sentences is the cap; a third
 * means the content belongs in the card subtitle or nowhere.
 */
export function Foot(props: {
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <p
      data-testid={props["data-testid"]}
      className={`border-t border-brand-line px-4 py-2 text-micro text-neutral-600 ${props.className ?? ""}`}
    >
      {props.children}
    </p>
  );
}

/**
 * The ONE sanctioned coloured box.
 *
 * ⚠️ FOR A CAVEAT ABOUT THE DATA, NEVER FOR EMPHASIS. It is deep orange, which
 * on this palette means bad — so a note that is merely interesting spends the
 * only alarm colour the app has and makes the real one unreadable.
 */
export function Note(props: { children: ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-control bg-bad-bg px-3 py-2 text-micro text-bad ring-1 ring-bad/25">
      <span className="mt-px shrink-0 font-medium uppercase tracking-wide">Note</span>
      <span className="text-neutral-600">{props.children}</span>
    </div>
  );
}

export function Field(props: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`mb-3 flex flex-col gap-1 ${props.className ?? ""}`}>
      <label className={fieldLabel}>{props.label}</label>
      {props.children}
    </div>
  );
}


/* ══════════════════════════════════════════════════════════════════════════
   ⭐ THE REBUILD KIT (Stage 1). The shared pieces every page of the rebuild is
   built from, once. Every colour, size and radius is a token in index.css
   (light and dark); a page never takes a colour literal. Usage is one line at
   each piece. Words stay few: these draw labels, numbers and bars, no prose.
   ══════════════════════════════════════════════════════════════════════════ */

/** CENTS RULE. Whole dollars on big numbers, bars and chips: `whole(2275.4)` → "$2,275". "—" when missing. */
export const whole = (amount: string | number | null | undefined, opts: { signed?: boolean } = {}): string =>
  fmtMoney(amount, { whole: true, signed: opts.signed });
/** CENTS RULE. Cents in tables, on Reconcile's two balances and on "Pay this Friday": `cents(1881.47)` → "$1,881.47". "—" when missing. */
export const cents = (amount: string | number | null | undefined, opts: { signed?: boolean } = {}): string =>
  fmtMoney(amount, { signed: opts.signed });

/**
 * `<Money value={n} />` whole dollars (default); `<Money value={n} cents />` for a table or the two cases above.
 * Tabular figures, never a hard-coded number.
 */
export function Money(props: { value: string | number | null | undefined; cents?: boolean; className?: string }) {
  return <span className={`fig ${props.className ?? ""}`}>{props.cents ? cents(props.value) : whole(props.value)}</span>;
}

/** The capital label above a big number: 12 px, semibold, wide-tracked capitals. Class string for a heading you draw yourself. */
export const label = "text-micro font-medium uppercase tracking-label text-neutral-700";
/** `<Label>Checking</Label>` — the label above every big number. */
export function Label(props: { children: ReactNode; className?: string }) {
  const hero = useHero();
  return <div className={`${hero ? label.replace("text-neutral-700", "text-hero-ink-2") : label} ${props.className ?? ""}`}>{props.children}</div>;
}

/** True inside the navy hero tile, so the figures, labels, chips and bars inside take its white ink. */
const HeroCtx = createContext(false);
export const useHero = (): boolean => useContext(HeroCtx);
/** A pop-up opened from inside a hero tile sits on its own light surface: its chips and controls are not the hero's translucent ones. */
export function OutsideHero({ children }: { children: ReactNode }) {
  return <HeroCtx.Provider value={false}>{children}</HeroCtx.Provider>;
}

/**
 * `<Card title="Over budget" aside="December · $17,003 of $14,442">…</Card>` — the 20 px tile.
 * `title` is the 15 px semibold heading, `aside` the small grey fact at its right. Both optional; `bare` drops the padding
 * for a card that draws its own (a table, a chart edge to edge). `hero` makes it THE navy tile of its screen (one only).
 * It rises once with its page, on the page's soft stagger (`useRise`).
 */
export function Card(props: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bare?: boolean;
  hero?: boolean;
  onClick?: () => void;
  "data-testid"?: string;
}) {
  const hero = props.hero === true;
  const rise = useRise();
  // A card that lays its children out as a flex or grid does that itself: only the others glide (a stretched h-full card glides too).
  const glide = !/\b(flex|grid)\b/.test(props.className ?? "");
  const head =
    props.title != null || props.aside != null ? (
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className={`text-title font-medium ${hero ? "text-hero-ink" : "text-foreground"}`}>{props.title}</h2>
        {props.aside != null ? <div className={`fig text-micro ${hero ? "text-hero-ink-2" : "text-secondary-ink"}`}>{props.aside}</div> : null}
      </div>
    ) : null;
  const cls = `${card} ${hero ? "hero-tile" : ""} ${rise.className ?? ""} ${props.bare ? "" : "p-5 md:p-6"} ${props.onClick ? "press surface-lift cursor-pointer text-left" : ""} ${props.className ?? ""}`;
  if (props.onClick) {
    return (
      <HeroCtx.Provider value={hero}>
        <button type="button" onClick={props.onClick} data-testid={props["data-testid"]} style={rise.style} className={`${cls} block w-full`}>
          {head}
          {glide ? <GlideHeight>{props.children}</GlideHeight> : props.children}
        </button>
      </HeroCtx.Provider>
    );
  }
  return (
    <HeroCtx.Provider value={hero}>
      <section data-testid={props["data-testid"]} style={rise.style} className={cls}>
        {head}
        {glide ? <GlideHeight>{props.children}</GlideHeight> : props.children}
      </section>
    </HeroCtx.Provider>
  );
}

/** Cents, when a figure has them, sit a step dimmer than the dollars: "$1,881" + ".47". Whole dollars have none. */
function withDimCents(value: ReactNode): ReactNode {
  if (typeof value !== "string") return value;
  const m = /^(.*\d)(\.\d{2})$/.exec(value);
  return m ? (
    <>
      <RollIf value={m[1]} />
      <span className="opacity-55">{m[2]}</span>
    </>
  ) : (
    <RollIf value={value} />
  );
}

/** A figure that has just become real (a dash or a skeleton before it) settles up into its cell ONCE, visible from its first frame
 * (`.settle-in`: a start at opacity 0 kept the largest paint waiting for the end of the roll); after that a change rolls as before. */
function SettleRoll({ value }: { value: ReactNode }) {
  const done = useRef(false);
  const wrapped = useRef(false);
  const [play, setPlay] = useState(false);
  const text = typeof value === "string" ? value : null;
  useLayoutEffect(() => {
    if (done.current || text == null || !/^[+\-−(]?\$?[+\-−]?\d/.test(text.trim())) return;
    done.current = true;
    if (!reducedMotion() && firstOpenWindow()) setPlay(true);
  }, [text]);
  // Once it has played, the figure KEEPS its cell: taking the wrapper away at the end repaints the text as a new, larger
  // node, and the browser then counts the page's largest paint from the END of the roll (Budget measured 0.9 s late).
  if (done.current && (play || wrapped.current)) {
    wrapped.current = true;
    return (
      <span className={play ? "inline-grid overflow-clip align-bottom" : "inline-grid align-bottom"}>
        <span className={play ? "settle-in whitespace-nowrap" : "whitespace-nowrap"} style={{ gridArea: "1 / 1" }} onAnimationEnd={(e) => { if (e.target === e.currentTarget) setPlay(false); }}>
          {withDimCents(value)}
        </span>
      </span>
    );
  }
  return <>{withDimCents(value)}</>;
}

/**
 * `<BigNumber value="$2,275" unit="today" />` — the one number a card is about: 56 px, weight 500, tight tracking,
 * tabular, a small grey unit beside it ("today", "of $14,442 plan", "Jan 7"). `tone="bad"` is orange (over, late, needs
 * you). `size="medium"` is the 28 px step. `value` is a ready string (use `whole()` / `cents()`); it rolls up once when it
 * first has its number, then rolls on change like the KPI cards. Inside the hero tile it is white.
 */
export function BigNumber(props: {
  value: ReactNode;
  unit?: ReactNode;
  tone?: "ink" | "bad";
  size?: "big" | "medium";
  className?: string;
  /** Inside a button (phrasing content only): a span that lays out like the div. */
  as?: "div" | "span";
  "data-testid"?: string;
}) {
  const Tag = props.as ?? "div";
  const medium = props.size === "medium";
  const hero = useHero();
  const ink = props.tone === "bad" ? (hero ? "text-brand-orange" : "text-bad") : hero ? "text-hero-ink" : "text-foreground";
  return (
    <Tag className={`flex items-baseline gap-2.5 ${props.className ?? ""}`} data-testid={props["data-testid"]}>
      <span className={`fig font-medium tracking-figure ${medium ? "text-medium" : "text-big"} ${ink}`}>
        <SettleRoll value={props.value} />
      </span>
      {props.unit != null ? <span className={`text-label ${hero ? "text-hero-ink-2" : "text-secondary-ink"}`}>{props.unit}</span> : null}
    </Tag>
  );
}
/** The 30 px step on its own: `<MediumNumber value="$1,881" unit="Capital One" />`. */
export function MediumNumber(props: { value: ReactNode; unit?: ReactNode; tone?: "ink" | "bad"; className?: string; as?: "div" | "span" }) {
  return <BigNumber {...props} size="medium" />;
}

/**
 * `<Chip>Low $750 · Jan 7</Chip>` — a small, fully rounded pill for a FACT, on a soft tint. `tone="good"` is the green
 * one (Matches bank, Paid), `tone="bad"` orange (late, needs you). Not a button. Inside the hero tile a plain or good
 * chip is a translucent white pill (the good one with a small teal dot); a bad one stays a light alarm pill.
 */
export function Chip(props: { children: ReactNode; tone?: "plain" | "good" | "bad"; className?: string; "data-testid"?: string }) {
  const hero = useHero();
  const tone =
    props.tone === "bad"
      ? "bg-bad-bg text-bad-ink"
      : hero
        ? "bg-hero-chip text-hero-ink"
        : props.tone === "good"
          ? "bg-chip-good-bg text-chip-good-ink"
          : "bg-chip-bg text-foreground";
  return (
    <span
      data-testid={props["data-testid"]}
      className={`fig inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-micro font-medium ${tone} ${props.className ?? ""}`}
    >
      {hero && props.tone === "good" ? <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-hero-good" /> : null}
      {props.children}
    </span>
  );
}

/**
 * `<ChoiceChips value={view} onChange={setView} options={[{ value: "week", label: "Week" }, …]} ariaLabel="Range" />`
 * — pills for a CHOICE (Week / Month / Year, Over / All). The picked one is filled navy (`--color-choice-on-bg`).
 */
export function ChoiceChips<T extends string>(props: {
  options: ReadonlyArray<{ value: T; label: ReactNode }>;
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const hero = useHero();
  return (
    <div role="group" aria-label={props.ariaLabel} className={`scrollbar-none flex min-w-0 max-w-full flex-wrap items-center gap-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto chip-scroll max-sm:[&>button]:flex-none ${props.className ?? ""}`}>
      {props.options.map((o) => {
        const on = o.value === props.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => props.onChange(o.value)}
            className={`press whitespace-nowrap rounded-full px-3 py-1 text-micro font-medium ${
              hero
                ? on
                  ? "bg-hero-ink text-hero-on-ink"
                  : "bg-hero-chip text-hero-ink hover:bg-hero-track"
                : on
                  ? "bg-choice-on-bg text-choice-on-ink"
                  : "bg-chip-bg text-foreground hover:bg-chrome-press"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** The shared columns of a list of bar rows (pass `shared` to each `BarRow`): name and date to their content, the bar the rest, the amount right. */
export const barGrid = "grid grid-cols-[fit-content(70%)_minmax(2.5rem,1fr)_auto] gap-x-3 sm:gap-x-4";

/**
 * ONE ranked bar row: name, bar, amount. `value` and `max` size the bar (`max` is the longest row of the list);
 * `amount` is the ready text (`whole(...)`). `tone`: "over" orange, "money" teal (money in, cards), "ink" navy.
 * The bar is thin (6 px), fully rounded, on a soft track, and grows from zero once (`index` steps a list's bars apart).
 */
export function BarRow(props: {
  name: ReactNode;
  /** A second piece beside the name (a date): never cut. It stays on the name's line when both fit, else drops under it. */
  note?: ReactNode;
  value: number;
  max: number;
  amount: ReactNode;
  tone?: "over" | "money" | "ink";
  index?: number;
  /** Gets the button, so a pop-up can return focus to it. */
  onClick?: (trigger: HTMLElement) => void;
  /** Inside a `RankedBars` list: the rows share the list's columns (one grid, the same edges on every row). */
  shared?: boolean;
  "data-testid"?: string;
}) {
  const hero = useHero();
  const tone = props.tone === "over" ? "bg-bad" : props.tone === "money" ? "bg-money-in" : hero ? "bg-hero-fill" : "bg-brand-fill";
  const pct = props.max > 0 ? Math.max(0, Math.min(100, (props.value / props.max) * 100)) : 0;
  const grow = useGrow(pct, props.index ?? 0);
  const Tag = props.onClick ? "button" : "div";
  const nameRef = useRef<HTMLSpanElement>(null);
  const noteRef = useRef<HTMLSpanElement>(null);
  const [dropped, setDropped] = useState(false);
  useLayoutEffect(() => {
    const n = nameRef.current;
    const d = noteRef.current;
    if (!n || !d) return;
    const check = () => setDropped(d.offsetTop >= n.offsetTop + n.offsetHeight - 2);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(n);
    ro.observe(d);
    return () => ro.disconnect();
  }, [props.name, props.note]);
  const layout = props.shared
    ? "col-span-3 grid-cols-subgrid"
    : "grid-cols-[fit-content(70%)_minmax(2.5rem,1fr)_auto] gap-3 sm:gap-4";
  return (
    <Tag
      {...(props.onClick ? { type: "button" as const, onClick: (e: MouseEvent<HTMLElement>) => props.onClick?.(e.currentTarget) } : {})}
      data-testid={props["data-testid"]}
      className={`grid w-full items-center rounded-control py-1.5 text-left text-body ${layout} ${props.onClick ? "press hover:bg-chrome-hover" : ""}`}
    >
      <span className={`flex min-w-0 flex-wrap items-baseline gap-x-2 ${hero ? "text-hero-ink" : "text-foreground"}`}>
        <span ref={nameRef} className="min-w-0 break-words">{props.name}</span>
        {props.note != null ? (
          <span ref={noteRef} className="relative shrink-0 whitespace-nowrap">
            <span aria-hidden className={`absolute -left-1 top-0 -translate-x-1/2 ${dropped ? "invisible" : ""}`}>·</span>
            {props.note}
          </span>
        ) : null}
      </span>
      <span className={`h-1.5 rounded-full ${hero ? "bg-hero-track" : "bg-track"}`} aria-hidden>
        <span className={`bar-sweep block h-full rounded-full ${tone}`} style={grow.style} onTransitionEnd={grow.onTransitionEnd} />
      </span>
      <span className={`fig min-w-[3.5rem] text-right font-medium ${hero ? "text-hero-ink" : "text-foreground"}`}>{props.amount}</span>
    </Tag>
  );
}

/**
 * The ranked list: `<RankedBars rows={[{ key, name, value, amount }]} tone="over" />`. Sorts longest first (by `value`)
 * and sizes every bar against the longest.
 */
export function RankedBars(props: {
  rows: ReadonlyArray<{ key: string; name: ReactNode; note?: ReactNode; value: number; amount: ReactNode; onClick?: () => void }>;
  tone?: "over" | "money" | "ink";
  className?: string;
}) {
  const rows = [...props.rows].sort((a, b) => b.value - a.value);
  const max = rows.length > 0 ? rows[0]!.value : 0;
  return (
    <div className={`${barGrid} ${props.className ?? ""}`} data-testid="ranked-bars">
      {rows.map((r, i) => (
        <BarRow key={r.key} name={r.name} note={r.note} value={r.value} max={max} amount={r.amount} tone={props.tone} index={i} onClick={r.onClick} shared />
      ))}
    </div>
  );
}

/** How far through the month: 17 of 31 → 0.548 (the plan bar's tick). Clamped to 0..1. */
export function monthShare(dayOfMonth: number, daysInMonth: number): number {
  if (!(daysInMonth > 0)) return 0;
  return Math.max(0, Math.min(1, dayOfMonth / daysInMonth));
}

/** A bar's fill: grows from zero to `pct` once (`useGrow`), then slides on a change. The caller sizes and colours it. */
export function GrowFill(props: { pct: number; index?: number; className?: string; "data-testid"?: string }) {
  const grow = useGrow(Math.max(0, Math.min(100, props.pct)), props.index ?? 0);
  return <span data-testid={props["data-testid"]} className={`bar-sweep block h-full rounded-full ${props.className ?? ""}`} style={grow.style} onTransitionEnd={grow.onTransitionEnd} />;
}

/**
 * The plan bar: a 6 px track filled to spent ÷ plan (orange when over), with a thin tick at today's share of the month.
 * `<PlanBar spent={13242} plan={14442} todayShare={monthShare(17, 31)} />`. No plan → empty track (never a divide by zero).
 * It grows from zero once, like every bar.
 */
export function PlanBar(props: { spent: number; plan: number; todayShare?: number; index?: number; "data-testid"?: string }) {
  const hero = useHero();
  const over = props.plan > 0 ? props.spent > props.plan : props.spent > 0;
  const fill = props.plan > 0 ? Math.max(0, Math.min(1, props.spent / props.plan)) : 0;
  const grow = useGrow(fill * 100, props.index ?? 0);
  return (
    <div
      className={`relative h-1.5 w-full rounded-full ${hero ? "bg-hero-track" : "bg-track"}`}
      role="img"
      aria-label={over ? "Over plan" : "Within plan"}
      data-testid={props["data-testid"]}
    >
      <div className={`bar-sweep h-full rounded-full ${over ? "bg-bad" : hero ? "bg-hero-fill" : "bg-brand-fill"}`} style={grow.style} onTransitionEnd={grow.onTransitionEnd} />
      {props.todayShare != null ? (
        <span
          aria-hidden
          data-testid="plan-bar-tick"
          className={`absolute -top-[3px] h-3 w-0.5 rounded-full ${hero ? "bg-hero-ink" : "bg-tick"}`}
          style={{ left: `calc(${Math.max(0, Math.min(1, props.todayShare)) * 100}% - 1px)` }}
        />
      ) : null}
    </div>
  );
}

/** TABLE: small capital headers (`th`), hairline rows (`td`), right-aligned money (`tdNum`). `<table className={table}>`. */
export const table = "w-full border-collapse";

/**
 * A plain select for a short list that is NOT categories (a planned item to match, say). `unsure` draws the orange
 * outline. `<ChoiceSelect value={id} options={[{ value, label }]} onChange={…} unsure />`. Every category list is
 * `components/category-chooser.tsx` (`CategoryChooser`), which takes this look (`categorySelect`).
 */
export const categorySelect =
  "press soft-select h-8 max-w-full rounded-control bg-white pl-2.5 pr-8 text-label text-foreground ring-1 ring-input hover:ring-brand-navy/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/40";
/** Not sure: a tinted ground and one thin orange ring (never a heavy outline; neutral tint in dark, so never brown). */
export const categorySelectUnsure = "bg-bad-bg ring-1 ring-bad";
export function ChoiceSelect(props: {
  value: string;
  options: ReadonlyArray<{ value: string; label: string; disabled?: boolean; title?: string }>;
  onChange: (v: string) => void;
  unsure?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  title?: string;
  testId?: string;
  onClick?: (e: MouseEvent<HTMLSelectElement>) => void;
}) {
  return (
    <select
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title}
      aria-label={props.ariaLabel ?? "Category"}
      data-testid={props.testId}
      data-unsure={props.unsure ? "" : undefined}
      className={cn(categorySelect, props.unsure && categorySelectUnsure, props.className)}
    >
      {props.placeholder != null ? <option value="">{props.placeholder}</option> : null}
      {props.options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled} title={o.title}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
