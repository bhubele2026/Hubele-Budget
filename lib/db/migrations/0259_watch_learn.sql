-- 0259_watch_learn.sql — what the Watch learns (stage W3).
--
-- Idempotent and additive. Must agree column for column with lib/db/src/schema/watchLearn.ts.
--
--   watch_baselines           what is normal for a household, recomputed nightly (stats are plain numbers)
--   watch_expected            "this is expected" answers kept as rules; removed_at = forgotten
--   agent_findings_kind_check widened with the W3 kinds (a strict superset of 0257's list)
--
-- NOTE for the merge: if another stage also widens agent_findings_kind_check (0258 or later), take the UNION of the
-- kind lists; this file only adds pace_ahead, price_creep, renewal_ahead, line_habit, category_trend, fees_interest.

CREATE TABLE IF NOT EXISTS watch_baselines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  kind text NOT NULL,
  key text NOT NULL,
  stats jsonb NOT NULL DEFAULT '{}'::jsonb,
  sample_n integer NOT NULL DEFAULT 0,
  window_from date NOT NULL,
  window_to date NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT watch_baselines_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_baselines_household_kind_key_uq
  ON watch_baselines (household_id, kind, key);

CREATE TABLE IF NOT EXISTS watch_expected (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  kind text NOT NULL,
  key text NOT NULL,
  amount_cents integer,
  tolerance numeric(5, 4) NOT NULL DEFAULT 0.1000,
  created_from_finding_id uuid,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  label text NOT NULL DEFAULT '',
  CONSTRAINT watch_expected_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  CONSTRAINT watch_expected_created_from_finding_id_agent_findings_id_fk
    FOREIGN KEY (created_from_finding_id) REFERENCES agent_findings(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS watch_expected_household_idx
  ON watch_expected (household_id, kind, key);

ALTER TABLE agent_findings DROP CONSTRAINT IF EXISTS agent_findings_kind_check;
ALTER TABLE agent_findings
  ADD CONSTRAINT agent_findings_kind_check
  CHECK (kind in (
    'bill_increase', 'category_acceleration', 'shortfall_before_income', 'duplicate_charge',
    'goal_behind', 'limit_near', 'bank_stale',
    'weekly_line', 'weekly_total', 'monthly_line', 'repeat_unplanned', 'new_subscription',
    'big_charge', 'bill_late', 'cash_under_cushion', 'debt_pace', 'card_creep',
    'pace_ahead', 'price_creep', 'renewal_ahead', 'line_habit', 'category_trend', 'fees_interest'
  ));
