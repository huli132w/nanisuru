import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import {
  AvailabilityEditorSection,
  type MyAvailabilityRow,
} from '../components/event/AvailabilityEditorSection';
import { EditEventModal } from '../components/event/EditEventModal';
import type { EventMessageRow } from '../components/event/EventChatSection';
import { FinalizePollSection } from '../components/event/FinalizePollSection';
import {
  PollHeatmapSection,
  type EventMemberProfile,
  type HeatmapSlot,
} from '../components/event/PollHeatmapSection';
import {
  BellIcon,
  BellOffIcon,
  BoltIcon,
  CalendarIcon,
  ChatIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  CopyIcon,
  EditIcon,
  ItineraryIcon,
  MapPinIcon,
  PollIcon,
  UsersIcon,
  WalletIcon,
} from '../components/Icons';
import { LinkifiedText } from '../components/LinkifiedText';
import { useAuth } from '../contexts/AuthContext';
import { getChatLastReadAt } from '../lib/chatReadState';
import {
  formatDateRange,
  formatDeadlineCountdown,
  formatDurationMinutes,
  formatTimeRange,
  toLocalDateTimeInputValue,
} from '../lib/datetime';
import {
  fetchEventItineraryItems,
  formatCurrency,
  formatItineraryTimeDisplay,
  sortItineraryItems,
  sumItineraryCost,
  type EventItineraryItem,
} from '../lib/itinerary';
import { fetchCircleProfilesByIds } from '../lib/profile';
import { supabase } from '../lib/supabase';
import type { Tables } from '../types/database.types';

type EventRow = Tables<'events'>;

function translateInstantJoinError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('maximum capacity')) {
    return '哎呀！名額剛被搶光了，活動已自動鎖團。';
  }
  if (lower.includes('no longer active')) {
    return '此活動已結束或取消，無法再報名。';
  }
  if (lower.includes('not invited')) {
    return '你尚未受邀參加此活動，請透過邀請連結加入。';
  }
  return `報名失敗：${message}`;
}

export function EventDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, profile } = useAuth();

  const [event, setEvent] = useState<EventRow | null>(null);
  const [hostProfile, setHostProfile] = useState<{
    id: string;
    display_name: string;
    avatar_url: string | null;
  } | null>(null);
  const [participants, setParticipants] = useState<EventMemberProfile[]>([]);
  const [heatmapSlots, setHeatmapSlots] = useState<HeatmapSlot[]>([]);
  const [myAvailabilities, setMyAvailabilities] = useState<MyAvailabilityRow[]>([]);
  const [messages, setMessages] = useState<EventMessageRow[]>([]);
  const [itineraryItems, setItineraryItems] = useState<EventItineraryItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedInviteCode, setCopiedInviteCode] = useState(false);

  // Mute toggle state
  const [togglingMute, setTogglingMute] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Instant RSVP state
  const [rsvpBusy, setRsvpBusy] = useState(false);

  // Host event edit modal state
  const [editModalOpen, setEditModalOpen] = useState(false);

  // Host manual finalization controlled inputs
  const [finalizeStart, setFinalizeStart] = useState('');
  const [finalizeEnd, setFinalizeEnd] = useState('');
  const finalizeSectionRef = useRef<HTMLDivElement | null>(null);

  const loadEventRow = useCallback(async () => {
    if (!id) return null;
    const { data, error } = await supabase
      .from('events')
      .select(
        `
          *,
          host:profiles!events_host_id_fkey (
            id,
            display_name,
            avatar_url
          )
        `,
      )
      .eq('id', id)
      .maybeSingle();

    if (error || !data) {
      if (error) setLoadError(`無法載入活動資訊：${error.message}`);
      return null;
    }

    const { host, ...eventData } = data;
    const resolvedHost = Array.isArray(host) ? host[0] ?? null : host;
    setEvent(eventData);
    setHostProfile(resolvedHost);
    return eventData;
  }, [id]);

  const loadParticipants = useCallback(async () => {
    if (!id) return;
    const { data, error } = await supabase
      .from('event_participants')
      .select('user_id, role, rsvp_status, is_muted')
      .eq('event_id', id)
      .order('joined_at', { ascending: true });

    if (error || !data) return;

    const userIds = Array.from(new Set(data.map((row) => row.user_id)));
    const { data: profilesData } = await fetchCircleProfilesByIds(userIds);
    const profileMap = new Map(profilesData.map((p) => [p.id, p]));

    const mapped: EventMemberProfile[] = data.map((row) => {
      const p = profileMap.get(row.user_id);
      return {
        user_id: row.user_id,
        role: row.role,
        rsvp_status: row.rsvp_status,
        is_muted: row.is_muted,
        display_name: p?.display_name?.trim() || '成員',
        avatar_url: p?.avatar_url ?? null,
        bio: p?.bio ?? '',
      };
    });
    setParticipants(mapped);
  }, [id]);

  const loadPollData = useCallback(async () => {
    if (!id || !user) return;
    const [heatmapRes, myAvailRes] = await Promise.all([
      supabase.rpc('get_event_heatmap', { event_id: id }),
      supabase
        .from('event_availabilities')
        .select('id, start_at, end_at')
        .eq('event_id', id)
        .eq('user_id', user.id)
        .order('start_at', { ascending: true }),
    ]);

    if (!heatmapRes.error && heatmapRes.data) {
      setHeatmapSlots(heatmapRes.data);
    }
    if (!myAvailRes.error && myAvailRes.data) {
      setMyAvailabilities(myAvailRes.data);
    }
  }, [id, user]);

  const loadMessages = useCallback(async () => {
    if (!id) return;
    const { data, error } = await supabase
      .from('event_messages')
      .select('*')
      .eq('event_id', id)
      .order('created_at', { ascending: true })
      .limit(200);

    if (!error && data) {
      setMessages(data);
    }
  }, [id]);

  const loadItinerary = useCallback(async () => {
    if (!id) return;
    const { data, errorMessage } = await fetchEventItineraryItems(id);
    if (!errorMessage) {
      setItineraryItems(data);
    }
  }, [id]);

  // Initial load
  useEffect(() => {
    let active = true;

    async function loadAll() {
      if (!id || !user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError(null);
      try {
        const fetchedEvent = await loadEventRow();
        if (!active || !fetchedEvent) return;

        // Pre-populate finalize inputs if host on a voting poll event
        if (fetchedEvent.mode === 'poll' && fetchedEvent.status === 'voting') {
          const baseDate = fetchedEvent.date_range_start
            ? new Date(`${fetchedEvent.date_range_start}T19:00:00`)
            : new Date(Date.now() + 2 * 60 * 60_000);
          const durationMin = fetchedEvent.expected_duration_minutes ?? 120;
          const endDate = new Date(baseDate.getTime() + durationMin * 60_000);
          setFinalizeStart((prev) => prev || toLocalDateTimeInputValue(baseDate));
          setFinalizeEnd((prev) => prev || toLocalDateTimeInputValue(endDate));
        }

        const tasks: Promise<void>[] = [loadParticipants(), loadMessages(), loadItinerary()];
        if (fetchedEvent.mode === 'poll') {
          tasks.push(loadPollData());
        }
        await Promise.all(tasks);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAll();
    return () => {
      active = false;
    };
  }, [id, user, loadEventRow, loadParticipants, loadMessages, loadItinerary, loadPollData]);

  // Supabase Realtime subscriptions: event_messages, event_participants, event_availabilities
  useEffect(() => {
    if (!id || !user) return;

    const channel = supabase
      .channel(`event-room:${id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'event_messages',
          filter: `event_id=eq.${id}`,
        },
        (payload) => {
          const nextMsg = payload.new as EventMessageRow;
          setMessages((prev) => {
            if (prev.some((m) => m.id === nextMsg.id)) return prev;
            return [...prev, nextMsg];
          });
          // System messages (e.g., poll finalized) may indicate an event status update.
          if (nextMsg.msg_type === 'system') {
            void loadEventRow();
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_participants',
          filter: `event_id=eq.${id}`,
        },
        () => {
          void loadParticipants();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_availabilities',
          filter: `event_id=eq.${id}`,
        },
        () => {
          void loadPollData();
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'events',
          filter: `id=eq.${id}`,
        },
        () => {
          void loadEventRow();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_itinerary_items',
          filter: `event_id=eq.${id}`,
        },
        () => {
          void loadItinerary();
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [id, user, loadEventRow, loadParticipants, loadPollData, loadItinerary]);

  const participantsById = useMemo(() => {
    const map = new Map<string, EventMemberProfile>();
    for (const member of participants) {
      if (user && member.user_id === user.id && profile) {
        map.set(member.user_id, {
          ...member,
          display_name: profile.display_name?.trim() || member.display_name,
          avatar_url: profile.avatar_url ?? member.avatar_url,
          bio: profile.bio !== undefined ? (profile.bio?.trim() ?? '') : member.bio,
        });
      } else {
        map.set(member.user_id, member);
      }
    }
    return map;
  }, [participants, user, profile]);

  const myParticipant = useMemo(
    () => (user ? participantsById.get(user.id) ?? null : null),
    [participantsById, user],
  );

  const joinedMembers = useMemo(
    () =>
      participants
        .filter((p) => p.rsvp_status === 'joined')
        .map((p) => participantsById.get(p.user_id) ?? p),
    [participants, participantsById],
  );

  const invitedMembers = useMemo(
    () =>
      participants
        .filter((p) => p.rsvp_status === 'invited')
        .map((p) => participantsById.get(p.user_id) ?? p),
    [participants, participantsById],
  );

  const isHost = Boolean(event && user && event.host_id === user.id);
  const isMuted = myParticipant?.is_muted ?? false;
  const isPoll = event?.mode === 'poll';
  const isActive = event ? event.status !== 'cancelled' && event.status !== 'ended' : false;
  const isFull = Boolean(
    event &&
      event.mode === 'instant' &&
      event.max_participants !== null &&
      joinedMembers.length >= event.max_participants,
  );

  const hostDisplayName =
    event && user && event.host_id === user.id && profile?.display_name?.trim()
      ? profile.display_name.trim()
      : hostProfile?.display_name?.trim() || '主揪';

  const hostAvatarUrl =
    event && user && event.host_id === user.id
      ? profile?.avatar_url ?? hostProfile?.avatar_url ?? null
      : hostProfile?.avatar_url ?? null;

  async function handleCopyInvite() {
    if (!event?.invite_code) return;
    const url = `${window.location.origin}/invite/${event.invite_code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      window.prompt('複製邀請連結：', url);
    }
  }

  async function handleCopyInviteCode() {
    if (!event?.invite_code) return;
    try {
      await navigator.clipboard.writeText(event.invite_code);
      setCopiedInviteCode(true);
      window.setTimeout(() => setCopiedInviteCode(false), 2000);
    } catch {
      window.prompt('活動邀請碼：', event.invite_code);
    }
  }

  const unreadChatCount = useMemo(() => {
    if (!id || messages.length === 0) return 0;
    const lastReadAt = getChatLastReadAt(id);
    const lastReadMs = lastReadAt ? new Date(lastReadAt).getTime() : 0;
    return messages.filter((msg) => {
      if (msg.sender_id === user?.id) return false;
      if (!lastReadMs || Number.isNaN(lastReadMs)) return true;
      return new Date(msg.created_at).getTime() > lastReadMs;
    }).length;
  }, [id, messages, user?.id]);

  async function handleToggleMute() {
    if (!event || !user || !myParticipant || togglingMute) return;
    const nextMuted = !isMuted;
    setActionError(null);
    setTogglingMute(true);

    // Optimistic update
    setParticipants((prev) =>
      prev.map((p) => (p.user_id === user.id ? { ...p, is_muted: nextMuted } : p)),
    );

    try {
      const { error } = await supabase
        .from('event_participants')
        .update({ is_muted: nextMuted })
        .eq('event_id', event.id)
        .eq('user_id', user.id);

      if (error) {
        setParticipants((prev) =>
          prev.map((p) => (p.user_id === user.id ? { ...p, is_muted: !nextMuted } : p)),
        );
        setActionError(`切換靜音失敗：${error.message}`);
      }
    } finally {
      setTogglingMute(false);
    }
  }

  async function handleInstantJoin() {
    if (!event || rsvpBusy) return;
    setActionError(null);
    setRsvpBusy(true);
    try {
      const { error } = await supabase.rpc('join_instant_event', { event_id: event.id });
      if (error) {
        setActionError(translateInstantJoinError(error.message));
        await loadParticipants();
        return;
      }
      await Promise.all([loadParticipants(), loadMessages()]);
    } finally {
      setRsvpBusy(false);
    }
  }

  async function handleInstantCancel() {
    if (!event || !user || isHost || rsvpBusy) return;
    const ok = window.confirm('確定要取消報名嗎？');
    if (!ok) return;

    setActionError(null);
    setRsvpBusy(true);
    try {
      const { error } = await supabase
        .from('event_participants')
        .update({ rsvp_status: 'declined' })
        .eq('event_id', event.id)
        .eq('user_id', user.id);

      if (error) {
        setActionError(`取消報名失敗：${error.message}`);
        return;
      }

      await loadParticipants();
    } finally {
      setRsvpBusy(false);
    }
  }

  function handlePickHeatmapSlotForFinalize(startVal: string, endVal: string) {
    setFinalizeStart(startVal);
    setFinalizeEnd(endVal);
    finalizeSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  const deadlineInfo =
    event && event.mode === 'poll' && event.status === 'voting'
      ? formatDeadlineCountdown(event.voting_deadline)
      : null;

  const sortedItineraryItems = useMemo(
    () => sortItineraryItems(itineraryItems),
    [itineraryItems],
  );
  const itineraryTotalCost = useMemo(
    () => sumItineraryCost(sortedItineraryItems),
    [sortedItineraryItems],
  );

  return (
    <div className="min-h-dvh bg-[#faf8f5] text-stone-900">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
        {/* Sticky Header with Mute Toggle & Chat Entry */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-stone-200 bg-[#faf8f5] px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-xl px-1.5 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900"
          >
            <ChevronLeftIcon className="h-4 w-4" />
            公布欄
          </button>

          <h1 className="min-w-0 flex-1 truncate text-center text-sm font-extrabold tracking-tight text-stone-900">
            {event?.title ?? '活動詳情'}
          </h1>

          <div className="flex shrink-0 items-center gap-1.5">
            {myParticipant && (
              <button
                type="button"
                disabled={togglingMute}
                aria-pressed={isMuted}
                onClick={() => void handleToggleMute()}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                  isMuted
                    ? 'border-stone-300 bg-stone-200/80 text-stone-700'
                    : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                }`}
              >
                {isMuted ? (
                  <>
                    <BellOffIcon className="h-3.5 w-3.5" />
                    <span>已靜音</span>
                  </>
                ) : (
                  <>
                    <BellIcon className="h-3.5 w-3.5" />
                    <span>靜音</span>
                  </>
                )}
              </button>
            )}

            {event && (
              <Link
                to={`/events/${event.id}/chat`}
                state={{ fromEventDetail: true }}
                aria-label="開啟活動聊天室"
                className="relative inline-flex shrink-0 items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs font-semibold text-orange-700 transition hover:bg-orange-100"
              >
                <ChatIcon className="h-3.5 w-3.5" />
                <span>聊天室</span>
                {unreadChatCount > 0 ? (
                  <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] leading-none font-bold text-white">
                    {unreadChatCount > 99 ? '99+' : unreadChatCount}
                  </span>
                ) : messages.length > 0 ? (
                  <span className="rounded-full bg-orange-200/75 px-1.5 py-0.2 text-[10px] leading-tight font-bold text-orange-800">
                    {messages.length}
                  </span>
                ) : null}
              </Link>
            )}
          </div>
        </header>

        <main className="flex-1 space-y-4 px-4 pt-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
          {actionError && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
            >
              {actionError}
            </div>
          )}

          {loading ? (
            <div aria-busy="true" className="space-y-4">
              <div className="space-y-3 rounded-3xl border border-stone-200/80 bg-white p-5">
                <div className="h-5 w-24 animate-pulse rounded-full bg-stone-200" />
                <div className="h-7 w-3/4 animate-pulse rounded bg-stone-200" />
                <div className="h-4 w-1/2 animate-pulse rounded bg-stone-100" />
                <div className="h-16 w-full animate-pulse rounded-2xl bg-stone-100" />
              </div>
              <div className="h-56 animate-pulse rounded-3xl border border-stone-200/80 bg-white" />
              <div className="h-56 animate-pulse rounded-3xl border border-stone-200/80 bg-white" />
            </div>
          ) : !event ? (
            <section className="rounded-3xl border border-stone-200/90 bg-white p-6 text-center">
              <p className="text-sm font-bold text-stone-800">
                {loadError ?? '找不到這場活動，或你尚未受邀進入此私密圈'}
              </p>
              <Link
                to="/"
                className="mt-4 inline-flex rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-orange-600"
              >
                返回大公布欄
              </Link>
            </section>
          ) : (
            <>
              {/* 1. Event Overview Card */}
              <section className="space-y-3.5 rounded-3xl border border-stone-200/90 bg-white p-5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        isPoll
                          ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/80'
                          : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                      }`}
                    >
                      {isPoll ? (
                        <>
                          <PollIcon className="h-3 w-3" />
                          投票揪團
                        </>
                      ) : (
                        <>
                          <BoltIcon className="h-3 w-3" />
                          即時成團
                        </>
                      )}
                    </span>

                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        event.status === 'voting'
                          ? 'bg-amber-100 text-amber-900'
                          : event.status === 'confirmed'
                            ? isFull
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-100 text-emerald-800'
                            : 'bg-stone-200 text-stone-600'
                      }`}
                    >
                      {event.status === 'voting'
                        ? '投票中'
                        : event.status === 'confirmed'
                          ? isFull
                            ? '已額滿'
                            : '已成團'
                          : event.status === 'cancelled'
                            ? '已取消'
                            : '已結束'}
                    </span>
                  </div>

                  {/* Host info */}
                  <div className="flex items-center gap-1.5 text-xs text-stone-500">
                    <Avatar name={hostDisplayName} url={hostAvatarUrl} size="xs" />
                    <span className="font-medium text-stone-700">{hostDisplayName}</span>
                    <span className="text-[10.5px] text-stone-400">發起</span>
                  </div>
                </div>

                <div className="flex items-start justify-between gap-2">
                  <h2 className="min-w-0 text-xl leading-snug font-extrabold tracking-tight text-stone-900">
                    {event.title}
                  </h2>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() => setEditModalOpen(true)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
                    >
                      <EditIcon className="h-3.5 w-3.5" />
                      編輯
                    </button>
                  )}
                </div>

                {/* Location */}
                <div className="flex items-start gap-1.5 text-xs text-stone-600">
                  <MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
                  <span>{event.location.trim() || '地點待定'}</span>
                </div>

                {/* Tags */}
                {event.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {event.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                {/* Schedule / Status Highlight Box */}
                <div
                  className={`rounded-2xl p-3.5 text-xs ${
                    event.status === 'confirmed'
                      ? 'bg-emerald-50/75 text-emerald-950 ring-1 ring-emerald-200/70'
                      : 'bg-amber-50/75 text-amber-950 ring-1 ring-amber-200/70'
                  }`}
                >
                  {event.status === 'confirmed' ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 font-bold">
                        <ClockIcon className="h-4 w-4 text-emerald-600" />
                        <span>鎖定時段：{formatTimeRange(event.final_start_at, event.final_end_at)}</span>
                      </div>
                      {!isPoll && (
                        <p className="text-[11px] text-emerald-800/80">
                          {event.max_participants
                            ? `名額上限 ${event.max_participants} 人（目前 ${joinedMembers.length} 人）`
                            : `不限名額（目前 ${joinedMembers.length} 人報名）`}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 font-bold">
                        <CalendarIcon className="h-4 w-4 text-amber-600" />
                        <span>投票日期：{formatDateRange(event.date_range_start, event.date_range_end)}</span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-amber-900/85">
                        <span>預計時長：{formatDurationMinutes(event.expected_duration_minutes)}</span>
                        {event.min_participants !== null && (
                          <span>必須人數：{event.min_participants} 人</span>
                        )}
                        {event.target_participants !== null && (
                          <span>期望人數：{event.target_participants} 人</span>
                        )}
                      </div>
                      {deadlineInfo && (
                        <p
                          className={`text-[11px] font-semibold ${
                            deadlineInfo.isUrgent ? 'text-rose-600' : 'text-amber-800'
                          }`}
                        >
                          {deadlineInfo.label}
                          {event.voting_deadline &&
                            `（${formatTimeRange(event.voting_deadline, null)}）`}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Notes with Auto-Linkified URLs */}
                {event.notes.trim() && (
                  <div className="rounded-2xl bg-stone-50/90 px-3.5 py-3 text-xs leading-relaxed text-stone-700">
                    <p className="mb-1 text-[10.5px] font-bold tracking-wide text-stone-400 uppercase">
                      備註
                    </p>
                    <p className="whitespace-pre-wrap">
                      <LinkifiedText text={event.notes} />
                    </p>
                  </div>
                )}

                {/* Copy Invite Link & Invite Code */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-stone-800 active:scale-[0.98]"
                  >
                    {copiedInvite ? (
                      <>
                        <CheckIcon className="h-3.5 w-3.5 text-emerald-400" />
                        已複製
                      </>
                    ) : (
                      <>
                        <CopyIcon className="h-3.5 w-3.5" />
                        邀請連結
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyInviteCode()}
                    aria-label="複製活動邀請碼"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-100 active:scale-[0.98]"
                  >
                    {copiedInviteCode ? (
                      <>
                        <CheckIcon className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700">已複製</span>
                      </>
                    ) : (
                      <>
                        <span className="text-[11px] font-medium text-stone-400">邀請碼</span>
                        <span className="font-mono font-bold tracking-wider text-stone-800">
                          {event.invite_code}
                        </span>
                        <CopyIcon className="h-3.5 w-3.5 text-stone-500" />
                      </>
                    )}
                  </button>
                </div>
              </section>

              {/* 1.5 Collaborative Event Itinerary Entry Card */}
              <Link
                to={`/events/${event.id}/itinerary`}
                state={{ fromEventDetail: true }}
                className="group block rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs transition hover:border-orange-300 hover:shadow-xs active:scale-[0.99]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-500 transition group-hover:bg-orange-100">
                      <ItineraryIcon className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-stone-900 group-hover:text-orange-600">
                        活動行程
                      </h2>
                      <p className="text-[11px] text-stone-500">
                        {sortedItineraryItems.length > 0
                          ? `共 ${sortedItineraryItems.length} 項行程`
                          : '尚未安排行程'}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {sortedItineraryItems.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 ring-1 ring-amber-200/70">
                        <WalletIcon className="h-3.5 w-3.5 text-amber-600" />
                        {formatCurrency(itineraryTotalCost)}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-orange-600">
                      <span>{sortedItineraryItems.length > 0 ? '查看' : '編輯'}</span>
                      <ChevronRightIcon className="h-4 w-4 transition group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </div>

                {sortedItineraryItems.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-stone-100 pt-2.5">
                    {sortedItineraryItems.slice(0, 2).map((item, idx) => {
                      const displayTime = formatItineraryTimeDisplay(item);
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 text-xs text-stone-600"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-stone-100 text-[10px] font-bold text-stone-500">
                              {idx + 1}
                            </span>
                            {displayTime && (
                              <span className="shrink-0 font-mono text-[11px] font-medium text-stone-400 tabular-nums">
                                {displayTime}
                              </span>
                            )}
                            <span className="truncate font-medium text-stone-800">{item.title}</span>
                          </div>
                          {item.estimated_cost > 0 && (
                            <span className="shrink-0 text-[11px] font-semibold text-stone-500">
                              {formatCurrency(item.estimated_cost)}
                            </span>
                          )}
                        </div>
                      );
                    })}
                    {sortedItineraryItems.length > 2 && (
                      <p className="text-[11px] font-medium text-stone-400">
                        還有 {sortedItineraryItems.length - 2} 項
                      </p>
                    )}
                  </div>
                )}
              </Link>

              {/* 2. Mode-Specific Interaction Section */}
              {isPoll ? (
                <>
                  <PollHeatmapSection
                    eventId={event.id}
                    dateRangeStart={event.date_range_start}
                    dateRangeEnd={event.date_range_end}
                    minParticipants={event.min_participants}
                    targetParticipants={event.target_participants}
                    expectedDurationMinutes={event.expected_duration_minutes}
                    slots={heatmapSlots}
                    myAvailabilities={myAvailabilities}
                    canEditAvailability={event.status === 'voting'}
                    participantsById={participantsById}
                    canFinalize={isHost && event.status === 'voting'}
                    onPickForFinalize={handlePickHeatmapSlotForFinalize}
                    onAvailabilitiesSaved={async () => {
                      await Promise.all([loadPollData(), loadParticipants()]);
                    }}
                  />

                  {event.status === 'voting' && (
                    <AvailabilityEditorSection
                      eventId={event.id}
                      dateRangeStart={event.date_range_start}
                      dateRangeEnd={event.date_range_end}
                      existingRows={myAvailabilities}
                      onSaved={async () => {
                        await Promise.all([loadPollData(), loadParticipants()]);
                      }}
                    />
                  )}

                  {isHost && event.status === 'voting' && (
                    <div ref={finalizeSectionRef}>
                      <FinalizePollSection
                        eventId={event.id}
                        expectedDurationMinutes={event.expected_duration_minutes}
                        startValue={finalizeStart}
                        endValue={finalizeEnd}
                        onStartChange={setFinalizeStart}
                        onEndChange={setFinalizeEnd}
                        onFinalized={async (updatedEvent) => {
                          setEvent(updatedEvent);
                          await loadMessages();
                        }}
                      />
                    </div>
                  )}

                  {/* Poll Participants Roster */}
                  <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <UsersIcon className="h-4 w-4 text-orange-500" />
                        <h2 className="text-sm font-bold text-stone-900">參與成員</h2>
                      </div>
                      <span className="text-[11px] font-semibold text-stone-500">
                        已參加 {joinedMembers.length} 人
                        {invitedMembers.length > 0 && `・待回覆 ${invitedMembers.length} 人`}
                      </span>
                    </div>

                    <ul className="mt-3 divide-y divide-stone-100">
                      {joinedMembers.map((member) => (
                        <li
                          key={member.user_id}
                          className="flex items-start gap-2.5 py-2 first:pt-0.5 last:pb-0.5"
                        >
                          <Avatar name={member.display_name} url={member.avatar_url} size="sm" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-stone-800">
                                {member.display_name}
                              </span>
                              {member.role === 'host' && (
                                <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.2 text-[10px] font-bold text-amber-800">
                                  主揪
                                </span>
                              )}
                            </div>
                            {member.bio && (
                              <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-stone-500">
                                {member.bio}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                      {invitedMembers.map((member) => (
                        <li
                          key={member.user_id}
                          className="flex items-start gap-2.5 py-2 opacity-75 first:pt-0.5 last:pb-0.5"
                        >
                          <Avatar name={member.display_name} url={member.avatar_url} size="sm" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-stone-600">
                                {member.display_name}
                              </span>
                              <span className="shrink-0 rounded-full border border-dashed border-stone-300 px-1.5 py-0.2 text-[10px] text-stone-400">
                                待回覆
                              </span>
                            </div>
                            {member.bio && (
                              <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-stone-400">
                                {member.bio}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                </>
              ) : (
                /* Instant Mode RSVP & Roster Card */
                <section className="space-y-4 rounded-3xl border border-emerald-200/80 bg-white p-4 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <UsersIcon className="h-4 w-4 text-emerald-600" />
                      <h2 className="text-sm font-bold text-stone-900">即時成團報名名單</h2>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        isFull
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {event.max_participants !== null
                        ? `${joinedMembers.length} / ${event.max_participants} 人`
                        : `${joinedMembers.length} 人（不限額）`}
                    </span>
                  </div>

                  {/* Capacity progress bar when max_participants is set */}
                  {event.max_participants !== null && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                      <div
                        style={{
                          width: `${Math.min(100, Math.round((joinedMembers.length / event.max_participants) * 100))}%`,
                        }}
                        className={`h-full rounded-full transition-all ${
                          isFull ? 'bg-rose-500' : 'bg-emerald-500'
                        }`}
                      />
                    </div>
                  )}

                  {/* Joined Members List */}
                  <ul className="divide-y divide-stone-100">
                    {joinedMembers.map((member) => (
                      <li
                        key={member.user_id}
                        className="flex items-start gap-2.5 py-2 first:pt-0.5 last:pb-0.5"
                      >
                        <Avatar name={member.display_name} url={member.avatar_url} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-stone-800">
                              {member.display_name}
                            </span>
                            {member.role === 'host' && (
                              <span className="shrink-0 rounded-full bg-emerald-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                                主揪
                              </span>
                            )}
                          </div>
                          {member.bio && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-stone-500">
                              {member.bio}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>

                  {invitedMembers.length > 0 && (
                    <p className="text-[11px] text-stone-400">
                      待回覆 {invitedMembers.length} 人
                    </p>
                  )}

                  {/* +1 Join / Cancel RSVP Controls */}
                  {isActive && (
                    <div className="border-t border-stone-100 pt-3">
                      {isHost ? (
                        <p className="rounded-2xl bg-stone-50 px-3.5 py-2.5 text-center text-xs font-semibold text-stone-600">
                          你是活動主揪
                        </p>
                      ) : myParticipant?.rsvp_status === 'joined' ? (
                        <div className="flex items-center justify-between gap-3 rounded-2xl bg-emerald-50/80 px-3.5 py-2.5">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                            <CheckIcon className="h-4 w-4 text-emerald-600" />
                            你已 +1 報名參加
                          </span>
                          <button
                            type="button"
                            disabled={rsvpBusy}
                            onClick={() => void handleInstantCancel()}
                            className="cursor-pointer rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                          >
                            {rsvpBusy ? '處理中…' : '取消報名'}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={rsvpBusy || isFull}
                          onClick={() => void handleInstantJoin()}
                          className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 px-4 py-3.5 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:from-stone-300 disabled:to-stone-300 disabled:text-stone-600 disabled:shadow-none"
                        >
                          <BoltIcon className="h-4 w-4" />
                          <span>
                            {rsvpBusy
                              ? '正在搶位報名…'
                              : isFull
                                ? '名額已滿（已自動鎖團）'
                                : '+1 報名參加'}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {editModalOpen && event && isHost && (
        <EditEventModal
          event={event}
          joinedCount={joinedMembers.length}
          onClose={() => setEditModalOpen(false)}
          onUpdated={(updated) => {
            setEvent(updated);
            setEditModalOpen(false);
          }}
        />
      )}
    </div>
  );
}
