-- 0278_get_it_back.sql — "Get it back": card fees, credits, rewards and perks.
--
-- Idempotent and additive. Must agree column for column with lib/db/src/schema/watchCardPlan.ts.
--
--   card_plan_accounts  gains the yearly fee (`annual_fee`, posting month and day) and how the card pays back
--                       (`reward_kind` cash | points, `point_value` in dollars per point).
--   card_plan_rules     gains `credit_terms` (words on the money-back row), `needs_enroll`, `how`, `rate` and `count`.
--                       `kind` also allows earn and perk; `period` also allows quarterly, halfyear and once.
--                       Both checks only widen.
--   card_plan_marks     one row per use a member marked by hand. The rows are household data.

ALTER TABLE card_plan_accounts ADD COLUMN IF NOT EXISTS annual_fee numeric(12, 2);
ALTER TABLE card_plan_accounts ADD COLUMN IF NOT EXISTS fee_month integer;
ALTER TABLE card_plan_accounts ADD COLUMN IF NOT EXISTS fee_day integer;
ALTER TABLE card_plan_accounts ADD COLUMN IF NOT EXISTS reward_kind text;
ALTER TABLE card_plan_accounts ADD COLUMN IF NOT EXISTS point_value numeric(8, 4);

ALTER TABLE card_plan_rules ADD COLUMN IF NOT EXISTS credit_terms jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE card_plan_rules ADD COLUMN IF NOT EXISTS needs_enroll boolean NOT NULL DEFAULT false;
ALTER TABLE card_plan_rules ADD COLUMN IF NOT EXISTS how text;
ALTER TABLE card_plan_rules ADD COLUMN IF NOT EXISTS rate numeric(8, 4);
ALTER TABLE card_plan_rules ADD COLUMN IF NOT EXISTS count integer;

ALTER TABLE card_plan_rules DROP CONSTRAINT IF EXISTS card_plan_rules_kind_check;
ALTER TABLE card_plan_rules
  ADD CONSTRAINT card_plan_rules_kind_check
  CHECK (kind in ('merchant_account', 'credit', 'cap', 'plan_recurring', 'expected_posting', 'earn', 'perk'));

ALTER TABLE card_plan_rules DROP CONSTRAINT IF EXISTS card_plan_rules_period_check;
ALTER TABLE card_plan_rules
  ADD CONSTRAINT card_plan_rules_period_check
  CHECK (period is null or period in ('monthly', 'quarterly', 'halfyear', 'yearly', 'once'));

CREATE TABLE IF NOT EXISTS card_plan_marks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  rule_ref text NOT NULL,
  used_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_plan_marks_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS card_plan_marks_household_rule_idx
  ON card_plan_marks (household_id, rule_ref, used_on);
