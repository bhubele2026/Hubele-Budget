# Stage 0 — who reads and writes each concept (read-only trace)

Source: detached worktree of origin/main at f224918 (`/private/tmp/claude-501/wt-stage0`). No code was changed.
Searched: `artifacts/api-server/src`, `lib/avalanche-core/src`, `lib/db` (schema + migrations), `lib/api-spec/openapi.yaml`, `scripts/`, jobs/monitor/recap/ai under the api-server, and `artifacts/h2budget/src`. `lib/api-zod`, `lib/api-client-react`, `dist` are generated from the spec and were not traced.
Frozen `artifacts/h2`: **not present at this commit** (`CLAUDE.md:95` says it was deleted at the switch), so it uses none of the concepts.
Paths below are relative to the worktree root. `core/` = `lib/avalanche-core/src`, `api/` = `artifacts/api-server/src`, `web/` = `artifacts/h2budget/src`.

Classes (exactly one per row): FEEDS FORECAST · FEEDS PAYOFF · FEEDS BUDGET/REPORT FIGURE · DISPLAY/FILTER ONLY · WRITE PATH.
**Every FEEDS FORECAST row also reaches the Friday payment**, because the weekly avalanche is priced on the forecast curve built with every hook in it and only the avalanche payment left out (`api/lib/avalancheWeeklyPlan.ts:114-119`, `buildForecastLedger(... avalancheBase: true)`; room = lowest point of that curve minus the cash buffer, `api/lib/avalancheWeekly.ts:19-27`). Those rows are marked "also payoff: yes" in the Feeds column and are NOT double counted as FEEDS PAYOFF.

---

## 0. The two chains that matter (read this first)

**Chain 1 — the forecast line (hooks).**
1. `settings.preferences.everydayHooks` names which recurring item is the weekly hook and which is the monthly hook. Only writer in the repo: the one-time backfill `lib/db/migrations/0042_everyday_hooks.sql` (exact names "Weekly Spend" / "Monthly Spend", active items only). A settings PUT can never move it (`api/routes/settings.ts:110`, `SERVER_OWNED_PREFERENCE_KEYS`). Seeded households get the two items from `api/lib/budgetSeed.ts:163-181` but no hook key.
2. `api/lib/forecastLedger.ts:703-712` marks those items as hooks; each expanded occurrence (`:1235-1236`) is sized by `loadHookPayoffs` (`:1681`), and the curve takes `-(hookPayoff.curveCents/100)` instead of the item amount (`:1923`).
3. `loadHookPayoffs` (`api/lib/everydayHooks.ts:358`) = card obligations (not tag based) + `allowanceLeft`. `allowanceLeft` is computed in `core/everydayHooks.ts:627-633`:
   - period closed (or answered missed/skipped): 0
   - a cap exists: `max(0, cap - spent)`
   - no cap: `max(0, storedItemAmount - ownCharges)`
4. `cap` = `everydayPlanFromRows` + `weeklyCapCents` / `monthlyCapCents` (`api/lib/everydayHooks.ts:424-430`): plan rows in `allowance_plans` (weekly or monthly), plus `preferences.weeklyAllowanceOverrides` for a week.
5. `spent` = tag-driven: `loadAllowanceWindow` → `classifyMovement` → `allowanceRowOf` → `allowanceSpentCents` (`api/lib/everydayHooks.ts:446-454`). Weekly spent = rows classed `allowance_weekly` plus `needs_classification`; monthly spent = rows classed `allowance_monthly`. Classing is by the flags (`core/householdMoney.ts:326-347`): confirmed bill match first, then reimbursable, unplanned, monthly, weekly, else unfiled.
6. `ownCharges` (the card obligation) does NOT read the allowance flags. It uses `cardRowOwed` (`api/lib/amexAnchor.ts:330-343`) with `CARD_OWED = { reimbursableIsSpend: true }`, so even the reimbursable flag is inert there (`core/spendingRule.ts:587, 763`).

**Chain 2 — the Friday payment.** `api/lib/avalancheWeeklyPlan.ts:buildWeeklyAvalanchePlan` builds the forecast without an avalanche payment, then `planWeeklyAvalanche` (`api/lib/avalancheWeekly.ts`) pays the room on each payment day. The payoff-order setting only decides WHICH debt takes it (`targetIndex`, `avalancheWeekly.ts:261, 269`); the amount comes from the curve. A paid-off debt's minimum then stops after its payoff day (`minimumsStopAfterOf`, `forecastLedger.ts:410-416`), so the order setting changes the curve a second time (through payoff dates).

Not on any path to forecast/payoff: `settings.weeklyAllowanceAmount` / `monthlyAllowanceAmount` / `unplannedAllowanceAmount` (hooks read `allowance_plans`, not these; the settings PUT only mirrors a change into `allowance_plans`, `api/routes/settings.ts:224-231`), `plan_adjustments` carry-over, `weeklyBucket`, `reimbursed`, `owedBy`, `member`, member plan rows.

---

## A. Per-transaction tags

### A.0 Storage

| Column | Where | Notes |
|---|---|---|
| weeklyAllowance (`weekly_allowance`), monthlyAllowance, unplannedAllowance, reimbursable, reimbursed | `lib/db/src/schema/index.ts:327-332` | boolean NOT NULL default false. No index, no CHECK on any of them |
| weeklyBucket (`weekly_bucket`) | `lib/db/src/schema/index.ts:328` | text, nullable; spec enum groceries, dining, alcohol, entertainment, misc, null (`openapi.yaml:6942`) |
| owedBy (`owed_by`) | `lib/db/src/schema/index.ts:380`; added by `lib/db/drizzle/0001_add_transactions_owed_by.sql` | free text, "who will pay it back" |
| member | `lib/db/src/schema/index.ts:379` and `transaction_splits.member` (`lib/db/src/schema/categorization.ts:174`) | free text. Split rows carry NO flags; only category, amount, member, note |
| flags_before / flags_after (JSON of the three allowance flags + isTransfer pair) | `lib/db/src/schema/categorization.ts:30-35`, `0220_category_decision_flags.sql` | undo data for a hand category pick |
| reviewed | `transactions.reviewed` | the "mark reviewed" flag |

"who owes it" / personal-allowance member field on a transaction: only `owedBy` and `member` exist. Nothing computes with either (see A.3).

### A.1 Readers that change a forecast / payoff number

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| A1 | `core/householdMoney.ts:321-347` (flag reads at 327, 330, 336, 344-347) | `placeOf`, called by `classifyMovement` :264 | READ weekly/monthly/unplanned/reimbursable | coverage of each row; decides which pool counts as "spent" for the hooks. also payoff: yes | FEEDS FORECAST |
| A2 | `core/householdMoney.ts:377, 420, 451` | `allowanceRowOf`, `allowanceTotals`, `allowanceSpentCents` | READ (coverage derived from the flags) | `spentCents` of an open hook period (weekly = weekly + unfiled; monthly = monthly flag). also payoff: yes | FEEDS FORECAST |
| A3 | `api/lib/moneyContext.ts:363-415` (column select 379-387) and `:427-435` | `loadMovementRows`, `loadAllowanceWindow` | READ all five tags + weeklyBucket | the classified window the hooks, the money position, the period breakdown and the Amex summary all share. also payoff: yes | FEEDS FORECAST |
| A4 | `api/lib/everydayHooks.ts:446-454` | `loadHookPayoffs` (spentRead) | READ via A3 | `spent` per open period → `hookOccurrenceAmounts` (`core/everydayHooks.ts:620-633`) → `curveCents` → `forecastLedger.ts:1923`. also payoff: yes | FEEDS FORECAST |
| A5 | `api/lib/pendingFiling.ts:67-71, 148-157`; `api/lib/supersededPending.ts:1093-1097, 1193-1197` | `effectiveFiling`, called from `loadMovementRows` :415 | READ pending row's flags, copy to the posted row when it has none | a posted row counts in the bucket its pending row was filed in, so it decides the hook's `spent`. also payoff: yes | FEEDS FORECAST |
| A6 | `api/lib/correctionOverlay.ts:34-36, 65-67` | `patchRow` / `patchRows` | READ/overlay of the three flags | a proposed fix's dry run reads the hooks' allowance window as if written (`POST /review/proposals/:key/apply?dryRun=1`); writes nothing. also payoff: yes (dry run only) | FEEDS FORECAST |
| A7 | `api/lib/amexAnchor.ts:469, 718` (select of reimbursable) → `cardRowOwed` :330 | `computeWeeklyPayoff`, `readCardPeriods` | READ reimbursable | card charges that size the hook obligation. **Inert**: `CARD_OWED.reimbursableIsSpend = true` (`amexAnchor.ts:308`), so the flag never changes the owed amount | FEEDS FORECAST |

### A.2 Readers that only feed a displayed figure

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| A8 | `api/lib/moneyPosition.ts:239-262` → `core/availableToSpend.ts:385-420` | `loadPositionInputs`, `computePosition` | READ via A3 | `/money/position`, `/spine`: spentWeek, remainingWeek, safeToSpendNow (not the Friday payment) | FEEDS BUDGET/REPORT FIGURE |
| A9 | `api/lib/periodBreakdown.ts:218-263, 328, 543`; `core/periodBreakdown.ts:87, 115, 310, 624` | `buildPeriodBreakdown`, `readMonthAllowance` | READ via A3 | `/money/period-breakdown`; month allowance in `/spine` | FEEDS BUDGET/REPORT FIGURE |
| A10 | `api/lib/budgetActuals.ts:128-139, 213-238` | `aggregateBudgetMonth` | READ tags + weeklyBucket (precedence unplanned > monthly > weekly) | Budget month allowance card (`api/routes/budget.ts:1976, 2247-2290`), `afford.ts:137` baseline | FEEDS BUDGET/REPORT FIGURE |
| A11 | `api/routes/budget.ts:1939-1943, 2329` | budget month builder | READ tags; reimbursable reconcile term | Budget page allowance card + reconciliation | FEEDS BUDGET/REPORT FIGURE |
| A12 | `api/lib/budgetAllowance.ts:19, 109, 144, 178` | `buildAllowanceRollup` | READ rolled-up rows by bucket | allowance card caps/spend by weeklyBucket sub-bucket | FEEDS BUDGET/REPORT FIGURE |
| A13 | `api/lib/spendingFacts.ts:246-262, 373-374, 423, 449, 650-662` | `buildSpendingFacts` | READ unplanned, reimbursable, reimbursed, weekly/monthly, weeklyBucket | `/reports/spending` (`routes/reports.ts:48`), `/spine` spentWeek/Month, monitor and AI facts, metrics snapshot | FEEDS BUDGET/REPORT FIGURE |
| A14 | `core/spendingRule.ts:587, 763, 1018` | `classifyOutflow` rule 7, `classifyRefund`, direction guard | READ reimbursable | household spend leaves reimbursable out (unless `reimbursableIsSpend`) | FEEDS BUDGET/REPORT FIGURE |
| A15 | `api/lib/spendingReconcile.ts:71, 110, 171-172, 218` | `reconcileMonth` | READ coverage `reimbursable` | Budget ↔ Spending reconciliation term | FEEDS BUDGET/REPORT FIGURE |
| A16 | `api/lib/amexSummary.ts:106, 338, 429-453, 506, 636` | `buildAmexSummary` | READ reimbursable, coverage, unfiled | `GET /amex/summary` buckets and "needs attention" counts (unplanned / unfiled / uncategorized) | FEEDS BUDGET/REPORT FIGURE |
| A17 | `api/lib/amexReconciliation.ts:20-89` | `reconcileCard` | READ coverage | Amex page reconciliation | FEEDS BUDGET/REPORT FIGURE |
| A18 | `api/lib/weekAdjustments.ts:138-142` | `buildWaysBack` | READ via `allowanceRowOf` | "ways back" carry-over suggestion (the user writes the carry-over) | FEEDS BUDGET/REPORT FIGURE |
| A19 | `api/lib/metricsSnapshot.ts:119-120`; job `api/jobs/handlers/metricsSnapshot.ts` | `writeDailyMetrics` | READ via `allowanceRowOf` | stored daily metrics rows | FEEDS BUDGET/REPORT FIGURE |
| A20 | `api/recap/facts.ts:196-199`; `api/monitor/detectors/limitNear.ts:9-25`; `api/ai/tools/index.ts:111-122, 144` | recap / monitor / AI tools | READ via A3 / A13 | text recap, "limit nearly used" alert, assistant answers | FEEDS BUDGET/REPORT FIGURE |
| A21 | `api/lib/behaviorFacts.ts:363, 529, 546, 562, 576, 625, 779` | behavior facts | READ reimbursable (excluded) | behaviour/subscription facts used by monitor and AI | FEEDS BUDGET/REPORT FIGURE |
| A22 | `api/lib/afford.ts:113-117`, `:137` | `evaluateAfford` baseline | READ all five via `aggregateBudgetMonth` | "can we afford it" what-if (`/money/afford`); `lib/avalanche-core/src/affordScenario.ts` | FEEDS BUDGET/REPORT FIGURE |
| A23 | `web/lib/reportsAnalytics.ts:333-353`; `web/pages/reports/SpendingPage.tsx:359-362, 559-569, 638-656` | `reimbursableSplit` | READ reimbursable/reimbursed | Reports → Spending "reimbursable outstanding", "reimbursable vs personal" | FEEDS BUDGET/REPORT FIGURE |
| A24 | `web/lib/bucketSpend.ts:21-51`; `web/lib/weeklyBuckets.ts:26-32`; `web/pages/allowances.tsx:217-218, 262-263, 972, 1207`; `web/lib/discretionarySpend.ts:132`; `web/pages/next/dashboard/SpendingPanel.tsx:30, 201`; `web/pages/budget/allowanceCard.tsx` | client-side sums | READ tags | Allowances page totals, dashboard spending panel, biggest charges | FEEDS BUDGET/REPORT FIGURE |
| A25 | `api/lib/bankingReview.ts:201-209, 363-366, 484-492, 621-622, 679-682, 901-908`; `core/bankReview.ts:96`; `core/evidenceRule.ts:355-362` | `buildBankingReview` | READ flags (shown as chips; evidence class "household_flag") | Banking review rows; it also builds an overlay ledger for dry run (A6) | DISPLAY/FILTER ONLY |
| A26 | `web/components/transaction-row-chips.tsx:383-393`; `web/components/amex-row.tsx:202-205, 360-363, 457-475`; `web/components/account-page/transaction-row.tsx:268-271`; `web/pages/banking/BucketRows.tsx:183-184`; `web/pages/banking/TxDrawer.tsx:152`; `web/pages/banking/fixWords.ts:105-106`; `web/components/bucket-bubbles.tsx`; `web/lib/bucketLabels.ts`; `web/lib/amexRowWords.ts:15-28` | row chips / words | READ tags (+ `owedBy` shown in amex-row :472-475) | row display | DISPLAY/FILTER ONLY |
| A27 | `api/routes/transactions.ts:109-110`; `api/routes/transactionsLedger.ts:78`; `api/lib/bankLedger.ts:174-215, 765, 805, 846-956` | list filters | READ `reimbursable` filter, `reviewed` filter/counts | `/transactions?reimbursable=`, ledger review counts | DISPLAY/FILTER ONLY |
| A28 | `api/lib/categorizer/context.ts:42-46`; `types.ts:21-25, 66-70`; `direction.ts:23`; `stages/inherited.ts:36-40`; `stages/heuristic.ts:37, 92`; `stages/memory.ts:64`; `categorizer/review.ts:273-286, 326`; `api/lib/autoCategorize.ts:209, 249, 327, 339` | categorizer | READ reimbursable (direction guard exempts it) and copies the filing from a replaced pending row | which category a row is filed under | DISPLAY/FILTER ONLY |
| A29 | `api/lib/plaidSync.ts:546-549, 2115-2118, 3068-3072` | pending sweep, removed-row delete, orphan prune | READ the three flags + reimbursable + reviewed as "the household worked this row" guards | a row carrying a flag is kept instead of deleted; with the flags always false those guards weaken (a deleted row would also leave card charges) | DISPLAY/FILTER ONLY |
| A30 | `api/lib/billsOneOff.ts:38, 72`; `web/lib/uncategorizedSpend.ts:25, 63`; `web/lib/categoryDirection.ts:52, 127`; `web/lib/amexSummaryView.ts:106-110`; `scripts/src/reapplyCategories.ts:89, 116` | misc readers | READ reimbursable | one-off bill list, uncategorized list, direction guard in the browser, re-apply script | DISPLAY/FILTER ONLY |

### A.3 Writers

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| A31 | `api/routes/transactions.ts:265-409` (reimbursable 353; allowance flags forced false 381-383; unplanned-on-transfer guard 395-399) | `POST /transactions` | WRITE five tags + weeklyBucket + owedBy + member (via spec body) | the tags above | WRITE PATH |
| A32 | `api/routes/transactions.ts:445-690` (picking Transfer clears the three flags 548-550; unplanned guard 561) | `PATCH /transactions/:id` | WRITE | same | WRITE PATH |
| A33 | `api/routes/transactions.ts:950-1100` (unplanned guard 1042) | `POST /transactions/bulk-update` (bulk bucket / owed-by / reimbursable / reviewed) | WRITE | same | WRITE PATH |
| A34 | `api/routes/transactions.ts:1291-1382` | `send-to-review` / `unsend-from-review` (`sentToReviewAt`) | WRITE review marker | review queue only | WRITE PATH |
| A35 | `api/routes/transactionsLedger.ts:127-177`; `api/lib/bankLedger.ts:1143-1195` | `POST /transactions/ledger/bulk-review` | WRITE `reviewed` for every row matching a filter | "mark reviewed" in bulk | WRITE PATH |
| A36 | `api/lib/categorizer/userDecisions.ts:30-51, 176-186` | hand category pick / undo | WRITE the three flags false on Transfer; undo restores `flags_before` | row flags | WRITE PATH |
| A37 | `api/lib/categorizer/index.ts:226` (`Object.assign(set, result.inheritedFiling)`) | engine write of inherited filing | WRITE five tags + weeklyBucket + debtId on a posted row from its replaced pending row | posted row's bucket | WRITE PATH |
| A38 | `api/lib/plaidSync.ts:1888-1890, 4063-4065` | Plaid upsert | WRITE the three flags to false on a transfer row not user-overridden | row flags | WRITE PATH |
| A39 | `api/lib/dedupeTransactions.ts:87-97, 123-132` | duplicate merge | READ (survivor score) + WRITE (copies any flag/owedBy/member/bucket from loser to survivor) | row flags | WRITE PATH |
| A40 | `api/lib/debtPaymentApply.ts:69-81`; `api/lib/plaidSync.ts:1840, 4032`; `api/lib/workbookImporter.ts:922` | row inserts | WRITE by column default (false/null); `debtPaymentApply` sets `member: null` | new rows | WRITE PATH |
| A41 | web write calls: `web/pages/amex.tsx:683-712` (row bucket), `731-761` (row reimbursable), `1932-1965` (bulk bucket), `1997-2008` (bulk owed-by), `2012-2022` (bulk reviewed, 2565-2574 buttons), `2026-2034` (bulk reimbursable); `web/pages/transactions.tsx:884-939`, `web/pages/transactions/TransactionEditDialog.tsx:151-165`, `transactionsShared.ts:10-14`; `web/pages/allowances.tsx:804-810` (sub-bucket); `web/components/split-transaction-dialog.tsx:123-141` (new split children are created weekly-flagged, parent reshaped); `web/lib/bucketPatch.ts:11-20` | UI | WRITE | the tags | WRITE PATH |

"To file" / unfiled counts derived from the tags: `needs_classification` coverage → `amexSummary.ts:189, 202, 486, 509, 536` (`needsAttention.unfiled`), `web/components/amex-summary.tsx:44-52`, `web/pages/amex.tsx:143, 2157-2158, 2741`; weekly-pool membership of unfiled rows `core/householdMoney.ts:425-446` (they count AGAINST the weekly cap) which also reaches the hook `spent` (A2). The separate "Unfiled charges" backlog (`api/routes/categorization.ts:85`, `web/lib/automationWords.ts:49-51`) is category-based, not tag-based.
"Mark reviewed" never feeds a money figure: readers of `reviewed` are the ledger filter/counts (A27), the Amex/Transactions hide-reviewed toggles (`web/pages/amex.tsx:273-284, 777`, `web/pages/transactions.tsx:588-601`), and the Plaid keep-worked-row guards (A29).

---

## B. The weekly plan

### B.0 Storage

| What | Where |
|---|---|
| `allowance_plans` (household_id, member_user_id null = shared pool, period weekly or monthly, amount, effective_from, source owner/derived) | `lib/db/src/schema/index.ts:793-820`, `lib/db/migrations/0040_allowance_plans.sql`. CHECK on period and source and created_by_kind; unique on (household, coalesce(member,''), period, effective_from) |
| `settings.weekly_allowance_amount`, `monthly_allowance_amount`, `unplanned_allowance_amount` | `lib/db/src/schema/index.ts:769-771`. Backfilled into `allowance_plans` once by 0040 (effective 2026-05-01), mirrored on every settings change (`api/routes/settings.ts:224-231`) |
| `settings.preferences.weeklyAllowanceOverrides` ("Sunday ISO → amount") | `openapi.yaml:9186`; stored in settings JSON |
| `plan_adjustments` (carry-over, kind carry_over, amount ≤ 0, per week) | `api/lib/moneyPosition.ts:47, 121-180` (reader), `api/lib/weekAdjustments.ts:83-116` (only writer) |
| `dashboard_budgets` (bucket weekly / monthly / unplanned, per period) | `api/routes/dashboardBudgets.ts`; falls back to the settings amounts (`:13-18`). The only web use is a query invalidation on Settings save (`web/pages/settings.tsx:6, 381`); nothing else in the web reads it |

### B.1 Readers

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| B1 | `core/householdMoney.ts:557-575` | `allowancePlanInEffect` (ignores any row with a member id) | READ plan rows | the plan in effect for a week/month | FEEDS FORECAST |
| B2 | `core/householdMoney.ts:593-614` | `everydayPlanFromRows` (override beats plan row; plan row of 0 = none) | READ rows + overrides | `weeklyCents`/`monthlyCents` | FEEDS FORECAST |
| B3 | `core/householdMoney.ts:621-628` | `weeklyCapCents`, `monthlyCapCents` (null when no row, a 0 row or a 0 override) | READ | "has a plan" test used by hooks | FEEDS FORECAST |
| B4 | `api/lib/everydayHooks.ts:102-115, 424-430` | `readHookSettings`, `capOf` in `loadHookPayoffs` | READ `allowance_plans` (via `loadAllowancePlans` `allowancePlans.ts:54`) + `weeklyAllowanceOverrides` | `caps` → `allowanceLeft` → forecast curve → Friday payment. also payoff: yes | FEEDS FORECAST |
| B5 | `api/lib/everydayHooks.ts:290-301`, `api/lib/planDryRun.ts` | `planRowsWithOverride`, `planDryRun` | READ + virtual write | `POST /allowance-plans?dryRun=1` shows hook occurrences before/after; writes nothing | DISPLAY/FILTER ONLY |
| B6 | `api/lib/moneyPosition.ts:251-262` | `loadPositionInputs` (this week's and next week's cap) | READ | `weekCap`, `remainingWeek`, `safeToSpendNow` | FEEDS BUDGET/REPORT FIGURE |
| B7 | `core/availableToSpend.ts:385-420`, `core/householdMoney.ts:462` | `computePosition`, `allowanceRemainingCents` (cap + carry-over − spent) | READ cap + carry-over | same | FEEDS BUDGET/REPORT FIGURE |
| B8 | `api/lib/periodBreakdown.ts:142, 203, 222-224` | `planViewOf`, `buildPeriodBreakdown` | READ plans + overrides | `/money/period-breakdown`, `readMonthAllowance` | FEEDS BUDGET/REPORT FIGURE |
| B9 | `api/routes/budget.ts:2255-2300`, `api/lib/budgetAllowance.ts:98-111` | Budget allowance card | READ plan in force for the month, else the `settings` amounts. Per-week overrides are NOT applied (`budgetAllowance.ts:98`) | Budget allowance card caps | FEEDS BUDGET/REPORT FIGURE |
| B10 | `api/routes/dashboardBudgets.ts:13-18` | `GET /dashboard-budgets` fallback | READ settings amounts | returned row only | DISPLAY/FILTER ONLY |
| B11 | `api/lib/moneyContext.ts:262-264, 303-320` | `loadMoneyContext` | READ settings amounts + overrides into `MoneyContext.settings` | consumed only by B6/B8 (overrides). The three settings amounts are carried but no server reader uses them for a figure | DISPLAY/FILTER ONLY |
| B12 | `core/householdMoney.ts:520-535` | `everydayPlan` (settings-amount based) | READ | no server caller found outside tests | DISPLAY/FILTER ONLY |
| B13 | `api/lib/allowancePlans.ts:81-111`; `core/weeklyLimit.ts:93-125` | `suggestWeeklyCap` → `deriveWeeklyLimit` ("suggested weekly amount") | READ recurring items, debt minimums, avalanche `manualExtra`, goals; excludes items named "weekly spend"/"monthly spend" (`weeklyLimit.ts:37-41, 101`) | `GET /allowance-plans` `suggested` + prefills; nothing writes it automatically | DISPLAY/FILTER ONLY |
| B14 | `api/lib/allowancePlans.ts:158-208` | `planPrefills` (hook stored amount, suggested, settings amounts) | READ | options on the plan dialog | DISPLAY/FILTER ONLY |
| B15 | `api/lib/allowancePlans.ts:118-134`; `api/routes/money.ts:284, 298` | `plansInEffect`, `GET /allowance-plans` | READ | list + "in effect" view | DISPLAY/FILTER ONLY |
| B16 | `api/lib/proposalTargets.ts:46-68` | weekly_limit proposal target | READ | proposal "before" value | DISPLAY/FILTER ONLY |
| B17 | `api/lib/planSafety.ts:24-86`; `api/lib/cardPayoffMode.ts:276-314` | plan write gate (needs obligations model on and every hooked card's payoff mode resolved) | READ hooks, modes | refuses a plan write with 409 `plan_unsafe` | DISPLAY/FILTER ONLY |
| B18 | `api/lib/moneyPosition.ts:163-180, 217, 282-283`; `api/lib/periodBreakdown.ts:204, 220` | `readWeekAdjustments` (carry-over) | READ `plan_adjustments` | position/breakdown `remaining`. **Hooks do not read carry-over** (`everydayHooks.ts` has no adjust path) | FEEDS BUDGET/REPORT FIGURE |
| B19 | `web/components/plan/WeekPlanPanel.tsx:147-149, 304, 326-330`; `web/pages/spending/PlanPrompt.tsx`; `web/pages/spending/PeriodView.tsx`; `web/pages/spending/Breakdown.tsx`; `web/components/plan/PlanDryRunPreview.tsx`; `web/pages/budget/planStrip.tsx`; `web/pages/next/dashboard/WeekPlanAction.tsx`, `FourNumbers.tsx`; `web/components/afford/AffordSheet.tsx:199` | plan UI | READ plans / suggested / position | shows the plan, suggestion, dry run | DISPLAY/FILTER ONLY |
| B20 | `web/pages/allowances.tsx:727-768` (read overrides), `:910` (unplanned setting), `web/lib/planWords.ts:50-70` | Allowances page | READ settings.preferences + plans | page totals | DISPLAY/FILTER ONLY |

### B.2 Writers

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| B21 | `api/routes/money.ts:317-362`; `api/lib/allowancePlanWriter.ts:134-165` | `POST /allowance-plans` → `createOwnerAllowancePlan` (always member null) | WRITE `allowance_plans` row (owner only; plan gate B17 first) | hook caps (B4) | WRITE PATH |
| B22 | `api/routes/money.ts:366`; `api/lib/allowancePlanWriter.ts:168-215` | `PUT /allowance-plans/:id` → `writeOwnerAllowancePlan`/`setPlanFrom` (a past row is never rewritten; a new row starts this period) | WRITE | same | WRITE PATH |
| B23 | `api/lib/proposalApply.ts:91-100` | approved `weekly_limit` proposal | WRITE via B22 | same | WRITE PATH |
| B24 | `api/routes/settings.ts:160-231`; `api/lib/allowancePlanWriter.ts:216-235` | `PUT /settings` + `mirrorSettingsAllowance` | WRITE `settings` amounts, then mirror into `allowance_plans`; gate B17 refuses a change to either amount or to `weeklyAllowanceOverrides` | same | WRITE PATH |
| B25 | `web/pages/allowances.tsx:727-768` | Allowances page "this week's limit" | WRITE `preferences.weeklyAllowanceOverrides[<Sunday>]` through `PUT /settings` | hook cap for that week (B2) | WRITE PATH |
| B26 | `api/routes/money.ts:203-260`; `api/lib/weekAdjustments.ts:83-116` | `POST/DELETE /money/week-adjustments` | WRITE `plan_adjustments` (carry-over) | B18 only | WRITE PATH |
| B27 | `api/routes/dashboardBudgets.ts` (PUT) | dashboard budgets | WRITE `dashboard_budgets` | nothing reads it | WRITE PATH |
| B28 | `web/pages/settings.tsx:117-119, 343-363, 966-990` | Settings form (three amounts) | WRITE via B24 | B24 | WRITE PATH |

---

## C. The monthly allowance

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| C1 | `core/householdMoney.ts:626-628` | `monthlyCapCents` | READ monthly plan row (0 or missing = null) | monthly hook cap | FEEDS FORECAST |
| C2 | `api/lib/everydayHooks.ts:424-430` (`p.cadence === "weekly" ? weeklyCapCents : monthlyCapCents`), `:434` (open), `:454` (monthly spent = monthly-flag coverage) | `loadHookPayoffs` | READ monthly plan row and monthly-flag spend | monthly hook occurrence = unpaid monthly-card charges + `max(0, cap - spent)`. **Only if `everydayHooks.monthly` is set.** also payoff: yes | FEEDS FORECAST |
| C3 | `api/lib/periodBreakdown.ts:223-224, 249-263` (`readMonthAllowance`) | month view | READ | `/money/period-breakdown?period=month`, `/spine` monthAllowance | FEEDS BUDGET/REPORT FIGURE |
| C4 | `api/routes/budget.ts:2285-2300`; `api/lib/budgetAllowance.ts:106-111, 129, 170` | Budget allowance card (`monthlyCapFor`: weekly cap × days/7, monthly cap, unplanned cap) | READ monthly plan or settings amount | Budget allowance card | FEEDS BUDGET/REPORT FIGURE |
| C5 | `web/pages/allowances.tsx:787-788` and `:910` | Allowances page monthly/unplanned amounts | WRITE `monthlyAllowanceAmount` / `unplannedAllowanceAmount` via `PUT /settings` | mirrored into `allowance_plans` for monthly (B24); unplanned has no plan | WRITE PATH |
| C6 | `api/routes/dashboardBudgets.ts:16-18` | unplanned cap (`settings.unplanned_allowance_amount`) | READ | returned row; the unplanned cap is read by no hook, no position, no forecast (only C4 and this) | DISPLAY/FILTER ONLY |
| C7 | `core/periodBreakdown.ts:115-116` (`month`: filed = allowance_monthly, unfiled none) | breakdown rule | READ | month breakdown | FEEDS BUDGET/REPORT FIGURE |

There is no monthly carry-over or monthly override: `everydayPlan` says so (`core/householdMoney.ts:500-502`).

---

## D. The everyday hooks

### D.0 Which of A, B, C does a hook read when sizing an occurrence

| Input | Read? | Where |
|---|---|---|
| Weekly plan row / `weeklyAllowanceOverrides` | YES (weekly hook cap) | `api/lib/everydayHooks.ts:424-430` → B3 |
| Monthly plan row | YES (monthly hook cap) | same → C1 |
| `settings.weekly/monthly/unplannedAllowanceAmount` | NO ("settings amounts are no cap: not read", `everydayHooks.ts:101`) | |
| Unplanned cap | NO | |
| Carry-over (`plan_adjustments`) | NO | |
| Tags weekly / monthly / unplanned | YES, through classification | A1-A4 |
| Tag `reimbursable` | YES for the allowance part (a reimbursable row is not "spent", `householdMoney.ts:344`); NO for the card charge | A1, A7 |
| `weeklyBucket`, `reimbursed`, `owedBy`, `member`, `reviewed` | NO | |
| Item stored amount | ONLY when no cap (and the obligations model is on, or the legacy model) | `core/everydayHooks.ts:631-633`, legacy `api/lib/everydayHooks.ts:494-497` |
| Card charges on cards paid in full at the hook's cadence (not tag based) | YES | `readHookCards` :331, `cardRowOwed` |

### D.1 Where an occurrence amount flows

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| D1 | `core/everydayHooks.ts:51-65` | `readEverydayHooks` (weekly wins if one item hooks both) | READ `preferences.everydayHooks` | hook identity | FEEDS FORECAST |
| D2 | `api/lib/forecastLedger.ts:578, 703-712, 1218-1236, 1681, 1923, 1973-1987` | `buildForecastLedger` | READ hooks; replaces the item amount by `curveCents`; evidence payment "paid_on_evidence" removes it | the projected checking line; `ledger.hookPayoffs`. also payoff: yes | FEEDS FORECAST |
| D3 | `core/everydayHooks.ts:620-668` | `hookOccurrenceAmounts` (allowance left, carry of earlier unpaid periods into the latest due occurrence) | pure | `curveCents` | FEEDS FORECAST |
| D4 | `api/lib/everydayHooks.ts:358-805` | `loadHookPayoffs` (obligations model; legacy card_band model behind `HOOK_OBLIGATIONS=off` at :404, :466-535) | READ | as D2 | FEEDS FORECAST |
| D5 | `api/lib/cashSignal.ts:683, 686-760` | `hookReservesOf`, `weekForecastAmountOf` | READ `ledger.hookPayoffs` | `GET /forecast/cash-signal` `hookReserves`; `weekForecastAmount` in `/spine` (`routes/spine.ts:289-292`) = stored amount when the weekly hook has no plan (Home "spent this week vs forecast") | DISPLAY/FILTER ONLY |
| D6 | `api/lib/avalancheWeeklyPlan.ts:114-122` | weekly avalanche base ledger | READ (ledger with hooks, no avalanche payment) | **the Friday payment** = room on this curve | FEEDS PAYOFF |
| D7 | `api/lib/forecastLedger.ts:1218`, `api/lib/ledgerCache.ts:165` | `hookObligationsModelOn` (cache key + model switch) | READ env `HOOK_OBLIGATIONS` | picks model | FEEDS FORECAST |
| D8 | `api/lib/cardPayoffMode.ts:276-314`; `api/lib/planSafety.ts:46-86` | `activeHookCadences`, plan gate | READ hooks | which cards need a payoff mode; refuses plan writes | DISPLAY/FILTER ONLY |
| D9 | `api/lib/amexSummary.ts:568-615` | `hookLink` | READ hooks, `ledger.hookPayoffs` | "this card answers to the weekly/monthly hook" on the Amex page | DISPLAY/FILTER ONLY |
| D10 | `api/lib/allowancePlans.ts:177-205` | `planPrefills` | READ hooks + item amounts | plan dialog options | DISPLAY/FILTER ONLY |
| D11 | `api/routes/forecast.ts:76, 1132-1141` | partial-match refusal for a hook | READ hooks | 400 "paid by card payments, not partial matches" | DISPLAY/FILTER ONLY |
| D12 | `api/lib/bankAutoSort.ts:48` | auto-sort never matches a hook item | rule | none | DISPLAY/FILTER ONLY |
| D13 | `core/weeklyLimit.ts:37-41, 101` | `isEverydayFundingItem` (by NAME, not by hook) | READ item names | keeps the funding items out of "committed" in the suggested cap | DISPLAY/FILTER ONLY |
| D14 | `lib/db/migrations/0042_everyday_hooks.sql` | one-time backfill | WRITE `preferences.everydayHooks` (only writer anywhere) | hook identity | WRITE PATH |
| D15 | `api/lib/budgetSeed.ts:163-181` | default seed | WRITE items "Weekly Spend" (weekly) and "Monthly Spend" (monthly) | new households get the items but no hook key | WRITE PATH |
| D16 | `api/routes/settings.ts:110` | server-owned key | blocks client writes | n/a | DISPLAY/FILTER ONLY |
| D17 | web: `web/lib/forecastHooks.ts`, `web/pages/forecast.tsx:898, 1125`, `web/lib/forecastMatch.ts:209, 454`, `web/pages/forecast/PlanDropRow.tsx`, `InboxCardView.tsx`, `web/pages/next/dashboard/obligations.ts`, `web/components/plan/PlanDryRunPreview.tsx` | UI | READ `hookReserves` / ledger hook fields | row words ("card payoff", "plan"), dry-run preview | DISPLAY/FILTER ONLY |
| D18 | `api/routes/budget.ts:2242-2246`, `api/lib/budgetPlanSource.ts:13` | Budget "planned" | the Weekly/Monthly Spend items count as ordinary bills in the plan (stored amount); allowance caps are NOT added again | Budget planned total | FEEDS BUDGET/REPORT FIGURE |

---

## E. Payoff-order setting (avalanche vs snowball)

Stored: `avalanche_settings.strategy` text NOT NULL default 'avalanche' (`lib/db/src/schema/index.ts:175`); no CHECK. Spec: `AvalancheSettings.strategy` (required) and `AvalancheSettingsInput.strategy` enum [avalanche, snowball] (`openapi.yaml:8127-8153`); `DebtPlan.strategy` and `DebtPlan.comparison` {avalanche, snowball, delta, killMonths} (`openapi.yaml:4761-4830`). `avalanche_settings` is in the data-revision trigger list (`0251:115`).

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| E1 | `api/lib/avalancheWeeklyPlan.ts:167, 175, 181` | `buildWeeklyAvalanchePlan` | READ strategy | which debt takes each weekly payment, payoff dates, `minimumsStopAfter` (curve) and `GET /avalanche/weekly`. The amount of the Friday payment does not depend on it | FEEDS PAYOFF |
| E2 | `api/lib/avalancheWeekly.ts:84, 177, 261, 269`; `core/index.ts:476 (targetIndex), 903 (sortDebts)` | `planWeeklyAvalanche` | READ | target debt order and payoff schedule | FEEDS PAYOFF |
| E3 | `api/lib/forecastLedger.ts:410-416, 773`; `api/routes/forecast.ts:326-328, 482` | applies `minimumsStopAfter` from E1 | READ | removes a paid-off debt's minimum from the curve after its payoff day: changes the forecast line | FEEDS FORECAST |
| E4 | `api/lib/debtPlan.ts:88-95, 417-450, 600-630`; `core/debtPlan.ts:128-150, 199-206`; `api/routes/debtPlan.ts:23` | `loadPlanSettings`, `debtFreeRange`, `compareStrategies` | READ | `GET /debt-plan`: debt-free date range, plan.strategy, and the avalanche-vs-snowball comparison (both always simulated) | FEEDS PAYOFF |
| E5 | `api/lib/avalancheScheduler.ts:157-159`; `api/lib/avalancheSim.ts:162-243` | `computeAvalanchePayoffFacts` | READ | payoff facts (months to freedom, debt-free date, interest saved) in the avalanche schedule narrative (`routes/forecast.ts:632`) | FEEDS PAYOFF |
| E6 | `api/lib/afford.ts:163, 183`; `core/affordScenario.ts:232-345, 438-452` | affordability | READ | debt-free earliest/latest in "can we afford it" | FEEDS PAYOFF |
| E7 | `api/ai/tools/index.ts:323` | assistant plan answer | READ | text | DISPLAY/FILTER ONLY |
| E8 | `api/lib/avalancheSim.ts:30, 40-60, 75-104` (constant `AVALANCHE`) → `api/lib/debtMinSchedule.ts:270-272` | `monthsUntilAvalanchePayoff`, `resolveAvalancheTargetDebt` | **Ignores the setting: hard-coded to avalanche (`AVALANCHE` constant)** | monthly-cadence path: how many months the monthly "avalanche extra payment" events stay on the forecast (`debtMinSchedule.ts:262-290`, cutoff = payoff month under avalanche order); avalanche target and rank (`amexSummary.ts:81`, `avalancheScheduler.ts:140`). Would not change if the setting were removed | FEEDS FORECAST |
| E9 | `api/routes/avalanche.ts:29` (DEFAULTS), `:242` (present), `:515-560` | settings GET, upsert default | READ/WRITE default 'avalanche' | `/avalanche/settings` response (`strategy` required) | DISPLAY/FILTER ONLY |
| E10 | `api/routes/avalanche.ts:536-560` | `PUT /avalanche/settings` (`UpdateAvalancheSettingsBody` spread into `.set`) | WRITE strategy | E1-E6 | WRITE PATH |
| E11 | `web/pages/avalanche.tsx:352, 392-464, 550, 648, 1155-1180` (writes at 416-418 compare and 1169 toggle) | Avalanche page | READ + WRITE | client simulation, order, verdict text; toggle calls `PUT /avalanche/settings` | WRITE PATH |
| E12 | `web/pages/debts.tsx:136-181`; `web/pages/bills.tsx:581-597`; `web/pages/forecast.tsx:781-793`; `web/pages/reports/DebtPage.tsx:109-143, 389-403, 432, 521-523`; `web/lib/reportsAnalytics.ts:402` (`snowballWaterfall`); `web/components/plan/DebtRangePanel.tsx:19-33, 134-136` | client simulations | READ strategy | debt-free dates/schedules shown in the browser (client-side `simulate`, `core/index.ts:584, 612`) | FEEDS PAYOFF |

Note E12/E1: the browser pages recompute the payoff schedule with the stored strategy, so they display a different schedule when it changes. They do not write anything.

---

## F. Personal (per-member) allowances

| ID | file:line | function | R/W | Feeds | class |
|---|---|---|---|---|---|
| F1 | `lib/db/src/schema/index.ts:779-820` | `allowance_plans.member_user_id` (null = shared pool; comment: "none are written yet") | storage | n/a | DISPLAY/FILTER ONLY |
| F2 | `core/householdMoney.ts:537-540, 567` | `allowancePlanInEffect` skips any row with a member id ("a member's own plan is never the household's cap") | READ | keeps member rows out of every cap, hook, position and breakdown | DISPLAY/FILTER ONLY |
| F3 | `api/lib/allowancePlanWriter.ts:134-165, 168-215` | writers: create always writes member null; update edits an existing row keeping its member | WRITE (can only touch a member row that already exists; no code path creates one) | none | WRITE PATH |
| F4 | `api/lib/allowancePlans.ts:31, 43, 69`; `api/routes/money.ts:295-315` | `GET /allowance-plans` returns member rows | READ | list | DISPLAY/FILTER ONLY |
| F5 | `web/components/plan/WeekPlanPanel.tsx:326-330` (MemberRow), `web/lib/planWords.ts:50-70`, `web/components/afford/AffordSheet.tsx:199` | UI | READ member rows | "No personal allowances are set up" / member rows | DISPLAY/FILTER ONLY |
| F6 | `api/routes/money.ts:60-103`, `openapi.yaml:5440`, `core/affordScenario.ts:103-104, 180, 547` | `member` on `/money/afford` ("the shared weekly cap is used") | READ | one assumption line | DISPLAY/FILTER ONLY |
| F7 | `transactions.member`, `transaction_splits.member` | free text | WRITE via create/patch/split routes (`api/lib/categorizer/splits.ts:173, 221`; `bankLedger.ts:226, 768, 805` filter) | filter by member (`transactionsLedger.ts:83`), `web/pages/amex.tsx` member filter | DISPLAY/FILTER ONLY |

---

## Answers

### 1. Value of a hook occurrence with no tags and no plans (current code)

Obligations model (default; `HOOK_OBLIGATIONS=off` switches it off, `api/lib/everydayHooks.ts:281`). `core/everydayHooks.ts:626-633`:
- Open period: `allowanceLeft = max(0, storedItemAmount - ownCharges)`; occurrence = `ownCharges - paid - capped + allowanceLeft` + carried earlier unpaid, so an unpaid open period is worth `max(ownCharges, storedItemAmount)` less payments. `ownCharges` = purchases minus refunds on the cards paid in full at that cadence; it is NOT tag based (A7).
- Closed period: `allowanceLeft = 0`, so only the unpaid charges (carried into the latest due occurrence).
- Legacy model (off): the stored amount, flat, every occurrence (`api/lib/everydayHooks.ts:494-497`, `fromStoredAmount`).
Planning note: `api/lib/planSafety.ts:4-8` describes the same "no plan reserves the stored amount" rule.

**Household with no weekly plan but a monthly plan.**
- Weekly hook: unchanged by the monthly plan. `weeklyCapCents` reads only weekly rows and a nonzero `weeklyAllowanceOverrides` entry for that Sunday (`householdMoney.ts:593-628`), so the cap is null and the weekly occurrence stays the no-plan value above.
- Monthly hook: only affected if `preferences.everydayHooks.monthly` points at an active, non-income item. Then its cap is the monthly plan and the occurrence is unpaid monthly-card charges + `max(0, monthlyCap - monthlySpent)` (`api/lib/everydayHooks.ts:427, 454`); `monthlySpent` is the monthly-flag spending, so it reads the monthlyAllowance tag. That changes the forecast line on the monthly hook's date and so the room the weekly avalanche sees (the Friday payment, if the extra cadence is weekly).
- With no monthly hook, the monthly plan changes no forecast or payoff number; it only feeds C3/C4/B6-B9 displays.

### 2. Weekly-frequency spending items: code that treats them specially

1. Hook slots, not frequency: the weekly hook is whichever item `everydayHooks.weekly` names (`forecastLedger.ts:703-712`); its period is the Sunday-Saturday week of each occurrence (`core/everydayHooks.ts:70-73`). A monthly-frequency item in the weekly slot would still be sized as a week.
2. By name: `isEverydayFundingItem` ("weekly spend", "monthly spend", `core/weeklyLimit.ts:37-41, 101`); migration 0042 (exact names); seed `budgetSeed.ts:163-181`.
3. `weekForecastAmountOf` (`cashSignal.ts:738`): earliest weekly hook occurrence sized from the stored amount.
4. Amex cards billed weekly or monthly (`api/lib/amexCardCadence.ts:136-140`, `amexAnchor.ts:592`) decide which cards a hook pays; this is a card property, not an item frequency.
5. Generic weekly handling: `cashSignal.ts:117-125` (expand every 7 days), `core/weeklyLimit.ts:28` (weekly × 52/12 monthly factor), `behaviorFacts.ts:375-387`, `scripts/src/detectSubscriptions.ts:32`.
6. Plain readers that see the hook item only as an ordinary bill with its stored amount: the Budget "planned" total (`budgetPlanSource.ts:13`), Bills page summary (`api/lib/billsSummary.ts:236-238, 449`, stored amount of a weekly bill). These do not use the hook sizing (unsure whether the hook items appear there; I read only the weekly-bill comments).
7. Avalanche cadence "weekly" (`avalancheWeeklyPlan.ts:36-48`) is the debt payment, not spending.
No other recurring item with a weekly frequency is treated specially for spending.

### 3. What breaks if the columns stop being written (they stay in the database)

- DB: nothing. All tag columns are NOT NULL DEFAULT false (`owed_by`, `weekly_bucket`, `member` nullable); no index, CHECK or trigger names them. `0251_household_data_revisions.sql:113-115` triggers fire on whole tables (`transactions`, `settings`, `allowance_plans`, `plan_adjustments`, `avalanche_settings`), not on columns.
- Migrations: 0040 (settings → `allowance_plans`) and 0042 (hooks) are one-time backfills; rerun is a no-op (0042 skips rows that already have the key). `allowance_plans` CHECK/unique constraints (`0040:22-33`) only bind plan writes.
- Spec/contract: `Transaction` response lists the five tag fields as required (`openapi.yaml:6931`), and `Settings` requires the three amounts (`:9338`) and `AvalancheSettings.strategy` (`:8129`); generated zod/client validate against these. Removing them from the spec is a contract change, and a response validated by the generated zod would fail if the server stopped sending a required field.
- Behaviour that changes silently: with every row's flags false, classification puts all purchases in `needs_classification`, which counts against the weekly pool; any weekly hook with a plan would then see all spending as weekly. Monthly hook `spent` goes to 0 (full cap reserved). The Plaid keep-worked-row guards (A29) stop protecting rows that rely on flags alone.
- Jobs: `metricsSnapshot` job (A19), monitor `limitNear` (A20), recap facts, `wishlistEvaluate` read figures built from the tags; none has a hard dependency, they just show different numbers.
- Tests that pin tags/plans/hooks (selection): `forecastLedger.golden.integration.test.ts`, `forecastNoDoubleCount`, `forecastPastRows`, `everydayHooks.integration.test.ts`, `everydayHooks.test.ts`, `everydayPlanFromRows.test.ts`, `hookRowWords`, `allowancePlans`, `allowancePlanCreate`, `planSafetyGate`, `openWeekCap`, `weekAdjustments`, `unplannedSpending`, `transactionsUnplannedTransferGuard`, `transactionsBulkUpdate`, `amexWeeklyPayoffReimbursable`, `amexCheckingScenario`, `amexSummary`, `budgetPlanBySource`, `budgetPendingOnce`, `spineParity`, `spendingFactsClassifierParity`, `spendingReconcileParity`, `periodBreakdown*`, `moneyPosition`, `moneyContext`, `afford`, `dashboardBudgets`, `settingsPreferencesServerKeys`, `plaidSyncPreservesManualWork`, `plaidPruneOrphanTxns`, `dedupeTransactions`, `categorizationWorkflow`, plus about 45 `web/pages/amex*.test.tsx` and e2e specs `web/e2e/amex-*bucket*`, `amex-reimbursable-*`, `amex-bulk-action-bar-bucket-owedby-reimb.spec.ts`. Fixtures `_fixtures/richHousehold.ts`, `amexCheckingScenario.ts`, `obligationsScenario.ts` seed the tags and hooks.

---

## Things I could not fully determine (unsure, with what I checked)

1. A7 classification: the reimbursable flag is read on the card-charge path but made inert by `reimbursableIsSpend: true`. I traced `spendingRule.ts:587, 763` and `amexAnchor.ts:308`; I did not run it. Classed FEEDS FORECAST because the code path reaches the hook, but its value cannot change the number.
2. Whether any row's `weeklyBucket` can change a money figure other than a sub-bucket split in the Budget allowance card (`budgetAllowance.ts:144-178`): I found none; the hooks and position never read it.
3. `workbookImporter.ts:922` inserts rows with whatever the workbook mapping supplies; I did not open the mapping to confirm it never sets a flag (grep for the tag names in the importer and `routes/import.ts` found none).
4. `everydayPlan` (settings based, `householdMoney.ts:520`): no non-test server caller found by grep; unused code, not a reader.
5. No live-data check: whether any household actually has `everydayHooks.monthly` set, or a weekly override, cannot be seen from code.
6. Legacy `HOOK_OBLIGATIONS=off` path is read but not tested; production's value of that env var is not visible from the repo.
