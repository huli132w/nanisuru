-- ============================================================================
-- Migration: 0006_itinerary_structured_time.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   - Adds structured nullable schedule columns (item_date, start_time, end_time)
--     to public.event_itinerary_items for accurate chronological sorting across years
--   - Retains existing time_label column for full backward compatibility
--   - Adds a composite schedule index for fast chronological reads
-- ============================================================================

ALTER TABLE public.event_itinerary_items
  ADD COLUMN IF NOT EXISTS item_date DATE NULL,
  ADD COLUMN IF NOT EXISTS start_time TIME NULL,
  ADD COLUMN IF NOT EXISTS end_time TIME NULL;

COMMENT ON COLUMN public.event_itinerary_items.item_date IS
  'Optional local date (YYYY-MM-DD) for chronological sorting of itinerary items.';
COMMENT ON COLUMN public.event_itinerary_items.start_time IS
  'Optional local start time (HH:MM) of the itinerary item.';
COMMENT ON COLUMN public.event_itinerary_items.end_time IS
  'Optional local end time (HH:MM) of the itinerary item.';

CREATE INDEX IF NOT EXISTS idx_event_itinerary_items_event_schedule
  ON public.event_itinerary_items (
    event_id,
    item_date ASC NULLS LAST,
    start_time ASC NULLS LAST,
    created_at ASC
  );
