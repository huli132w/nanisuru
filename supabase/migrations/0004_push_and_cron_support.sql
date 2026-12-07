-- ============================================================================
-- Migration: 0004_push_and_cron_support.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   - Adds public.events.deadline_notified_at (TIMESTAMPTZ NULL) to record
--     when an expired poll event has already triggered its manual-finalization
--     reminder (or auto-settlement), preventing duplicate 5-minute cron alerts.
--   - Adds a partial index for fast expired-poll scanning in cron-event-scheduler.
--   - Includes commented pg_cron + pg_net setup SQL at the bottom for manual
--     execution in Supabase SQL Editor after configuring CRON_SECRET.
-- ============================================================================

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS deadline_notified_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN public.events.deadline_notified_at IS
  'Timestamp marking when cron-event-scheduler settled or notified the host for an expired poll deadline.';

CREATE INDEX IF NOT EXISTS idx_events_poll_deadline_unnotified
  ON public.events (voting_deadline)
  WHERE mode = 'poll'
    AND status = 'voting'
    AND voting_deadline IS NOT NULL
    AND deadline_notified_at IS NULL;

-- ============================================================================
-- Optional Setup Guide: Schedule cron-event-scheduler every 5 minutes
-- ============================================================================
-- Prerequisites (enable via Supabase Dashboard -> Database -> Extensions, or SQL):
--   CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;
--   CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
--
-- Replace the placeholders below before running in Supabase SQL Editor:
--   1. <YOUR_PROJECT_REF> : Your Supabase project ref (e.g. abcdefghijklmnopqrst)
--   2. <YOUR_CRON_SECRET> : The exact CRON_SECRET set via `supabase secrets set CRON_SECRET=...`
--
-- Tip: Remove any old job with the same name before re-scheduling:
--   SELECT cron.unschedule('nanisuru-cron-event-scheduler')
--   WHERE EXISTS (
--     SELECT 1 FROM cron.job WHERE jobname = 'nanisuru-cron-event-scheduler'
--   );
--
-- Schedule every 5 minutes:
--   SELECT cron.schedule(
--     'nanisuru-cron-event-scheduler',
--     '*/5 * * * *',
--     $$
--     SELECT net.http_post(
--       url := 'https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/cron-event-scheduler',
--       headers := jsonb_build_object(
--         'Content-Type', 'application/json',
--         'x-cron-secret', '<YOUR_CRON_SECRET>'
--       ),
--       body := '{}'::jsonb,
--       timeout_milliseconds := 10000
--     ) AS request_id;
--     $$
--   );
--
-- Inspect scheduled jobs & recent execution logs:
--   SELECT jobid, jobname, schedule, active FROM cron.job;
--   SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 20;
-- ============================================================================
