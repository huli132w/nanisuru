-- ============================================================================
-- Migration: 0008_user_personal_availabilities.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   - Removes legacy public.user_default_availabilities table and helper trigger
--   - Creates public.user_personal_availabilities for rolling 4-week 30-min grid
--     (slot_date DATE + slots SMALLINT[] storing 0..47 half-hour indices)
--   - Adds updated_at trigger, user/date index, and owner-only RLS policies
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Drop legacy weekly preset table
-- ----------------------------------------------------------------------------

DROP TABLE IF EXISTS public.user_default_availabilities CASCADE;
DROP FUNCTION IF EXISTS public.touch_user_default_availability_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Create public.user_personal_availabilities
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.user_personal_availabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  slot_date DATE NOT NULL,
  slots SMALLINT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_personal_availabilities_user_date_unique UNIQUE (user_id, slot_date),
  CONSTRAINT user_personal_availabilities_slots_range_check CHECK (
    slots <@ ARRAY[
      0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,
      16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,
      32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47
    ]::SMALLINT[]
  )
);

COMMENT ON TABLE public.user_personal_availabilities IS
  'Per-user daily 30-minute availability grid (slot indices 0..47) for rolling 4-week personal calendar.';
COMMENT ON COLUMN public.user_personal_availabilities.slot_date IS
  'Local calendar date in YYYY-MM-DD format.';
COMMENT ON COLUMN public.user_personal_availabilities.slots IS
  'Unique 30-minute slot indices 0..47 (0=00:00~00:30, 47=23:30~24:00).';

CREATE INDEX IF NOT EXISTS idx_user_personal_availabilities_user_date
  ON public.user_personal_availabilities (user_id, slot_date);

-- Keep updated_at fresh on updates.
CREATE OR REPLACE FUNCTION public.touch_user_personal_availability_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS before_user_personal_availability_update
  ON public.user_personal_availabilities;

CREATE TRIGGER before_user_personal_availability_update
  BEFORE UPDATE ON public.user_personal_availabilities
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_user_personal_availability_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Row Level Security (owner-only SELECT / INSERT / UPDATE / DELETE)
-- ----------------------------------------------------------------------------

ALTER TABLE public.user_personal_availabilities ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_personal_availabilities'
      AND policyname = 'user_personal_availabilities_select_self'
  ) THEN
    CREATE POLICY "user_personal_availabilities_select_self"
      ON public.user_personal_availabilities
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_personal_availabilities'
      AND policyname = 'user_personal_availabilities_insert_self'
  ) THEN
    CREATE POLICY "user_personal_availabilities_insert_self"
      ON public.user_personal_availabilities
      FOR INSERT
      TO authenticated
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_personal_availabilities'
      AND policyname = 'user_personal_availabilities_update_self'
  ) THEN
    CREATE POLICY "user_personal_availabilities_update_self"
      ON public.user_personal_availabilities
      FOR UPDATE
      TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_personal_availabilities'
      AND policyname = 'user_personal_availabilities_delete_self'
  ) THEN
    CREATE POLICY "user_personal_availabilities_delete_self"
      ON public.user_personal_availabilities
      FOR DELETE
      TO authenticated
      USING (auth.uid() = user_id);
  END IF;
END
$$;
