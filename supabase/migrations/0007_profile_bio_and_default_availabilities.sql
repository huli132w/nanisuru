-- ============================================================================
-- Migration: 0007_profile_bio_and_default_availabilities.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   1. Adds `bio` column (TEXT NOT NULL DEFAULT '', <= 100 chars) to public.profiles
--      and verifies self-update + circle-read RLS policies.
--   2. Upgrades public.user_default_availabilities with `is_overnight`, `created_at`,
--      and `updated_at`, updates time-order CHECK for overnight support, adds
--      updated_at trigger and sort index, and verifies owner-only RLS policies.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. public.profiles: add `bio` column & length constraint
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '';

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_bio_length_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_bio_length_check CHECK (char_length(bio) <= 100);

COMMENT ON COLUMN public.profiles.bio IS
  'Short self-introduction displayed on profile, friends list, and event roster (max 100 chars).';

-- Ensure RLS is enabled and policies allow self update + friend/co-participant read.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'profiles'
      AND policyname = 'profiles_select_circle'
  ) THEN
    CREATE POLICY "profiles_select_circle"
      ON public.profiles
      FOR SELECT
      TO authenticated
      USING (public.can_view_profile(id, auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'profiles'
      AND policyname = 'profiles_update_self'
  ) THEN
    CREATE POLICY "profiles_update_self"
      ON public.profiles
      FOR UPDATE
      TO authenticated
      USING (id = auth.uid())
      WITH CHECK (id = auth.uid());
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 2. public.user_default_availabilities: overnight support & timestamps
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.user_default_availabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day_of_week SMALLINT NULL CHECK (day_of_week IS NULL OR (day_of_week >= 0 AND day_of_week <= 6)),
  specific_date DATE NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_overnight BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_default_availabilities_scope_check CHECK (
    num_nonnulls(day_of_week, specific_date) = 1
  )
);

ALTER TABLE public.user_default_availabilities
  ADD COLUMN IF NOT EXISTS is_overnight BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE public.user_default_availabilities
  DROP CONSTRAINT IF EXISTS user_default_availabilities_time_order_check;

ALTER TABLE public.user_default_availabilities
  ADD CONSTRAINT user_default_availabilities_time_order_check CHECK (
    is_overnight = TRUE OR end_time > start_time
  );

COMMENT ON COLUMN public.user_default_availabilities.day_of_week IS
  '0=Sunday, 1=Monday, ..., 6=Saturday.';
COMMENT ON COLUMN public.user_default_availabilities.is_overnight IS
  'When TRUE, end_time falls on the next calendar day.';

CREATE INDEX IF NOT EXISTS idx_user_default_availabilities_user_schedule
  ON public.user_default_availabilities (user_id, day_of_week, start_time);

-- Keep updated_at fresh on updates.
CREATE OR REPLACE FUNCTION public.touch_user_default_availability_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS before_user_default_availability_update
  ON public.user_default_availabilities;

CREATE TRIGGER before_user_default_availability_update
  BEFORE UPDATE ON public.user_default_availabilities
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_user_default_availability_updated_at();

-- Owner-only RLS policies for user_default_availabilities.
ALTER TABLE public.user_default_availabilities ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_default_availabilities'
      AND policyname = 'user_default_availabilities_select_self'
  ) THEN
    CREATE POLICY "user_default_availabilities_select_self"
      ON public.user_default_availabilities
      FOR SELECT
      TO authenticated
      USING (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_default_availabilities'
      AND policyname = 'user_default_availabilities_insert_self'
  ) THEN
    CREATE POLICY "user_default_availabilities_insert_self"
      ON public.user_default_availabilities
      FOR INSERT
      TO authenticated
      WITH CHECK (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_default_availabilities'
      AND policyname = 'user_default_availabilities_update_self'
  ) THEN
    CREATE POLICY "user_default_availabilities_update_self"
      ON public.user_default_availabilities
      FOR UPDATE
      TO authenticated
      USING (user_id = auth.uid())
      WITH CHECK (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_default_availabilities'
      AND policyname = 'user_default_availabilities_delete_self'
  ) THEN
    CREATE POLICY "user_default_availabilities_delete_self"
      ON public.user_default_availabilities
      FOR DELETE
      TO authenticated
      USING (user_id = auth.uid());
  END IF;
END
$$;
