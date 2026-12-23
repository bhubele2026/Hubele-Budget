-- 0276_debts_pay_first.sql — a debt the payoff plan pays FIRST, whatever its rate (household data, off by default).
ALTER TABLE debts ADD COLUMN IF NOT EXISTS pay_first boolean NOT NULL DEFAULT false;
