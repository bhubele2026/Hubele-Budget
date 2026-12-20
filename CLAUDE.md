# CLAUDE.md — Engineering guardrails for H2 Budget

Standing rules for all work in this repo. Read before changing anything. These
override convenience: when a rule and a shortcut conflict, the rule wins. If a
task seems to require breaking one, **stop and ask.**

H2 Budget is a personal/family budgeting app (pnpm monorepo). Its single goal is
to get the household out of debt; correctness and trust beat everything.

---

## 1. Money & correctness (non-negotiable)

- **Code computes every figure.** Every number on screen is computed in
  application code from verified records. A language model may classify a
  transaction, extract fields from a receipt, draft text, or propose a change;
  it **never computes a money figure, never writes an amount, never raises a
  budget or goal**, and every model output is validated by code (schema and
  business rules) before it touches a row. Model calls are bounded (timeouts,
  retries, per-household caps) and logged with redaction. (Owner's decision,
  2026-10-07; it replaces the 2026-08 "no AI" rule.)
- **Never change financial calculations, queries, or stored data values** while
  doing UI, routing, performance, or copy work. UI consumes existing hooks/data
  unchanged. If a change genuinely requires touching financial logic, **stop and
  ask first.**
- After any change that could affect displayed numbers, **confirm no financial
  totals changed.**
- **The north star is being out of debt.** Judge features by payoff impact.
  The Overview shows what is owed (the amount, with its scope named: "$X owed
  across <the debts it covers>") next to the share paid off, as in the
  owner's Overview mockup. The amounts come from the debts endpoint through
  the one shared total (`remainingDebtTotal` / `remainingDebtScope` in
  `lib/debtBalance.ts`, the same call the Debt page makes, parity-tested),
  never from the spine: the spine is still tested to refuse to carry a
  balance at all (see §3, spine law). (Owner's decision, Stage 12: it replaces
  "% paid leads, the amount left a smaller line", which replaced "% paid,
  never the amount owed".)

## 2. Data fetching & performance (hard rules)

- **Never fetch unbounded transaction lists.** Every `/api/transactions` query
  must be scoped with `from`/`to` and a **small `limit` (default ≤ 100** for
  list views). Summary/aggregate pages request **server-computed aggregates**,
  not raw rows. **The `limit=5000` pattern is banned.**
- **Filter in SQL, not in the browser.** If a page keeps only some of what it
  asked for, it asked wrong — `/api/transactions` takes `uncategorized`,
  `source`, `categoryId`, `excludeTransfers`, `search` and an
  amount range. The Reports → Spending popover pulled a whole window to keep
  the uncategorized rows out of it; it now asks for those rows.
- **A capped pull discloses its cap.** The server answers newest-first and cuts
  at the limit, so a window that overflows silently loses its OLDEST rows — a
  compare-to-previous quietly drawn against half a period. A page that cannot
  move to an aggregate (Reports → Cash flow charts rows individually) says on
  screen that it is showing the most recent N. It never just truncates.
- **Every `useQuery` has an explicit, sensible `staleTime`/`gcTime`.** Slow-
  changing data (settings, version, mapping-rules, forecast)
  gets a **generous `staleTime`** so navigation doesn't refetch.
- **No duplicate or overlapping queries** for the same data. Global / slow-
  changing data is fetched **once at app level** and reused, not per page.
  Normalize query keys so identical data never loads under two keys.
- **Prefer stale-while-revalidate:** render cached data immediately, revalidate
  in the background. **Skeletons are for genuine cold loads only.**
- **Prefetch** a route's primary queries on nav-link **hover/focus** or on idle.
- **The open path is budgeted, and CI enforces it.**
  `node scripts/check-entry-graph.mjs` runs against the app's build:
  **h2budget caps landing JS at 622 KB.** It fails the build if
  landing JS exceeds its cap, if react-dom lands outside `vendor-react`, or if
  a chart library reaches a preloaded chunk. **Never add a chart to the open
  path.** Charts are lazy and never imported by anything the landing route
  pulls in (recharts, in `vendor-charts`).
  *Cap history:* raised 580 → 640 KB on 2026-10-09 (C11; 635 KB measured on main with the settings, Amex and plan panels merged beside it): the landing is now the
  full dashboard, not a six-tile door, and the measured open path is 628.6 KB
  (cap = measured + 5 KB). No panel was trimmed to fit; charts stay lazy.
  Lowered 640 → 633 KB the same day (C11b): the four below-the-fold panels load
  as one lazy chunk after first paint, and the open path measured 627.2 KB.
  Lowered 633 → 622 KB the same day (F3b): the dashboard's queries file imported
  two `features` operations, which kept the whole generated sub-module in the
  entry chunk; they now come from the main module, the sub-module is its own
  lazy chunk, and the open path measured 616.6 KB (cap = measured + 5 KB).
- **The server keeps each page answer while the household's data has not moved**
  (`api-server/src/lib/responseCache.ts`, PERF-2). An allowlisted GET is served again,
  byte for byte, only at the household data revision it was built at (database triggers,
  migrations 0251 + 0270, move it on every committed write to every table a figure reads).
  **A new GET endpoint is NOT cached until it is added to `RESPONSE_CACHE_PATHS`, and every
  table it reads must have its revision trigger** (`responseCache.integration.test.ts`
  records the tables the handlers read and fails on one without a trigger). A new table
  that a cached handler reads gets its trigger in the same migration. After boot, a quiet
  write, or the day's turn, the server asks its own API for the pages' first answers
  (`lib/pageWarm.ts`) so the first open finds them kept. `RESPONSE_CACHE=off`,
  `PAGE_WARM=off` turn them off. `Server-Timing` on every `/api` response says where the
  time went (`rc.hit` = served from this cache). Measure with `scripts/perf/`.
- **A return visit paints real content at once (`lib/queryPersist.ts`).** The
  first screen of each main page is kept in this browser under ONE key
  (`h2:qc:v1`) for ONE signed-in person and put back into the query cache
  before the first render, marked stale, so every page mounts on real figures
  and asks the server again in the background (the figure changes in place with
  the app's own roll). It is household money data on a browser that may be
  shared, so the rules are tested: an **allow-list of endpoints**
  (`persistable`: never an open-ended transaction list, a search, a pop-up's
  rows, rules, proposed fixes, Ask H2's history), one answer ≤ 160 KB and the
  store ≤ 1.5 MB, an answer older than a day or from another build is never
  read, and it is wiped on sign-out and when Clerk names someone else. A
  restored answer is never written back as fresh; a query a write marked stale
  leaves the disk copy, and after ANY successful write the restored answers the
  server has not confirmed this visit leave it too. A new main page's reads go
  on the allow-list in the same PR.
- **Nothing waits on something it does not depend on.** A direct open of any
  main page asks for that page's first reads at module load, beside its chunk
  and Clerk's boot (`warmRoute` in `App.tsx`), under the page's own keys
  (`lib/warmRoutes.ts`; `pages/budget/warm.ts` builds Budget's). A lazy card on
  a main page loads WITH its page (`routePrefetch.ts` chains the card's
  importer into the route's) and mounts through `WhenLoaded`
  (`lib/lazyWithPreload.ts`): a `<Suspense>` that has committed a fallback holds
  the content ~300 ms even when the chunk lands in 20. After the open has paid
  for itself the shell warms every main page on idle (`WARM_PLAN` in
  `hooks/useLandingWarmup.ts`; `lib/warmPlan.test.ts` keeps it in step with the
  bar and `App.tsx`), the chart pages' chunks last.
- **`routePrefetch.ts` and `App.tsx` move in lockstep on any route change.**
  Old links from the interim app (`/today`, `/activity`, `/plan/*`,
  `/household/*`, `/recap`, `/design`) are mapped in `lib/legacyRoutes.ts`,
  read by the lazy not-found page; they are not routes.

## 3. UI — one app, modernized (direction set by the owner on 2026-10-08)

### Which app

- **`artifacts/h2budget` IS the app, the only one.** It holds the mature
  product (forecast, review and reconciliation, Chase and Amex views, reports,
  budget, bills, debts, mapping rules, settings), modernized in
  place: new design system, real dashboard, expanded forecast, account
  identity, and the automation screens folded in. It is built with
  `BASE_PATH=/` and served at `/` (`artifacts/api-server/src/webMounts.ts`);
  its preview address `/classic/*` 301s to the same path at the root.
- **The interim stripped-down app (`artifacts/h2`) was deleted at the switch
  (2026-10-09).** Its pure logic had already been ported into `h2budget/src/lib`
  with its tests. Do not bring a second web app back: a new screen is a route
  here.
- **A fresh appearance never reduces functionality or financial visibility.**
  Every capability in `docs/reviews/2026-10-08-parity-inventory.md` must stay
  accessible in the modernized app; a link to the old page is a temporary
  fallback, not parity. Do not rewrite mature functionality to fit a layout;
  restyle it.

### The design system (`src/index.css`, `src/ui.tsx`, `src/lib/chartTokens.ts`)

⭐ **Businesslike pass (owner, 2026-11-12):** clean, mature financial software —
precise, calm, easy to scan; important numbers get authority through hierarchy
and alignment, not decoration. (Step 1 applied it to Home, Banking and the
Chase register; other pages move in Step 2.)

- **Identity:** navy `#19315b` / `#22406e` is the primary — solid buttons, the
  lit top-bar button (a filled navy pill), bars, chart lines, focus. **Orange
  only means over, late or needs you** (`#e16d3e` = over, late, something is
  wrong, the `Needs you` count; `#f68d2e` = the mark's "2" and the lit tab's
  underline); it is never a call to action. **Teal is money in and cards;** the
  green chip means matches and paid. Text is near-black navy-charcoal
  (`#1d2330`), secondary text grey `#5d6674` (`--color-secondary-ink`), not
  navy. **Account accents** identify money:
  checking/Chase in navy, the Amex card in the teal-green token, other cards in
  the third token — as a small DOT beside the account's name (chips, panel
  titles, ledger rows), on chart series and the forecast legend; **never a 4 px
  panel edge.** Colour reinforces identity; a label always says it too.
  **Never brown.** No Tailwind palette utilities (`red-*`, `green-*`, …), no
  arbitrary colour literals: add a token.
- **Surfaces (rebuild, Stage 1):** a light grey ground (`#eef0f3`, `--background`);
  **tiles with a finish, not plain boxes (owner, 2026-12-18; see "The pro
  look" below): 20 px radius (`--radius-card`), a soft white-to-near-white
  wash, a lit top rim, a two-stop shadow (`--shadow-card`), no border** (dark
  keeps a faint rim, `--card-edge`); 10 px controls (`--radius-control`);
  chips, pills, buttons, bars and tracks fully round. No tinted shadow, no
  hover stain. A heavier shadow only for what sits OVER the page
  (menus, dialogs, a dragged row). Inside a card, sections are split by
  hairlines — never a card inside a card. Every value is a token in
  `src/index.css` with a light and a dark value, so dark gets the same
  layout through the same tokens. **Type:** Inter only, tabular figures; a
  12 px wide-tracked capital label above every big number (`label`), the big
  number 48 px at weight 500 (`text-big`) with a small grey unit beside it and
  its cents dimmed, the medium number 26 px (`text-medium`). Nothing in the
  app is heavier than 500 (owner, 2026-12-18).
- **The map (rebuild, Stage 1; `lib/navModel.ts`):** ONE white top bar (54 px,
  `--bar-h`): the H2 mark, SIX buttons — **Overview** · Banking · Cards ·
  Budget · Debt · Forecast — the current one a filled navy pill, then
  `Needs you N` and `···` on the right. **Eight tabs in all:** Banking
  (Reconcile · Register) and Forecast (Forecast · Bills) have two, the other
  four one named like their button. `···` opens Rules (`/mapping-rules`),
  Settings (`/settings`), Appearance and the account (What's new, Manage
  account, Sign out, the build). Under the bar is ONE thin row (40 px,
  `--tabrow-h`): this button's tabs on the left (the current one underlined
  orange), `Synced 9:06 AM` and `Sync` on the right — **Sync lives there and
  nowhere else** (`components/shell-sync.tsx`, its own chunk). **No sidebar, no
  drawer, no breadcrumb:** on a phone the six buttons scroll sideways in the
  bar. **The first button is "Overview"; "Home" is never a label** (the mark
  and Overview both go to `/home`). **`/banking` opens Reconcile, on a fresh
  open and a reload alike** (owner, 2026-12-18; the 2026-11-12 rule that sent a
  fresh open of bare `/banking` to Overview is gone). `Needs you N` is the spine's `reviewCount`,
  read once; no tab carries a count. Pages on the Stage 12 sunset list (Ask,
  Suggestions, …) are in no menu but their routes keep working. An old route's
  redirect to its new home is registered as data in `lib/legacyRoutes.ts`
  (`OLD_ROUTES`, each with the stage that folds it and a `live` switch) and is
  switched on only by the stage that folds the content in; until then the old
  page renders inside the new shell and lights the button it will land in.
- **Shared shapes:** `PageHeader` (title · context · meta · actions, toolbar
  row under it), `Toolbar` + `Segmented`/`segment()` (periods and filters as
  one control), `SummaryGroup` (a screen's headline figures in one panel split
  by hairlines), `StatusBadge` (pending · confirmed · suggested · unresolved ·
  warning — the same look everywhere), `Panel`/`PanelSection`, and the one table
  voice in `ui.tsx` (`th` small capitals, `td` 13 px on a hairline, `tdNum`
  right-aligned figures). Keep functionality visible: fold, never hide.
- **The rebuild kit (`ui.tsx`, "THE REBUILD KIT"), used once by every page:**
  `Card`, `Label`/`label`, `BigNumber`/`MediumNumber`, `Chip` (a fact) and
  `ChoiceChips` (a choice, the picked one filled navy), `BarRow`/`RankedBars`
  (name · bar · amount, longest first), `PlanBar` (10 px track, orange when
  over, a thin tick at today's share of the month; `monthShare`), `th`/`td`/
  `tdNum`/`table`, `CategorySelect` (a plain select, an orange outline when the
  app is not sure), and the cents rule helpers `whole()`, `cents()`, `Money`.
  **Cents rule:** whole dollars on big numbers, bars and chips; cents in
  tables, on Reconcile's two balances and on "Pay this Friday". Very few words:
  labels of one to four words, no sentences or helper text on a page.
- **Layout:** a 12-column responsive grid — desktop two or three columns of
  panels, tablet two, phone one. Panels and cards are allowed and expected;
  so are multiple figures per screen. Useful detail beats whitespace: compact
  transaction tables (36–40 px rows), account chips with masked digits on every
  row, balances shown on account panels and the dashboard. The 720 px reading
  column and "one figure per screen" are gone.
- **Charts:** quiet furniture — 12 px Inter labels, a neutral horizontal grid,
  hairline axes, smooth 1.75 px lines (monotone: `lib/monotone.ts`, recharts
  `type="monotone"`; a monotone curve never dips below or rises above its own
  data), a soft top-to-clear fill under an area, a white tooltip panel with a
  fine border. Large and readable — recharts in `vendor-charts`, lazy, never on
  the landing path; readable axes and a legend; actual values visibly distinct
  from projections; hover on desktop, tap/scrub on phone; a selected day stays
  selected across refetches (key by date, never by index). `CssBars` for small
  inline bars. The chart animation must not restart on unrelated renders
  (`lib/chartAnim.ts` + the fingerprint memo in `ProjectedBalanceChart.tsx`).
- **Type:** standard Inter Variable (no `cv11`/`ss01`), ONE family for labels,
  body and balances. **Money and counts are Inter's tabular lining figures —
  the `.fig` class (`--font-figure`) — never the mono face** (`font-mono` is for
  genuinely code-like text only). Roles: page title `--text-display` 22/600 ·
  section `--text-title` 15/600 · summary figure `--text-kpi` 22–28/600 · a
  figure in a row `--text-body` 14/500 · table text `--text-label` 13/400 ·
  labels `--text-micro` 12/500 · support 12/400 (never below 12 px). Body 400,
  labels 500, headings 500; nothing heavier than 500 (owner, 2026-12-18). `--text-hero` stays for the one
  number a screen exists for, at most one per screen. Labels are sentence
  case, not shouting caps. A new step must also be taught to `cn()`
  (`lib/utils.ts`), or tailwind-merge drops it beside a text colour.
- **Motion: every click glides** (owner, 2026-11-12: "every click should be a
  slower load, animated, professional … no click should ever be abrupt"). ONE
  calm system at KFI-Housing v220's pace; see "Motion — every click glides".
- **Voice:** calm, supportive, plain; the app is "H2", never "I"; no sass.
  (Owner, 2026-12-18) The Watch bot's texts are blunt and direct by the owner's choice, and may be blunt, snarky or plain per member (serious alerts are never snarky); pages stay calm.

### ⭐⭐⭐ The pro look (owner, 2026-12-18)

The owner rejected the rebuild's first look ("juvenile", "no animations",
"every tile has just square boxes") and set this direction: **slow, smooth
motion; smooth lines; tiles with a finish.** It replaces the flat-panel half
of the 11-12 businesslike pass wherever the two disagree. Look and motion
only: no figure, query or control changed with it.

- **One navy hero tile per screen** (`<Card hero>`, `--hero-*` tokens): the
  navy gradient, a faint corner glow, white ink, translucent white chips. It
  holds the screen's one big figure. Rules and Settings have none. Anything
  that OPENS on a hero (a form, a picker) sits on its own light surface.
- **Tiles:** 20 px radius, soft wash, lit rim, two-stop shadow, a 2 px lift on
  hover for a clickable tile. One radius set: controls `rounded-control`,
  tiles/dialogs/popovers/skeletons `rounded-card`, chips/pills/buttons/bars
  `rounded-full`; no bracket radii. One focus ring: `ring-2
  ring-brand-navy/40` (`ring-hero-ink/60` on the hero).
- **Bars:** 6 px, fully round, on a soft track; they grow ONCE to their share
  (`lib/useGrow.ts`, `.bar-sweep`) and never replay on a refetch.
- **Lines:** monotone, 1.75 px, a gradient fill; the line draws left to right,
  then the fill fades in (`.line-draw`, `.fill-fade`). The Debt payoff line is
  hand-drawn SVG (`pages/debt/PayoffLine.tsx`), not recharts.
- **The Debt Picture card** (`pages/debt/picture/`, lazy, hand-drawn SVG): three views over one
  clock (`useClock`, Play / timeline / readout): Bubbles (default; a circle per debt under $2,000, a cluster of pieces for a bigger one, area = each
  circle's own dollars, one scale for the card), Race (a dot per debt, distance = share paid) and Mountain (the stack with a playhead).
  Colour is the rate: one ramp, `heatColor`, 0% to 30% APR (`--dp-heat-0..3`), the same in all three.
  Every size and position is a reading of `PictureData` (`readAt`/`pointAt`); nothing is simulated
  in a component: sizes and figures are readings of the plan (a figure is the plan's own at the last real
  point at or before the clock, never a number worked out between two); where the circles sit is a packing,
  not data. Debts are numbered in the order the plan finishes them ("Victim #1" first; a tie goes to the
  higher rate). Words on the card stay few, no new sentences: the victim numbers and the piece names kept in
  `pieceNames.ts` are allowed, and so are "paid so far" and "Next" (the circle that goes next: its ring, a tag that says only "Next", the line under the headline, tooltip and table mark) in the Bubbles headline and "n of m left" / "Paid" on a split debt's
  pill and tooltip (owner, 2026-12-19). Pieces are cut from a debt's starting balance (`payoffBasisOf`), so they hold still as
  payments land; a paid piece stays as a faint ring in its slot (the cluster keeps its shape). Every split debt always shows its pill (name, balance, "n of m left"); the layout reserves each pill's box (and the Next tag's) in the packing, so nothing sits on a circle, a ring, another pill or the frame's edge, and when the room is short the one k shrinks rather than a pill being hidden. A single circle's name is refitted at the radius drawn at that point (15 px down to 9 px, two lines, cut with an ellipsis, else the balance alone). The saved view lives under `h2.debt.picture.view.v2` (the old key is not read), so the Debt page opens on Bubbles once for everyone. A finished debt (archived, owes $0, with a starting balance: `isPaidOffDebt`) keeps counting as paid: in "% paid" (`payoffPct`, so the spine and every figure that reads it) and in the card as an outline-only "Paid" cluster (newest six; no number, no disc, never in the table, Race or Mountain); the plan, the weekly figure, minimums and the debt-free date still read active debts only. At rest nothing moves (the JS loop runs only while Play runs, a circle is held, or
  the pack settles). No pictures of things: circles, lines and the stack.
- **The top bar's lit button** is a pill that glides to the button you press
  (`.bar-pill`, `useBarPill`); the label turns white as the pill arrives. On a
  phone the strip scrolls; a user's own scroll is never undone.
- **Arriving:** first open = tiles rise softly from 55% and the big figure
  settles; page to page = the page fades and its tiles rise. No second
  page-level lift.
- **First paint is protected:** nothing that carries the screen's main figure
  may start at opacity 0 or be re-mounted when its animation ends. Measure
  LCP against `main` before shipping a motion change.
- **Reduced motion and dark** follow the rules below unchanged: every new
  animating class is in the kill list, and dark is the same layout through
  the same tokens.

### ⭐⭐ Motion — every click is one soft cross-fade, in place (owner, 2026-11-12, reset 2026-12-19)

2026-12-19 (owner: "clicking buttons is jumpy and choppy, should really be smooth no matter what I click, everywhere"):
**things change by a soft cross-fade in place, never by popping, jumping, blanking, sliding or arriving one tile after
another.** This replaces the rise/stagger half of the 11-12 and 12-18 notes. Opacity and (for a dialog, sheet, menu or
toast only) a few pixels of settle; nothing else travels.

**The one exception (owner, 2026-12-19): inside the Debt Picture card only, while
Play runs, the timeline is dragged, or a bubble is held, the circles shrink and close in together.** Transform and
opacity only, no overshoot, no bounce; at rest nothing moves, and reduced motion or lite steps
from plan point to plan point with no easing, pulse or ring. Nowhere else in the app.

- **Dials** (`index.css :root`, read in script by `cssMs`, never copied): press 120 · in 320 · rise/tile/page/fade/out 400
  · pop 320 · overlay 400 · travel 450 · roll 400 · **stagger 0** · enter-dist 4px · page-dist 0. `--dur-grand` 300 and
  `--dur-draw` 600 ride `--anim-speed` (1.3, MUST equal `SPEED` in `chartTokens.ts`). Nothing runs past ~700 ms.
- **A click into another page** (`lib/motion.ts`, wouter's `aroundNav`, only within `GESTURE_MS` of a click/Enter; Back and
  Forward too) is one View Transition: the old page and the new fade into each other on `--dur-fade`, together, no delay,
  no travel. The top bar and tab strip are their own groups and stay put. The click waits <= `CHUNK_WAIT_MS` for the chunk,
  so the old page stays until the new one can show. The first page of a visit fades its sections in together once
  (`useRise`, only while `firstOpen`); a page you click into has no per-section arrival.
- **A switch that needs an answer** (month, range, horizon, card, period): `swapUntilReady` starts one View Transition on the
  same page; the old picture stays still while the answer loads (`useSwapDim` reports it) and then fades into the new one.
  A re-order with no new data (a sort) is `swapTransition`. Nothing dims, blanks or slides.
- **Opening and closing**: `Collapse` / `CollapseRow` glide a block or a table row open and shut; `GlideHeight` eases a
  region whose height changes when a result lands (charges into an opened row, a list that grows) and can hold its height
  while an answer is on its way. A status line that would push the page is spoken (`sr-only`), not drawn.
- **Never replays**: a refetch or mutation result never re-mounts a list or re-plays an arrival (`SettleRoll` plays only in
  the first-open window; a figure that changes cross-fades in place, `figure-roll.tsx`). (The one exception: the Debt Picture's Play walks the plan's own future points, on the person's press, labelled by date; a figure there never counts up, it changes when the clock crosses a plan point.)
- **Press** = colour only (`.press:active` brightens; no scale). A label that changes with a click has a reserved width.
- **Proof**: `scripts/verify-smooth.mts` (headless, 58 clicks; frames, `getAnimations`, layout shifts, screenshots every
  ~50 ms) must pass; pins: `index.css.test.ts`, `lib/smoothClicks.test.ts`, `lib/motion.test.tsx`.
- Lite mode (`lib/motion-probe.ts`) and the hover glow, hover lift and selection pills are unchanged. **Reduced motion: none of it.**

### Motion — reduced motion

- ⚠️ **The reduced-motion switch has two halves and both are load-bearing.**
  The `prefers-reduced-motion: reduce` override of the motion dials MUST stay
  **unlayered and below the base `:root`**: unlayered CSS beats layered CSS
  outright, so a `:root` override inside `@layer` is silently dead. And any
  animation written with a literal duration (per-child stagger delays, a
  skeleton sweep) needs its own `!important` kill, because no dial reaches it.
  `index.css.test.ts` pins both halves.
- Animation driven from JS (charts, scripted transitions) cannot see CSS media
  queries; gate it on `matchMedia("(prefers-reduced-motion: reduce)")` in code.

### ⭐ Light and dark — tokens only (owner, 2026-11-11)

Each person picks Auto · Light · Dark · Time of day (`lib/theme.ts`; the rule is
`resolveTheme`, and `index.html` carries a tested copy for the first paint).
Dark is `<html data-theme="dark">` and is nothing but new values for the tokens,
in the DARK block at the foot of `index.css`. So:

- **Never a `dark:` class, and never a colour literal on a page** (no hex, no
  `rgb()`, no `white/NN`). A page takes a token; a new need gets a new token
  with a light value and a dark one.
- **Navy is a FILL or an INK, never both.** `bg-brand-navy` (a solid button,
  white text) stays navy in dark; `text-` / `ring-` /
  `border-brand-navy` turn light. A data bar is `bg-brand-fill`, a faint navy
  wash is `bg-brand-wash/NN`, a scrim is `bg-scrim`, ink on orange is
  `text-on-orange`, ink on the alarm fill is `text-on-bad`. `bg-white` is the
  card colour in dark; `text-white` stays white.
- **Chart colours come from `lib/chartTokens.ts`**, read at draw time. A
  module-level `const X = CHART.navy` freezes the light value: wrap a table in
  `themed(() => ({ … }))`. A translucent fill goes through `washOf()`.
- **Never brown:** no half-alpha orange or alarm colour over black. Orange is
  solid; tints behind alarm text are neutral.
- **Light must not move** without the owner. A change to a token's light value
  is a design change and needs his OK. (The 2026-11-12 businesslike pass is
  such an owner-approved change: neutral ground and greys, flat panels, white
  top bar, charcoal text; so is the rebuild's Stage 1 look: grey `#eef0f3`
  ground, 14 px white cards on one soft shadow, the six-button bar.)
- **Run the guard after any colour or chart change:**
  `pnpm --filter @workspace/scripts exec tsx ./verify-theme.mts` (headless; an
  invented household; measures contrast, near-white grounds, navy chart lines,
  brown and sideways scroll on every page in dark, and proves the rule, the
  no-flash boot and the switch). Emails stay light.

### ⭐ Stage 12 — three rules and the shared pieces

- **A charge has a category and nothing else.** No Weekly, Monthly,
  Unplanned or Reimbursable tag, no who-owes-it, no weekly bucket. A row is
  done when its category is confirmed (`reviewed`; the server also sets
  `worked`). The old columns stay in the database but nothing reads, writes,
  filters by, totals by or sends them: `lib/retiredTags.ts` drops them from a
  request body (accepted, never a 400) and from every response row.
- **Budget is monthly.** Weekly amounts are sized to the month by days
  (`amount × days ÷ 7`). There is no weekly plan, monthly allowance,
  unplanned cap, personal allowance or "ways back"; the tables stay, unread.
- **Payoff order is highest interest first, always.**
- **Shared pieces — use them, do not copy them:** `src/ui.tsx` (the design
  kit), `useReviewInboxCount` (the one "Needs you" count),
  `lib/envelopeOver.ts` (over / left for an envelope), `lib/bankMatches.ts`
  (a bank row's matches), and the Debt card and hooks under `pages/debt/`.
- **Entry cap:** `node scripts/check-entry-graph.mjs` (after a build) fails
  the build when the open path is over its cap, 622 KB; the script holds the
  number, this file only repeats it.

### ⭐ The spine — one snapshot, many surfaces

`GET /api/spine` computes the shared household snapshot server-side in one pass
(bank roll-forward, spend windows, next bill, forecast low point/runway/cash
buffer/verdict, debt payoff %, position, review count). Every field is produced
by **the same function the owning page's endpoint calls** — never reimplemented.

- **Any number the spine carries is read from `useSpine()`, never recomputed
  locally.** A page that re-derives its own copy is how two tiles come to
  disagree.
- **The parity contract is tested, not hoped for.**
  `api-server/src/__tests__/spineParity.integration.test.ts` asserts each spine
  field equals its owning endpoint **to the cent**, and asserts the spine never
  carries a debt balance or amount owed (the Overview's owed amounts read the debts endpoint through the shared
  total; account panels show balances from the account endpoints). If you add a spine field,
  add its parity assertion in the same PR.
- Mutations invalidate the spine centrally through the `mutationCache` in
  `App.tsx` (`lib/mutationInvalidation.ts`) — not with hand-written
  invalidations.

### Other UI rules

- **User identity/name comes from a single source of truth** (Clerk
  `user.firstName`). Copy stays name-neutral or uses that one source.
- **No route may render a blank screen.** Unfinished/loading routes show a
  placeholder or skeleton **inside the shared layout**, never a white page.
- **Account identity is unmissable:** every transaction row shows institution,
  account or card name, masked digits where useful, pending/posted, and the
  category separately. Missing balance fields (statement balance, minimum, due
  date) stay blank — never zero, never an estimate.
- **Send-to-Forecast is a single flow.** Sent = in review = on the curve. Never
  re-add a separate review gate.
- **Bundle:** the landing path is budgeted (`scripts/check-entry-graph.mjs`,
  h2budget 622 KB). Investigate chunking (route-level chunks, lazy panels,
  `vendor-charts`) before removing a capability; a cap may rise only with a
  written justification in the PR.

### ⭐ What's new — every bigger visible change gets a note, in the same commit

(Owner, 2026-10-15: "so my wife can actually see what's changing as I update".)

- **Notes live in `lib/avalanche-core/src/whatsNew.ts`**, newest first; the id
  is the day it shipped (`YYYY-MM-DD`, then `.2` … `.9`). A new feature or
  screen, or a real change in how a number is worked out, adds one **in the
  same commit**. Ties, labels, polish, speed and internal work get none, and
  so do tools only the owner uses (proposed fixes). The feature itself gets
  none.
- **Write for the people who use H2**, in plain words and short. Never version
  numbers, package codes, system names (Plaid, Clerk, Render), code words
  (spine, API, endpoint, commit, deploy) or cents. The app is "H2", never "I".
  `artifacts/h2budget/src/lib/whatsNew.test.ts` checks this.
- **Never change or reuse a shipped id** — it carries people's reads.
- A sheet greets each person until they press "I've read this"; Escape or a
  click outside does nothing while something is unread. The press is recorded
  for the person on the server (`whats_new_reads`), never in the browser. The
  owner sees "Read by <name> on <day>" or "Not read yet". The click starts at
  `READ_CLICK_FROM`; a new member starts the day after they join. History:
  "What's new" in the `···` menu and the quiet link
  in the dashboard header — never a tile.
- **The What's new code stays off the open path:** only `lib/whatsNewSignal.ts`,
  `components/whats-new/WhatsNewMount.tsx`, the account-menu item and the
  header link are on it (`featuresImportGraph.test.ts`); the notes, the host
  and the sheet load lazily. The "I've read this" POST uses `OWN_INVALIDATION`
  — it is not a money write.

## 4. Workflow

- **Branch per task; PR per task.** Never commit directly to `main`; never
  force-push. Keep PRs small and focused.
- After each change run **typecheck + build** (and tests where they apply); CI
  must pass. **Wait for review before merge.**
- New/changed API: edit `lib/api-spec/openapi.yaml`, run codegen, implement the
  route, consume the **generated** hook. Never hand-write client hooks. The
  committed generated `api-zod`/`api-client-react` must match the spec (codegen
  is not in the deploy build).
- **Commit `pnpm-lock.yaml` on any dependency change**, regenerated with pnpm
  10.34.3 exactly.
- **Adding a dependency needs a named justification.** The overhaul removed
  dozens; the entry-graph guard exists because weight is a feature here.
- **Schema changes ship as idempotent SQL files in `lib/db/migrations/`.**
  Migrations run at server boot, before listen (`src/boot.ts`, on unless
  `MIGRATE_ON_BOOT=false`), or by the pre-deploy command
  (`node artifacts/api-server/dist/migrate.mjs`); both use the same idempotent
  runner, and a failure keeps the old build serving. **Additive only; never
  DROP in the same release as the code that stops reading;** backfills are
  idempotent and live in the same file. Dev and tests keep `drizzle-kit push`, and the drizzle schema
  remains the type source and **must match the SQL** (tested). Conventions and
  reserved number ranges: `lib/db/migrations/README.md`.
- **Background jobs run on pg-boss** (Postgres-backed, idempotent handlers);
  node-cron is retired.

---

## Repo quick reference

- **Stack:** pnpm workspaces, Node 24, TS 5.9. API = Express 5 + Drizzle +
  PostgreSQL + Zod + Orval. Web = React + Vite + TanStack Query + wouter + Clerk.
- **Packages:** `artifacts/api-server` (Express `/api/*`, and it serves the
  web build), `artifacts/h2budget` (THE web app, at `/`), `lib/api-spec`
  (OpenAPI), `lib/api-zod` + `lib/api-client-react` (generated), `lib/db`
  (Drizzle schema + `migrate.ts` runner, exported as `@workspace/db/migrate`),
  `lib/db/migrations` (the SQL that production runs), `lib/avalanche-core`
  (shared payoff maths). `lib/db/drizzle/*.sql` is legacy history; nothing runs
  it.
- **Commands:**
  - `pnpm run typecheck` — singleton-dep check + typecheck all packages (the green gate)
  - `pnpm run build` — typecheck + build every package
  - `node scripts/check-entry-graph.mjs` — open-path weight guard (run after a build)
  - `pnpm --filter @workspace/api-spec run codegen` — regen API hooks + Zod
  - `pnpm --filter @workspace/db run push` — push DB schema (dev and tests only)
  - `node artifacts/api-server/dist/migrate.mjs` (or `pnpm --filter
    @workspace/api-server run migrate`) — apply pending `lib/db/migrations`
    files to `DATABASE_URL`; idempotent (after a build). The server does the
    same at boot unless `MIGRATE_ON_BOOT=false`.
- **Tests:** `pnpm --filter h2budget exec vitest run` (the web app, jsdom) and
  `pnpm --filter api-server exec vitest run` (API
  integration — needs a real Postgres and `DATABASE_URL` + `ALLOW_TEST_DB=1`).
  Parallel agents must use **separate test databases**. The API suite runs
  **serially** (`fileParallelism: false`): `singleFork` alone still let Vitest
  interleave files against one Postgres, which flaked `plaidRefreshUserRetry`
  about one run in three. Do not turn it back on to buy the ~60s back.
- **Two dependencies carry a story** (`pnpm audit --prod` must stay at 0 high):
  `xlsx` is installed from the **SheetJS CDN tarball**, not npm — npm's last
  publish (0.18.5) has two unfixable highs. ⚠️ A tarball URL has no registry
  metadata, so pnpm records **no `integrity`** for it and
  `install --frozen-lockfile` then refuses the package (CI and Render both die
  at install). The `integrity: sha512-…` in `pnpm-lock.yaml` is therefore
  **hand-computed**: if you ever move that URL, recompute it
  (`sha512-$(openssl dgst -sha512 -binary file.tgz | base64)`) or CI will fail
  before it runs a single test. `js-cookie` is pinned by override for
  GHSA-qjx8-664m-686j; Clerk ships the fix on `@clerk/shared` >=4.20.
- **Deploy:** GitHub `main` is the source of truth; **Render** auto-deploys
  `main` (single Web Service `h2budget` serving both web apps + `/api`, health
  check `/api/healthz`, live at https://h2budget.onrender.com). Pending
  migrations run when the new build boots, before it listens (and by the
  Pre-Deploy Command once it is set in the Render dashboard — the service was
  created through the API, so `render.yaml` is informational and a Blueprint
  sync must never be run). **A failing migration keeps the old build
  serving.** Pinned `packageManager: pnpm@10.34.3`, Node 24. Verify
  `/api/version` matches the merge SHA after deploy. (Replit remains only as a
  dormant rollback.) Never deploy unreviewed work.
