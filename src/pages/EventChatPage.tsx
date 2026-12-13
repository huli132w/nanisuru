import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { EventChatSection, type EventMessageRow } from '../components/event/EventChatSection';
import type { EventMemberProfile } from '../components/event/PollHeatmapSection';
import { ChatIcon, ChevronLeftIcon } from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';
import { markChatRead } from '../lib/chatReadState';
import { supabase } from '../lib/supabase';

export function EventChatPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile } = useAuth();

  const [eventTitle, setEventTitle] = useState<string | null>(null);
  const [participants, setParticipants] = useState<EventMemberProfile[]>([]);
  const [messages, setMessages] = useState<EventMessageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadParticipants = useCallback(async () => {
    if (!id) return;
    const { data, error } = await supabase
      .from('event_participants')
      .select(
        `
          user_id,
          role,
          rsvp_status,
          is_muted,
          profile:profiles!event_participants_user_id_fkey (
            display_name,
            avatar_url
          )
        `,
      )
      .eq('event_id', id)
      .order('joined_at', { ascending: true });

    if (error || !data) return;

    const mapped: EventMemberProfile[] = data.map((row) => {
      const p = Array.isArray(row.profile) ? row.profile[0] ?? null : row.profile;
      return {
        user_id: row.user_id,
        role: row.role,
        rsvp_status: row.rsvp_status,
        is_muted: row.is_muted,
        display_name: p?.display_name?.trim() || '成員',
        avatar_url: p?.avatar_url ?? null,
      };
    });
    setParticipants(mapped);
  }, [id]);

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
      const latestAt = data[data.length - 1]?.created_at;
      markChatRead(id, latestAt);
    }
  }, [id]);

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
        const { data: eventRow, error } = await supabase
          .from('events')
          .select('id, title')
          .eq('id', id)
          .maybeSingle();

        if (!active) return;

        if (error) {
          setLoadError(`無法載入聊天室：${error.message}`);
          setEventTitle(null);
          return;
        }
        if (!eventRow) {
          setEventTitle(null);
          return;
        }

        setEventTitle(eventRow.title);
        markChatRead(id);
        await Promise.all([loadParticipants(), loadMessages()]);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAll();
    return () => {
      active = false;
    };
  }, [id, user, loadParticipants, loadMessages]);

  // Supabase Realtime subscriptions for chat messages & participant roster updates
  useEffect(() => {
    if (!id || !user) return;

    const channel = supabase
      .channel(`event-chat:${id}`)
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
          markChatRead(id, nextMsg.created_at);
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
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [id, user, loadParticipants]);

  const participantsById = useMemo(() => {
    const map = new Map<string, EventMemberProfile>();
    for (const member of participants) {
      if (user && member.user_id === user.id && profile) {
        map.set(member.user_id, {
          ...member,
          display_name: profile.display_name?.trim() || member.display_name,
          avatar_url: profile.avatar_url ?? member.avatar_url,
        });
      } else {
        map.set(member.user_id, member);
      }
    }
    return map;
  }, [participants, user, profile]);

  function handleBack() {
    const state = location.state as { fromEventDetail?: boolean } | null;
    if (state?.fromEventDetail) {
      navigate(-1);
    } else if (id) {
      navigate(`/events/${id}`, { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  }

  return (
    <div className="h-dvh bg-[#faf8f5] text-stone-900">
      <div className="mx-auto flex h-dvh w-full max-w-xl flex-col bg-white shadow-2xs">
        {/* Top Header */}
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-200 bg-[#faf8f5] px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl px-2 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900"
          >
            <ChevronLeftIcon className="h-4 w-4" />
            返回
          </button>

          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
            <ChatIcon className="h-4 w-4 shrink-0 text-orange-500" />
            <h1 className="truncate text-sm font-extrabold tracking-tight text-stone-900">
              {eventTitle ?? '活動聊天室'}
            </h1>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            即時
          </span>
        </header>

        {/* Body */}
        {loading ? (
          <div aria-busy="true" className="flex flex-1 flex-col justify-end gap-3 p-4">
            <div className="h-10 w-2/3 animate-pulse rounded-2xl bg-stone-100" />
            <div className="ml-auto h-10 w-1/2 animate-pulse rounded-2xl bg-stone-200/80" />
            <div className="h-12 w-3/4 animate-pulse rounded-2xl bg-stone-100" />
          </div>
        ) : !eventTitle || !id ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <p className="text-sm font-bold text-stone-800">
              {loadError ?? '找不到此活動聊天室，或你尚未受邀進入'}
            </p>
            <Link
              to={id ? `/events/${id}` : '/'}
              className="mt-4 inline-flex rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-orange-600"
            >
              返回活動
            </Link>
          </div>
        ) : (
          <EventChatSection
            eventId={id}
            eventTitle={eventTitle}
            messages={messages}
            participantsById={participantsById}
            onMessageInserted={(msg) => {
              setMessages((prev) =>
                prev.some((m) => m.id === msg.id) ? prev : [...prev, msg],
              );
              markChatRead(id, msg.created_at);
            }}
          />
        )}
      </div>
    </div>
  );
}
