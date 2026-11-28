-- 002_alerts_and_chat_logs.sql
BEGIN;

ALTER TABLE alerts ADD COLUMN IF NOT EXISTS outcome VARCHAR;

CREATE TABLE IF NOT EXISTS chat_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mother_phone TEXT,
  user_message TEXT,
  ai_reply TEXT,
  safety_flagged BOOLEAN DEFAULT FALSE,
  urgency TEXT,
  flags TEXT[],
  source TEXT,
  created_at timestamptz DEFAULT now()
);

COMMIT;