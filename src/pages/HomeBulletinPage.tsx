import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import {
  EventCard,
  getEffectiveEventBucket,
  type BulletinEventItem,
  type BulletinFilter,
} from '../components/EventCard';
import {
  CheckIcon,
  CopyIcon,
  PlusIcon,
  RefreshIcon,
  SparklePinIcon,
} from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';
import { fetchItineraryCostTotalsByEventIds } from '../lib/itinerary';
import { supabase } from '../lib/supabase';

interface CreatedBannerState {
  id: string;
  title: string;
  invite_code: string;
}

const FILTER_TABS: { key: BulletinFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'voting', label: '投票中' },
  { key: 'confirmed', label: '已成團' },
  { key: 'ended', label: '已結束' },
];

function sortBulletinEvents(items: BulletinEventItem[], nowMs: number): BulletinEventItem[] {
  const bucketRank: Record<Exclude<BulletinFilter, 'all'>, number> = {
    voting: 0,
    confirmed: 1,
    ended: 2,
  };

  return [...items].sort((a, b) => {
    const bucketA = getEffectiveEventBucket(a, nowMs);
    const bucketB = getEffectiveEventBucket(b, nowMs);

    // Keep active events ahead of ended/cancelled events.
    const endedA = bucketA === 'ended' ? 1 : 0;
    const endedB = bucketB === 'ended' ? 1 : 0;
    if (endedA !== endedB) return endedA - endedB;

    // Prioritize invited events slightly at the top for attention.
    const invitedA = a.myRsvpStatus === 'invited' && bucketA !== 'ended' ? 0 : 1;
    const invitedB = b.myRsvpStatus === 'invited' && bucketB !== 'ended' ? 0 : 1;
    if (invitedA !== invitedB) return invitedA - invitedB;

    if (bucketA === 'confirmed' && bucketB === 'confirmed') {
      const timeA = a.final_start_at ? new Date(a.final_start_at).getTime() : Number.MAX_SAFE_INTEGER;
      const timeB = b.final_start_at ? new Date(b.final_start_at).getTime() : Number.MAX_SAFE_INTEGER;
      if (timeA !== timeB) return timeA - timeB;
    }

    if (bucketA === 'voting' && bucketB === 'voting') {
      const dlA = a.voting_deadline ? new Date(a.voting_deadline).getTime() : Number.MAX_SAFE_INTEGER;
      const dlB = b.voting_deadline ? new Date(b.voting_deadline).getTime() : Number.MAX_SAFE_INTEGER;
      if (dlA !== dlB) return dlA - dlB;
    }

    if (bucketA !== bucketB) return bucketRank[bucketA] - bucketRank[bucketB];

    const joinedA = a.myJoinedAt ? new Date(a.myJoinedAt).getTime() : 0;
    const joinedB = b.myJoinedAt ? new Date(b.myJoinedAt).getTime() : 0;
    return joinedB - joinedA;
  });
}

export function HomeBulletinPage() {
  const { user, profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [events, setEvents] = useState<BulletinEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<BulletinFilter>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [createdBanner, setCreatedBanner] = useState<CreatedBannerState | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Capture post-creation banner once and clear navigation state.
  useEffect(() => {
    const state = location.state as { createdEvent?: CreatedBannerState } | null;
    if (state?.createdEvent) {
      setCreatedBanner(state.createdEvent);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  // Keep voting countdowns fresh every minute.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const fetchEvents = useCallback(
    async (isManualRefresh = false) => {
      if (!user) return;
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      const { data, error } = await supabase.from('events').select(
        `
          id,
          host_id,
          mode,
          status,
          title,
          location,
          notes,
          tags,
          invite_code,
          date_range_start,
          date_range_end,
          min_participants,
          target_participants,
          max_participants,
          expected_duration_minutes,
          voting_deadline,
          final_start_at,
          final_end_at,
          host:profiles!events_host_id_fkey (
            id,
            display_name,
            avatar_url
          ),
          event_participants (
            user_id,
            role,
            rsvp_status,
            joined_at
          )
        `,
      );

      if (error) {
        setErrorMessage(`無法讀取公布欄活動：${error.message}`);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const rows = data ?? [];
      const costTotals = await fetchItineraryCostTotalsByEventIds(rows.map((row) => row.id));

      const mapped: BulletinEventItem[] = rows
        .map((row) => {
          const participants = row.event_participants ?? [];
          const mine = participants.find((p) => p.user_id === user.id) ?? null;
          const joinedCount = participants.filter((p) => p.rsvp_status === 'joined').length;
          const rawHost = Array.isArray(row.host) ? row.host[0] ?? null : row.host;

          return {
            id: row.id,
            host_id: row.host_id,
            mode: row.mode,
            status: row.status,
            title: row.title,
            location: row.location,
            notes: row.notes,
            tags: row.tags ?? [],
            invite_code: row.invite_code,
            date_range_start: row.date_range_start,
            date_range_end: row.date_range_end,
            min_participants: row.min_participants,
            target_participants: row.target_participants,
            max_participants: row.max_participants,
            expected_duration_minutes: row.expected_duration_minutes,
            voting_deadline: row.voting_deadline,
            final_start_at: row.final_start_at,
            final_end_at: row.final_end_at,
            host: rawHost,
            joinedCount,
            myRsvpStatus: mine?.rsvp_status ?? null,
            myRole: mine?.role ?? null,
            myJoinedAt: mine?.joined_at ?? null,
            estimatedTotalCost: costTotals.get(row.id) ?? 0,
          };
        })
        // Automatically show invited and participating events (hide declined unless host).
        .filter((item) => item.host_id === user.id || item.myRsvpStatus !== 'declined');

      setEvents(mapped);
      setLoading(false);
      setRefreshing(false);
    },
    [user],
  );

  useEffect(() => {
    void fetchEvents(false);
  }, [fetchEvents]);

  const counts = useMemo(() => {
    const result: Record<BulletinFilter, number> = {
      all: events.length,
      voting: 0,
      confirmed: 0,
      ended: 0,
    };
    for (const item of events) {
      result[getEffectiveEventBucket(item, nowMs)] += 1;
    }
    return result;
  }, [events, nowMs]);

  const filteredEvents = useMemo(() => {
    const list =
      activeFilter === 'all'
        ? events
        : events.filter((item) => getEffectiveEventBucket(item, nowMs) === activeFilter);
    return sortBulletinEvents(list, nowMs);
  }, [events, activeFilter, nowMs]);

  const { leftColumnEvents, rightColumnEvents } = useMemo(() => {
    const left: BulletinEventItem[] = [];
    const right: BulletinEventItem[] = [];
    filteredEvents.forEach((item, index) => {
      if (index % 2 === 0) {
        left.push(item);
      } else {
        right.push(item);
      }
    });
    return { leftColumnEvents: left, rightColumnEvents: right };
  }, [filteredEvents]);

  async function handleCopyInviteLink(code: string) {
    const url = `${window.location.origin}/invite/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      window.prompt('複製邀請連結：', url);
    }
  }

  const displayName =
    profile?.display_name?.trim() ||
    (typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '') ||
    '夥伴';

  return (
    <div className="flex flex-1 flex-col">
      {/* Sticky Top Header & Filter Pills */}
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-[#faf8f5] px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-xs">
              <SparklePinIcon className="h-5 w-5" />
            </div>
            <h1 className="text-lg leading-tight font-extrabold tracking-tight text-stone-900">
              大公布欄
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchEvents(true)}
              disabled={refreshing}
              aria-label="重新整理活動"
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-stone-200/90 bg-white text-stone-600 transition hover:bg-stone-100 active:scale-95 disabled:opacity-50"
            >
              <RefreshIcon className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <Link to="/settings" aria-label="前往個人設定">
              <Avatar name={displayName} url={profile?.avatar_url} size="md" />
            </Link>
          </div>
        </div>

        {/* Status Filter Pills */}
        <div
          role="tablist"
          aria-label="活動狀態篩選"
          className="no-scrollbar mt-3.5 flex items-center gap-2 overflow-x-auto pb-0.5"
        >
          {FILTER_TABS.map((tab) => {
            const isSelected = activeFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveFilter(tab.key)}
                className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  isSelected
                    ? 'bg-stone-900 text-white shadow-xs'
                    : 'border border-stone-200/90 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-stone-100 text-stone-500'
                  }`}
                >
                  {counts[tab.key]}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Bulletin Board Content */}
      <main className="flex-1 px-4 pt-4 pb-28">
        {/* Newly Created Event Banner */}
        {createdBanner && (
          <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-950 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs font-bold text-emerald-800">
                已建立「{createdBanner.title}」
              </p>
              <button
                type="button"
                onClick={() => setCreatedBanner(null)}
                className="shrink-0 cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
              >
                關閉
              </button>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyInviteLink(createdBanner.invite_code)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
              >
                {copiedCode ? (
                  <>
                    <CheckIcon className="h-3.5 w-3.5" />
                    已複製
                  </>
                ) : (
                  <>
                    <CopyIcon className="h-3.5 w-3.5" />
                    邀請連結
                  </>
                )}
              </button>
              <Link
                to={`/events/${createdBanner.id}`}
                className="inline-flex items-center rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-50"
              >
                查看活動
              </Link>
            </div>
          </div>
        )}

        {/* Error Alert */}
        {errorMessage && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-700"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => void fetchEvents(true)}
              className="shrink-0 cursor-pointer rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
            >
              重試
            </button>
          </div>
        )}

        {/* Skeleton Two-Column Flex Loading */}
        {loading ? (
          <div aria-busy="true" className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {[164, 184, 176].map((height, idx) => (
                <div
                  key={idx}
                  style={{ height }}
                  className="animate-pulse rounded-2xl border border-stone-200/70 bg-white p-3.5"
                >
                  <div className="h-4 w-14 rounded-full bg-stone-200/80" />
                  <div className="mt-3 h-4 w-4/5 rounded bg-stone-200/80" />
                  <div className="mt-2 h-10 w-full rounded-xl bg-stone-100" />
                  <div className="mt-3 h-3 w-3/5 rounded bg-stone-200/70" />
                </div>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {[198, 152, 168].map((height, idx) => (
                <div
                  key={idx}
                  style={{ height }}
                  className="animate-pulse rounded-2xl border border-stone-200/70 bg-white p-3.5"
                >
                  <div className="h-4 w-14 rounded-full bg-stone-200/80" />
                  <div className="mt-3 h-4 w-4/5 rounded bg-stone-200/80" />
                  <div className="mt-2 h-10 w-full rounded-xl bg-stone-100" />
                  <div className="mt-3 h-3 w-3/5 rounded bg-stone-200/70" />
                </div>
              ))}
            </div>
          </div>
        ) : filteredEvents.length === 0 ? (
          /* Empty State */
          <section className="mt-6 rounded-3xl border border-dashed border-stone-300 bg-white px-6 py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-orange-500">
              <SparklePinIcon className="h-6 w-6" />
            </div>
            <h2 className="mt-3.5 text-base font-bold text-stone-800">
              {activeFilter === 'all' ? '目前沒有活動' : '此分類目前沒有活動'}
            </h2>
            <div className="mt-4 flex justify-center gap-2">
              {activeFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setActiveFilter('all')}
                  className="cursor-pointer rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                >
                  查看全部
                </button>
              )}
              <Link
                to="/events/new"
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-orange-600"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                發起活動
              </Link>
            </div>
          </section>
        ) : (
          /* Two-column Flex Masonry Card Wall (WebView-safe) */
          <section aria-label="活動卡片牆" className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {leftColumnEvents.map((event) => (
                <EventCard key={event.id} event={event} nowMs={nowMs} />
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {rightColumnEvents.map((event) => (
                <EventCard key={event.id} event={event} nowMs={nowMs} />
              ))}
            </div>
          </section>
        )}
      </main>

      {/* Bottom-Right Floating Create Event Button (FAB) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+max(0.5rem,env(safe-area-inset-bottom)))] z-40 mx-auto flex max-w-xl justify-end px-4">
        <Link
          to="/events/new"
          aria-label="開團建立新活動"
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-orange-500/30 transition hover:brightness-105 active:scale-95"
        >
          <PlusIcon className="h-5 w-5" />
          <span>開團</span>
        </Link>
      </div>
    </div>
  );
}
