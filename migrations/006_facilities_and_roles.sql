-- 006_facilities_and_roles.sql
BEGIN;

CREATE TABLE IF NOT EXISTS facilities (
  code VARCHAR(50) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  county VARCHAR(100),
  level INT DEFAULT 4,
  active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Only add the nurses table if it doesn't already exist
CREATE TABLE IF NOT EXISTS nurses (
  id SERIAL PRIMARY KEY,
  name TEXT,
  phone TEXT,
  phone_hash TEXT UNIQUE,
  email TEXT,
  facility_code VARCHAR(50),
  role VARCHAR(50) DEFAULT 'nurse',
  pin_hash TEXT,
  status VARCHAR(20) DEFAULT 'active',
  invitation_token TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Add missing columns to mothers for nurse-assigned metadata
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS facility_code VARCHAR(50);
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS facility_name VARCHAR(255);
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS nurse_name TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS nurse_phone TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS nurse_entered JSONB DEFAULT '{}'::jsonb;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS mother_entered JSONB DEFAULT '{}'::jsonb;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS field_conflicts JSONB DEFAULT '{}'::jsonb;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS conditions JSONB DEFAULT '[]'::jsonb;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS partner_name TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS partner_phone TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS partner_age INT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS id_number TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS county VARCHAR(100);
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS sub_county VARCHAR(100);
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS village VARCHAR(100);
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS weeks_pregnant_at_registration INT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS registration_date DATE;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS pin_hash TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS pin_set BOOLEAN DEFAULT FALSE;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS push_token TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS profile_photo_url TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS photo_data TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS phone_hash TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS name_hash TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS id_number_hash TEXT;
ALTER TABLE mothers ADD COLUMN IF NOT EXISTS registration_codes JSONB;

COMMIT;