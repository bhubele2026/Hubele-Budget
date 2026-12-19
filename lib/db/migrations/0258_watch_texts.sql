-- 0258_watch_texts.sql — the Watch's texts (stage W2).
--
-- Idempotent and additive. Must agree column for column with
-- lib/db/src/schema/recap.ts and lib/db/src/schema/agent.ts.
--
--   recap_settings.*            per-member Watch text settings (alerts, morning text, quiet hours, greeting)
--   recap_deliveries.body       the words of each text (not kept for a verification text: its body is the code)
--   watch_text_queue            which finding was texted / held / folded for which member
--   agent_findings.answer       how a person closed a finding ('expected' or 'dismiss'). The Watch's
--                               own migration (0257) adds the same column; both are IF NOT EXISTS, so
--                               either order, or both, is safe.

ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS alerts_on boolean NOT NULL DEFAULT true;
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS morning_on boolean NOT NULL DEFAULT true;
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS quiet_start text NOT NULL DEFAULT '22:00';
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS quiet_end text NOT NULL DEFAULT '07:00';
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS morning_at text NOT NULL DEFAULT '07:00';
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS greeting text;
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS sender_name text;
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS tone text NOT NULL DEFAULT 'blunt';
ALTER TABLE recap_settings ADD COLUMN IF NOT EXISTS volume text NOT NULL DEFAULT 'all';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'recap_settings_greeting_len_check' AND conrelid = 'recap_settings'::regclass
  ) THEN
    ALTER TABLE recap_settings
      ADD CONSTRAINT recap_settings_greeting_len_check CHECK (greeting is null or char_length(greeting) <= 80);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'recap_settings_tone_check' AND conrelid = 'recap_settings'::regclass
  ) THEN
    ALTER TABLE recap_settings
      ADD CONSTRAINT recap_settings_tone_check CHECK (tone in ('blunt', 'snarky', 'plain'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'recap_settings_volume_check' AND conrelid = 'recap_settings'::regclass
  ) THEN
    ALTER TABLE recap_settings
      ADD CONSTRAINT recap_settings_volume_check CHECK (volume in ('all', 'morning'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'recap_settings_sender_len_check' AND conrelid = 'recap_settings'::regclass
  ) THEN
    ALTER TABLE recap_settings
      ADD CONSTRAINT recap_settings_sender_len_check CHECK (sender_name is null or char_length(sender_name) <= 40);
  END IF;
END $$;

ALTER TABLE recap_deliveries ADD COLUMN IF NOT EXISTS body text;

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

CREATE TABLE IF NOT EXISTS watch_text_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  finding_id uuid NOT NULL,
  user_id text NOT NULL,
  step integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'held',
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_delivery_id uuid,
  CONSTRAINT watch_text_queue_household_id_households_id_fk
    FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  CONSTRAINT watch_text_queue_finding_id_agent_findings_id_fk
    FOREIGN KEY (finding_id) REFERENCES agent_findings(id) ON DELETE CASCADE,
  CONSTRAINT watch_text_queue_status_check CHECK (status in ('held', 'sent', 'folded', 'skipped'))
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_text_queue_finding_user_uq
  ON watch_text_queue (finding_id, user_id, step);
CREATE INDEX IF NOT EXISTS watch_text_queue_user_status_idx
  ON watch_text_queue (user_id, status);

-- Consent: a number confirmed under an older consent text is not texted until it is confirmed again, and its
-- switches start off. Idempotent: once a row carries the current version it no longer matches.
UPDATE recap_settings
   SET alerts_on = false, morning_on = false
 WHERE (phone_e164 IS NOT NULL OR verified_at IS NOT NULL)
   AND consent_text_version IS DISTINCT FROM '2026-12-v1'
   AND (alerts_on OR morning_on);
