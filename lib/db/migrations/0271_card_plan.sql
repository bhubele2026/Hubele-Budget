-- 0271_card_plan.sql — the Watch's card-plan stage.
--
-- Idempotent and additive. Must agree column for column with lib/db/src/schema/watchCardPlan.ts.
--
--   card_plan_accounts  the accounts a household's plan talks about: a short household-chosen `key`, a label, how to find
--                       the linked account (its last digits, and optionally part of its name), and an optional
--                       "retiring" date (nothing new should hit the account after it).
--   card_plan_rules     one row per rule. `kind` is merchant_account | credit | cap | plan_recurring | expected_posting.
--                       The rows are household data: the code holds no merchant, card or figure.
--
--   agent_findings.kind gains 'card_plan' (the check only widens; a strict superset of 0259's list).

CREATE TABLE IF NOT EXISTS card_plan_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  key text NOT NULL,
  label text NOT NULL,
  mask text,
  name_contains text,
  retiring_after date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_plan_accounts_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS card_plan_accounts_household_key_uq
  ON card_plan_accounts (household_id, key);

CREATE TABLE IF NOT EXISTS card_plan_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  ref text NOT NULL,
  kind text NOT NULL,
  label text NOT NULL,
  account_key text,
  terms jsonb NOT NULL DEFAULT '[]'::jsonb,
  category_name text,
  amount numeric(12, 2),
  period text,
  due_date date,
  from_date date,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_plan_rules_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  CONSTRAINT card_plan_rules_kind_check
    CHECK (kind in ('merchant_account', 'credit', 'cap', 'plan_recurring', 'expected_posting')),
  CONSTRAINT card_plan_rules_period_check
    CHECK (period is null or period in ('monthly', 'yearly'))
);

CREATE UNIQUE INDEX IF NOT EXISTS card_plan_rules_household_ref_uq
  ON card_plan_rules (household_id, ref);

ALTER TABLE agent_findings DROP CONSTRAINT IF EXISTS agent_findings_kind_check;
ALTER TABLE agent_findings
  ADD CONSTRAINT agent_findings_kind_check
  CHECK (kind in (
    'bill_increase', 'category_acceleration', 'shortfall_before_income', 'duplicate_charge',
    'goal_behind', 'limit_near', 'bank_stale',
    'weekly_line', 'weekly_total', 'monthly_line', 'repeat_unplanned', 'new_subscription',
    'big_charge', 'bill_late', 'cash_under_cushion', 'debt_pace', 'card_creep',
    'pace_ahead', 'price_creep', 'renewal_ahead', 'line_habit', 'category_trend', 'fees_interest',
    'card_plan'
  ));
