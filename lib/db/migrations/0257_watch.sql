-- 0257_watch.sql — the hourly Watch (stage W1).
--
-- Idempotent and additive. Must agree column for column with
-- lib/db/src/schema/watch.ts and lib/db/src/schema/agent.ts.
--
--   watch_runs                one row per look at a household's budget
--   agent_findings.answer     how a person closed a finding: 'expected' or 'dismiss'
--                             (nullable; null = open, or cleared by itself)
--   agent_findings_kind_check widened with the Watch's new kinds

CREATE TABLE IF NOT EXISTS watch_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  ran_at timestamptz NOT NULL DEFAULT now(),
  trigger text NOT NULL,
  bank_data_as_of timestamptz,
  checks_run integer NOT NULL DEFAULT 0,
  findings_open integer NOT NULL DEFAULT 0,
  findings_new integer NOT NULL DEFAULT 0,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  duration_ms integer NOT NULL DEFAULT 0,
  CONSTRAINT watch_runs_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  CONSTRAINT watch_runs_trigger_check CHECK (trigger in ('hourly', 'sync', 'manual'))
);

CREATE INDEX IF NOT EXISTS watch_runs_household_ran_idx
  ON watch_runs (household_id, ran_at DESC);

ALTER TABLE agent_findings ADD COLUMN IF NOT EXISTS answer text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'agent_findings_answer_check' AND conrelid = 'agent_findings'::regclass
  ) THEN
    ALTER TABLE agent_findings
      ADD CONSTRAINT agent_findings_answer_check CHECK (answer IS NULL OR answer in ('expected', 'dismiss'));
  END IF;
END $$;

-- Widen the kind CHECK. Dropping and re-adding one constraint is the only way to
-- widen it; the new list is a strict superset, so no stored row can fail it.
ALTER TABLE agent_findings DROP CONSTRAINT IF EXISTS agent_findings_kind_check;
ALTER TABLE agent_findings
  ADD CONSTRAINT agent_findings_kind_check
  CHECK (kind in (
    'bill_increase', 'category_acceleration', 'shortfall_before_income', 'duplicate_charge',
    'goal_behind', 'limit_near', 'bank_stale',
    'weekly_line', 'weekly_total', 'monthly_line', 'repeat_unplanned', 'new_subscription',
    'big_charge', 'bill_late', 'cash_under_cushion', 'debt_pace', 'card_creep'
  ));
