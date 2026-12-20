-- 0275_watch_record_last_look.sql — the Watch Record: a past day holds that day's LAST look, not the morning's first.
--
-- Until 2026-12-20 a day's household_metrics_daily row kept the first reading written that day; since then every look
-- rewrites today's row, so a day ends holding its last look. Every look also stored its own reading in watch_runs.detail
-- (detail.week = lines; detail.bank = balance, avalancheMtd). For EVERY day before 2026-12-20 that has a row with a Watch
-- part and still has stored looks, this puts that day's LAST look (the latest one, in the household's own America/Chicago
-- day, that stored a week part) back into the row: the bank balance, the week's lines with their spent and cap totals
-- (derived as watchDayRecord does: sums of whole cents, two decimals), and the avalanche figure (avalancheMtd).
--
-- NOT put back: the debt total (totalDebtEffective). It stays with the morning's debt lists (debtSet, debtIds, debtOwing,
-- debtPaidOff), which are not stored per look; the Record and the week review use those lists to tell whether two days'
-- totals sum the same debts, so a late total must never sit beside a morning list. Also left as the morning reading:
-- needsYou, debtFreeMonth, avalanchePlanMonthly and every non-Watch metric. A piece a look did not store (missing or null,
-- or lines where one lacks a numeric spent and amount) keeps the row's stored value. computed_at and version are unchanged.
--
-- Idempotent: the update only runs where the rebuilt metrics differ from the stored ones, so a second run changes nothing.
-- A no-op where no look is left (looks are pruned after 90 days) and for any day on or after 2026-12-20.
-- The look's day is the household's: ran_at's America/Chicago date (householdTodayISO), written as a range on ran_at.

WITH pick AS (
  SELECT DISTINCT ON (m.id) m.id, m.metrics, r.detail
  FROM household_metrics_daily m
  JOIN watch_runs r
    ON r.household_id = m.household_id
   AND r.ran_at >= (m.as_of::timestamp AT TIME ZONE 'America/Chicago')
   AND r.ran_at <  ((m.as_of + 1)::timestamp AT TIME ZONE 'America/Chicago')
  WHERE m.as_of < DATE '2026-12-20'
    AND jsonb_typeof(m.metrics -> 'watch') = 'object'
    AND jsonb_typeof(r.detail -> 'week') = 'object'
  ORDER BY m.id, r.ran_at DESC, r.id DESC
),
wk AS (
  SELECT p.id, p.metrics, p.detail,
    CASE
      WHEN jsonb_typeof(p.detail #> '{week,lines}') = 'array'
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(p.detail #> '{week,lines}') e
         WHERE COALESCE(jsonb_typeof(e -> 'spent'), '') <> 'number' OR COALESCE(jsonb_typeof(e -> 'amount'), '') <> 'number'
       )
      THEN (
        SELECT jsonb_build_object(
          'lines', COALESCE(jsonb_agg(jsonb_build_object('categoryId', l.v -> 'categoryId', 'name', l.v -> 'name', 'spent', l.v -> 'spent', 'amount', l.v -> 'amount') ORDER BY l.n), '[]'::jsonb),
          'spent', round(COALESCE(sum(floor((l.v ->> 'spent')::numeric * 100 + 0.5)), 0) / 100, 2)::float8,
          'cap', round(COALESCE(sum(floor((l.v ->> 'amount')::numeric * 100 + 0.5)), 0) / 100, 2)::float8
        )
        FROM jsonb_array_elements(p.detail #> '{week,lines}') WITH ORDINALITY AS l(v, n)
      )
    END AS week
  FROM pick p
),
rebuilt AS (
  SELECT w.id, w.metrics AS old_metrics,
    (w.metrics
      || jsonb_build_object(
           'watch',
           (w.metrics -> 'watch')
             || CASE WHEN jsonb_typeof(w.detail #> '{bank,balance}') = 'number' THEN jsonb_build_object('bankBalance', w.detail #> '{bank,balance}') ELSE '{}'::jsonb END
             || CASE WHEN w.week IS NOT NULL THEN jsonb_build_object('weeklyLines', w.week -> 'lines', 'weeklySpent', w.week -> 'spent', 'weeklyCap', w.week -> 'cap') ELSE '{}'::jsonb END
             || CASE WHEN jsonb_typeof(w.detail #> '{bank,avalancheMtd}') = 'number' THEN jsonb_build_object('avalancheMtd', w.detail #> '{bank,avalancheMtd}') ELSE '{}'::jsonb END
         )
    ) AS new_metrics
  FROM wk w
)
UPDATE household_metrics_daily m
SET metrics = b.new_metrics
FROM rebuilt b
WHERE m.id = b.id
  AND b.new_metrics IS DISTINCT FROM b.old_metrics;
