-- Apply only with explicit approval; this creates a separate security counter table.
CREATE TABLE IF NOT EXISTS public.netlify_auth_rate_limit (
  client_hash text PRIMARY KEY,
  attempts integer NOT NULL CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS netlify_auth_rate_limit_expiry_idx ON public.netlify_auth_rate_limit (expires_at);
ALTER TABLE public.netlify_auth_rate_limit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.netlify_auth_rate_limit FROM PUBLIC, anon, authenticated;
