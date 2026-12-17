# Stage 0: where two screens show different values for the same thing

Source: read-only worktree of origin/main (f224918). Nothing changed. Paths are under `artifacts/` unless noted. Letters stand for amounts; no live data was read.
Verdict key: DIFFERENT DEFINITIONS (expected) / STALE CACHE / REAL DEFECT / NEEDS LIVE DATA.

---

## 1. Next weekly payoff payment (Friday): A on Dashboard + Forecast, B on Payoff plan table

**One server function prices all of them.** `loadWeeklyAvalanchePlan` (api-server/src/lib/avalancheWeeklyPlan.ts:73) builds the plan; `planWeeklyAvalanche` (api-server/src/lib/avalancheWeekly.ts) prices each payment day.
- Amount for a payment day: `room = max(0, floor(lowest point of the cash curve from that day to the curve's end - cash buffer))` (avalancheWeekly.ts:255). Paid = `room` (or `min(target pace, room)` when `capAtTarget`).
- Anything that raises the curve on or before that Friday and before its lowest point raises `room` one-for-one. Two one-time incomes dated four days earlier would therefore lift the Friday by exactly their sum. So **B (the higher figure) is the one that includes the new income; A is a plan computed before it.**
- The Friday is NOT carried on the spine. `GET /api/spine` (api-server/src/routes/spine.ts) has no avalanche payment field. `useSpine()` is not a source here.

**Who reads what**
| Surface | Source | Client cache |
|---|---|---|
| Dashboard "pay this week" box (`pages/next/dashboard/AvalancheWeekBox.tsx`) | `GET /api/avalanche/weekly` (routes/avalanche.ts:628, `weeklyResponse`) | key `/api/avalanche/weekly`, staleTime 5 min (AvalancheWeekBox.tsx:94); first paint can be the device's last-kept copy (`lib/lastKnown.ts`, `warmWeekly` re-asks at once) |
| Payoff plan table (`components/avalanche-weekly-panel.tsx`, upcoming list) | same endpoint, same query key | staleTime 5 min (avalanche-weekly-panel.tsx:50) |
| Forecast page register/curve (`pages/forecast.tsx:447`) | `GET /api/forecast` (routes/forecast.ts:204). The ledger gets the same plan through `avalancheOnCurveFor` (api-server/src/lib/forecastLedger.ts:~398) and shows it as the `avalanche:extra` event | key `/api/forecast`, staleTime 5 min, no refetch on focus (App.tsx:220-224) |

**Server side cannot be the stale part.** `loadWeeklyAvalanchePlan` and the cash signal are cached (`lib/ledgerCache.ts`) only at the exact `household_data_revisions.rev`. Migration 0251 puts a deferred row trigger on `recurring_items` (also `debts`, `avalanche_settings`, `forecast_resolutions`, `transactions`, and others; list at 0251:113). A recurring-item insert (a one-time item is a recurring item) commits and bumps the rev, so the next read rebuilds. Rev is read before the build and the result is stored only if rev is unchanged after (ledgerCache.ts:152-198). The cache key also carries today's household day. No gap found.

**Client side can be.**
- In the same tab, every successful write runs `invalidateAfterWrite` (`lib/mutationInvalidation.ts`), which marks the spine, cash-signal and `/api/avalanche/weekly` stale. It does NOT mark the `/api/forecast` bundle; that one is refreshed only by pages that call `invalidateForecastFamily` themselves (the Bills and Forecast "add item" paths do).
- A write made elsewhere (another device or tab, the Ask/agent path, SMS) invalidates nothing in this browser. Then Dashboard/Forecast can hold the old plan for up to 5 minutes, or the device-kept copy until the re-ask returns, while a page that mounts later refetches B.
- If both Dashboard and Forecast show A and Payoff shows B, the likeliest cause is: A cached before the income was added, B fetched after.

**Verdict: STALE CACHE (client, probable) / NEEDS LIVE DATA.** Not a definition difference and not a missed revision bump.
**What would settle it:** fetch `GET /api/avalanche/weekly` and `GET /api/forecast` fresh at the same moment. If both give B, it was client cache. If they differ, it is a real defect in how the forecast ledger prices the plan. Also confirm the income dates are on/after the household's today; a date already past is treated as overdue/assumed-paid and may not lift the curve.
**Owner question:** is a 5-minute client cache acceptable on a payment amount, or should the forecast bundle refresh with every write like the weekly plan does?

---

## 2. Debt-free date: four readings

| Reading | Where | Source and definition |
|---|---|---|
| "Mon YYYY · N months" | `pages/avalanche.tsx:706` (hero hint), also stat blocks at :771/:783 | Client sim, `simulateWithSolvableFallback` (avalanche.tsx:389) over every active debt from `GET /debts` (`debtToSim`, netted of pending payments). Extra = `resolvedExtra.amount + whatIf` (GET `/avalanche/extra`, so it follows the extra source: manual, budget line or budget rest). Monthly cadence. Debts with no minimum are included. Underwater debts are dropped if that lets the rest finish. |
| a specific day | `components/avalanche-weekly-panel.tsx:193` (`plan.debtFreeDate`) | Server weekly plan (`planWeeklyAvalanche`): day-level, weekly payments sized by the most that is safe on the forecast curve, past the curve at the target pace, minimums freed after each payoff. Only when cadence is weekly. |
| "Nov YYYY to Apr YYYY+1" | `components/plan/DebtRangePanel.tsx` (range line) | `GET /debt-plan` `range` = `debtFreeRange` (lib/avalanche-core/src/debtPlan.ts:195): earliest and latest of 3 runs (plan as set, half the extra, plan plus measured new charges). Uses `avalanche_settings.manual_extra` only. Population: active, balance > 0, minimum > 0 (api-server/src/lib/debtPlan.ts:84). |
| "N months" in comparison | `DebtRangePanel.tsx` `Comparison`, "Months to go" | `compareStrategies` (debtPlan.ts:124): avalanche vs snowball, same population and extra as the range. It is the base run only, so it matches the range's earliest month, not the hero. |

**Why they differ:** different population (zero-minimum debts in or out), different extra (resolved extra + what-if vs stored manual extra), different cadence (monthly sim vs weekly curve-priced), different run (one run vs earliest-to-latest of three), different start (the client sim starts the browser's current month; the server starts the household month).
**Verdict: DIFFERENT DEFINITIONS, expected.** A zero-minimum debt (see item 8) is the most likely reason the hero reads longer than the comparison.
**Owner question:** which one date does the owner want as "the" debt-free date, and should the others be labelled as a range or removed?
**Data fact that decides the 14 vs 12 gap:** whether any active debt has minimum 0, and whether the extra source is manual.

---

## 3. Debt paid: Dashboard 7% vs Debt report 0.0%

- **Dashboard** (`pages/next/dashboard/FourNumbers.tsx` DebtPaid) = `spine.debt.payoffPct` = `payoffPct()` (lib/avalanche-core/src/index.ts:989). Percent = (sum of basis - sum owed now) / sum of basis over every active debt. Basis per debt = `max(originalBalance, owed now)`. Owed now is netted of pending payments. The anchor `original_balance` is written once at first sight of a balance (or raised by a manual edit above it). Measures progress since the first balance ever recorded.
- **Debt report** (`pages/reports/DebtPage.tsx:150`) = `totalPaidOffSoFar` (lib `reportsAnalytics.ts:592`). Start per debt = the EARLIEST `debt_balance_history` snapshot (`GET /debts/balance-history`); current = netted balance. paid = max(0, start total - current total). Debts with no history that are not active are skipped; active debts with no history count as start = current, so they add 0. "Tracking since" is that earliest snapshot date.
- Snapshots are written when a balance is recorded: a sync applying a Plaid balance, a manual balance edit, a payment, or `GET /debts` for an active debt that has none (routes/debts.ts ~245).

**Why they differ:** different baseline. One is the original anchor, the other is the first snapshot in the history table. If the history table only starts recently (snapshots taken at about today's balances), the report reads 0.0% while the anchor-based figure still shows earlier progress. It is not payments recorded; payments only matter through the balance.
**Verdict: DIFFERENT DEFINITIONS, expected.** A 0.0% with a nonzero total says earliest snapshot is about equal to today's balance (tracking began recently, or the history rows were created at current balances).
**What would settle it:** the earliest `debt_balance_history.recorded_on` and balance per debt vs `debts.original_balance`.
**Owner question:** should the report use the same anchor baseline as the Dashboard, or stay "since tracking began"?

---

## 4. Interest left: Payoff plan vs payoff-order (strategy) comparison

- **Payoff plan** (`pages/avalanche.tsx:787`, "Total interest, remaining, at this plan") = `sim.totalInterestPaid` from the client sim in item 2, for the CHOSEN strategy, extra = resolved extra + what-if, population = all active debts with a balance (minimum 0 allowed), underwater debts dropped when a solvable subset exists.
- **Comparison** (`DebtRangePanel.tsx` "Projected interest" per strategy; also the range's low-to-high) = server `compareStrategies` / `debtFreeRange`: population requires minimum > 0, extra = stored manual extra, and the comparison has no solvable-subset fallback (an unfinishable run reads "—").
- Lower in the comparison is consistent with: (a) a zero-minimum debt left out of the server population (its interest never counts); (b) the plan's strategy being snowball while the avalanche column is read; (c) a smaller or different extra; (d) the range's "low" being the cheapest of three runs.

**Verdict: DIFFERENT DEFINITIONS, expected.**
**What would settle it:** which strategy the household has set, `extraSource`, and whether any active debt has minimum 0.00.
**Owner question:** should every payoff figure on the page use one debt population and one extra?

---

## 5. Money in and out for the month: Banking vs Bills

- **Banking** (`pages/command-center.tsx` "Money in" / "Money out", `br-in`/`br-out`) = `GET /banking/review` `cashFlow` (api-server/src/lib/bankingReview.ts:838) = `readLedgerTotals` (lib/bankLedger.ts:891). ONE account (the forecast/selected account), for the range shown. Sums the register's balance movement per row: counted pending rows in, superseded and expired holds out. Transfers and card payments between accounts count, because they move the balance.
- **Bills** has two pairs:
  - "Actual, so far" (`pages/bills.tsx:634`) = `actualMonthFlow` (lib/billsActual.ts:12) over `GET /transactions` for the month, ALL accounts (checking and cards), transfers (`isTransfer`) excluded, expired holds excluded. Capped at 500 newest rows (`limit: 500`); a busier month is cut at the oldest end without saying so on screen.
  - "Per month" = recurring items at monthly rate plus debt minimums (`GET /bills/summary`), a plan, not actual.

**Why a larger pair on Bills:** more accounts (every card's spend and credits count), different treatment of transfers, and a planned monthly-rate pair beside it.
**Verdict: DIFFERENT DEFINITIONS, expected.** One side issue: the 500-row cap on Bills could understate (not overstate) a busy month.
**What would settle it:** which Bills pair the owner read, and how many rows the month has across accounts.
**Owner question:** should both pages show the same scope (one account, or the household)?

---

## 6. Spent against plan for the month: Budget page vs spending-month page

- **Budget page** "spent X of planned Y" (`pages/budget.tsx:858-876`) = `planBySource.actualTotal` / `plannedTotal` (api-server/src/lib/budgetPlanSource.ts:90-112, from `rollUpPlanBySource(responseLines)` at routes/budget.ts:2297). Plan = bills + debts only; the "unbacked" bucket (a category with no recurring item and no debt behind it) is deliberately left out of BOTH planned and actual. Income lines and the allowance card are excluded too.
- **Spending-month page** "Household budget" (`pages/spending/PeriodView.tsx:225`) = same endpoint, `summary.expenses.budget` / `.actual` (routes/budget.ts:2227): every non-income line, so it includes the unbacked envelopes on both sides.
- Plan side differs by exactly the unbacked planned total. **Actual side differs by exactly the unbacked envelopes' actual**: spend filed into them (posted plus still-pending, `actualAmount` per line) is in the second pair and not the first. Nothing else: both read the same `responseLines`.
- The separate "Plan / Counts toward plan / Left" row at the top of the same page is a different pair again: the monthly allowance cap against allowance-flagged spend (`GET /money/period-breakdown`, lib/periodBreakdown.ts).

**Verdict: DIFFERENT DEFINITIONS, expected** (the Budget page's own header comment says unbacked is "tracking, not planned").
**Owner question:** should the spending page's "Household budget" use the Budget page's bills + debts scope, or show unbacked as a separate line?

---

## 7. Payments to one lender (Affirm loans) land in another loan's (Upstart) envelope

How a bank row gets an envelope: the categorizer (`lib/categorizer/decide.ts:41`) tries, in order: locked > refund > **memory** > **rule** > **recurring item** > inherited > heuristic. A debt envelope is a `budget_categories` row with `debt_id` (made by `lib/budgetDebtSync.ts`); its actual is whatever is filed into it.
- **memory** (`stages/memory.ts:72`): keyed by `merchantSignature` (lib/merchantNameExtract.ts:86), which drops trace numbers, ids, dates and any 4+ digit run. Several payments to one lender with different loan or reference numbers collapse to ONE signature, hence one learned category. First scope that applies wins: merchant_amount band, then merchant_account, then merchant.
- **rule** (`stages/rule.ts:11`): a text pattern (e.g. the lender's name) maps to one category for every row that contains it.
- **recurring** (`stages/recurring.ts:9`): fuzzy name match to an active recurring item, amount within max($25, 25%); the nearest amount wins. Several loans with similar names and similar payments can match the wrong item's category.
- Separate tag path: `transactions.debt_id` (set at sync for rows on the debt's own linked account, `plaidSync.ts:1430`, or by hand) drives "paid, not posted" netting (`lib/debtPending.ts`), not the envelope.
- Why several loans collapse onto one envelope: one lender name + one memory/rule/recurring match = one category, regardless of which loan the payment was for. If a household once confirmed the lender's payment into the Upstart envelope, memory (or a rule) then files every later one there.

**Verdict: REAL DEFECT in the design sense (matching is by merchant text, not by loan), but needs data to name the exact stage. NEEDS LIVE DATA.**
**What would settle it:** for one misfiled row, the `category_decisions.source` (memory / rule / recurring / manual), plus any `mapping_rules` or `merchant_memory` row whose pattern matches the lender; and the recurring items named for each loan.
**Owner question:** should a payment to a lender with several loans be matched by amount/account/loan reference, or stay for the owner to file?

---

## 8. Card on the debt list: "last synced 37 days ago", minimum 0.00

- **Last synced** = `debts.plaid_last_synced_at` (shown by `DebtLastSynced`, `components/debt-plaid-link.tsx:104`; relTime prints "Nd ago"). It is stamped only when a liabilities fetch succeeds and is applied to a debt (`applyLiabilityToDebt`, lib/debtLiabilityApply.ts, `stampSync`), i.e. on the owner's Sync or a debt's own Refresh. `GET /debts` never calls Plaid, and no timer refreshes it (routes/debts.ts ~230; api-server/src/index.ts ~145: automatic Plaid jobs removed). So a quiet card ages indefinitely.
- **Minimum** = `debts.min_payment`. It is overwritten from Plaid's `liability_min_payment` only while `min_payment_source = 'plaid'` and Plaid returned a value (debtLiabilityApply.ts:115, 145). A hand-entered or never-filled minimum has source "manual" and stays 0.00 (routes/debts.ts:449 sets "manual" on any edit of that field). A minimum of 0 drops the debt out of the server plan population (item 2/4) and out of the weekly plan's curve minimum.
- **A manual balance edit** (`PATCH /debts/:id`, routes/debts.ts:404): sets `balance_source = 'manual'` (so Plaid no longer overwrites the balance), writes the balance, records today's balance-history snapshot, and raises `original_balance` if the new balance is higher. It does NOT touch `plaid_last_synced_at`, `last_balance_update`, `min_payment`, `min_payment_source`, or APR. So "last synced" keeps counting and the minimum stays as it was.

**Verdict: DIFFERENT DEFINITIONS, expected (no defect in the code path).**
**What would settle it:** the debt's `min_payment_source` and `plaid_accounts.liability_min_payment` (null = Plaid never sent one; 0 = Plaid says no minimum due).
**Owner question:** should a manual edit stamp the sync date, or should the age label say "balance typed, not synced"?

---

## 9. Settings messages

**a) Two members with example.com addresses.** `GET /members` (api-server/src/routes/members.ts:18) lists EVERY user in the identity provider (up to 200), not only household members; email is the provider's primary address. Nothing in the app writes example.com; it is test/capture accounts (scripts such as `scripts/capture-classic.mjs` create `+clerk_test@example.com` users) or placeholder sign-ups. It clears only by "Remove" (`DELETE /members/:id`, members.ts:124), which deletes the provider user and the membership row. Cannot remove yourself or the owner. **Verdict: NEEDS LIVE DATA** (who those two accounts are). Destructive; the owner's call.

**b) Bank sign-in dates "last checked" months ago.** Settings row "Disconnect date checked N days" (`pages/settings.tsx:~740`) = `plaid_items.consent_expiration_last_refreshed_at`, stamped by `refreshConsentExpirationForItem`/`ForUser` (lib/plaidSync.ts:3239/3396) after a successful free item read. The daily job is gone (index.ts ~145: no automatic Plaid job); it advances only on the Settings "Refresh disconnect dates" button, or on a sync that hits PENDING_EXPIRATION. After 3 days an amber stale chip shows (`lib/plaidConsentFreshness.ts`). A separate "Last checked …" line on the balance check (`lib/bankConfidenceView.ts:167`) is the balance tie, not this. **Clears by** pressing the refresh button (or a Sync). **Verdict: DIFFERENT DEFINITIONS / expected given no timers.** Owner question: should a manual-only refresh stay, given the disconnect date is what warns before a bank locks?

**c) "7 duplicate transactions".** `GET /forecast/duplicate-transaction-count` (routes/forecast.ts:1104) = `countDuplicateTransactionsForUser` (lib/dedupeTransactions.ts:653): rows of the signed-in USER with a Plaid account and Plaid id, grouped by (account, date, amount); sums count-1 per group. Coarse on purpose: it ignores the description, so two real same-day, same-amount charges count. The cleanup ("Merge duplicates") applies a fuzzy-description pass and keeps true separate charges, so the badge can stay above 0 after a clean run (the code comment says it "rebases on next probe"). **Clears by** Merge duplicates, if the groups are real duplicates. **Verdict: NEEDS LIVE DATA** (are the 7 groups real duplicates). Owner question: should the count use the same description rule as the merge so it can reach 0?

**d) Bills "counted twice" flag.** `BillsHealthCheck` (`components/bills-health-check.tsx:42`): for each debt minimum, any recurring bill whose normalized name (lowercase, filler words "minimum/payment/autopay/bill" removed) equals or contains, or is contained by, the debt's name, and which is NOT linked (`item.debtId !== dm.debtId` and `item.id !== dm.linkedRecurringId`). It is a name guess, client-side. A linked bill is already removed from `bills` server-side. **Clears by** linking the bill to the debt on the Debts page, or deleting one of the two. **Verdict: DIFFERENT DEFINITIONS / works as designed; whether it is a real double count needs the data** (does the card payment bill equal the card's own minimum, or is the bill the full card payoff?). Owner question: for a card paid in full weekly, is the flag wrong?

---

## 10. Dashboard "amount over the weekly amount the forecast sets aside" with no weekly plan

Code: `pages/next/dashboard/FourNumbers.tsx:132` (`SpentBody`).
- Compared-to figure with no plan: `spine.position.weekForecastAmount` = `weekForecastAmountOf` (api-server/src/lib/cashSignal.ts:738): the EARLIEST weekly hook occurrence in the cash signal, when sized from the item's stored amount (`basis: stored_amount`); it is that item's stored amount (the Weekly Spend recurring item). Yes, the Weekly Spend hook item's stored amount. With a plan set it uses `position.weekCap` instead.
- Spent figure = `position.knownWeek` (`weekStory`, lib/weekFigures.ts): the household-wide week (Sunday through Saturday, household clock, clamped to the tracking start) of rows in the weekly allowance pool (rows filed to the weekly bucket plus unfiled rows), netted by refunds per account, excluding "unresolved" rows (unfiled rows with contrary evidence such as a loan payment, transfer, income or a suggested bill). Built in `lib/moneyPosition.ts` (~215-290) from `lib/periodBreakdown`.
- Over/left = stored amount minus known, said by sign.

**Verdict: DIFFERENT DEFINITIONS, expected.** Note the label says "forecast sets aside": it is the Weekly Spend item's stored amount, not a plan.
**Owner question:** with no plan, should the box show "Plan not set" instead of measuring against the stored hook amount?

---

## 11. Review counts across pages

| Count | Source query | Definition |
|---|---|---|
| Header "Needs you" pill (`components/layout.tsx:121`, `hooks/useReviewInboxCount.ts`) | `spine.reviewCount` = `computeReviewCount` = `countNeedsYou` (api-server/src/lib/needsYou.ts:92) | Bank rows still waiting for a match (`readUnresolvedBankRows`: this household month, the forecast account, in the forecast, no deciding answer) PLUS categorization-queue charges not already among them (one per charge). |
| Banking "Needs you" list and its count | `GET /banking/needs-you` `count` | The same reading as the header (the header IS this count). |
| Register "to review" (`pages/transactions.tsx:626`) | `registerPage.review.unreviewed` = ledger totals `unreviewed_count` (bankLedger.ts:918) | Rows in the register's range and filter with `reviewed = false`, any account the register shows. Does not depend on matches or decisions. |
| Per-card (Amex page, `components/amex-summary.tsx` "To review") | `GET /amex/summary` `needsAttention` groups (api-server/src/lib/amexSummary.ts:526-537) | That card's period purchases grouped as unplanned / unfiled / uncategorized, each with its own count. Scope = one card, one period. |
| Categories count (nav badge, `pages/review-categories.tsx`) | `GET /categorization/review/count` (routes/categorization.ts:100) = `openReviewCount` (lib/categorizer/review.ts:37) | Open decisions: band provisional or queue, not resolved, not undone, whole household, no date window. |
| Backlog (Settings > Automation) | `backlogOf` (lib/categorizer/review.ts:114) | Charges with no category that a person has not locked (all dates), plus the oldest one's date and how many are still provisional. |

**Single source the header uses:** `spine.reviewCount` (`countNeedsYou`), not the categories queue, register or card counts. The pill's tooltip names the queue total inside it ("including N categories to confirm"), it never adds it.
**Why they disagree:** different scope (month and one account vs household vs one card), different object (matches vs category decisions vs reviewed flag vs unfiled rows), different time window.
**Verdict: DIFFERENT DEFINITIONS, expected.**
**Owner question:** should every count be reachable from the header's number (same rows), or may the others stay as separate to-do lists with their own names?
