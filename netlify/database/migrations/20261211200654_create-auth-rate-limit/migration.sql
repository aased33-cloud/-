-- This migration is applied only to the separately provisioned Netlify Database.
-- It never runs against the existing Supabase application database.
CREATE TABLE IF NOT EXISTS netlify_auth_rate_limit (
  client_hash text PRIMARY KEY,
  attempts integer NOT NULL CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS netlify_auth_rate_limit_expiry_idx ON netlify_auth_rate_limit (expires_at);
