-- 007_medications_and_visits.sql
BEGIN;

-- Add ANC visit columns used by the dashboard
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS visit_number INT;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS bp_systolic INT;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS bp_diastolic INT;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS weight NUMERIC(5,1);
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS fundal_height NUMERIC(5,1);
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS urine_protein TEXT;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS urine_glucose TEXT;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS next_appointment DATE;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS medications JSONB DEFAULT '[]'::jsonb;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS recorded_by TEXT;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ;
ALTER TABLE anc_visits ADD COLUMN IF NOT EXISTS attended BOOLEAN DEFAULT TRUE;

-- Add registration_codes table
CREATE TABLE IF NOT EXISTS registration_codes (
  id SERIAL PRIMARY KEY,
  code VARCHAR(10) UNIQUE NOT NULL,
  mother_phone TEXT,
  mother_name TEXT,
  weeks_pregnant INT,
  nurse_id INT,
  facility_name VARCHAR(255),
  facility_code VARCHAR(50),
  expires_at TIMESTAMPTZ,
  used BOOLEAN DEFAULT FALSE,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

COMMIT;