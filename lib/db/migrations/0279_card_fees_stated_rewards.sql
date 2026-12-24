-- 0279_card_fees_stated_rewards.sql — "Get it back": fees as charged, and the issuer's own rewards figure.
--
-- Idempotent and additive. Must agree column for column with lib/db/src/schema/watchCardPlan.ts.
--
--   card_plan_accounts  gains `fee_from` (no fee date before it is charged) and `fee_terms` (words on the card's own
--                       fee charge rows).
--   card_plan_rules     `kind` also allows stated_reward. The check only widens.

ALTER TABLE card_plan_accounts ADD COLUMN IF NOT EXISTS fee_from date;
ALTER TABLE card_plan_accounts ADD COLUMN IF NOT EXISTS fee_terms jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE card_plan_rules DROP CONSTRAINT IF EXISTS card_plan_rules_kind_check;
ALTER TABLE card_plan_rules
  ADD CONSTRAINT card_plan_rules_kind_check
  CHECK (kind in ('merchant_account', 'credit', 'cap', 'plan_recurring', 'expected_posting', 'earn', 'perk', 'stated_reward'));
