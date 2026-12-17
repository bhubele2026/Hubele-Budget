# Rebuild, Stage 0: read and report

2026-12-17. No code changed. Read at `f224918`. Amounts and names are left out of this file on purpose: the repository is public. The owner has the same report with the live figures.

Companion notes:

- `2026-12-17-rebuild-stage0-figures.md`: each pair of figures that disagreed on screen, where each comes from, and why.
- `2026-12-17-rebuild-stage0-readers.md`: every reader and writer of the tags, the weekly plan, the monthly allowance, the everyday hooks, the payoff order and personal allowances, and what each feeds.

## 1. Paths

Every file and folder the rebuild prompt names exists on `main`. Two notes:

- `verify-theme.mts` is at `scripts/verify-theme.mts`.
- There is no `/debt` route today (`/debts` and `/avalanche` exist). Stage 1 adds it.
- `design/redesign/` (mockups, built screenshots) is not in git and stays out: the pictures carry live balances.

## 2. Figures that disagreed

None is a wrong calculation. Detail in the figures note.

| Item | Verdict |
|---|---|
| Next Friday payment, two values | A screen held an older copy for up to five minutes after income was added from another session. Read fresh, the payoff plan and the forecast agree. |
| Debt-free date, four readings | Four definitions on one page (browser simulation, server weekly plan, server range, server order comparison). The order comparison leaves out a debt whose minimum is zero; one card has that. |
| Debt paid, two percentages | Two baselines: larger of original balance and owed now, versus the earliest balance snapshot. |
| Interest left, two values | Same cause as the debt-free date. |
| Money in and out, two pairs | One account's register with transfers, versus all accounts without transfers (cut at 500 rows). |
| Spent against plan, two pairs | Bills plus debts only, versus every non-income envelope. They differ by the envelopes with no bill behind them. |
| One lender's payments in another loan's envelope | A real flaw. Rows are filed by merchant text with loan numbers stripped, so every loan from one lender collapses to one learned category. Needs a look at the rows before any fix. |
| Card "last synced" long ago, minimum zero | The minimum is still marked as the bank's value, the balance is hand-entered, and nothing refreshes either on its own. |
| Settings messages | Placeholder members come from the sign-in provider's user list; the sign-in check date only moves on a manual refresh; the duplicate count ignores the description; "counted twice" is a name match between a bill and a debt. |

## 3. What reads the tags, the plans and the order

122 readers and writers, in the readers note. What matters for the stages:

- **The Friday payment is priced on the forecast curve** (`avalancheWeeklyPlan.ts:114`). Anything that moves the curve moves the payment.
- **The Monthly tag feeds the curve.** With a monthly hook and a monthly plan, the open month's reserve is the plan less the spending tagged Monthly (`lib/avalanche-core/src/everydayHooks.ts:626-633`, `api/lib/everydayHooks.ts:424-454`). This household has both.
- **The Weekly tag feeds the curve only in a week that has a cap** (a weekly plan or a weekly override). No weekly plan is set; one override is stored.
- **Only a person sets a tag.** No rule or categorizer sets one; a posted row inherits its pending row's.
- Unplanned, Reimbursable, the weekly bucket, who-owes-it and personal allowances reach neither the curve nor the payment.
- The payoff order picks which debt is paid and the dates, never the Friday amount. One forecast path ignores the setting and assumes highest interest already.
- **Bank sync uses the tags as a "this row was worked" guard** before it removes a row (`plaidSync.ts:546, 2115, 3068`). Stage 9 must move that guard to the reviewed flag first.
- The API spec marks the tag fields as required on a transaction. Stage 9 keeps returning them, read-only, until Stage 12.

## 4. Real use, last 90 days

| Sunset line | Use |
|---|---|
| Ask, Memory, Wish list, Morning text | None, ever. |
| Suggestions | None open; a few applied earlier. |
| AI cost | Caps set, no calls this month. Auto-categorize does not call the model. |
| Smallest-balance order | Not chosen. Stored order is highest interest. |
| Tags | **In use**: about three in ten rows tagged Weekly, fewer Monthly, a handful Unplanned, none Reimbursable. |
| Monthly allowance | **In use**: one household plan. |
| Weekly plan, unplanned cap, personal allowances | Not set. |
| Reports, Habits, Can we afford it | Read-only; views are not logged, so use cannot be counted. |

## 5. Weekly spending lines

One: the weekly everyday item. The two paychecks are every two weeks and are income.

## 6. Is the stage order safe?

**Not as written.** Stages 3 to 5 take the tag off the screens while Stage 9 is where the logic stops reading it. In between, no new charge can be tagged Monthly, so the forecast keeps the whole monthly reserve all month and the Friday payment comes out lower than today, in stages that promise no money change.

Proposed order: **0, 1, 9, 10, 11, then 2 to 8, 12, 13.** The three money stages go first, each with its before/after table, and every screen is then built once on final figures.

Stage 9 needs one decision before it starts, because the prompt says the forecast must not move and today it reads the Monthly tag: what the monthly reserve is worth without tags. Choices:

1. Plan less the month's spending in the envelope the monthly item is filed under (category in place of tag).
2. The plan, flat, all month.
3. No reserve; the card charges already on the curve stand for it.

Each gives a different Friday payment. Stage 9 shows all three against today's before one is picked.

## 7. Questions for the owner

1. Approve the new stage order?
2. Which monthly-reserve rule for Stage 9?
3. The monthly item is filed under a buffer envelope at an older amount than the plan in effect, so the subscriptions envelope shows almost no plan. Point it at subscriptions at the plan amount? It moves the month's plan total by the difference and nothing on the forecast.
4. Reports and "Can we afford it" have no use count. Retire them in Stage 12 anyway?
5. The lender-envelope flaw: fix inside the rebuild (Stage 3 touches that inbox) or leave?
