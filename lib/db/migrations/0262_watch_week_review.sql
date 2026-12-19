-- 0262_watch_week_review.sql — the Sunday week review (Watch stage W7).
--
-- Idempotent and additive. Must agree column for column with lib/db/src/schema/watchReview.ts.
--
--   watch_week_reviews   one row per household per week (the Sunday the week starts): the review's figures as code
--                        computed them on Sunday evening (the lines, the week total, the debt change, the wins, the
--                        plan line). The page reads this row; the text is composed from it. One row per household
--                        per week is a database fact (the unique index), so a retried job writes nothing twice.
--
--   recap_deliveries.kind gains 'review': the review text is its own kind of text. The check only widens.

CREATE TABLE IF NOT EXISTS watch_week_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  week_start date NOT NULL,
  week_end date NOT NULL,
  facts jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT watch_week_reviews_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_week_reviews_household_week_uq
  ON watch_week_reviews (household_id, week_start);

DO $$
BEGIN
  IF to_regclass('recap_deliveries') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'recap_deliveries_kind_check'
       AND conrelid = to_regclass('recap_deliveries')
       AND pg_get_constraintdef(oid) LIKE '%review%'
  ) THEN
    ALTER TABLE recap_deliveries DROP CONSTRAINT IF EXISTS recap_deliveries_kind_check;
    ALTER TABLE recap_deliveries
      ADD CONSTRAINT recap_deliveries_kind_check
      CHECK (kind in ('scheduled', 'test', 'verification', 'alert', 'reply', 'review'));
  END IF;
END
$$;
