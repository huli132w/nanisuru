import { createClient } from 'npm:@supabase/supabase-js@2';
import { constantTimeEqual, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { sendPushNotifications } from '../_shared/push.ts';

interface ExpiredPollEventRow {
  id: string;
  host_id: string;
  title: string;
  location: string;
  min_participants: number | null;
  target_participants: number | null;
  expected_duration_minutes: number | null;
  voting_deadline: string | null;
  deadline_notified_at: string | null;
}

interface ConfirmedReminderEventRow {
  id: string;
  title: string;
  location: string;
  final_start_at: string;
  reminder_offsets_minutes: number[] | null;
  sent_reminder_offsets: number[] | null;
}

interface HeatmapSlotRow {
  slot_start: string;
  slot_end: string;
  available_count: number;
  user_ids: string[] | null;
}

interface ContinuousWindowCandidate {
  startIso: string;
  endIso: string;
  continuousCount: number;
  totalSlotVotes: number;
  startMs: number;
}

const TAIPEI_TIMEZONE = 'Asia/Taipei';
const SLOT_MS = 30 * 60_000;

function formatTaipeiDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: TAIPEI_TIMEZONE,
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatTaipeiTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return formatTaipeiDateTime(startIso);
  }

  const dayFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TAIPEI_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const timeFmt = new Intl.DateTimeFormat('zh-TW', {
    timeZone: TAIPEI_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  if (dayFmt.format(start) === dayFmt.format(end)) {
    return `${formatTaipeiDateTime(startIso)}–${timeFmt.format(end)}`;
  }
  return `${formatTaipeiDateTime(startIso)} – ${formatTaipeiDateTime(endIso)}`;
}

function formatReminderLeadTime(offsetMinutes: number, actualRemainingMinutes: number): string {
  // Prefer actual remaining time when significantly shorter than the scheduled offset.
  const effective =
    actualRemainingMinutes > 0 && actualRemainingMinutes < offsetMinutes * 0.75
      ? Math.max(1, Math.round(actualRemainingMinutes))
      : offsetMinutes;

  if (effective >= 1440 && effective % 1440 === 0) {
    return `${effective / 1440} 天後`;
  }
  if (effective >= 60 && effective % 60 === 0) {
    return `${effective / 60} 小時後`;
  }
  if (effective >= 60) {
    const hours = Math.floor(effective / 60);
    const mins = effective % 60;
    return `${hours} 小時 ${mins} 分鐘後`;
  }
  return `${effective} 分鐘後`;
}

/**
 * Finds the best contiguous window spanning `expectedDurationMinutes` across 30-minute heatmap slots.
 * Score = count of unique users continuously available across EVERY slot in the window.
 * Tie-breakers: higher sum of slot counts, then earlier start time.
 */
function findBestContinuousWindow(
  slots: HeatmapSlotRow[],
  expectedDurationMinutes: number,
): ContinuousWindowCandidate | null {
  if (!slots.length || expectedDurationMinutes <= 0) return null;

  const normalized = slots
    .map((slot) => ({
      startMs: new Date(slot.slot_start).getTime(),
      endMs: new Date(slot.slot_end).getTime(),
      startIso: slot.slot_start,
      availableCount: slot.available_count,
      userIds: new Set(slot.user_ids ?? []),
    }))
    .filter((s) => Number.isFinite(s.startMs) && Number.isFinite(s.endMs))
    .sort((a, b) => a.startMs - b.startMs);

  const requiredSlots = Math.max(1, Math.ceil(expectedDurationMinutes / 30));
  if (normalized.length < requiredSlots) return null;

  let best: ContinuousWindowCandidate | null = null;

  for (let i = 0; i <= normalized.length - requiredSlots; i += 1) {
    let isContiguous = true;
    for (let k = 1; k < requiredSlots; k += 1) {
      const prev = normalized[i + k - 1];
      const curr = normalized[i + k];
      if (curr.startMs !== prev.endMs || curr.endMs - curr.startMs !== SLOT_MS) {
        isContiguous = false;
        break;
      }
    }
    if (!isContiguous) continue;

    // Intersect user_ids across all slots in this contiguous window.
    let intersection = new Set<string>(normalized[i].userIds);
    let totalSlotVotes = normalized[i].availableCount;

    for (let k = 1; k < requiredSlots; k += 1) {
      const nextSet = normalized[i + k].userIds;
      totalSlotVotes += normalized[i + k].availableCount;
      const filtered = new Set<string>();
      for (const uid of intersection) {
        if (nextSet.has(uid)) filtered.add(uid);
      }
      intersection = filtered;
      if (intersection.size === 0) break;
    }

    const continuousCount = intersection.size;
    if (continuousCount === 0) continue;

    const startMs = normalized[i].startMs;
    const endMs = startMs + expectedDurationMinutes * 60_000;
    const candidate: ContinuousWindowCandidate = {
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(endMs).toISOString(),
      continuousCount,
      totalSlotVotes,
      startMs,
    };

    if (
      !best ||
      candidate.continuousCount > best.continuousCount ||
      (candidate.continuousCount === best.continuousCount &&
        candidate.totalSlotVotes > best.totalSlotVotes) ||
      (candidate.continuousCount === best.continuousCount &&
        candidate.totalSlotVotes === best.totalSlotVotes &&
        candidate.startMs < best.startMs)
    ) {
      best = candidate;
    }
  }

  return best;
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  // 1. Verify CRON_SECRET header.
  const expectedSecret = Deno.env.get('CRON_SECRET')?.trim();
  const providedSecret = req.headers.get('x-cron-secret')?.trim() ?? '';

  if (!expectedSecret) {
    console.error('[cron-event-scheduler] CRON_SECRET is not configured');
    return jsonResponse({ error: 'CRON_SECRET not configured' }, 500);
  }

  if (!providedSecret || !constantTimeEqual(providedSecret, expectedSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('[cron-event-scheduler] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const summary = {
    executed_at: nowIso,
    polls_scanned: 0,
    polls_auto_confirmed: 0,
    polls_host_notified: 0,
    reminders_scanned: 0,
    reminders_sent: 0,
    errors: [] as string[],
  };

  // ==========================================================================
  // Task A: Scan expired poll events (mode = 'poll', status = 'voting')
  // ==========================================================================
  try {
    const { data: expiredPolls, error: pollQueryError } = await supabaseAdmin
      .from('events')
      .select(
        'id, host_id, title, location, min_participants, target_participants, expected_duration_minutes, voting_deadline, deadline_notified_at',
      )
      .eq('mode', 'poll')
      .eq('status', 'voting')
      .not('voting_deadline', 'is', null)
      .lte('voting_deadline', nowIso)
      .is('deadline_notified_at', null);

    if (pollQueryError) {
      throw new Error(`Expired polls query failed: ${pollQueryError.message}`);
    }

    const polls = (expiredPolls ?? []) as ExpiredPollEventRow[];
    summary.polls_scanned = polls.length;

    for (const poll of polls) {
      try {
        const hasThreshold =
          poll.min_participants !== null || poll.target_participants !== null;
        const hasFixedDuration =
          poll.expected_duration_minutes !== null && poll.expected_duration_minutes > 0;

        let autoConfirmCandidate: ContinuousWindowCandidate | null = null;
        let matchedTier: 'target' | 'min' | null = null;

        if (hasThreshold && hasFixedDuration) {
          const { data: heatmapData, error: heatmapError } = await supabaseAdmin.rpc(
            'get_event_heatmap',
            { event_id: poll.id },
          );

          if (heatmapError) {
            throw new Error(`get_event_heatmap(${poll.id}) failed: ${heatmapError.message}`);
          }

          const bestWindow = findBestContinuousWindow(
            (heatmapData ?? []) as HeatmapSlotRow[],
            poll.expected_duration_minutes!,
          );

          if (bestWindow) {
            // Priority 1: meets target_participants; Priority 2: meets min_participants.
            if (
              poll.target_participants !== null &&
              bestWindow.continuousCount >= poll.target_participants
            ) {
              autoConfirmCandidate = bestWindow;
              matchedTier = 'target';
            } else if (
              poll.min_participants !== null &&
              bestWindow.continuousCount >= poll.min_participants
            ) {
              autoConfirmCandidate = bestWindow;
              matchedTier = 'min';
            }
          }
        }

        if (autoConfirmCandidate && matchedTier) {
          // Atomically transition voting -> confirmed (guards against concurrent manual finalize).
          const { data: confirmedRow, error: updateError } = await supabaseAdmin
            .from('events')
            .update({
              status: 'confirmed',
              final_start_at: autoConfirmCandidate.startIso,
              final_end_at: autoConfirmCandidate.endIso,
              deadline_notified_at: nowIso,
            })
            .eq('id', poll.id)
            .eq('status', 'voting')
            .is('deadline_notified_at', null)
            .select('id')
            .maybeSingle();

          if (updateError) {
            throw new Error(`Auto-confirm update failed for ${poll.id}: ${updateError.message}`);
          }

          if (!confirmedRow) {
            continue;
          }

          const formattedRange = formatTaipeiTimeRange(
            autoConfirmCandidate.startIso,
            autoConfirmCandidate.endIso,
          );
          const tierLabel = matchedTier === 'target' ? '達期望人數' : '達必須人數';

          await supabaseAdmin.from('event_messages').insert({
            event_id: poll.id,
            sender_id: null,
            msg_type: 'system',
            content: `投票已截止，系統依最高票（${autoConfirmCandidate.continuousCount} 人有空，${tierLabel}）自動拍板：${formattedRange}，活動正式成團！`,
          });

          await sendPushNotifications({
            supabaseAdmin,
            event_type: 'event_confirmed',
            event_id: poll.id,
            title: '活動已自動成團！',
            body: `「${poll.title}」投票結算完成：${formattedRange}`,
            url: `/events/${poll.id}`,
          });

          summary.polls_auto_confirmed += 1;
        } else {
          // Cannot auto-confirm: mark deadline_notified_at first to prevent duplicate 5-min alerts.
          const { data: markedRow, error: markError } = await supabaseAdmin
            .from('events')
            .update({ deadline_notified_at: nowIso })
            .eq('id', poll.id)
            .eq('status', 'voting')
            .is('deadline_notified_at', null)
            .select('id')
            .maybeSingle();

          if (markError) {
            throw new Error(
              `Marking deadline_notified_at failed for ${poll.id}: ${markError.message}`,
            );
          }

          if (!markedRow) {
            continue;
          }

          const reasonText =
            !hasThreshold || !hasFixedDuration
              ? '投票已截止（未設自動成團門檻或活動時長未定），請主揪查看熱力圖並手動拍板定案。'
              : '投票已截止，目前尚無連續時段達到門檻人數，請主揪查看熱力圖並手動拍板定案。';

          await supabaseAdmin.from('event_messages').insert({
            event_id: poll.id,
            sender_id: null,
            msg_type: 'system',
            content: reasonText,
          });

          await sendPushNotifications({
            supabaseAdmin,
            event_type: 'voting_deadline',
            event_id: poll.id,
            target_user_ids: [poll.host_id],
            title: '投票已截止，請主揪手動拍板',
            body: `「${poll.title}」已到截止時間，點擊查看熱力圖並決定成團時段。`,
            url: `/events/${poll.id}`,
          });

          summary.polls_host_notified += 1;
        }
      } catch (pollErr) {
        const msg = pollErr instanceof Error ? pollErr.message : String(pollErr);
        console.error(`[cron-event-scheduler] Error handling poll ${poll.id}:`, msg);
        summary.errors.push(`poll:${poll.id}:${msg}`);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[cron-event-scheduler] Task A failed:', msg);
    summary.errors.push(`taskA:${msg}`);
  }

  // ==========================================================================
  // Task B: Scan confirmed events for pre-event reminders
  // ==========================================================================
  try {
    const { data: confirmedEvents, error: reminderQueryError } = await supabaseAdmin
      .from('events')
      .select('id, title, location, final_start_at, reminder_offsets_minutes, sent_reminder_offsets')
      .eq('status', 'confirmed')
      .not('final_start_at', 'is', null)
      .gt('final_start_at', nowIso);

    if (reminderQueryError) {
      throw new Error(`Reminder scan query failed: ${reminderQueryError.message}`);
    }

    const candidates = (confirmedEvents ?? []) as ConfirmedReminderEventRow[];
    summary.reminders_scanned = candidates.length;

    for (const ev of candidates) {
      try {
        const configuredOffsets = Array.isArray(ev.reminder_offsets_minutes)
          ? ev.reminder_offsets_minutes
          : [];
        if (configuredOffsets.length === 0) continue;

        const sentSet = new Set<number>(
          Array.isArray(ev.sent_reminder_offsets) ? ev.sent_reminder_offsets : [],
        );
        const startMs = new Date(ev.final_start_at).getTime();
        if (!Number.isFinite(startMs) || startMs <= nowMs) continue;

        const dueOffsets = configuredOffsets.filter((offset) => {
          if (typeof offset !== 'number' || offset <= 0) return false;
          if (sentSet.has(offset)) return false;
          const triggerAtMs = startMs - offset * 60_000;
          return nowMs >= triggerAtMs;
        });

        if (dueOffsets.length === 0) continue;

        const nextSentOffsets = [...new Set([...sentSet, ...dueOffsets])].sort((a, b) => b - a);

        // Persist sent_reminder_offsets immediately to guard against duplicate reminders.
        const { error: updateSentError } = await supabaseAdmin
          .from('events')
          .update({ sent_reminder_offsets: nextSentOffsets })
          .eq('id', ev.id)
          .eq('status', 'confirmed');

        if (updateSentError) {
          throw new Error(
            `Failed to update sent_reminder_offsets for ${ev.id}: ${updateSentError.message}`,
          );
        }

        const mostImmediateOffset = Math.min(...dueOffsets);
        const remainingMinutes = (startMs - nowMs) / 60_000;
        const leadLabel = formatReminderLeadTime(mostImmediateOffset, remainingMinutes);
        const formattedStart = formatTaipeiDateTime(ev.final_start_at);
        const locationSuffix = ev.location?.trim() ? `・${ev.location.trim()}` : '';

        await sendPushNotifications({
          supabaseAdmin,
          event_type: 'event_reminder',
          event_id: ev.id,
          title: `行前提醒：${ev.title}`,
          body: `活動將於 ${leadLabel}開始（${formattedStart}${locationSuffix}）`,
          url: `/events/${ev.id}`,
        });

        summary.reminders_sent += 1;
      } catch (remErr) {
        const msg = remErr instanceof Error ? remErr.message : String(remErr);
        console.error(`[cron-event-scheduler] Error handling reminder ${ev.id}:`, msg);
        summary.errors.push(`reminder:${ev.id}:${msg}`);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[cron-event-scheduler] Task B failed:', msg);
    summary.errors.push(`taskB:${msg}`);
  }

  return jsonResponse({ ok: true, summary }, 200);
});
