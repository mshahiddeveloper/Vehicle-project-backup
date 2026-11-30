import { neon } from '@neondatabase/serverless';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

function loadEnvFallback() {
  if (process.env.DATABASE_URL) return;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../.env'),
    path.resolve(__dirname, '../../.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
    if (process.env.DATABASE_URL) break;
  }
}

loadEnvFallback();

async function deploySchema() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('DATABASE_URL is not defined in environment');
  }

  const sql = neon(dbUrl);

  console.log('Connecting to Neon PostgreSQL 16...');

  // 1. Extensions
  console.log('Enabling extensions (uuid-ossp, pgcrypto, citext)...');
  await sql`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`;
  await sql`CREATE EXTENSION IF NOT EXISTS "pgcrypto";`;
  await sql`CREATE EXTENSION IF NOT EXISTS "citext";`;

  // 2. Enums
  console.log('Creating Enums...');
  await sql`
    DO $$ BEGIN
      CREATE TYPE user_role_enum AS ENUM ('CUSTOMER', 'LISTER', 'DRIVER', 'PROVIDER', 'AGENT', 'SUPER_ADMIN');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `;

  await sql`
    DO $$ BEGIN
      CREATE TYPE provider_subtype_enum AS ENUM ('PICK_AND_DROP', 'COMMERCIAL_CARGO', 'CITY_TO_CITY');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `;

  await sql`
    DO $$ BEGIN
      CREATE TYPE kyc_status_enum AS ENUM ('UNVERIFIED', 'PENDING_APPROVAL', 'VERIFIED', 'REJECTED');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `;

  await sql`
    DO $$ BEGIN
      CREATE TYPE booking_status_enum AS ENUM ('PENDING', 'CONFIRMED', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'DISPUTED');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `;
  await sql`ALTER TYPE booking_status_enum ADD VALUE IF NOT EXISTS 'DECLINED';`;

  await sql`
    DO $$ BEGIN
      CREATE TYPE subscription_status_enum AS ENUM ('UNSUBSCRIBED', 'PENDING_APPROVAL', 'ACTIVE', 'PAUSED', 'EXPIRED', 'REJECTED');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `;

  // Drop legacy FKs to users(id) that block platform_staff (SUPER_ADMIN / AGENT) actors
  console.log('Reconciling platform_staff-compatible foreign keys...');
  await sql`ALTER TABLE IF EXISTS audit_logs DROP CONSTRAINT IF EXISTS audit_logs_actor_id_fkey;`;
  await sql`ALTER TABLE IF EXISTS user_subscriptions DROP CONSTRAINT IF EXISTS user_subscriptions_approved_by_fkey;`;
  await sql`ALTER TABLE IF EXISTS user_documents DROP CONSTRAINT IF EXISTS user_documents_verified_by_fkey;`;
  await sql`ALTER TABLE IF EXISTS document_verification_rules DROP CONSTRAINT IF EXISTS document_verification_rules_updated_by_fkey;`;

  // 3. Core Tables
  console.log('Creating Table: users...');
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      phone VARCHAR(20) NOT NULL UNIQUE,
      phone_verified BOOLEAN DEFAULT FALSE,
      phone_locked BOOLEAN DEFAULT FALSE,
      email CITEXT UNIQUE,
      email_verified BOOLEAN DEFAULT FALSE,
      password_hash VARCHAR(255) NOT NULL,
      full_name VARCHAR(100) NOT NULL,
      business_name VARCHAR(150),
      role user_role_enum NOT NULL DEFAULT 'CUSTOMER',
      provider_subtype provider_subtype_enum,
      city VARCHAR(50) NOT NULL DEFAULT 'Lahore',
      country_code VARCHAR(5) NOT NULL DEFAULT 'PK',
      kyc_status kyc_status_enum NOT NULL DEFAULT 'UNVERIFIED',
      is_blocked BOOLEAN DEFAULT FALSE,
      encrypted_cnic BYTEA,
      encrypted_license BYTEA,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_users_role_city ON users(role, city);`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS showroom_address TEXT;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS gps_location TEXT;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS currency VARCHAR(10) NOT NULL DEFAULT 'PKR';`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS language VARCHAR(20) NOT NULL DEFAULT 'English';`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS assigned_agent_id UUID;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS assigned_agent_name VARCHAR(100);`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_deactivated BOOLEAN NOT NULL DEFAULT FALSE;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_services TEXT[] DEFAULT ARRAY[]::TEXT[];`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS role_preferences JSONB NOT NULL DEFAULT '{}'::jsonb;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS cnic_number VARCHAR(30);`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS cnic_issue_date DATE;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS cnic_expiry_date DATE;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS cnic_locked BOOLEAN NOT NULL DEFAULT FALSE;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS license_number VARCHAR(50);`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS license_category VARCHAR(20);`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS license_issue_date DATE;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS license_expiry_date DATE;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS license_locked BOOLEAN NOT NULL DEFAULT FALSE;`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS ntn_number VARCHAR(50);`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`;
  await sql`CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email::text));`;

  console.log('Creating Table: document_verification_rules...');
  await sql`
    CREATE TABLE IF NOT EXISTS document_verification_rules (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      role user_role_enum NOT NULL,
      provider_subtype provider_subtype_enum,
      document_type VARCHAR(50) NOT NULL,
      is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
      is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
      updated_by UUID,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_role_doc_type UNIQUE (role, provider_subtype, document_type)
    );
  `;
  await sql`ALTER TABLE document_verification_rules ADD COLUMN IF NOT EXISTS country_code VARCHAR(5) NOT NULL DEFAULT 'PK';`;

  console.log('Creating Table: user_documents...');
  await sql`
    CREATE TABLE IF NOT EXISTS user_documents (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      document_type VARCHAR(50) NOT NULL,
      document_file_url TEXT NOT NULL,
      document_number VARCHAR(100),
      extracted_metadata JSONB,
      verification_status kyc_status_enum NOT NULL DEFAULT 'PENDING_APPROVAL',
      verified_by UUID,
      verified_at TIMESTAMPTZ,
      rejection_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_user_docs_lookup ON user_documents(user_id, document_type);`;
  await sql`ALTER TABLE user_documents ADD COLUMN IF NOT EXISTS issue_date DATE;`;
  await sql`ALTER TABLE user_documents ADD COLUMN IF NOT EXISTS expiry_date DATE;`;
  await sql`ALTER TABLE user_documents ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE;`;
  await sql`ALTER TABLE user_documents ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();`;

  console.log('Creating Table: subscription_plans...');
  await sql`
    CREATE TABLE IF NOT EXISTS subscription_plans (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      plan_name VARCHAR(100) NOT NULL,
      target_role user_role_enum NOT NULL,
      billing_cycle VARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
      price_pkr NUMERIC(12, 2) NOT NULL DEFAULT 0,
      max_listings_quota INT NOT NULL DEFAULT 1,
      features TEXT[] DEFAULT ARRAY[]::TEXT[],
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS plan_slug VARCHAR(50);`;
  await sql`ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS was_price_pkr NUMERIC(12, 2);`;
  await sql`ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS description TEXT;`;
  await sql`ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS audience VARCHAR(30);`;
  await sql`ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS display_order INT NOT NULL DEFAULT 0;`;
  await sql`ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_plans_slug ON subscription_plans(plan_slug) WHERE plan_slug IS NOT NULL;`;

  console.log('Creating Table: user_subscriptions...');
  await sql`
    CREATE TABLE IF NOT EXISTS user_subscriptions (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id UUID NOT NULL REFERENCES subscription_plans(id),
      status subscription_status_enum NOT NULL DEFAULT 'PENDING_APPROVAL',
      max_quota INT NOT NULL DEFAULT 1,
      current_used_quota INT NOT NULL DEFAULT 0,
      started_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      payment_reference VARCHAR(100),
      payment_slip_url TEXT,
      approved_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_user_subs_status ON user_subscriptions(user_id, status);`;
  await sql`ALTER TABLE user_subscriptions ADD COLUMN IF NOT EXISTS plan_name VARCHAR(150);`;
  await sql`ALTER TABLE user_subscriptions ADD COLUMN IF NOT EXISTS amount_paid_pkr NUMERIC(12, 2) NOT NULL DEFAULT 0;`;
  await sql`ALTER TABLE user_subscriptions ADD COLUMN IF NOT EXISTS promo_code VARCHAR(50);`;
  await sql`ALTER TABLE user_subscriptions ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(80);`;
  await sql`ALTER TABLE user_subscriptions ADD COLUMN IF NOT EXISTS rejection_reason TEXT;`;
  await sql`ALTER TABLE user_subscriptions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();`;

  console.log('Creating Table: vehicle_listings...');
  await sql`
    CREATE TABLE IF NOT EXISTS vehicle_listings (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(150) NOT NULL,
      brand VARCHAR(50) NOT NULL,
      model VARCHAR(50) NOT NULL,
      model_year INT NOT NULL,
      category VARCHAR(50) NOT NULL,
      registration_number VARCHAR(50) DEFAULT '',
      smart_card_doc_url TEXT,
      city VARCHAR(50) NOT NULL,
      pickup_address TEXT,
      daily_rate_pkr NUMERIC(10, 2) NOT NULL,
      with_driver BOOLEAN NOT NULL DEFAULT FALSE,
      transmission VARCHAR(20) NOT NULL DEFAULT 'Automatic',
      fuel_type VARCHAR(20) NOT NULL DEFAULT 'Petrol',
      is_paused BOOLEAN NOT NULL DEFAULT FALSE,
      pause_reason VARCHAR(100),
      image_gallery TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE vehicle_listings ALTER COLUMN registration_number DROP NOT NULL;`;
  await sql`ALTER TABLE vehicle_listings ALTER COLUMN registration_number SET DEFAULT '';`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS youtube_url TEXT;`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS weekly_rate_pkr NUMERIC(10, 2);`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS monthly_rate_pkr NUMERIC(10, 2);`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS with_driver_rate_pkr NUMERIC(10, 2);`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS seats INT NOT NULL DEFAULT 5;`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS color VARCHAR(30);`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS description TEXT;`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS features TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS unavailable_dates TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;`;
  await sql`ALTER TABLE vehicle_listings ADD COLUMN IF NOT EXISTS approval_status VARCHAR(30) NOT NULL DEFAULT 'APPROVED';`;
  await sql`CREATE INDEX IF NOT EXISTS idx_vehicle_search ON vehicle_listings(city, category, is_paused);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_vehicle_listings_owner ON vehicle_listings(owner_id);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_vehicle_listings_paused_city ON vehicle_listings(is_paused, city);`;

  console.log('Creating Table: chauffeur_profiles...');
  await sql`
    CREATE TABLE IF NOT EXISTS chauffeur_profiles (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      city VARCHAR(50) NOT NULL,
      experience_years INT NOT NULL DEFAULT 5,
      languages TEXT[] DEFAULT ARRAY['Urdu', 'English']::TEXT[],
      hourly_rate_pkr NUMERIC(10, 2) NOT NULL DEFAULT 500,
      daily_12h_rate_pkr NUMERIC(10, 2) NOT NULL DEFAULT 3500,
      outstation_daily_rate_pkr NUMERIC(10, 2) NOT NULL DEFAULT 4500,
      duty_status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE',
      verified_chauffeur BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS full_name VARCHAR(150);`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS phone VARCHAR(30);`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS rating NUMERIC(3, 2) DEFAULT 4.8;`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS vehicle_expertise TEXT[] DEFAULT ARRAY['Sedan', 'SUV']::TEXT[];`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS is_paused BOOLEAN DEFAULT FALSE;`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS bio TEXT;`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS monthly_rate_pkr NUMERIC(10, 2) DEFAULT 45000;`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS operating_cities TEXT[] DEFAULT ARRAY['Lahore']::TEXT[];`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS unavailable_dates TEXT[] DEFAULT ARRAY[]::TEXT[];`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS with_customer_car BOOLEAN NOT NULL DEFAULT TRUE;`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS outstation_available BOOLEAN NOT NULL DEFAULT TRUE;`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS cnic_number VARCHAR(30);`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS license_number VARCHAR(50);`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS license_category VARCHAR(20);`;
  await sql`ALTER TABLE chauffeur_profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();`;
  await sql`CREATE INDEX IF NOT EXISTS idx_chauffeur_city ON chauffeur_profiles(city);`;

  console.log('Creating Table: shuttle_routes...');
  await sql`
    CREATE TABLE IF NOT EXISTS shuttle_routes (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      provider_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      city VARCHAR(50) NOT NULL,
      route_name VARCHAR(150) NOT NULL,
      vehicle_model VARCHAR(100) NOT NULL,
      total_seats INT NOT NULL DEFAULT 14,
      available_seats INT NOT NULL DEFAULT 5,
      pickup_stops TEXT[] NOT NULL,
      dropoff_stops TEXT[] NOT NULL,
      morning_departure_time TIME NOT NULL,
      evening_return_time TIME NOT NULL,
      monthly_fare_pkr NUMERIC(10, 2) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS operator_name VARCHAR(150);`;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS phone VARCHAR(30);`;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS category VARCHAR(80) DEFAULT 'Office & Corporate';`;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS rating NUMERIC(3, 2) DEFAULT 4.8;`;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS ac_status VARCHAR(50) DEFAULT 'Chilled Dual AC';`;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS daily_fare_pkr NUMERIC(10, 2);`;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS stop_timings JSONB DEFAULT '[]'::jsonb;`;
  await sql`ALTER TABLE shuttle_routes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();`;
  await sql`CREATE INDEX IF NOT EXISTS idx_shuttle_city_active ON shuttle_routes(city, is_active);`;

  console.log('Creating Table: moving_quotes...');
  await sql`
    CREATE TABLE IF NOT EXISTS moving_quotes (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      customer_id UUID REFERENCES users(id),
      provider_id UUID REFERENCES users(id),
      city VARCHAR(50) NOT NULL,
      service_type VARCHAR(50) NOT NULL,
      pickup_address TEXT NOT NULL,
      dropoff_address TEXT NOT NULL,
      estimated_distance_km NUMERIC(6, 2) NOT NULL,
      truck_type VARCHAR(50) NOT NULL,
      helpers_count INT NOT NULL DEFAULT 2,
      floor_number INT NOT NULL DEFAULT 0,
      has_elevator BOOLEAN NOT NULL DEFAULT FALSE,
      quoted_price_pkr NUMERIC(12, 2) NOT NULL,
      customer_phone VARCHAR(20) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  console.log('Creating Table: bookings...');
  await sql`
    CREATE TABLE IF NOT EXISTS bookings (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      booking_reference VARCHAR(30) NOT NULL UNIQUE,
      customer_id UUID NOT NULL REFERENCES users(id),
      lister_id UUID REFERENCES users(id),
      driver_id UUID REFERENCES users(id),
      service_type VARCHAR(30) NOT NULL,
      vehicle_id UUID REFERENCES vehicle_listings(id),
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      pickup_location TEXT NOT NULL,
      dropoff_location TEXT,
      total_amount_pkr NUMERIC(12, 2) NOT NULL,
      payment_status VARCHAR(30) NOT NULL DEFAULT 'PAY_ON_PICKUP',
      booking_status booking_status_enum NOT NULL DEFAULT 'PENDING',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(customer_id, booking_status);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS listing_id VARCHAR(100);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS listing_title VARCHAR(200);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS customer_name VARCHAR(100);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(20);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS customer_cnic VARCHAR(30);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS assigned_driver_name VARCHAR(100);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS assigned_driver_phone VARCHAR(20);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS assigned_vehicle_reg VARCHAR(50);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS duty_type VARCHAR(50);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS vehicle_provided VARCHAR(150);`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS days INT NOT NULL DEFAULT 1;`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS special_requests TEXT;`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;`;
  await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;`;
  await sql`CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_bookings_lister ON bookings(lister_id);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_bookings_driver ON bookings(driver_id);`;

  console.log('Creating Table: audit_logs (Tamper-evident Merkle Chained)...');
  await sql`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGSERIAL PRIMARY KEY,
      actor_id UUID,
      actor_role VARCHAR(50) NOT NULL,
      action_type VARCHAR(100) NOT NULL,
      target_resource VARCHAR(100) NOT NULL,
      resource_id VARCHAR(100),
      ip_address INET,
      user_agent TEXT,
      state_delta JSONB,
      previous_hash VARCHAR(64) NOT NULL,
      current_hash VARCHAR(64) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_id, created_at DESC);`;
  // Strict immutability constraint: Revoke update and delete on audit_logs
  await sql`REVOKE UPDATE, DELETE ON audit_logs FROM PUBLIC;`;

  // Engine-level trigger guaranteeing zero mutation/deletion even for table owners
  await sql`
    CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'audit_logs entries are immutable and cannot be updated or deleted (OWASP ASVS Level 2+ / NIST SP 800-63B)';
    END;
    $$ LANGUAGE plpgsql;
  `;
  await sql`DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON audit_logs;`;
  await sql`
    CREATE TRIGGER trg_prevent_audit_log_mutation
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION prevent_audit_log_mutation();
  `;

  // =========================================================================
  // Additional Essential Tables for 5 Verticals, CTAs & Serverless Reliability
  // =========================================================================

  // 1. Intercity Trips (Vertical 3 - City to City)
  console.log('Creating Table: intercity_trips...');
  await sql`
    CREATE TABLE IF NOT EXISTS intercity_trips (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      provider_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      origin_city VARCHAR(50) NOT NULL,
      destination_city VARCHAR(50) NOT NULL,
      route_via VARCHAR(100) NOT NULL,
      departure_time TIMESTAMPTZ NOT NULL,
      vehicle_type VARCHAR(50) NOT NULL,
      total_seats INT NOT NULL DEFAULT 4,
      available_seats INT NOT NULL DEFAULT 4,
      per_seat_fare_pkr NUMERIC(10, 2) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE intercity_trips ADD COLUMN IF NOT EXISTS operator_name VARCHAR(150);`;
  await sql`ALTER TABLE intercity_trips ADD COLUMN IF NOT EXISTS phone VARCHAR(30);`;
  await sql`ALTER TABLE intercity_trips ADD COLUMN IF NOT EXISTS full_car_fare_pkr NUMERIC(10, 2) DEFAULT 0;`;
  await sql`ALTER TABLE intercity_trips ADD COLUMN IF NOT EXISTS booking_mode VARCHAR(30) DEFAULT 'BOTH';`;
  await sql`ALTER TABLE intercity_trips ADD COLUMN IF NOT EXISTS rating NUMERIC(3, 2) DEFAULT 4.8;`;
  await sql`ALTER TABLE intercity_trips ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT FALSE;`;
  await sql`CREATE INDEX IF NOT EXISTS idx_intercity_search ON intercity_trips(origin_city, destination_city, status, departure_time);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_intercity_cities ON intercity_trips(origin_city, destination_city);`;

  // 2. Wishlists (CTA Matrix - Wishlist Heart Icon)
  console.log('Creating Table: wishlists...');
  await sql`
    CREATE TABLE IF NOT EXISTS wishlists (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      vehicle_id VARCHAR(100) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      item_category VARCHAR(30) DEFAULT 'car',
      item_title VARCHAR(200),
      item_city VARCHAR(50),
      item_price VARCHAR(60),
      item_specs VARCHAR(150),
      item_image TEXT,
      CONSTRAINT unq_user_vehicle_wishlist UNIQUE (user_id, vehicle_id)
    );
  `;
  await sql`
    DO $$
    DECLARE
      v_type text;
      v_fk text;
    BEGIN
      SELECT data_type INTO v_type
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'wishlists' AND column_name = 'vehicle_id';
      IF v_type = 'uuid' THEN
        SELECT tc.constraint_name INTO v_fk
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
        WHERE tc.table_schema = 'public'
          AND tc.table_name = 'wishlists'
          AND tc.constraint_type = 'FOREIGN KEY'
          AND kcu.column_name = 'vehicle_id'
        LIMIT 1;
        IF v_fk IS NOT NULL THEN
          EXECUTE format('ALTER TABLE wishlists DROP CONSTRAINT %I', v_fk);
        END IF;
        ALTER TABLE wishlists ALTER COLUMN vehicle_id TYPE VARCHAR(100) USING vehicle_id::text;
      END IF;
    END $$;
  `;
  await sql`ALTER TABLE wishlists ADD COLUMN IF NOT EXISTS item_category VARCHAR(30) DEFAULT 'car';`;
  await sql`ALTER TABLE wishlists ADD COLUMN IF NOT EXISTS item_title VARCHAR(200);`;
  await sql`ALTER TABLE wishlists ADD COLUMN IF NOT EXISTS item_city VARCHAR(50);`;
  await sql`ALTER TABLE wishlists ADD COLUMN IF NOT EXISTS item_price VARCHAR(60);`;
  await sql`ALTER TABLE wishlists ADD COLUMN IF NOT EXISTS item_specs VARCHAR(150);`;
  await sql`ALTER TABLE wishlists ADD COLUMN IF NOT EXISTS item_image TEXT;`;
  await sql`CREATE INDEX IF NOT EXISTS idx_wishlists_user ON wishlists(user_id);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_wishlists_vehicle ON wishlists(vehicle_id);`;

  // 3. Reviews (Post-Booking Verified Ratings)
  console.log('Creating Table: reviews...');
  await sql`
    CREATE TABLE IF NOT EXISTS reviews (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
      customer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
      comment TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_reviews_target ON reviews(target_user_id, rating);`;

  // 4. OTP Verifications (Serverless Vercel Fluid Compute Persistence)
  console.log('Creating Table: otp_verifications...');
  await sql`
    CREATE TABLE IF NOT EXISTS otp_verifications (
      phone VARCHAR(20) PRIMARY KEY,
      otp_hash VARCHAR(255) NOT NULL,
      attempt_count INT NOT NULL DEFAULT 0,
      cooldown_until TIMESTAMPTZ NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  // 5. Notifications (Real-time Booking, KYC & Subscription Alerts)
  console.log('Creating Table: notifications...');
  await sql`
    CREATE TABLE IF NOT EXISTS notifications (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type VARCHAR(50) NOT NULL,
      title VARCHAR(150) NOT NULL,
      message TEXT NOT NULL,
      link_url TEXT,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);`;

  // =========================================================================
  // 8 Previously Out-of-Band Live Neon Tables Reconciled into Canonical Schema
  // =========================================================================

  console.log('Reconciling Table: platform_staff...');
  await sql`
    CREATE TABLE IF NOT EXISTS platform_staff (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      username TEXT UNIQUE NOT NULL,
      email CITEXT UNIQUE NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'AGENT')),
      full_name TEXT NOT NULL,
      permissions JSONB NOT NULL DEFAULT '{"all": true}'::jsonb,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE platform_staff ADD COLUMN IF NOT EXISTS employee_id VARCHAR(50);`;
  await sql`ALTER TABLE platform_staff ADD COLUMN IF NOT EXISTS desk VARCHAR(100);`;
  await sql`ALTER TABLE platform_staff ADD COLUMN IF NOT EXISTS city VARCHAR(50) DEFAULT 'Lahore';`;
  await sql`ALTER TABLE platform_staff ADD COLUMN IF NOT EXISTS ui_permissions JSONB NOT NULL DEFAULT '{}'::jsonb;`;

  console.log('Reconciling Table: analytics_events...');
  await sql`
    CREATE TABLE IF NOT EXISTS analytics_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_type VARCHAR(100) NOT NULL,
      listing_id VARCHAR(100),
      listing_title VARCHAR(200),
      category VARCHAR(50) DEFAULT 'CAR_RENTAL',
      lister_id VARCHAR(100),
      lister_name VARCHAR(150),
      lister_phone VARCHAR(30),
      city VARCHAR(50),
      user_id VARCHAR(100),
      user_role VARCHAR(50),
      client_ip VARCHAR(60),
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events(created_at DESC);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_analytics_listing ON analytics_events(listing_id, event_type);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_analytics_type_created ON analytics_events(event_type, created_at DESC);`;

  console.log('Reconciling Table: leads...');
  await sql`
    CREATE TABLE IF NOT EXISTS leads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      listing_id VARCHAR(100),
      listing_title VARCHAR(200),
      category VARCHAR(50) DEFAULT 'car',
      provider_id UUID,
      provider_name VARCHAR(150),
      customer_id UUID,
      customer_name VARCHAR(150),
      customer_phone VARCHAR(30),
      action_type VARCHAR(30) DEFAULT 'WHATSAPP',
      city VARCHAR(50),
      notes TEXT,
      status VARCHAR(30) DEFAULT 'NEW',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE leads ADD COLUMN IF NOT EXISTS assigned_agent_id UUID;`;
  await sql`ALTER TABLE leads ADD COLUMN IF NOT EXISTS assigned_agent_name VARCHAR(100);`;
  await sql`ALTER TABLE leads ADD COLUMN IF NOT EXISTS follow_up_notes JSONB NOT NULL DEFAULT '[]'::jsonb;`;
  await sql`ALTER TABLE leads ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();`;
  await sql`CREATE INDEX IF NOT EXISTS idx_leads_provider ON leads(provider_id, created_at DESC);`;

  console.log('Reconciling Table: mover_listings...');
  await sql`
    CREATE TABLE IF NOT EXISTS mover_listings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_id UUID REFERENCES users(id) ON DELETE CASCADE,
      company_name VARCHAR(150) NOT NULL,
      category VARCHAR(80) DEFAULT 'Home Shifting',
      city VARCHAR(50) NOT NULL,
      trucks TEXT NOT NULL,
      truck_type VARCHAR(80) DEFAULT 'Shehzore (2.5 Ton)',
      base_rate_pkr NUMERIC(10, 2) NOT NULL DEFAULT 4500,
      per_km_rate_pkr NUMERIC(10, 2) NOT NULL DEFAULT 120,
      per_helper_rate_pkr NUMERIC(10, 2) NOT NULL DEFAULT 1000,
      max_helpers INT NOT NULL DEFAULT 6,
      features TEXT[] DEFAULT ARRAY['Furniture blankets included', 'Trained loaders']::TEXT[],
      service_areas TEXT[] DEFAULT ARRAY[]::TEXT[],
      phone VARCHAR(30),
      is_paused BOOLEAN DEFAULT FALSE,
      rating NUMERIC(3, 2) DEFAULT 4.8,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_mover_city ON mover_listings(city, is_paused);`;

  console.log('Reconciling Table: promo_codes...');
  await sql`
    CREATE TABLE IF NOT EXISTS promo_codes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code VARCHAR(50) UNIQUE NOT NULL,
      discount_type VARCHAR(20) DEFAULT 'PERCENT',
      discount_value NUMERIC(10, 2) NOT NULL DEFAULT 0,
      max_uses INT DEFAULT 100,
      used_count INT DEFAULT 0,
      target_role VARCHAR(30) DEFAULT 'ALL',
      expires_at TIMESTAMPTZ,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS extra_duration_days INT NOT NULL DEFAULT 0;`;
  await sql`ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS applies_on VARCHAR(30) NOT NULL DEFAULT 'ON_PAY';`;

  console.log('Reconciling Table: system_settings...');
  await sql`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;

  console.log('Reconciling Table: chat_conversations...');
  await sql`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      participant_ids TEXT[] NOT NULL,
      participant_names JSONB NOT NULL DEFAULT '{}'::jsonb,
      participant_roles JSONB NOT NULL DEFAULT '{}'::jsonb,
      participant_phones JSONB NOT NULL DEFAULT '{}'::jsonb,
      about TEXT,
      booking_ref TEXT,
      booking_status TEXT DEFAULT 'Waiting for owner',
      item_details TEXT,
      dates TEXT,
      booking_metadata JSONB,
      last_message_text TEXT DEFAULT '',
      last_message_timestamp BIGINT DEFAULT 0,
      unread_count_for JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_chat_conv_participants ON chat_conversations USING GIN (participant_ids);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_chat_conv_updated ON chat_conversations(updated_at DESC);`;

  console.log('Reconciling Table: chat_messages...');
  await sql`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      receiver_id TEXT,
      receiver_name TEXT,
      text TEXT NOT NULL,
      timestamp BIGINT NOT NULL,
      time_str TEXT,
      read BOOLEAN DEFAULT FALSE,
      ref TEXT,
      expires_at BIGINT,
      deleted BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_chat_msg_conv_ts ON chat_messages(conversation_id, timestamp ASC);`;

  // =========================================================================
  // 7 New Portal CRUD Tables (Customer/Lister/Driver/Provider/Agent/Admin)
  // =========================================================================

  console.log('Creating Table: support_tickets...');
  await sql`
    CREATE TABLE IF NOT EXISTS support_tickets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ticket_ref VARCHAR(40) UNIQUE NOT NULL,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      reporter_name VARCHAR(150),
      reporter_phone VARCHAR(30),
      reporter_email VARCHAR(150),
      booking_id UUID,
      booking_ref VARCHAR(50),
      listing_id VARCHAR(100),
      category VARCHAR(60) NOT NULL DEFAULT 'GENERAL',
      subject VARCHAR(200) NOT NULL,
      description TEXT NOT NULL,
      attachment_url TEXT,
      contact_preference VARCHAR(40) DEFAULT 'WHATSAPP',
      priority VARCHAR(20) NOT NULL DEFAULT 'MEDIUM',
      status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
      assigned_agent_id UUID,
      resolution_notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, created_at DESC);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, priority);`;

  console.log('Creating Table: support_ticket_messages...');
  await sql`
    CREATE TABLE IF NOT EXISTS support_ticket_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      sender_id UUID,
      sender_role VARCHAR(40) NOT NULL DEFAULT 'CUSTOMER',
      sender_name VARCHAR(150),
      message TEXT NOT NULL,
      is_internal_note BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_support_ticket_msgs_ticket ON support_ticket_messages(ticket_id, created_at ASC);`;

  console.log('Creating Table: fleet_drivers...');
  await sql`
    CREATE TABLE IF NOT EXISTS fleet_drivers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name VARCHAR(150) NOT NULL,
      phone VARCHAR(30) NOT NULL,
      cnic VARCHAR(30),
      license_number VARCHAR(50),
      license_category VARCHAR(20),
      assigned_vehicle_id VARCHAR(100),
      assigned_vehicle_label VARCHAR(150),
      status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_fleet_drivers_owner ON fleet_drivers(owner_id, status);`;

  console.log('Creating Table: subscription_payments...');
  await sql`
    CREATE TABLE IF NOT EXISTS subscription_payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subscription_id UUID REFERENCES user_subscriptions(id) ON DELETE SET NULL,
      plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
      plan_name VARCHAR(150),
      amount_pkr NUMERIC(12, 2) NOT NULL DEFAULT 0,
      payment_mode VARCHAR(80),
      payment_reference VARCHAR(120),
      slip_url TEXT,
      promo_code VARCHAR(50),
      status VARCHAR(30) NOT NULL DEFAULT 'PENDING_APPROVAL',
      recorded_by UUID,
      verified_by UUID,
      verified_at TIMESTAMPTZ,
      rejection_reason TEXT,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_sub_payments_user ON subscription_payments(user_id, created_at DESC);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_sub_payments_status ON subscription_payments(status, created_at DESC);`;

  console.log('Creating Table: payment_methods...');
  await sql`
    CREATE TABLE IF NOT EXISTS payment_methods (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      method_key VARCHAR(60) UNIQUE NOT NULL,
      method_type VARCHAR(40) NOT NULL DEFAULT 'BANK_TRANSFER',
      title VARCHAR(150) NOT NULL,
      account_title VARCHAR(150),
      account_number VARCHAR(100),
      iban VARCHAR(60),
      bank_name VARCHAR(120),
      instructions TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  console.log('Creating Table: subscription_lead_followups...');
  await sql`
    CREATE TABLE IF NOT EXISTS subscription_lead_followups (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(40) NOT NULL DEFAULT 'NEW',
      assigned_agent_id UUID,
      assigned_agent_name VARCHAR(150),
      last_contacted_at TIMESTAMPTZ,
      follow_up_date DATE,
      recommended_plan VARCHAR(100),
      notes JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  console.log('Creating Table: international_inquiries...');
  await sql`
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
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_intl_inquiries_status ON international_inquiries(status, created_at DESC);`;

  // 4. Row Level Security Policies
  console.log('Configuring Row Level Security (RLS) with Neon Session Context...');
  await sql`ALTER TABLE users ENABLE ROW LEVEL SECURITY;`;
  await sql`ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;`;
  await sql`ALTER TABLE vehicle_listings ENABLE ROW LEVEL SECURITY;`;
  await sql`ALTER TABLE user_documents ENABLE ROW LEVEL SECURITY;`;
  await sql`ALTER TABLE intercity_trips ENABLE ROW LEVEL SECURITY;`;
  await sql`ALTER TABLE wishlists ENABLE ROW LEVEL SECURITY;`;
  await sql`ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;`;
  await sql`ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;`;

  // Drop existing policies if any to allow idempotent re-runs
  await sql`DROP POLICY IF EXISTS customer_profile_isolation ON users;`;
  await sql`DROP POLICY IF EXISTS users_registration_insert ON users;`;
  await sql`DROP POLICY IF EXISTS users_update_isolation ON users;`;
  await sql`DROP POLICY IF EXISTS users_delete_isolation ON users;`;
  await sql`DROP POLICY IF EXISTS bookings_multi_tenant_isolation ON bookings;`;
  await sql`DROP POLICY IF EXISTS vehicle_public_and_owner_isolation ON vehicle_listings;`;
  await sql`DROP POLICY IF EXISTS vehicle_owner_mutation_isolation ON vehicle_listings;`;
  await sql`DROP POLICY IF EXISTS user_documents_isolation ON user_documents;`;
  await sql`DROP POLICY IF EXISTS wishlists_user_isolation ON wishlists;`;
  await sql`DROP POLICY IF EXISTS reviews_public_read ON reviews;`;
  await sql`DROP POLICY IF EXISTS reviews_customer_insert ON reviews;`;
  await sql`DROP POLICY IF EXISTS notifications_user_isolation ON notifications;`;
  await sql`DROP POLICY IF EXISTS intercity_trips_public_read ON intercity_trips;`;
  await sql`DROP POLICY IF EXISTS intercity_trips_provider_mutation ON intercity_trips;`;

  // Wishlists RLS
  await sql`
    CREATE POLICY wishlists_user_isolation ON wishlists
      FOR ALL
      USING (
        user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      )
      WITH CHECK (
        user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      );
  `;

  // Reviews RLS
  await sql`
    CREATE POLICY reviews_public_read ON reviews
      FOR SELECT
      USING (true);
  `;
  await sql`
    CREATE POLICY reviews_customer_insert ON reviews
      FOR INSERT
      WITH CHECK (
        customer_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      );
  `;

  // Notifications RLS
  await sql`
    CREATE POLICY notifications_user_isolation ON notifications
      FOR ALL
      USING (
        user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      )
      WITH CHECK (
        user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      );
  `;

  // Intercity Trips RLS
  await sql`
    CREATE POLICY intercity_trips_public_read ON intercity_trips
      FOR SELECT
      USING (
        status != 'CANCELLED'
        OR provider_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      );
  `;
  await sql`
    CREATE POLICY intercity_trips_provider_mutation ON intercity_trips
      FOR ALL
      USING (
        provider_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      )
      WITH CHECK (
        provider_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      );
  `;

  // 1. Users table RLS (allow registration INSERT + scoped SELECT/UPDATE/DELETE)
  await sql`
    CREATE POLICY users_registration_insert ON users
      FOR INSERT
      WITH CHECK (true);
  `;
  await sql`
    CREATE POLICY customer_profile_isolation ON users
      FOR SELECT
      USING (
        id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      );
  `;
  await sql`
    CREATE POLICY users_update_isolation ON users
      FOR UPDATE
      USING (
        id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      )
      WITH CHECK (
        id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      );
  `;
  await sql`
    CREATE POLICY users_delete_isolation ON users
      FOR DELETE
      USING (
        id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'INTERNAL_SYSTEM')
      );
  `;

  // 2. Bookings table RLS
  await sql`
    CREATE POLICY bookings_multi_tenant_isolation ON bookings
      FOR ALL
      USING (
        customer_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR lister_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR driver_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      )
      WITH CHECK (
        customer_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR lister_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR driver_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      );
  `;

  // 3. Vehicle Listings table RLS
  await sql`
    CREATE POLICY vehicle_public_and_owner_isolation ON vehicle_listings
      FOR SELECT
      USING (
        (is_paused = FALSE)
        OR (owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      );
  `;

  await sql`
    CREATE POLICY vehicle_owner_mutation_isolation ON vehicle_listings
      FOR ALL
      USING (
        owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      )
      WITH CHECK (
        owner_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      );
  `;

  // 4. User Documents table RLS
  await sql`
    CREATE POLICY user_documents_isolation ON user_documents
      FOR ALL
      USING (
        user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      )
      WITH CHECK (
        user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        OR current_setting('app.current_user_role', true) IN ('SUPER_ADMIN', 'AGENT', 'INTERNAL_SYSTEM')
      );
  `;

  console.log('✅ Enterprise Schema & Neon RLS successfully deployed!');
}

deploySchema()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Schema deployment error:', err);
    process.exit(1);
  });
