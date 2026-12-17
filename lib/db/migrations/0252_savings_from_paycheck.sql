-- 0252_savings_from_paycheck.sql — package SAVINGS (a raise held out of spendable cash).
--
-- A goal held in checking can be fed from a paycheck: when the household's
-- paycheck lands, `per_paycheck_amount` moves into the goal's held balance
-- (`manual_current_amount`), out of spendable cash, the forecast's lows and the
-- weekly avalanche payment. Every change to the held balance is one row in
-- `goal_moves`, written in the same transaction as the balance.
--
--   goals.paycheck_item_id     the recurring paycheck the credit follows (SET NULL if the item goes)
--   goals.per_paycheck_amount  what each paycheck adds (0 = nothing)
--   goals.per_paycheck_from    the first paycheck occurrence date that counts
--   goal_moves                 the ledger of the held balance (kind 'paycheck' | 'spent' | 'adjust'),
--                              signed amount; an undo stamps undone_at, the row stays.
--     one 'paycheck' credit per (goal, occurrence) — undone ones included, so an undone credit is never re-credited
--     one live 'spent' per (goal, transaction)
--
-- Additive and idempotent. The revision trigger on goal_moves is added at the
-- end exactly as 0251 does for its tables. Must agree with
-- lib/db/src/schema/goals.ts and goalMoves.ts.
ALTER TABLE goals ADD COLUMN IF NOT EXISTS paycheck_item_id uuid;
ALTER TABLE goals ADD COLUMN IF NOT EXISTS per_paycheck_amount numeric(12, 2) NOT NULL DEFAULT '0';
ALTER TABLE goals ADD COLUMN IF NOT EXISTS per_paycheck_from date;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'goals_paycheck_item_id_recurring_items_id_fk' AND conrelid = 'goals'::regclass) THEN
    ALTER TABLE goals ADD CONSTRAINT goals_paycheck_item_id_recurring_items_id_fk
      FOREIGN KEY (paycheck_item_id) REFERENCES recurring_items(id) ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS goal_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  goal_id uuid NOT NULL,
  kind text NOT NULL,
  amount numeric(12, 2) NOT NULL,
  moved_on date NOT NULL,
  occurrence_date date,
  txn_id uuid,
  reason text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  undone_by text,
  CONSTRAINT goal_moves_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  CONSTRAINT goal_moves_goal_id_goals_id_fk
    FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE CASCADE,
  CONSTRAINT goal_moves_txn_id_transactions_id_fk
    FOREIGN KEY (txn_id) REFERENCES transactions(id) ON DELETE SET NULL,
  CONSTRAINT goal_moves_kind_check CHECK (kind in ('paycheck', 'spent', 'adjust'))
);

CREATE INDEX IF NOT EXISTS goal_moves_goal_idx ON goal_moves (goal_id, created_at);
-- One paycheck credit per goal and occurrence, undone ones included.
CREATE UNIQUE INDEX IF NOT EXISTS goal_moves_paycheck_uq
  ON goal_moves (goal_id, occurrence_date) WHERE kind = 'paycheck';
-- One live spend per goal and transaction.
CREATE UNIQUE INDEX IF NOT EXISTS goal_moves_spent_uq
  ON goal_moves (goal_id, txn_id) WHERE kind = 'spent' AND undone_at IS NULL;

-- The household data-revision trigger (0251's, for the new table).
DO $$
BEGIN
  IF to_regclass('goal_moves') IS NOT NULL AND to_regproc('h2_data_rev_bump()') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS h2_data_rev_row ON goal_moves';
    EXECUTE 'CREATE CONSTRAINT TRIGGER h2_data_rev_row AFTER INSERT OR UPDATE OR DELETE ON goal_moves DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION h2_data_rev_bump(''hh'')';
    EXECUTE 'DROP TRIGGER IF EXISTS h2_data_rev_trunc ON goal_moves';
    EXECUTE 'CREATE TRIGGER h2_data_rev_trunc AFTER TRUNCATE ON goal_moves FOR EACH STATEMENT EXECUTE FUNCTION h2_data_rev_truncate()';
  END IF;
END;
$$;
