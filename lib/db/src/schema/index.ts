import {
  pgTable,
  text,
  serial,
  integer,
  numeric,
  boolean,
  date,
  timestamp,
  uuid,
  jsonb,
  uniqueIndex,
  index,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";

export * from "./migrations";
export * from "./categorization";

// (#623) HOUSEHOLD DATA MODEL
//
// A household is the unit of data sharing. The owner (defined by
// OWNER_EMAIL on first sign-in) creates the single household; invited
// family members join it via `householdMembersTable`. Every user-scoped
// table carries a `household_id uuid` FK so reads and writes are scoped
// to the household, not to an individual user. The legacy `user_id`
// column on those tables is preserved as the *actor* (who created the
// row) for audit / display purposes — it is no longer used to filter
// reads.
//
// Resolution at request time happens in `requireAuth`:
//   * `req.actualUserId` — signed-in Clerk user id (the actor).
//   * `req.userId`       — alias of `req.actualUserId` (kept for back-
//                          compat in legacy call sites that record an
//                          actor on insert).
//   * `req.householdId`  — data scope, looked up via
//                          `household_members.user_id = actualUserId`.
//
// Member removal is durable: deleting a `household_members` row +
// revoking pending Clerk invitations is sufficient to permanently
// revoke access; there is no historical-invitation heuristic.

export const householdsTable = pgTable("households", {
  id: uuid("id").primaryKey().defaultRandom(),
  // The Clerk userId of the household owner. Unique because the app
  // is single-household-per-owner (owner_email model). Used by
  // requireAuth to bootstrap the owner's household on first sign-in.
  ownerUserId: text("owner_user_id").notNull().unique(),
  name: text("name"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const householdMembersTable = pgTable(
  "household_members",
  {
    // The signed-in Clerk userId of this member. PK because each user
    // belongs to at most one household.
    userId: text("user_id").primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    // The email used in the original Clerk invitation. Stored so a
    // re-invite/lookup can match historical state without a Clerk
    // round-trip. Null for the owner (self-bootstrap).
    invitedEmail: text("invited_email"),
    // 'owner' or 'member'. Owner is bootstrapped from OWNER_EMAIL;
    // members are inserted on first sign-in after accepting an invite.
    role: text("role").notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdIdx: index("household_members_household_idx").on(t.householdId),
  }),
);

export const profilesTable = pgTable("profiles", {
  id: text("id").primaryKey(),
  email: text("email"),
  displayName: text("display_name"),
  // (#623) Legacy column from the previous middleware-remap approach.
  // Retained nullable so existing data is not lost; not read by the
  // current household-scoped queries (those use `household_members`).
  householdOwnerId: text("household_owner_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const debtsTable = pgTable(
  "debts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Audit / actor: the signed-in user who created the row. Reads
    // are scoped by `household_id`, not this column.
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    name: text("name").notNull(),
    balance: numeric("balance", { precision: 12, scale: 2 }).notNull().default("0"),
    originalBalance: numeric("original_balance", { precision: 12, scale: 2 }),
    apr: numeric("apr", { precision: 6, scale: 4 }).notNull().default("0"),
    minPayment: numeric("min_payment", { precision: 12, scale: 2 }).notNull().default("0"),
    payment: numeric("payment", { precision: 12, scale: 2 }).notNull().default("0"),
    type: text("type"),
    status: text("status").notNull().default("active"),
    sortOrder: integer("sort_order").notNull().default(0),
    // Household data: a debt the plan pays before every other, whatever its rate (see avalanche-core `targetIndex`).
    payFirst: boolean("pay_first").notNull().default(false),
    dueDay: integer("due_day"),
    statementDay: integer("statement_day"),
    notes: text("notes"),
    lastBalanceUpdate: timestamp("last_balance_update", { withTimezone: true }),
    plaidAccountId: uuid("plaid_account_id").references(
      (): AnyPgColumn => plaidAccountsTable.id,
      { onDelete: "set null" },
    ),
    plaidLastSyncedAt: timestamp("plaid_last_synced_at", { withTimezone: true }),
    balanceSource: text("balance_source").notNull().default("manual"),
    aprSource: text("apr_source").notNull().default("manual"),
    minPaymentSource: text("min_payment_source").notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("debts_user_idx").on(t.userId),
    householdIdx: index("debts_household_idx").on(t.householdId),
    plaidAcctIdx: index("debts_plaid_account_idx").on(t.plaidAccountId),
    plaidAcctUnique: uniqueIndex("debts_plaid_account_unique")
      .on(t.plaidAccountId)
      .where(sql`${t.plaidAccountId} IS NOT NULL`),
  }),
);

export const debtBalanceHistoryTable = pgTable(
  "debt_balance_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    debtId: uuid("debt_id")
      .notNull()
      .references(() => debtsTable.id, { onDelete: "cascade" }),
    recordedOn: date("recorded_on").notNull(),
    balance: numeric("balance", { precision: 12, scale: 2 }).notNull().default("0"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    // Original per-user uniqueness preserved (it's a strict-superset
    // of the household uniqueness when one household = one owner).
    userDebtDayUnique: uniqueIndex("debt_balance_history_user_debt_day_uq").on(
      t.userId,
      t.debtId,
      t.recordedOn,
    ),
    userDebtIdx: index("debt_balance_history_user_debt_idx").on(t.userId, t.debtId),
    householdDebtDayUq: uniqueIndex(
      "debt_balance_history_household_debt_day_uq",
    ).on(t.householdId, t.debtId, t.recordedOn),
  }),
);

export const avalancheSettingsTable = pgTable("avalanche_settings", {
  // userId remains PK for backward compatibility with the existing
  // single-row-per-user data; one row per household owner is exactly
  // one row per household.
  userId: text("user_id").primaryKey(),
  householdId: uuid("household_id").references(
    () => householdsTable.id,
    { onDelete: "cascade" },
  ),
  // (Stage 11) Kept in the table, never read and never written: the payoff order is highest interest first, always.
  strategy: text("strategy").notNull().default("avalanche"),
  extraSource: text("extra_source").notNull().default("manual"),
  extraBudgetCategoryId: uuid("extra_budget_category_id"),
  manualExtra: numeric("manual_extra", { precision: 12, scale: 2 }).notNull().default("0"),
  budgetMode: text("budget_mode").notNull().default("budgeted"),
  // (AVAL-W, 0240) How the extra goes out: "monthly" (one month-end payment of
  // `manualExtra`, as before) or "weekly" (one payment on `extraWeekday` each
  // week, the most the forecast says is safe). `manualExtra` stays the MONTHLY
  // figure either way. Weekday: 0 = Sunday … 6 = Saturday (5 = Friday).
  extraCadence: text("extra_cadence").notNull().default("monthly"),
  extraWeekday: integer("extra_weekday").notNull().default(5),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const budgetCategoriesTable = pgTable(
  "budget_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("expense"),
    groupName: text("group_name").notNull().default("Other"),
    sourceKind: text("source_kind").notNull().default("manual"),
    sortOrder: integer("sort_order").notNull().default(0),
    debtId: uuid("debt_id").references(() => debtsTable.id, { onDelete: "cascade" }),
    excludeFromBudget: boolean("exclude_from_budget").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userNameUnique: uniqueIndex("budget_categories_user_name_uq").on(t.userId, t.name),
    userDebtUnique: uniqueIndex("budget_categories_user_debt_uq").on(t.userId, t.debtId),
    householdNameUq: uniqueIndex("budget_categories_household_name_uq").on(
      t.householdId,
      t.name,
    ),
    householdDebtUq: uniqueIndex("budget_categories_household_debt_uq").on(
      t.householdId,
      t.debtId,
    ),
  }),
);

export const budgetMonthsTable = pgTable(
  "budget_months",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    monthStart: date("month_start").notNull(),
    note: text("note"),
    pinned: boolean("pinned").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userMonthUnique: uniqueIndex("budget_months_user_month_uq").on(t.userId, t.monthStart),
    householdMonthUq: uniqueIndex("budget_months_household_month_uq").on(
      t.householdId,
      t.monthStart,
    ),
  }),
);

export const budgetLinesTable = pgTable(
  "budget_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    monthStart: date("month_start").notNull(),
    categoryId: uuid("category_id").notNull(),
    plannedAmount: numeric("planned_amount", { precision: 12, scale: 2 }).notNull().default("0"),
    note: text("note"),
    pinned: boolean("pinned").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("budget_lines_user_idx").on(t.userId, t.monthStart),
    userMonthCatUq: uniqueIndex("budget_lines_user_month_cat_uq").on(
      t.userId,
      t.monthStart,
      t.categoryId,
    ),
    householdIdx: index("budget_lines_household_idx").on(t.householdId, t.monthStart),
    householdMonthCatUq: uniqueIndex("budget_lines_household_month_cat_uq").on(
      t.householdId,
      t.monthStart,
      t.categoryId,
    ),
  }),
);

export const recurringItemsTable = pgTable(
  "recurring_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("bill"),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    frequency: text("frequency").notNull().default("monthly"),
    dayOfMonth: integer("day_of_month"),
    anchorDate: date("anchor_date"),
    active: text("active").notNull().default("true"),
    categoryId: uuid("category_id"),
    debtId: uuid("debt_id").references(() => debtsTable.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // (PR-B1) "fixed" — the amount is what will post; "estimate" — a figure the
    // household expects to vary (a utility, a variable paycheck). The money
    // position reads it to say its answer is estimated and which plans make it
    // so. Migration lib/db/migrations/0041_recurring_amount_kind.sql.
    amountKind: text("amount_kind").notNull().default("fixed"),
  },
  (t) => ({
    userIdx: index("recurring_items_user_idx").on(t.userId),
    householdIdx: index("recurring_items_household_idx").on(t.householdId),
    amountKindCheck: check(
      "recurring_items_amount_kind_check",
      sql`${t.amountKind} in ('fixed', 'estimate')`,
    ),
  }),
);

export const transactionsTable = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    occurredOn: date("occurred_on").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "string" }),
    description: text("description").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    account: text("account"),
    categoryId: uuid("category_id"),
    forecastFlag: boolean("forecast_flag").notNull().default(false),
    weeklyAllowance: boolean("weekly_allowance").notNull().default(false),
    weeklyBucket: text("weekly_bucket"),
    monthlyAllowance: boolean("monthly_allowance").notNull().default(false),
    unplannedAllowance: boolean("unplanned_allowance").notNull().default(false),
    reimbursable: boolean("reimbursable").notNull().default(false),
    reimbursed: boolean("reimbursed").notNull().default(false),
    reviewed: boolean("reviewed").notNull().default(false),
    // (Stage 9) A person has worked this row: it was reviewed, or it carried a
    // legacy tag (backfilled by lib/db/migrations/0254_transactions_worked.sql —
    // keep them equal). Bank sync's "never delete worked work" guard reads
    // `reviewed OR worked`, never a tag. Set with `reviewed = true`; never cleared.
    worked: boolean("worked").notNull().default(false),
    isTransfer: boolean("is_transfer").notNull().default(false),
    isTransferUserOverridden: boolean("is_transfer_user_overridden")
      .notNull()
      .default(false),
    // Set true when the user manually edits `occurredOn` (e.g. pulling a
    // "paid Saturday, posted Sunday" charge back into the correct Sun→Sat
    // allowance week). Guards the Plaid sync upsert so a later `modified`
    // row doesn't restamp the date back to Plaid's value — mirrors the
    // `isTransferUserOverridden` preservation pattern.
    occurredOnUserOverridden: boolean("occurred_on_user_overridden")
      .notNull()
      .default(false),
    // (PR-0) True when a person chose this row's category by hand: PATCH
    // with a categoryId, bulk-update, recategorize-by-pattern, or a create
    // whose body named the category (never a rule's auto-fill). Cleared when
    // a person clears the category. The categorizer never moves a locked row;
    // Plaid sync never writes this column. Added by
    // lib/db/migrations/0002_category_locked_by_user.sql (keep them equal).
    categoryLockedByUser: boolean("category_locked_by_user")
      .notNull()
      .default(false),
    // (PR-A) Categorization engine v2 — added by
    // lib/db/migrations/0020_categorization_v2.sql (keep them equal).
    // True while the row's category was written by the engine in the
    // provisional band (0.6–0.9) and nobody has confirmed it yet.
    categoryProvisional: boolean("category_provisional").notNull().default(false),
    // The earlier purchase this inflow refunds (engine's refund heuristic).
    refundOfTxnId: uuid("refund_of_txn_id"),
    // Plaid sent this row in `removed`, but a person had worked it, so it was
    // kept and queued instead of deleted.
    plaidRemovedAt: timestamp("plaid_removed_at", { withTimezone: true }),
    // A Plaid upsert moved the amount of a split parent by $1 or more: its
    // splits no longer add up and the parent counts whole until rebalanced.
    splitsInvalid: boolean("splits_invalid").notNull().default(false),
    isExternalCardPayment: boolean("is_external_card_payment")
      .notNull()
      .default(false),
    // The row on the household's OTHER bank account this row pairs with as an
    // own-account transfer (same amount, opposite sign, within 3 days). Set by
    // `lib/ownTransfers.ts` together with `is_transfer`; null on every other
    // row. Added by lib/db/migrations/0264_own_account_transfers.sql (keep them equal).
    ownTransferPairId: uuid("own_transfer_pair_id"),
    // A card payment row the owner marked as paid from somewhere other than the main checking account: it is never
    // held as "on its way" (lib/onItsWay.ts). Set and unset by hand only. Added by
    // lib/db/migrations/0273_transactions_not_from_checking.sql (keep them equal).
    notFromChecking: boolean("not_from_checking").notNull().default(false),
    // (FIN-2) A row the household typed in that a Plaid sync merge adopted
    // (it took the Plaid transaction id). The pending-payment rule still reads
    // it as the household's own row. Set only by the two merges; added by
    // lib/db/migrations/0180_transactions_adopted_from_household.sql.
    adoptedFromHousehold: boolean("adopted_from_household").notNull().default(false),
    importBatchId: uuid("import_batch_id"),
    notes: text("notes"),
    source: text("source").notNull().default("manual"),
    member: text("member"),
    owedBy: text("owed_by"),
    plaidTransactionId: text("plaid_transaction_id"),
    plaidAccountId: text("plaid_account_id"),
    // (#636) Plaid `personal_finance_category.primary` / `.detailed`
    // persisted on every insert/refresh from Plaid sync so the startup
    // card-payment sweep (and any future audits) can catch rows whose
    // description is too bland to match the heuristic patterns (e.g.
    // "ACH WEB PAYMENT 12345") but whose PFC clearly identifies them
    // as a card payment / transfer (LOAN_PAYMENTS, TRANSFER_IN/OUT).
    // Nullable: rows that did not originate from Plaid (manual / xlsx)
    // and rows pre-dating this column carry NULL until the live
    // classifier next refreshes them.
    pfcPrimary: text("pfc_primary"),
    pfcDetailed: text("pfc_detailed"),
    // (#728) First-class boolean for Plaid pending/posted state. Replaces
    // the legacy `notes='[pending]'` string marker the Plaid sync used to
    // write — that marker collided with user-typed notes and forced the
    // UI to do string sniffing to surface a Pending section. The column
    // is backfilled from the old marker by
    // `scripts/backfill_transactions_pending.sql` and the marker stripped
    // from notes in the same pass. Plaid sync now writes the boolean and
    // flips it back to false on the pending→posted modified path.
    pending: boolean("pending").notNull().default(false),
    // (#762 — Phase B) ⚠️ VESTIGIAL. NOT LOAD-BEARING. DO NOT BUILD ON IT.
    //
    // This was a manual Send-to-Review gate: NULL meant "not promoted into
    // Review yet", a timestamp meant the user had clicked "Send to Review".
    // **The gate was REMOVED on 2026-06-18 (b09c46b)** — `/forecast` no longer
    // filters on it, and the per-row/bulk buttons and "Not in review" badge are
    // gone. Forecast and Review are ONE flow again: a forecast-flagged checking
    // transaction IS in Review and IS on the curve. That is the owner's
    // standing call, after the second gate silently hid rows and got patched
    // around repeatedly (#812). **Never reintroduce a gate between "Send to
    // Forecast" and appearing in Review.**
    //
    // ⚠️ AND THE GRANDFATHER BACKFILL THIS COMMENT USED TO PROMISE IS CANCELLED,
    // not pending. It said backfilling historical rows was "intentionally
    // deferred… so the gate can be exercised in production in isolation first".
    // The gate it was going to grandfather no longer exists. Measured in
    // production 2026-08-25: 897 rows NULL, **0 stamped** — nothing has ever
    // been written here, because nothing writes here any more. Running a
    // backfill now would stamp 897 historical rows for a pipeline that does not
    // read the column. The endpoints in routes/transactions.ts survive and are
    // still tested, so the column stays; it just decides nothing.
    sentToReviewAt: timestamp("sent_to_review_at", {
      withTimezone: true,
      mode: "string",
    }),
    debtId: uuid("debt_id").references((): AnyPgColumn => debtsTable.id, {
      onDelete: "set null",
    }),
    // (PR-D) A payment logged in the app (`POST /debts/:id/payments`) is a
    // CLAIM: 'claimed' when written, 'confirmed' once a bank row pairs with it
    // (`lib/debtPaymentConfirm.ts`), which `confirmed_by_txn_id` names. NULL on
    // every other row, and on payments logged before PR-D. A confirmed claim
    // adds 0 to cash (`classifyCashRows` reason `claim_confirmed`): the bank
    // row is the payment. Added by lib/db/migrations/0060_debt_plan.sql.
    paymentState: text("payment_state"),
    confirmedByTxnId: uuid("confirmed_by_txn_id").references(
      (): AnyPgColumn => transactionsTable.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    paymentStateCheck: check(
      "transactions_payment_state_check",
      sql`${t.paymentState} IS NULL OR ${t.paymentState} IN ('claimed', 'confirmed')`,
    ),
    // One bank row confirms at most one claim.
    confirmedByTxnUq: uniqueIndex("transactions_confirmed_by_txn_uq")
      .on(t.confirmedByTxnId)
      .where(sql`${t.confirmedByTxnId} IS NOT NULL`),
    userIdx: index("transactions_user_idx").on(t.userId, t.occurredOn),
    sourceIdx: index("transactions_user_source_idx").on(t.userId, t.source),
    plaidTxnUq: uniqueIndex("transactions_plaid_txn_uq").on(t.plaidTransactionId),
    debtIdx: index("transactions_debt_idx").on(t.userId, t.debtId),
    householdIdx: index("transactions_household_idx").on(t.householdId, t.occurredOn),
    householdSourceIdx: index("transactions_household_source_idx").on(
      t.householdId,
      t.source,
    ),
    householdDebtIdx: index("transactions_household_debt_idx").on(t.householdId, t.debtId),
    // (#728) Covers the "Pending" register query — list every pending
    // row for an account, newest first — without touching the main
    // table. Composite (plaid_account_id, pending) lets the planner
    // narrow to a single account before applying the boolean filter.
    pendingIdx: index("transactions_pending_idx").on(t.plaidAccountId, t.pending),
    // (PERF-3) lib/db/migrations/0200_transactions_read_indexes.sql builds
    // these three (keep them equal): the pending pairing's pending side, a
    // card's or account's day window, and card discovery's DISTINCT read.
    householdAccountPendingIdx: index("transactions_household_account_pending_idx")
      .on(t.householdId, t.plaidAccountId, t.occurredOn)
      .where(sql`${t.pending}`),
    accountOccurredIdx: index("transactions_account_occurred_idx").on(t.plaidAccountId, t.occurredOn),
    householdSourceAccountIdx: index("transactions_household_source_account_idx").on(
      t.householdId,
      t.source,
      t.plaidAccountId,
    ),
  }),
);

export const plaidItemsTable = pgTable(
  "plaid_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    itemId: text("item_id").notNull(),
    accessToken: text("access_token").notNull(),
    institutionId: text("institution_id"),
    institutionName: text("institution_name"),
    institutionSlug: text("institution_slug").notNull().default("bank"),
    cursor: text("cursor"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastSyncError: text("last_sync_error"),
    lastSyncErrorCode: text("last_sync_error_code"),
    stillPreparingSince: timestamp("still_preparing_since", { withTimezone: true }),
    // (#720) Stamped when /transactions/refresh returns INVALID_PRODUCT
    // (Plaid Dashboard doesn't have the transactions_refresh add-on
    // enabled for this item's institution). When set <7 days ago we
    // skip the refresh call entirely on subsequent syncs to stop the
    // log spam and shave 100–300ms off each user-triggered sync click.
    // Re-attempted once weekly in case the user later enables the add-
    // on on the Plaid Dashboard.
    refreshProductDisabledAt: timestamp("refresh_product_disabled_at", {
      withTimezone: true,
    }),
    // (#728) Circuit-breaker stamp for Plaid's TRANSACTIONS_LIMIT
    // (HTTP 429) on /transactions/refresh. When set in the future,
    // the sync hot path short-circuits the refresh call entirely so
    // we don't burn the per-item quota on a doomed retry. Stamped
    // `now() + 1h` on each TRANSACTIONS_LIMIT response and cleared
    // on the next successful refresh (self-heal).
    refreshRateLimitedUntil: timestamp("refresh_rate_limited_until", {
      withTimezone: true,
    }),
    consentExpirationAt: timestamp("consent_expiration_at", { withTimezone: true }),
    consentExpirationLastRefreshedAt: timestamp(
      "consent_expiration_last_refreshed_at",
      { withTimezone: true },
    ),
    consentExpirationLastRefreshError: text(
      "consent_expiration_last_refresh_error",
    ),
    consentExpirationLastRefreshErrorCode: text(
      "consent_expiration_last_refresh_error_code",
    ),
    consentWarningDismissedForCutoff: timestamp(
      "consent_warning_dismissed_for_cutoff",
      { withTimezone: true },
    ),
    // (V3) The webhook address Plaid was last told to call for this item
    // (`/item/webhook/update`, free), when we last checked, and the bank's
    // refusal if there was one. Banks linked before PLAID_WEBHOOK_URL was set
    // never notify H2 until this is registered.
    webhookUrl: text("webhook_url"),
    webhookCheckedAt: timestamp("webhook_checked_at", { withTimezone: true }),
    webhookError: text("webhook_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    itemUq: uniqueIndex("plaid_items_item_uq").on(t.itemId),
    userIdx: index("plaid_items_user_idx").on(t.userId),
    householdIdx: index("plaid_items_household_idx").on(t.householdId),
  }),
);

export const plaidConsentRemindersSentTable = pgTable(
  "plaid_consent_reminders_sent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    plaidItemId: uuid("plaid_item_id")
      .notNull()
      .references((): AnyPgColumn => plaidItemsTable.id, {
        onDelete: "cascade",
      }),
    cutoffSentFor: timestamp("cutoff_sent_for", {
      withTimezone: true,
    }).notNull(),
    channel: text("channel").notNull(),
    recipient: text("recipient"),
    sentAt: timestamp("sent_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    itemCutoffUq: uniqueIndex(
      "plaid_consent_reminders_sent_item_cutoff_uq",
    ).on(t.plaidItemId, t.cutoffSentFor),
    userIdx: index("plaid_consent_reminders_sent_user_idx").on(t.userId),
  }),
);

export const plaidMalformedTokenAlertsSentTable = pgTable(
  "plaid_malformed_token_alerts_sent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sentAt: timestamp("sent_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    flagged: integer("flagged").notNull(),
    scanned: integer("scanned").notNull(),
    threshold: integer("threshold").notNull(),
    digest: text("digest").notNull(),
    flaggedItemRowIds: jsonb("flagged_item_row_ids").notNull(),
    channel: text("channel").notNull(),
    recipient: text("recipient"),
  },
  (t) => ({
    sentAtIdx: index("plaid_malformed_token_alerts_sent_sent_at_idx").on(
      t.sentAt,
    ),
  }),
);

export const plaidSyncAttemptsTable = pgTable(
  "plaid_sync_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    plaidItemId: uuid("plaid_item_id")
      .notNull()
      .references((): AnyPgColumn => plaidItemsTable.id, {
        onDelete: "cascade",
      }),
    attemptedAt: timestamp("attempted_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    kind: text("kind").notNull(),
    success: boolean("success").notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    plaidDisplayMessage: text("plaid_display_message"),
    requestId: text("request_id"),
    httpStatus: integer("http_status"),
    errorKind: text("error_kind"),
    // (#733) For kind="pending_cleanup" rows written by the vanished-
    // pending sweep (#732): a JSONB blob describing what got swept.
    // Shape:
    //   {
    //     accountName: string | null,
    //     plaidAccountId: string,
    //     count: number,
    //     totalAmount: string,          // numeric serialized as text
    //     minOccurredOn: string,        // YYYY-MM-DD
    //     maxOccurredOn: string,        // YYYY-MM-DD
    //     items: Array<{
    //       description: string | null,
    //       amount: string,
    //       occurredOn: string,
    //       plaidTransactionId: string,
    //     }>
    //   }
    // Null for every other kind. Surfaced verbatim through the
    // Settings → Recent activity expander so power users can audit
    // exactly which pre-auths Plaid dropped this sync.
    cleanupDetails: jsonb("cleanup_details"),
  },
  (t) => ({
    itemTimeIdx: index("plaid_sync_attempts_item_time_idx").on(
      t.plaidItemId,
      t.attemptedAt,
    ),
    userIdx: index("plaid_sync_attempts_user_idx").on(t.userId),
    householdIdx: index("plaid_sync_attempts_household_idx").on(t.householdId),
  }),
);

export const plaidAccountsTable = pgTable(
  "plaid_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    itemId: uuid("item_id").notNull(),
    accountId: text("account_id").notNull(),
    name: text("name"),
    officialName: text("official_name"),
    mask: text("mask"),
    type: text("type"),
    subtype: text("subtype"),
    liabilityKind: text("liability_kind"),
    liabilityBalance: numeric("liability_balance", { precision: 12, scale: 2 }),
    liabilityApr: numeric("liability_apr", { precision: 6, scale: 4 }),
    liabilityMinPayment: numeric("liability_min_payment", { precision: 12, scale: 2 }),
    liabilityDueDay: integer("liability_due_day"),
    liabilityStatementDay: integer("liability_statement_day"),
    liabilityLastFetchedAt: timestamp("liability_last_fetched_at", { withTimezone: true }),
    // The last time Plaid's own account list for the item NAMED this account
    // (`upsertPlaidAccountsFromApi`). Two rows of one item that were both named
    // in the item's latest list are two accounts, however alike; the dedupe
    // never merges them. Null on a row never listed since this column was added.
    // Added by lib/db/migrations/0265_plaid_accounts_listed_at.sql (keep them equal).
    listedAt: timestamp("listed_at", { withTimezone: true }),
    // true unless the OWNER linked this account (a new bank through Link, or "add another account
    // from this bank"): every account that existed at migration 0266, and every account a
    // background path adds, is true. Own-account pairing switches on only for a false one.
    beforeOwnTransfers: boolean("before_own_transfers").notNull().default(true),
    // (F5 round 3) The ids of this account's rows that were PENDING when
    // `liability_balance` was read (written with it, by the same liability
    // fetch). Plaid's current balance holds posted rows only, and Plaid's
    // pending→posted re-key keeps H2's row (same id, `pending` flipped, dated the
    // posting day), so without this a purchase pending at a morning read that
    // posted later that day read as already in the balance. Read by the card
    // balance cap (core `outsideCardBalanceRead`). (Round 4) Kept only by a
    // fetch right after a transactions sync of the same item (POST /plaid/sync);
    // null: any other read, or one before 0210 — the cap reads by the day.
    // Added by lib/db/migrations/0210_liability_pending_txn_ids.sql.
    // (Round 6) Every fetch keeps the list now; see `liabilityPendingAfterSync`.
    liabilityPendingTxnIds: jsonb("liability_pending_txn_ids").$type<string[]>(),
    // (F5 round 6) Whether the read that kept `liabilityPendingTxnIds` came right
    // after a transactions sync of the same item (POST /plaid/sync). True: the cap
    // reads every row by the instant. False / null: any other read — its list is
    // read for payment credits and refunds only (a pending one is outside the
    // balance, even after it posts in place). Same migration (0210).
    liabilityPendingAfterSync: boolean("liability_pending_after_sync"),
    importCutoffDate: date("import_cutoff_date"),
    // Added by lib/db/migrations/0271_plaid_accounts_import_floor.sql (keep them equal).
    importFloorDate: date("import_floor_date"),
    // true only for a card the owner added with "Add another account": its billing cadence reads monthly until the owner sets
    // one. Every other card (and every card that existed before) keeps its brand default. Migration 0271.
    monthlyByDefault: boolean("monthly_by_default").notNull().default(false),
    firstSyncCompletedAt: timestamp("first_sync_completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    accountUq: uniqueIndex("plaid_accounts_account_uq").on(t.accountId),
    userIdx: index("plaid_accounts_user_idx").on(t.userId),
    householdIdx: index("plaid_accounts_household_idx").on(t.householdId),
  }),
);

export const mappingRulesTable = pgTable(
  "mapping_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    pattern: text("pattern").notNull(),
    matchType: text("match_type").notNull().default("contains"),
    categoryId: uuid("category_id"),
    priority: integer("priority").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // (WP5b, lib/db/migrations/0170_mapping_rule_history.sql) The last DIRECT
    // edit of the rule — its pattern, match type, category or priority. NULL =
    // not edited since rule history began. A reorder is recorded in
    // `mapping_rule_history` but is not an edit. Every change, including a
    // reorder or a delete, is in `mappingRuleHistoryTable`.
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => ({
    userIdx: index("mapping_rules_user_idx").on(t.userId),
    householdIdx: index("mapping_rules_household_idx").on(t.householdId),
  }),
);

export const monthlySnapshotsTable = pgTable(
  "monthly_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    monthStart: date("month_start").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userMonthUq: uniqueIndex("monthly_snapshots_user_month_uq").on(t.userId, t.monthStart),
    householdMonthUq: uniqueIndex("monthly_snapshots_household_month_uq").on(
      t.householdId,
      t.monthStart,
    ),
  }),
);

export const settingsTable = pgTable("settings", {
  userId: text("user_id").primaryKey(),
  householdId: uuid("household_id").references(
    () => householdsTable.id,
    { onDelete: "cascade" },
  ),
  weeklyAllowanceAmount: numeric("weekly_allowance_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  monthlyAllowanceAmount: numeric("monthly_allowance_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  unplannedAllowanceAmount: numeric("unplanned_allowance_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  primaryAccount: text("primary_account"),
  preferences: jsonb("preferences"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ⭐ (PR-B1) ALLOWANCE PLANS — the everyday spending caps, one row per period.
//
// `member_user_id` null is the household's shared pool; a member's id is that
// member's own allowance (none are written yet). A row is in effect from
// `effective_from`; the newest row that has started by the end of a week governs
// that week (`everydayPlanFromRows`, avalanche-core). Backfilled from
// `settings.weekly_allowance_amount` / `monthly_allowance_amount` by
// lib/db/migrations/0040_allowance_plans.sql, which this definition mirrors so
// `drizzle-kit push` (dev, tests) and the SQL file (production) build the same
// table.
//
// ⚠️ OWNER-WRITTEN ONLY. `created_by_kind` is pinned to 'user' by a CHECK: no
// job or agent may write a plan, and `allowancePlanWriter.ts` is the one module
// that writes this table (a test asserts nothing under src/jobs or src/ai
// imports it). `source` says whether the owner typed the amount ('owner') or
// accepted the suggested figure ('derived', with its `derivation`).
export const allowancePlansTable = pgTable(
  "allowance_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    memberUserId: text("member_user_id"),
    period: text("period").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    effectiveFrom: date("effective_from").notNull(),
    source: text("source").notNull(),
    derivation: jsonb("derivation"),
    createdByKind: text("created_by_kind").notNull().default("user"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdIdx: index("allowance_plans_household_idx").on(t.householdId),
    householdMemberPeriodFromUq: uniqueIndex("allowance_plans_household_member_period_from_uq").on(
      t.householdId,
      sql`coalesce("member_user_id", '')`,
      t.period,
      t.effectiveFrom,
    ),
    periodCheck: check("allowance_plans_period_check", sql`${t.period} in ('weekly', 'monthly')`),
    sourceCheck: check("allowance_plans_source_check", sql`${t.source} in ('owner', 'derived')`),
    createdByKindCheck: check("allowance_plans_created_by_kind_check", sql`${t.createdByKind} = 'user'`),
  }),
);
export type AllowancePlan = typeof allowancePlansTable.$inferSelect;

// (#860) Per-USER UI preferences — distinct from the household-scoped
// `settings.preferences` JSONB. Keyed by the signed-in Clerk userId
// (req.actualUserId), NOT the household owner, so two members of the
// same household keep independent UI state (e.g. sidebar collapsed).
export const userUiPreferencesTable = pgTable("user_ui_preferences", {
  userId: text("user_id").primaryKey(),
  preferences: jsonb("preferences"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const importBatchesTable = pgTable("import_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull(),
  householdId: uuid("household_id").references(
    () => householdsTable.id,
    { onDelete: "cascade" },
  ),
  filename: text("filename"),
  summary: jsonb("summary"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const forecastResolutionsTable = pgTable(
  "forecast_resolutions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    recurringItemId: text("recurring_item_id"),
    occurrenceDate: date("occurrence_date"),
    status: text("status").notNull(),
    matchedTxnId: uuid("matched_txn_id"),
    rescheduledTo: date("rescheduled_to"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /**
     * ⭐ (BANK-AUTO) Who gave the answer: 'user' (a person, or a proposed fix
     * they applied) or 'auto' (the bank auto-sort matched a row the forecast
     * ledger paired unambiguously, or the one obvious candidate — never a
     * partial, an ignore or an ambiguous row). Undo is the same as for a hand
     * answer. From lib/db/migrations/0250_bank_auto_sort.sql.
     */
    source: text("source").notNull().default("user"),
  },
  (t) => ({
    userIdx: index("forecast_resolutions_user_idx").on(t.userId),
    householdIdx: index("forecast_resolutions_household_idx").on(t.householdId),
  }),
);

export const forecastClosedMonthsTable = pgTable(
  "forecast_closed_months",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    monthKey: text("month_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userMonthUq: uniqueIndex("forecast_closed_months_uq").on(t.userId, t.monthKey),
    householdMonthUq: uniqueIndex("forecast_closed_months_household_uq").on(
      t.householdId,
      t.monthKey,
    ),
  }),
);

/** (F3) A Plaid balance field: `available` (what the bank presents; holds pending charges, not pending deposits) or `current` (posted only). */
export type BankBalanceFieldName = "available" | "current";

/** (F3) Row ids a check recorded, with their signed sum (two decimals). */
export type BankCheckIdList = { ids: string[]; amount: string };

/**
 * (F3) `forecast_settings.last_bank_reconciliation` — the last bank balance
 * check a manual Sync made (`lib/bankBalanceCheck.ts`). Money is a two-decimal
 * string. Fields after `status` are F3's (absent on older records).
 */
export type BankBalanceCheckRecord = {
  checkedAt: string;
  /** The Plaid account id (`plaid_accounts.account_id`) that was checked. */
  accountId: string;
  /** bank − H2 (the previous anchor rolled forward), two decimals; null when not checked. */
  unexplained: string | null;
  status: "ties" | "drift" | "not_checked";
  /** Why no comparison was made: the anchor was older than 45 days, or Plaid returned no balance. */
  reason?: "anchor_too_old" | "balance_unavailable" | null;
  /** The anchor the check rolled forward, its field when known, and the deposits pending when it was read. */
  prevAnchor?: {
    balance: string;
    at: string;
    field: BankBalanceFieldName | null;
    pendingDepositIds: string[] | null;
  } | null;
  /** The bank's figure compared: like with like, in the previous anchor's field when Plaid gave it. */
  bank?: { balance: string; at: string; field: BankBalanceFieldName } | null;
  /** The anchor in effect after this Sync: the one it wrote, or (no balance read) the one it kept. */
  anchor?: { balance: string; at: string; field: BankBalanceFieldName } | null;
  /** H2's figure: the previous anchor plus what the ledger adds through the check's day. */
  predicted?: string | null;
  /** Unpaired pending deposits at this read (an `available` balance does not hold them); null when too many to list. */
  pendingDeposits?: BankCheckIdList | null;
  /** Rows left out of the prediction as deposits the bank figure did not hold. */
  excluded?: BankCheckIdList | null;
  /** Deposits pending at the previous anchor's read that had posted by this check. */
  added?: BankCheckIdList | null;
  /** The anchor's field differs from the previous anchor's (the bank stopped or started giving `available`). */
  fieldChanged?: boolean;
  /** The last earlier check that was off: a Sync re-anchors, so it would otherwise be lost. */
  lastDrift?: {
    checkedAt: string;
    accountId: string;
    unexplained: string | null;
    bank: { balance: string; at: string; field: BankBalanceFieldName } | null;
    predicted: string | null;
  } | null;
};

export const forecastSettingsTable = pgTable("forecast_settings", {
  userId: text("user_id").primaryKey(),
  householdId: uuid("household_id").references(
    () => householdsTable.id,
    { onDelete: "cascade" },
  ),
  daysAhead: integer("days_ahead").notNull().default(90),
  startingBalance: numeric("starting_balance", { precision: 12, scale: 2 }).notNull().default("0"),
  cashBuffer: numeric("cash_buffer", { precision: 12, scale: 2 }).notNull().default("500"),
  bankSnapshotBalance: numeric("bank_snapshot_balance", { precision: 12, scale: 2 }),
  bankSnapshotAt: timestamp("bank_snapshot_at", { withTimezone: true }),
  bankSnapshotSource: text("bank_snapshot_source"),
  bankSnapshotAccountId: uuid("bank_snapshot_account_id"),
  bankSnapshotName: text("bank_snapshot_name"),
  bankSnapshotMask: text("bank_snapshot_mask"),
  monthSnapshots: jsonb("month_snapshots").$type<
    Record<
      string,
      {
        balance: string;
        at: string;
        gap?: string;
        forecastEnd?: string;
        bankEnd?: string;
        pending?: number;
        reconciled?: boolean;
        closedAt?: string;
      }
    >
  >(),
  accountSnapshots: jsonb("account_snapshots").$type<
    Record<
      string,
      {
        balance: string;
        at: string;
        source: "manual" | "plaid";
        name: string | null;
        mask: string | null;
      }
    >
  >(),
  // (0277) Plaid account ids of unlinked checking accounts: payment evidence only, never cash (lib/bankSet.ts).
  retiredCheckingIds: jsonb("retired_checking_ids").$type<string[]>(),
  autoDedupeRanAt: timestamp("auto_dedupe_ran_at", { withTimezone: true }),
  /**
   * (S4, 0190) The last bank-balance tie a manual Sync checked: written by
   * `plaidSync` where it reconciles the bank's balance with the ledger; read by
   * the banking review. Null until a manual Sync checks it.
   * (F3) Also what the check compared and why one was not made; see
   * `BankBalanceCheckRecord`. Records written before F3 carry only the first
   * four fields.
   */
  lastBankReconciliation: jsonb("last_bank_reconciliation").$type<BankBalanceCheckRecord>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const dashboardBudgetsTable = pgTable(
  "dashboard_budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(
      () => householdsTable.id,
      { onDelete: "cascade" },
    ),
    bucket: text("bucket").notNull(),
    periodKey: text("period_key").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uq: uniqueIndex("dashboard_budgets_uq").on(t.userId, t.bucket, t.periodKey),
    householdUq: uniqueIndex("dashboard_budgets_household_uq").on(
      t.householdId,
      t.bucket,
      t.periodKey,
    ),
  }),
);

export const insertDebtSchema = createInsertSchema(debtsTable).omit({
  id: true, userId: true, householdId: true, createdAt: true, updatedAt: true,
});
export const insertCategorySchema = createInsertSchema(budgetCategoriesTable).omit({
  id: true, userId: true, householdId: true, createdAt: true,
});
export const insertBudgetMonthSchema = createInsertSchema(budgetMonthsTable).omit({
  id: true, userId: true, householdId: true, createdAt: true,
});
export const insertBudgetLineSchema = createInsertSchema(budgetLinesTable).omit({
  id: true, userId: true, householdId: true, createdAt: true,
});
export const insertRecurringSchema = createInsertSchema(recurringItemsTable).omit({
  id: true, userId: true, householdId: true, createdAt: true,
});
export const insertTransactionSchema = createInsertSchema(transactionsTable).omit({
  id: true, userId: true, householdId: true, createdAt: true,
});
export const insertMappingRuleSchema = createInsertSchema(mappingRulesTable).omit({
  id: true, userId: true, householdId: true, createdAt: true,
});

export type Household = typeof householdsTable.$inferSelect;
export type HouseholdMember = typeof householdMembersTable.$inferSelect;
export type Debt = typeof debtsTable.$inferSelect;
export type Category = typeof budgetCategoriesTable.$inferSelect;
export type BudgetMonth = typeof budgetMonthsTable.$inferSelect;
export type BudgetLine = typeof budgetLinesTable.$inferSelect;
export type RecurringItem = typeof recurringItemsTable.$inferSelect;
export type Transaction = typeof transactionsTable.$inferSelect;
export type MappingRule = typeof mappingRulesTable.$inferSelect;
export type Settings = typeof settingsTable.$inferSelect;
export type ImportBatch = typeof importBatchesTable.$inferSelect;
export type ForecastResolution = typeof forecastResolutionsTable.$inferSelect;
export type ForecastClosedMonth = typeof forecastClosedMonthsTable.$inferSelect;
export type ForecastSettings = typeof forecastSettingsTable.$inferSelect;
export type DashboardBudget = typeof dashboardBudgetsTable.$inferSelect;

// (#629) "Close Out Week" — one row per (household, weekStart) marking the
// Sun–Sat week as paid off. Existence of a row means closed; we keep it as
// a row (rather than a boolean column) so we can audit closedAt/closedBy
// without growing the dashboard_budgets table.
export const weeklySettlementsTable = pgTable(
  "weekly_settlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    householdId: uuid("household_id")
      .references(() => householdsTable.id, { onDelete: "cascade" })
      .notNull(),
    weekStart: text("week_start").notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }).defaultNow().notNull(),
    closedBy: text("closed_by").notNull(),
  },
  (t) => ({
    householdWeekUq: uniqueIndex("weekly_settlements_household_week_uq").on(
      t.householdId,
      t.weekStart,
    ),
  }),
);
export type WeeklySettlement = typeof weeklySettlementsTable.$inferSelect;

// (#888 — Merchant rename & learn, Phase 1) Household-scoped, signature-keyed
// merchant aliases. When a user renames the messy bank name on a transaction,
// we store the friendly name against the transaction's stable
// `merchantSignature()` so EVERY current and future row with the same
// signature resolves to that name on read (displayName precedence:
// aliasBySignature ?? cleanMerchant). One alias per (household, signature).
export const merchantAliasesTable = pgTable(
  "merchant_aliases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => householdsTable.id, { onDelete: "cascade" }),
    // Actor who set/last-updated the alias (audit/display only).
    userId: text("user_id").notNull(),
    signature: text("signature").notNull(),
    alias: text("alias").notNull(),
    // 'user' for a manual rename, 'claude' if ever auto-applied from a
    // suggestion (suggestions never auto-write today, but the column lets
    // us distinguish provenance later).
    source: text("source").notNull().default("user"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    householdSignatureUq: uniqueIndex("merchant_aliases_household_signature_uq").on(
      t.householdId,
      t.signature,
    ),
  }),
);
export type MerchantAlias = typeof merchantAliasesTable.$inferSelect;

// Pre-import safety net. POST /api/import/workbook is per-user DESTRUCTIVE:
// it wipes the user's transactions, budget lines/months, recurring items,
// mapping rules, monthly snapshots, debts, and categories inside a single
// transaction before re-seeding from the workbook. An accidental import (wrong
// file, partial workbook) is therefore unrecoverable from the app alone.
//
// To make it recoverable, the import route snapshots ALL of the soon-to-be-
// wiped rows into `payload` BEFORE the wipe, and a one-click restore endpoint
// replays them. `payload` is the raw `$inferSelect` rows keyed by table name;
// amounts stay strings exactly as stored, so a restore is byte-for-byte.
export const importSnapshotsTable = pgTable(
  "import_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // The actor (req.userId) whose per-user data was snapshotted. The wipe and
    // restore are both scoped by this user_id, matching the importer.
    userId: text("user_id").notNull(),
    householdId: uuid("household_id").references(() => householdsTable.id, {
      onDelete: "cascade",
    }),
    // The import batch this snapshot was taken for (the import that wiped the
    // data). Lets the UI tie "Restore" to a specific import.
    importBatchId: uuid("import_batch_id"),
    filename: text("filename"),
    // Per-table arrays of the pre-import rows, e.g.
    // { transactions: [...], budgetLines: [...], ... }. Stored verbatim.
    payload: jsonb("payload").notNull(),
    // Lifecycle: 'available' (can be restored), 'restored' (already replayed).
    status: text("status").notNull().default("available"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
  },
  (t) => ({
    userIdx: index("import_snapshots_user_idx").on(t.userId, t.createdAt),
  }),
);
export type ImportSnapshot = typeof importSnapshotsTable.$inferSelect;
export * from "./ai";
export * from "./agent";
export * from "./recap";
export * from "./debt";
export * from "./metrics";
export * from "./goals";
export * from "./goalMoves";
export * from "./weeklySplitLines";
export * from "./whatsNew";
export * from "./avalancheWeekPayments";
export * from "./bankAutoSort";
export * from "./householdDataRevisions";
export * from "./money";
export * from "./watch";
export * from "./watchLearn";
export * from "./brain";
export * from "./watchReview";
export * from "./watchCardPlan";
