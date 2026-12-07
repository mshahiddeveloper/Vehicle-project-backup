-- The legacy frontend API may already have created this table outside Prisma.
CREATE TABLE IF NOT EXISTS international_inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  country_name VARCHAR(100) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(150),
  phone VARCHAR(40),
  company VARCHAR(150),
  message TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'NEW',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE international_inquiries
  ADD COLUMN IF NOT EXISTS country_code VARCHAR(10),
  ADD COLUMN IF NOT EXISTS city VARCHAR(100),
  ADD COLUMN IF NOT EXISTS service_type VARCHAR(150),
  ADD COLUMN IF NOT EXISTS fleet_details TEXT;

CREATE INDEX IF NOT EXISTS idx_intl_inquiries_status
  ON international_inquiries(status, created_at DESC);
