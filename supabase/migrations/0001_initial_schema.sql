-- ============================================================================
-- Migration: 0001_initial_schema.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   - 8 core tables matching the schema contract in .agents/rules/01-database-supabase.md
--   - Indexes, constraints, and strict private-circle RLS policies
--   - 6 core RPC functions (SECURITY DEFINER with auth.uid() / access verification)
--   - Auth trigger to auto-provision public.profiles on first Google OAuth sign-up
--   - Supabase Realtime publication registration
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Utility Functions (Random Code Generation)
-- ----------------------------------------------------------------------------

-- Generates an unambiguous uppercase alphanumeric code (32-char alphabet, zero modulo bias)
-- using built-in gen_random_uuid() bytes without external extension schema dependencies.
CREATE OR REPLACE FUNCTION public.generate_random_code(p_length INT)
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_alphabet CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes BYTEA := ''::BYTEA;
  v_result TEXT := '';
  v_idx INT;
BEGIN
  IF p_length IS NULL OR p_length <= 0 THEN
    RAISE EXCEPTION 'Code length must be a positive integer';
  END IF;

  WHILE octet_length(v_bytes) < p_length LOOP
    v_bytes := v_bytes || decode(replace(gen_random_uuid()::TEXT, '-', ''), 'hex');
  END LOOP;

  FOR v_idx IN 0..(p_length - 1) LOOP
    v_result := v_result || substr(v_alphabet, (get_byte(v_bytes, v_idx) % 32) + 1, 1);
  END LOOP;

  RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Core 8 Tables (Strict Schema Contract)
-- ----------------------------------------------------------------------------

-- 2.1 profiles
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NULL,
  friend_code TEXT NOT NULL UNIQUE,
  discord_user_id TEXT NULL UNIQUE,
  notification_prefs JSONB NOT NULL DEFAULT jsonb_build_object(
    'new_invite', true,
    'chat_message', true,
    'voting_deadline', true,
    'event_confirmed', true,
    'event_reminder', true
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2.2 device_tokens
CREATE TABLE public.device_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('fcm', 'web_push')),
  endpoint_or_token TEXT NOT NULL UNIQUE,
  subscription_payload JSONB NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2.3 friendships
CREATE TABLE public.friendships (
  user_a_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_b_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a_id, user_b_id),
  CONSTRAINT friendships_user_order_check CHECK (user_a_id < user_b_id),
  CONSTRAINT friendships_requester_valid_check CHECK (
    requester_id = user_a_id OR requester_id = user_b_id
  )
);

-- 2.4 events
CREATE TABLE public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('poll', 'instant')),
  status TEXT NOT NULL CHECK (status IN ('voting', 'confirmed', 'cancelled', 'ended')),
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  invite_code TEXT NOT NULL UNIQUE DEFAULT public.generate_random_code(10),
  date_range_start DATE NULL,
  date_range_end DATE NULL,
  min_participants INT NULL CHECK (min_participants IS NULL OR min_participants > 0),
  target_participants INT NULL CHECK (target_participants IS NULL OR target_participants > 0),
  max_participants INT NULL CHECK (max_participants IS NULL OR max_participants > 0),
  expected_duration_minutes INT NULL CHECK (
    expected_duration_minutes IS NULL OR expected_duration_minutes > 0
  ),
  voting_deadline TIMESTAMPTZ NULL,
  final_start_at TIMESTAMPTZ NULL,
  final_end_at TIMESTAMPTZ NULL,
  reminder_offsets_minutes INT[] NOT NULL DEFAULT '{}',
  sent_reminder_offsets INT[] NOT NULL DEFAULT '{}',
  discord_thread_id TEXT NULL,
  CONSTRAINT events_date_range_check CHECK (
    date_range_start IS NULL OR date_range_end IS NULL OR date_range_end >= date_range_start
  ),
  CONSTRAINT events_final_time_check CHECK (
    final_start_at IS NULL OR final_end_at IS NULL OR final_end_at > final_start_at
  ),
  CONSTRAINT events_min_target_check CHECK (
    min_participants IS NULL OR target_participants IS NULL OR target_participants >= min_participants
  ),
  CONSTRAINT events_min_max_check CHECK (
    min_participants IS NULL OR max_participants IS NULL OR max_participants >= min_participants
  )
);

-- 2.5 event_participants
CREATE TABLE public.event_participants (
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('host', 'member')),
  rsvp_status TEXT NOT NULL DEFAULT 'invited' CHECK (rsvp_status IN ('invited', 'joined', 'declined')),
  is_muted BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);

-- 2.6 event_availabilities
CREATE TABLE public.event_availabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT event_availabilities_time_order_check CHECK (end_at > start_at),
  CONSTRAINT event_availabilities_participant_fk FOREIGN KEY (event_id, user_id)
    REFERENCES public.event_participants(event_id, user_id) ON DELETE CASCADE
);

-- 2.7 user_default_availabilities (reserved for future personal presets)
CREATE TABLE public.user_default_availabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day_of_week SMALLINT NULL CHECK (day_of_week IS NULL OR (day_of_week >= 0 AND day_of_week <= 6)),
  specific_date DATE NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  CONSTRAINT user_default_availabilities_time_order_check CHECK (end_time > start_time),
  CONSTRAINT user_default_availabilities_scope_check CHECK (
    num_nonnulls(day_of_week, specific_date) = 1
  )
);

-- 2.8 event_messages
CREATE TABLE public.event_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  sender_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  msg_type TEXT NOT NULL DEFAULT 'text' CHECK (msg_type IN ('text', 'system')),
  content TEXT NOT NULL CHECK (char_length(trim(content)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT event_messages_sender_type_check CHECK (
    (msg_type = 'text' AND sender_id IS NOT NULL) OR (msg_type = 'system')
  )
);

-- ----------------------------------------------------------------------------
-- 3. Indexes
-- ----------------------------------------------------------------------------

CREATE INDEX idx_device_tokens_user_id
  ON public.device_tokens (user_id);

CREATE INDEX idx_friendships_user_b_id
  ON public.friendships (user_b_id);

CREATE INDEX idx_friendships_status
  ON public.friendships (status);

CREATE INDEX idx_events_host_id
  ON public.events (host_id);

CREATE INDEX idx_events_poll_deadline
  ON public.events (voting_deadline)
  WHERE mode = 'poll' AND status = 'voting' AND voting_deadline IS NOT NULL;

CREATE INDEX idx_events_confirmed_start
  ON public.events (final_start_at)
  WHERE status = 'confirmed' AND final_start_at IS NOT NULL;

CREATE INDEX idx_event_participants_user_id
  ON public.event_participants (user_id, event_id);

CREATE INDEX idx_event_participants_event_rsvp
  ON public.event_participants (event_id, rsvp_status);

CREATE INDEX idx_event_availabilities_event_user
  ON public.event_availabilities (event_id, user_id);

CREATE INDEX idx_event_availabilities_event_time
  ON public.event_availabilities (event_id, start_at, end_at);

CREATE INDEX idx_user_default_availabilities_user_id
  ON public.user_default_availabilities (user_id);

CREATE INDEX idx_event_messages_event_created
  ON public.event_messages (event_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 4. Triggers (Auth Profile Provisioning, Event Host Enrollment, Guardrails)
-- ----------------------------------------------------------------------------

-- Generates a unique 8-character friend_code for public.profiles.
CREATE OR REPLACE FUNCTION public.generate_unique_friend_code()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT;
  v_attempts INT := 0;
BEGIN
  LOOP
    v_attempts := v_attempts + 1;
    v_code := public.generate_random_code(8);

    IF NOT EXISTS (
      SELECT 1 FROM public.profiles WHERE friend_code = v_code
    ) THEN
      RETURN v_code;
    END IF;

    IF v_attempts >= 20 THEN
      RAISE EXCEPTION 'Failed to generate unique friend_code after 20 attempts';
    END IF;
  END LOOP;
END;
$$;

-- Automatically creates a public.profiles row on first Google OAuth sign-up.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_display_name TEXT;
  v_avatar_url TEXT;
BEGIN
  v_display_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    '新朋友'
  );

  v_avatar_url := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'picture'), '')
  );

  INSERT INTO public.profiles (
    id,
    display_name,
    avatar_url,
    friend_code,
    notification_prefs
  )
  VALUES (
    NEW.id,
    v_display_name,
    v_avatar_url,
    public.generate_unique_friend_code(),
    jsonb_build_object(
      'new_invite', true,
      'chat_message', true,
      'voting_deadline', true,
      'event_confirmed', true,
      'event_reminder', true
    )
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Automatically enrolls the event host as a joined host in event_participants.
CREATE OR REPLACE FUNCTION public.handle_event_created()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.event_participants (
    event_id,
    user_id,
    role,
    rsvp_status,
    is_muted
  )
  VALUES (
    NEW.id,
    NEW.host_id,
    'host',
    'joined',
    FALSE
  )
  ON CONFLICT (event_id, user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_event_created
  AFTER INSERT ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_event_created();

-- Prevents direct client UPDATEs from escalating role or bypassing instant capacity RPCs.
CREATE OR REPLACE FUNCTION public.guard_event_participant_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_mode TEXT;
BEGIN
  -- Allow privileged RPCs and service_role operations.
  IF current_setting('app.bypass_participant_guard', true) = 'on'
     OR current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Cannot modify event_id, user_id, or role directly';
  END IF;

  IF NEW.rsvp_status = 'joined' AND OLD.rsvp_status IS DISTINCT FROM 'joined' THEN
    SELECT mode INTO v_event_mode
    FROM public.events
    WHERE id = NEW.event_id;

    IF v_event_mode = 'instant' THEN
      RAISE EXCEPTION 'Instant events must be joined via join_instant_event RPC';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER before_event_participant_update
  BEFORE UPDATE ON public.event_participants
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_event_participant_update();

-- Keep device_tokens.updated_at fresh on updates.
CREATE OR REPLACE FUNCTION public.touch_device_token_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER before_device_token_update
  BEFORE UPDATE ON public.device_tokens
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_device_token_updated_at();

-- ----------------------------------------------------------------------------
-- 5. RLS Helper Functions (SECURITY DEFINER to prevent policy recursion)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_event_participant(
  p_event_id UUID,
  p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_participants
    WHERE event_id = p_event_id
      AND user_id = p_user_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_event_host(
  p_event_id UUID,
  p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.events
    WHERE id = p_event_id
      AND host_id = p_user_id
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_profile(
  p_target_user_id UUID,
  p_viewer_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_viewer_id IS NOT NULL
    AND (
      p_target_user_id = p_viewer_id
      OR EXISTS (
        SELECT 1
        FROM public.friendships f
        WHERE (f.user_a_id = LEAST(p_viewer_id, p_target_user_id)
           AND f.user_b_id = GREATEST(p_viewer_id, p_target_user_id))
      )
      OR EXISTS (
        SELECT 1
        FROM public.event_participants ep_viewer
        JOIN public.event_participants ep_target
          ON ep_viewer.event_id = ep_target.event_id
        WHERE ep_viewer.user_id = p_viewer_id
          AND ep_target.user_id = p_target_user_id
      )
    );
$$;

-- ----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Policies
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_availabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_default_availabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_messages ENABLE ROW LEVEL SECURITY;

-- 6.1 profiles
CREATE POLICY "profiles_select_circle"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (public.can_view_profile(id, auth.uid()));

CREATE POLICY "profiles_update_self"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- 6.2 device_tokens
CREATE POLICY "device_tokens_select_self"
  ON public.device_tokens
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "device_tokens_insert_self"
  ON public.device_tokens
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "device_tokens_update_self"
  ON public.device_tokens
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "device_tokens_delete_self"
  ON public.device_tokens
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- 6.3 friendships
CREATE POLICY "friendships_select_involved"
  ON public.friendships
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_a_id OR auth.uid() = user_b_id);

CREATE POLICY "friendships_insert_requester"
  ON public.friendships
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (auth.uid() = user_a_id OR auth.uid() = user_b_id)
    AND requester_id = auth.uid()
    AND status = 'pending'
  );

CREATE POLICY "friendships_update_accept_recipient"
  ON public.friendships
  FOR UPDATE
  TO authenticated
  USING (
    (auth.uid() = user_a_id OR auth.uid() = user_b_id)
    AND requester_id <> auth.uid()
    AND status = 'pending'
  )
  WITH CHECK (
    (auth.uid() = user_a_id OR auth.uid() = user_b_id)
    AND requester_id <> auth.uid()
    AND status = 'accepted'
  );

CREATE POLICY "friendships_delete_involved"
  ON public.friendships
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_a_id OR auth.uid() = user_b_id);

-- 6.4 events
CREATE POLICY "events_select_participants"
  ON public.events
  FOR SELECT
  TO authenticated
  USING (
    host_id = auth.uid()
    OR public.is_event_participant(id, auth.uid())
  );

CREATE POLICY "events_insert_host"
  ON public.events
  FOR INSERT
  TO authenticated
  WITH CHECK (host_id = auth.uid());

CREATE POLICY "events_update_host"
  ON public.events
  FOR UPDATE
  TO authenticated
  USING (host_id = auth.uid())
  WITH CHECK (host_id = auth.uid());

CREATE POLICY "events_delete_host"
  ON public.events
  FOR DELETE
  TO authenticated
  USING (host_id = auth.uid());

-- 6.5 event_participants
CREATE POLICY "event_participants_select_members"
  ON public.event_participants
  FOR SELECT
  TO authenticated
  USING (public.is_event_participant(event_id, auth.uid()));

CREATE POLICY "event_participants_insert_by_host"
  ON public.event_participants
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_event_host(event_id, auth.uid())
    AND role = 'member'
    AND rsvp_status = 'invited'
  );

CREATE POLICY "event_participants_update_self"
  ON public.event_participants
  FOR UPDATE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND public.is_event_participant(event_id, auth.uid())
  )
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_event_participant(event_id, auth.uid())
  );

CREATE POLICY "event_participants_delete_self_or_host"
  ON public.event_participants
  FOR DELETE
  TO authenticated
  USING (
    (user_id = auth.uid() AND NOT public.is_event_host(event_id, auth.uid()))
    OR (public.is_event_host(event_id, auth.uid()) AND user_id <> auth.uid())
  );

-- 6.6 event_availabilities
CREATE POLICY "event_availabilities_select_members"
  ON public.event_availabilities
  FOR SELECT
  TO authenticated
  USING (public.is_event_participant(event_id, auth.uid()));

CREATE POLICY "event_availabilities_insert_self"
  ON public.event_availabilities
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_event_participant(event_id, auth.uid())
  );

CREATE POLICY "event_availabilities_update_self"
  ON public.event_availabilities
  FOR UPDATE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND public.is_event_participant(event_id, auth.uid())
  )
  WITH CHECK (
    user_id = auth.uid()
    AND public.is_event_participant(event_id, auth.uid())
  );

CREATE POLICY "event_availabilities_delete_self"
  ON public.event_availabilities
  FOR DELETE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND public.is_event_participant(event_id, auth.uid())
  );

-- 6.7 user_default_availabilities
CREATE POLICY "user_default_availabilities_select_self"
  ON public.user_default_availabilities
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "user_default_availabilities_insert_self"
  ON public.user_default_availabilities
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "user_default_availabilities_update_self"
  ON public.user_default_availabilities
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "user_default_availabilities_delete_self"
  ON public.user_default_availabilities
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- 6.8 event_messages
CREATE POLICY "event_messages_select_members"
  ON public.event_messages
  FOR SELECT
  TO authenticated
  USING (public.is_event_participant(event_id, auth.uid()));

CREATE POLICY "event_messages_insert_member_text"
  ON public.event_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_event_participant(event_id, auth.uid())
    AND sender_id = auth.uid()
    AND msg_type = 'text'
  );

-- ----------------------------------------------------------------------------
-- 7. Core 6 RPC Functions
-- ----------------------------------------------------------------------------

-- 7.1 preview_event_by_code(code)
-- Returns only safe preview metadata (title, location, mode, host nickname, participant count).
-- Never leaks participant lists, notes, or chat messages.
CREATE OR REPLACE FUNCTION public.preview_event_by_code(code TEXT)
RETURNS TABLE (
  title TEXT,
  location TEXT,
  mode TEXT,
  host_display_name TEXT,
  participant_count INT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    e.title,
    e.location,
    e.mode,
    COALESCE(p.display_name, '主揪') AS host_display_name,
    (
      SELECT COUNT(*)::INT
      FROM public.event_participants ep
      WHERE ep.event_id = e.id
        AND ep.rsvp_status = 'joined'
    ) AS participant_count
  FROM public.events e
  LEFT JOIN public.profiles p ON p.id = e.host_id
  WHERE e.invite_code = trim(code)
    AND e.status NOT IN ('cancelled', 'ended')
  LIMIT 1;
$$;

-- 7.2 join_event_by_code(code)
-- Verifies invite_code, adds caller to event_participants (checking instant capacity),
-- and inserts a system chat message. Returns the joined event_id.
CREATE OR REPLACE FUNCTION public.join_event_by_code(code TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_event public.events%ROWTYPE;
  v_existing_status TEXT;
  v_joined_count INT;
  v_display_name TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE invite_code = trim(code)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invite code';
  END IF;

  IF v_event.status IN ('cancelled', 'ended') THEN
    RAISE EXCEPTION 'Event is no longer active';
  END IF;

  SELECT rsvp_status
  INTO v_existing_status
  FROM public.event_participants
  WHERE event_id = v_event.id
    AND user_id = v_user_id;

  IF v_existing_status = 'joined' THEN
    RETURN v_event.id;
  END IF;

  IF v_event.mode = 'instant' AND v_event.max_participants IS NOT NULL THEN
    SELECT COUNT(*)::INT
    INTO v_joined_count
    FROM public.event_participants
    WHERE event_id = v_event.id
      AND rsvp_status = 'joined';

    IF v_joined_count >= v_event.max_participants THEN
      RAISE EXCEPTION 'Event has reached maximum capacity';
    END IF;
  END IF;

  PERFORM set_config('app.bypass_participant_guard', 'on', true);

  INSERT INTO public.event_participants (
    event_id,
    user_id,
    role,
    rsvp_status,
    is_muted,
    joined_at
  )
  VALUES (
    v_event.id,
    v_user_id,
    'member',
    'joined',
    FALSE,
    now()
  )
  ON CONFLICT (event_id, user_id)
  DO UPDATE SET
    rsvp_status = 'joined',
    joined_at = now();

  SELECT COALESCE(NULLIF(trim(display_name), ''), '新成員')
  INTO v_display_name
  FROM public.profiles
  WHERE id = v_user_id;

  INSERT INTO public.event_messages (
    event_id,
    sender_id,
    msg_type,
    content
  )
  VALUES (
    v_event.id,
    NULL,
    'system',
    v_display_name || ' 透過邀請連結加入了活動'
  );

  RETURN v_event.id;
END;
$$;

-- 7.3 join_instant_event(event_id)
-- Locks the event row with SELECT ... FOR UPDATE to prevent overbooking,
-- checks max_participants, marks caller as joined, and inserts a system message.
CREATE OR REPLACE FUNCTION public.join_instant_event(event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_event public.events%ROWTYPE;
  v_existing_status TEXT;
  v_joined_count INT;
  v_display_name TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = join_instant_event.event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  IF v_event.mode <> 'instant' THEN
    RAISE EXCEPTION 'Target event is not an instant event';
  END IF;

  IF v_event.status IN ('cancelled', 'ended') THEN
    RAISE EXCEPTION 'Event is no longer active';
  END IF;

  -- Enforce private-circle social boundary: direct join by event_id requires existing invitation/membership.
  SELECT rsvp_status
  INTO v_existing_status
  FROM public.event_participants
  WHERE event_participants.event_id = v_event.id
    AND user_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forbidden: you are not invited to this event';
  END IF;

  IF v_existing_status = 'joined' THEN
    SELECT COUNT(*)::INT
    INTO v_joined_count
    FROM public.event_participants
    WHERE event_participants.event_id = v_event.id
      AND rsvp_status = 'joined';

    RETURN jsonb_build_object(
      'event_id', v_event.id,
      'joined_count', v_joined_count,
      'max_participants', v_event.max_participants,
      'is_full', (v_event.max_participants IS NOT NULL AND v_joined_count >= v_event.max_participants)
    );
  END IF;

  SELECT COUNT(*)::INT
  INTO v_joined_count
  FROM public.event_participants
  WHERE event_participants.event_id = v_event.id
    AND rsvp_status = 'joined';

  IF v_event.max_participants IS NOT NULL AND v_joined_count >= v_event.max_participants THEN
    RAISE EXCEPTION 'Event has reached maximum capacity';
  END IF;

  PERFORM set_config('app.bypass_participant_guard', 'on', true);

  UPDATE public.event_participants
  SET
    rsvp_status = 'joined',
    joined_at = now()
  WHERE event_participants.event_id = v_event.id
    AND user_id = v_user_id;

  v_joined_count := v_joined_count + 1;

  SELECT COALESCE(NULLIF(trim(display_name), ''), '成員')
  INTO v_display_name
  FROM public.profiles
  WHERE id = v_user_id;

  INSERT INTO public.event_messages (
    event_id,
    sender_id,
    msg_type,
    content
  )
  VALUES (
    v_event.id,
    NULL,
    'system',
    v_display_name || ' 已 +1 報名參加活動'
  );

  RETURN jsonb_build_object(
    'event_id', v_event.id,
    'joined_count', v_joined_count,
    'max_participants', v_event.max_participants,
    'is_full', (v_event.max_participants IS NOT NULL AND v_joined_count >= v_event.max_participants)
  );
END;
$$;

-- 7.4 replace_my_availabilities(event_id, slots JSONB)
-- Atomically replaces all availability intervals for the authenticated user on a poll event.
-- Expected slots JSONB format: [{"start_at": "ISO-UTC", "end_at": "ISO-UTC"}, ...]
CREATE OR REPLACE FUNCTION public.replace_my_availabilities(
  event_id UUID,
  slots JSONB
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_event public.events%ROWTYPE;
  v_inserted_count INT := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF slots IS NULL OR jsonb_typeof(slots) <> 'array' THEN
    RAISE EXCEPTION 'slots must be a JSON array';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = replace_my_availabilities.event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  IF v_event.mode <> 'poll' THEN
    RAISE EXCEPTION 'Availabilities can only be submitted for poll events';
  END IF;

  IF v_event.status <> 'voting' THEN
    RAISE EXCEPTION 'Voting is closed for this event';
  END IF;

  IF NOT public.is_event_participant(v_event.id, v_user_id) THEN
    RAISE EXCEPTION 'Forbidden: you are not a participant of this event';
  END IF;

  DELETE FROM public.event_availabilities
  WHERE event_availabilities.event_id = v_event.id
    AND user_id = v_user_id;

  IF jsonb_array_length(slots) > 0 THEN
    IF EXISTS (
      SELECT 1
      FROM jsonb_to_recordset(slots) AS s(start_at TIMESTAMPTZ, end_at TIMESTAMPTZ)
      WHERE s.start_at IS NULL OR s.end_at IS NULL OR s.end_at <= s.start_at
    ) THEN
      RAISE EXCEPTION 'Each availability slot must have valid start_at and end_at with end_at > start_at';
    END IF;

    INSERT INTO public.event_availabilities (
      event_id,
      user_id,
      start_at,
      end_at
    )
    SELECT
      v_event.id,
      v_user_id,
      s.start_at,
      s.end_at
    FROM jsonb_to_recordset(slots) AS s(start_at TIMESTAMPTZ, end_at TIMESTAMPTZ);

    GET DIAGNOSTICS v_inserted_count = ROW_COUNT;

    PERFORM set_config('app.bypass_participant_guard', 'on', true);

    UPDATE public.event_participants
    SET
      rsvp_status = 'joined',
      joined_at = now()
    WHERE event_participants.event_id = v_event.id
      AND user_id = v_user_id
      AND rsvp_status = 'invited';
  END IF;

  RETURN v_inserted_count;
END;
$$;

-- 7.5 finalize_poll_event(event_id, start_at, end_at)
-- Host-only RPC to lock a poll event as confirmed and emit a system chat message.
CREATE OR REPLACE FUNCTION public.finalize_poll_event(
  event_id UUID,
  start_at TIMESTAMPTZ,
  end_at TIMESTAMPTZ
)
RETURNS public.events
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_event public.events%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF start_at IS NULL OR end_at IS NULL OR end_at <= start_at THEN
    RAISE EXCEPTION 'Invalid time range: end_at must be greater than start_at';
  END IF;

  SELECT *
  INTO v_event
  FROM public.events
  WHERE id = finalize_poll_event.event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  IF v_event.host_id <> v_user_id THEN
    RAISE EXCEPTION 'Forbidden: only the event host can finalize this poll';
  END IF;

  IF v_event.mode <> 'poll' THEN
    RAISE EXCEPTION 'Only poll events can be finalized';
  END IF;

  IF v_event.status <> 'voting' THEN
    RAISE EXCEPTION 'Event is not currently in voting status';
  END IF;

  UPDATE public.events
  SET
    status = 'confirmed',
    final_start_at = finalize_poll_event.start_at,
    final_end_at = finalize_poll_event.end_at
  WHERE id = v_event.id
  RETURNING * INTO v_event;

  INSERT INTO public.event_messages (
    event_id,
    sender_id,
    msg_type,
    content
  )
  VALUES (
    v_event.id,
    NULL,
    'system',
    '主揪已拍板定案，活動正式成團！'
  );

  RETURN v_event;
END;
$$;

-- 7.6 get_event_heatmap(event_id)
-- Splits all participant availability intervals into aligned 30-minute UTC slots,
-- returning each slot's start/end, unique available participant count, and user_ids[].
CREATE OR REPLACE FUNCTION public.get_event_heatmap(event_id UUID)
RETURNS TABLE (
  slot_start TIMESTAMPTZ,
  slot_end TIMESTAMPTZ,
  available_count INT,
  user_ids UUID[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
    IF auth.uid() IS NULL OR NOT public.is_event_participant(get_event_heatmap.event_id, auth.uid()) THEN
      RAISE EXCEPTION 'Forbidden: you are not a participant of this event';
    END IF;
  END IF;

  RETURN QUERY
  WITH expanded_slots AS (
    SELECT
      gs AS bucket_start,
      gs + INTERVAL '30 minutes' AS bucket_end,
      a.user_id
    FROM public.event_availabilities a
    CROSS JOIN LATERAL generate_series(
      date_bin('30 minutes', a.start_at, TIMESTAMPTZ '2000-01-01 00:00:00+00'),
      a.end_at - INTERVAL '1 microsecond',
      INTERVAL '30 minutes'
    ) AS gs
    WHERE a.event_id = get_event_heatmap.event_id
  )
  SELECT
    es.bucket_start AS slot_start,
    es.bucket_end AS slot_end,
    COUNT(DISTINCT es.user_id)::INT AS available_count,
    ARRAY_AGG(DISTINCT es.user_id ORDER BY es.user_id) AS user_ids
  FROM expanded_slots es
  GROUP BY es.bucket_start, es.bucket_end
  ORDER BY es.bucket_start ASC;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Function Execute Permissions
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.generate_random_code(INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_random_code(INT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.generate_unique_friend_code() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_unique_friend_code() TO service_role;

REVOKE ALL ON FUNCTION public.is_event_participant(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_event_participant(UUID, UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_event_host(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_event_host(UUID, UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_view_profile(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_profile(UUID, UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.preview_event_by_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_event_by_code(TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.join_event_by_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_event_by_code(TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.join_instant_event(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_instant_event(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.replace_my_availabilities(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.replace_my_availabilities(UUID, JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.finalize_poll_event(UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_poll_event(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_event_heatmap(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_event_heatmap(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. Supabase Realtime Publication
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'event_messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.event_messages;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'event_participants'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.event_participants;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'event_availabilities'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.event_availabilities;
    END IF;
  END IF;
END
$$;
