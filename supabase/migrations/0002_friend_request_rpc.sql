-- ============================================================================
-- Migration: 0002_friend_request_rpc.sql
-- Project: Nanisuru (Private Circle Student Group-Event App)
-- Description:
--   - Adds send_friend_request_by_code(code TEXT) SECURITY DEFINER RPC so
--     authenticated users can send a friend request by entering another user's
--     friend_code without relaxing profiles_select_circle RLS.
--   - If the target user has already sent a pending request to the caller,
--     entering their code automatically accepts the mutual friendship.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.send_friend_request_by_code(code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_code TEXT := upper(trim(COALESCE(code, '')));
  v_target_id UUID;
  v_target_name TEXT;
  v_user_a UUID;
  v_user_b UUID;
  v_existing public.friendships%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF char_length(v_code) = 0 THEN
    RAISE EXCEPTION 'Friend code is required';
  END IF;

  SELECT id, display_name
  INTO v_target_id, v_target_name
  FROM public.profiles
  WHERE upper(friend_code) = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Friend code not found';
  END IF;

  IF v_target_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot add yourself as a friend';
  END IF;

  v_user_a := LEAST(v_user_id, v_target_id);
  v_user_b := GREATEST(v_user_id, v_target_id);

  SELECT *
  INTO v_existing
  FROM public.friendships
  WHERE user_a_id = v_user_a
    AND user_b_id = v_user_b
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status = 'accepted' THEN
      RAISE EXCEPTION 'Already friends';
    END IF;

    IF v_existing.requester_id = v_user_id THEN
      RAISE EXCEPTION 'Friend request already sent';
    END IF;

    -- Mutual request: accept immediately.
    UPDATE public.friendships
    SET status = 'accepted'
    WHERE user_a_id = v_user_a
      AND user_b_id = v_user_b;

    RETURN jsonb_build_object(
      'status', 'accepted',
      'friend_id', v_target_id,
      'display_name', COALESCE(NULLIF(trim(v_target_name), ''), '好友')
    );
  END IF;

  INSERT INTO public.friendships (
    user_a_id,
    user_b_id,
    requester_id,
    status
  )
  VALUES (
    v_user_a,
    v_user_b,
    v_user_id,
    'pending'
  );

  RETURN jsonb_build_object(
    'status', 'pending',
    'friend_id', v_target_id,
    'display_name', COALESCE(NULLIF(trim(v_target_name), ''), '好友')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.send_friend_request_by_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_friend_request_by_code(TEXT) TO authenticated, service_role;
