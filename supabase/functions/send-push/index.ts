import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { isValidPushEventType, sendPushNotifications } from '../_shared/push.ts';

interface SendPushRequestBody {
  event_type?: unknown;
  event_id?: unknown;
  target_user_ids?: unknown;
  exclude_sender?: unknown;
  title?: unknown;
  body?: unknown;
  url?: unknown;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('[send-push] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  // 1. Authenticate caller JWT from Authorization header.
  const authHeader = req.headers.get('Authorization') ?? '';
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const jwt = bearerMatch?.[1]?.trim();

  if (!jwt) {
    return jsonResponse({ error: 'Missing Authorization Bearer token' }, 401);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: authError,
  } = await supabaseAdmin.auth.getUser(jwt);

  if (authError || !user) {
    return jsonResponse({ error: 'Invalid or expired JWT' }, 401);
  }

  // 2. Parse and validate request payload.
  let payload: SendPushRequestBody;
  try {
    payload = (await req.json()) as SendPushRequestBody;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  if (!isValidPushEventType(payload.event_type)) {
    return jsonResponse({ error: 'Invalid or unsupported event_type' }, 400);
  }

  if (typeof payload.event_id !== 'string' || !UUID_REGEX.test(payload.event_id.trim())) {
    return jsonResponse({ error: 'Invalid event_id' }, 400);
  }
  const eventId = payload.event_id.trim();

  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const body = typeof payload.body === 'string' ? payload.body.trim() : '';
  if (!title || !body) {
    return jsonResponse({ error: 'Both title and body are required' }, 400);
  }

  let targetUserIds: string[] | undefined;
  if (payload.target_user_ids !== undefined) {
    if (!Array.isArray(payload.target_user_ids)) {
      return jsonResponse({ error: 'target_user_ids must be an array of UUIDs' }, 400);
    }
    const validIds = payload.target_user_ids
      .filter((id): id is string => typeof id === 'string' && UUID_REGEX.test(id.trim()))
      .map((id) => id.trim());
    targetUserIds = [...new Set(validIds)];
  }

  const excludeSender = payload.exclude_sender !== false;
  const rawUrl = typeof payload.url === 'string' && payload.url.trim() ? payload.url.trim() : undefined;
  const safeUrl = rawUrl && rawUrl.startsWith('/') ? rawUrl : `/events/${eventId}`;

  // 3. Enforce private-circle boundary: caller MUST be a participant of event_id.
  const { data: membership, error: membershipError } = await supabaseAdmin
    .from('event_participants')
    .select('event_id, user_id')
    .eq('event_id', eventId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (membershipError) {
    console.error('[send-push] Membership check failed:', membershipError.message);
    return jsonResponse({ error: 'Failed to verify event membership' }, 500);
  }

  if (!membership) {
    return jsonResponse({ error: 'Forbidden: caller is not a participant of this event' }, 403);
  }

  // 4. Dispatch dual-channel push notifications via shared module.
  try {
    const result = await sendPushNotifications({
      supabaseAdmin,
      event_type: payload.event_type,
      event_id: eventId,
      target_user_ids: targetUserIds,
      exclude_user_id: excludeSender ? user.id : null,
      title: title.slice(0, 120),
      body: body.slice(0, 300),
      url: safeUrl,
    });

    return jsonResponse({ ok: true, result }, 200);
  } catch (err) {
    console.error('[send-push] Dispatch failed:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Push dispatch error' },
      500,
    );
  }
});
