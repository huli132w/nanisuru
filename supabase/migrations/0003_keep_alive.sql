-- ============================================================================
-- Migration: 0003_keep_alive.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   - Adds read-only RPC public.keep_alive_ping() for periodic keep-alive pings
--     (GitHub Actions) to prevent Supabase free-tier inactivity pausing.
--   - Does not query any business tables and grants execution to anon and
--     authenticated roles.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.keep_alive_ping()
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'status', 'ok',
    'server_time', now()
  );
$$;

REVOKE ALL ON FUNCTION public.keep_alive_ping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.keep_alive_ping() TO anon, authenticated;
