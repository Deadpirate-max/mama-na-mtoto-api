-- 004_mothers_terms_consent.sql
BEGIN;

ALTER TABLE mothers ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;

COMMIT;