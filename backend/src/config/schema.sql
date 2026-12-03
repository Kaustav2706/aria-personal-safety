-- SQL Schemas for ARIA PostgreSQL Database

-- 1. Users Table
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) UNIQUE NOT NULL,
  phone VARCHAR(20) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Emergency Contacts Table
CREATE TABLE IF NOT EXISTS emergency_contacts (
  id SERIAL PRIMARY KEY,
  user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  phone VARCHAR(20) NOT NULL
);

-- 3. Incidents Table
CREATE TABLE IF NOT EXISTS incidents (
  id VARCHAR(50) PRIMARY KEY,
  user_id VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) DEFAULT 'active', -- includes pending_dispatch, dispatching, active, cancelled, resolved
  trigger_type VARCHAR(20) DEFAULT 'manual', -- 'manual', 'audio', 'motion'
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  risk_score INTEGER DEFAULT 0,
  audio_transcript TEXT,
  audio_url TEXT,
  dispatch_after TIMESTAMPTZ,
  dispatch_claimed_at TIMESTAMPTZ,
  manual_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ DEFAULT NULL,
  purge_after TIMESTAMPTZ DEFAULT NULL,
  client_event_id VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 4. Location History Tracking Table
CREATE TABLE IF NOT EXISTS location_history (
  id SERIAL PRIMARY KEY,
  incident_id VARCHAR(50) REFERENCES incidents(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  risk_score INTEGER DEFAULT 0,
  timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 5. Generated PDF Reports Table
CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  incident_id VARCHAR(50) UNIQUE REFERENCES incidents(id) ON DELETE CASCADE,
  report_url TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 6. Monitoring Sessions Table (Real-Time Monitoring Mode)
CREATE TABLE IF NOT EXISTS monitoring_sessions (
  id VARCHAR(50) PRIMARY KEY,
  user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
  started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_activity TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  status VARCHAR(20) DEFAULT 'active'
);

-- 7. Authentication Sessions (revocable refresh-token sessions)
CREATE TABLE IF NOT EXISTS auth_sessions (
  id VARCHAR(100) PRIMARY KEY,
  user_id VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash VARCHAR(64) UNIQUE NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  last_used_at TIMESTAMP,
  revoked_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS auth_sessions_refresh_token_hash_idx ON auth_sessions(refresh_token_hash);

-- 8. Per-recipient emergency notification delivery logs (SMS + voice), stored on the incident
DO $$ BEGIN
  ALTER TABLE incidents ADD COLUMN notification_logs JSONB;
EXCEPTION WHEN duplicate_column THEN END $$;

ALTER TABLE incidents ALTER COLUMN latitude DROP NOT NULL;
ALTER TABLE incidents ALTER COLUMN longitude DROP NOT NULL;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS dispatch_after TIMESTAMPTZ;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS dispatch_claimed_at TIMESTAMPTZ;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS manual_confirmed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS incidents_pending_dispatch_idx
  ON incidents (dispatch_after)
  WHERE status IN ('pending_dispatch', 'dispatching');
