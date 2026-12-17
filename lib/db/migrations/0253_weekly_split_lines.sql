-- 0253_weekly_split_lines.sql — package WSPLIT (the weekly everyday amount, split across categories).
--
-- One recurring item (the weekly everyday hook) carries the household's whole
-- weekly spending amount under ONE budget category. A household may store how
-- that weekly amount divides across several expense categories; the budget
-- month then gives each weekly occurrence to those categories instead of all
-- of it to the item's own. The recurring item, the forecast and the cash
-- signal never read this table.
--
--   weekly_split_lines   one row per (household, category): the share of one
--                        weekly occurrence, in dollars and cents. The rows
--                        form a split only when they sum exactly to the
--                        weekly item's amount; the API enforces that on write
--                        and the budget month ignores a split that no longer does.
--   effective_from       the first day the split plans from (one value for the whole
--                        split); earlier weeks are never re-planned.
--
-- Additive and idempotent. The revision trigger is added at the end exactly as
-- 0251 does for its tables. Must agree with lib/db/src/schema/weeklySplitLines.ts.
CREATE TABLE IF NOT EXISTS weekly_split_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  category_id uuid NOT NULL,
  amount numeric(12, 2) NOT NULL,
  effective_from date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_split_lines_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  CONSTRAINT weekly_split_lines_category_id_budget_categories_id_fk
    FOREIGN KEY (category_id) REFERENCES budget_categories(id) ON DELETE CASCADE,
  CONSTRAINT weekly_split_lines_amount_positive CHECK (amount > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS weekly_split_lines_household_category_uq
  ON weekly_split_lines (household_id, category_id);

-- The household data-revision trigger (0251's, for the new table).
DO $$
BEGIN
  IF to_regclass('weekly_split_lines') IS NOT NULL AND to_regproc('h2_data_rev_bump') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS h2_data_rev_row ON weekly_split_lines';
    EXECUTE 'CREATE CONSTRAINT TRIGGER h2_data_rev_row AFTER INSERT OR UPDATE OR DELETE ON weekly_split_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION h2_data_rev_bump(''hh'')';
    EXECUTE 'DROP TRIGGER IF EXISTS h2_data_rev_trunc ON weekly_split_lines';
    EXECUTE 'CREATE TRIGGER h2_data_rev_trunc AFTER TRUNCATE ON weekly_split_lines FOR EACH STATEMENT EXECUTE FUNCTION h2_data_rev_truncate()';
  END IF;
END;
$$;
