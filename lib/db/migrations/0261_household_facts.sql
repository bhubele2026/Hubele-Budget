-- 0261_household_facts.sql — the Brain: what H2 knows about a household (stage W6).
--
-- Idempotent and additive. Must agree column for column with lib/db/src/schema/brain.ts.
--
--   household_facts   one row per fact: learned (nightly, from a page's own function), taught (typed by a member),
--                     decision (a taught fact marked as a decision). A learned fact whose key figure moves 10% or
--                     more is closed (superseded_at) and a new row written, so the change stays on the record.

CREATE TABLE IF NOT EXISTS household_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  origin text NOT NULL,
  topic text NOT NULL,
  fact_key text,
  statement text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  author_user_id text,
  pinned boolean NOT NULL DEFAULT false,
  hidden boolean NOT NULL DEFAULT false,
  first_learned_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,
  CONSTRAINT household_facts_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  CONSTRAINT household_facts_origin_check CHECK (origin in ('learned', 'taught', 'decision')),
  CONSTRAINT household_facts_topic_check CHECK (topic in ('people', 'income', 'bills', 'spending', 'stores', 'habits', 'debts', 'savings', 'goals', 'rules', 'other')),
  CONSTRAINT household_facts_statement_check CHECK (char_length(statement) between 1 and 240)
);

CREATE UNIQUE INDEX IF NOT EXISTS household_facts_current_key_uq
  ON household_facts (household_id, fact_key)
  WHERE superseded_at is null and fact_key is not null;

CREATE INDEX IF NOT EXISTS household_facts_household_idx
  ON household_facts (household_id, superseded_at, topic);
