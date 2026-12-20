-- 0274_agent_findings_on_its_way.sql — the Watch's "on its way" check.
--
-- Idempotent and additive. agent_findings.kind gains 'on_its_way' (the check only widens; a strict superset of
-- 0272's list). Must agree with lib/db/src/schema/agent.ts.

ALTER TABLE agent_findings DROP CONSTRAINT IF EXISTS agent_findings_kind_check;
ALTER TABLE agent_findings
  ADD CONSTRAINT agent_findings_kind_check
  CHECK (kind in (
    'bill_increase', 'category_acceleration', 'shortfall_before_income', 'duplicate_charge',
    'goal_behind', 'limit_near', 'bank_stale',
    'weekly_line', 'weekly_total', 'monthly_line', 'repeat_unplanned', 'new_subscription',
    'big_charge', 'bill_late', 'cash_under_cushion', 'debt_pace', 'card_creep',
    'pace_ahead', 'price_creep', 'renewal_ahead', 'line_habit', 'category_trend', 'fees_interest',
    'card_plan', 'on_its_way'
  ));
