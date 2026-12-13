-- ============================================================================
-- Migration: 0005_event_itinerary_items.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   - Creates public.event_itinerary_items for collaborative event itineraries
--   - Adds ordered index and updated_at trigger
--   - Enables RLS allowing event host or any event participant (event_participants)
--     to SELECT, INSERT, UPDATE, and DELETE itinerary items for that event
--   - Enables REPLICA IDENTITY FULL and registers table in supabase_realtime
--     publication so multi-user edits (including DELETE) sync in real time
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Table Definition
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.event_itinerary_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  time_label TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  details TEXT NOT NULL DEFAULT '',
  estimated_cost INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. Index
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_event_itinerary_items_event_order
  ON public.event_itinerary_items (event_id, sort_order ASC, created_at ASC);

-- ----------------------------------------------------------------------------
-- 3. Trigger (Keep updated_at fresh on updates)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.touch_event_itinerary_item_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS before_event_itinerary_item_update ON public.event_itinerary_items;
CREATE TRIGGER before_event_itinerary_item_update
  BEFORE UPDATE ON public.event_itinerary_items
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_event_itinerary_item_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (Collaborative Access for Host & Event Members)
-- ----------------------------------------------------------------------------
-- Note: In this project's schema, event members are stored in public.event_participants,
-- checked via SECURITY DEFINER helpers public.is_event_host() and public.is_event_participant().

ALTER TABLE public.event_itinerary_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_itinerary_items_select_members" ON public.event_itinerary_items;
CREATE POLICY "event_itinerary_items_select_members"
  ON public.event_itinerary_items
  FOR SELECT
  TO authenticated
  USING (
    public.is_event_host(event_id, auth.uid())
    OR public.is_event_participant(event_id, auth.uid())
  );

DROP POLICY IF EXISTS "event_itinerary_items_insert_members" ON public.event_itinerary_items;
CREATE POLICY "event_itinerary_items_insert_members"
  ON public.event_itinerary_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      public.is_event_host(event_id, auth.uid())
      OR public.is_event_participant(event_id, auth.uid())
    )
    AND (created_by IS NULL OR created_by = auth.uid())
  );

DROP POLICY IF EXISTS "event_itinerary_items_update_members" ON public.event_itinerary_items;
CREATE POLICY "event_itinerary_items_update_members"
  ON public.event_itinerary_items
  FOR UPDATE
  TO authenticated
  USING (
    public.is_event_host(event_id, auth.uid())
    OR public.is_event_participant(event_id, auth.uid())
  )
  WITH CHECK (
    public.is_event_host(event_id, auth.uid())
    OR public.is_event_participant(event_id, auth.uid())
  );

DROP POLICY IF EXISTS "event_itinerary_items_delete_members" ON public.event_itinerary_items;
CREATE POLICY "event_itinerary_items_delete_members"
  ON public.event_itinerary_items
  FOR DELETE
  TO authenticated
  USING (
    public.is_event_host(event_id, auth.uid())
    OR public.is_event_participant(event_id, auth.uid())
  );

-- ----------------------------------------------------------------------------
-- 5. Supabase Realtime Support
-- ----------------------------------------------------------------------------

ALTER TABLE public.event_itinerary_items REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'event_itinerary_items'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.event_itinerary_items;
    END IF;
  END IF;
END
$$;
