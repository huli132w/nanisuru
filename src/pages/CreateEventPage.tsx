import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BellIcon,
  BoltIcon,
  CalendarIcon,
  CheckIcon,
  ChevronLeftIcon,
  ClockIcon,
  ItineraryIcon,
  MapPinIcon,
  PlusIcon,
  PollIcon,
  TrashIcon,
  UsersIcon,
  WalletIcon,
} from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';
import {
  localDateTimeInputToIsoUtc,
  toLocalDateInputValue,
  toLocalDateTimeInputValue,
} from '../lib/datetime';
import {
  formatCurrency,
  insertEventItineraryItems,
  parseEstimatedCostInput,
  type EventItineraryInsert,
  type ItineraryDraftItem,
} from '../lib/itinerary';
import { triggerPushNotification } from '../lib/push';
import { supabase } from '../lib/supabase';
import type { TablesInsert } from '../types/database.types';

type EventMode = 'poll' | 'instant';

interface FriendOption {
  id: string;
  display_name: string;
  avatar_url: string | null;
}

const PRESET_TAGS = ['吃飯', '桌遊', '運動', '讀書', '出遊', '唱歌', '宵夜', '電影'] as const;

const REMINDER_OPTIONS = [
  { minutes: 1440, label: '前 1 天' },
  { minutes: 180, label: '前 3 小時' },
  { minutes: 60, label: '前 1 小時' },
  { minutes: 30, label: '前 30 分鐘' },
] as const;

type DurationChoice = '60' | '120' | '180' | 'custom' | 'undecided';
type CustomDurationUnit = 'hours' | 'minutes';

const DURATION_CHOICES: { value: DurationChoice; label: string }[] = [
  { value: '60', label: '1h' },
  { value: '120', label: '2h' },
  { value: '180', label: '3h' },
  { value: 'custom', label: '自訂' },
  { value: 'undecided', label: '未定（主揪決定）' },
];

function parseCustomDurationMinutes(
  rawValue: string,
  unit: CustomDurationUnit,
): number | 'invalid' {
  const trimmed = rawValue.trim();
  if (!trimmed) return 'invalid';
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return 'invalid';
  const minutes = unit === 'hours' ? Math.round(parsed * 60) : Math.round(parsed);
  if (!Number.isSafeInteger(minutes) || minutes <= 0 || minutes > 10080) {
    return 'invalid';
  }
  return minutes;
}

function getInitialDates() {
  const now = new Date();
  const pollStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const pollEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 6);

  // Default instant slot: next rounded hour + 1h, lasting 2 hours.
  const instantStart = new Date(now);
  instantStart.setMinutes(0, 0, 0);
  instantStart.setHours(instantStart.getHours() + 2);
  const instantEnd = new Date(instantStart.getTime() + 2 * 60 * 60 * 1000);

  return {
    pollStart: toLocalDateInputValue(pollStart),
    pollEnd: toLocalDateInputValue(pollEnd),
    instantStart: toLocalDateTimeInputValue(instantStart),
    instantEnd: toLocalDateTimeInputValue(instantEnd),
  };
}

function parseOptionalPositiveInt(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0) return 'invalid';
  return num;
}

export function CreateEventPage() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const initialDates = useState(getInitialDates)[0];

  // Mode
  const [mode, setMode] = useState<EventMode>('poll');

  // Shared fields
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');
  const [reminderOffsets, setReminderOffsets] = useState<number[]>([1440, 60]);

  // Poll-specific fields
  const [dateRangeStart, setDateRangeStart] = useState(initialDates.pollStart);
  const [dateRangeEnd, setDateRangeEnd] = useState(initialDates.pollEnd);
  const [votingDeadline, setVotingDeadline] = useState('');
  const [minParticipants, setMinParticipants] = useState('');
  const [targetParticipants, setTargetParticipants] = useState('');
  const [expectedDurationChoice, setExpectedDurationChoice] = useState<DurationChoice>('120');
  const [customDurationValue, setCustomDurationValue] = useState<string>('90');
  const [customDurationUnit, setCustomDurationUnit] = useState<CustomDurationUnit>('minutes');

  // Instant-specific fields
  const [instantStart, setInstantStart] = useState(initialDates.instantStart);
  const [instantEnd, setInstantEnd] = useState(initialDates.instantEnd);
  const [maxParticipants, setMaxParticipants] = useState('');

  // Optional itinerary drafts
  const [itineraryDrafts, setItineraryDrafts] = useState<ItineraryDraftItem[]>([]);

  // Optional accepted friends to invite
  const [friends, setFriends] = useState<FriendOption[]>([]);
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([]);
  const [friendsLoading, setFriendsLoading] = useState(true);

  // Form status
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadAcceptedFriends() {
      if (!user) return;
      setFriendsLoading(true);
      try {
        const { data: rows, error } = await supabase
          .from('friendships')
          .select('user_a_id, user_b_id')
          .eq('status', 'accepted');

        if (error || !rows || rows.length === 0) {
          if (active) setFriends([]);
          return;
        }

        const otherIds = rows.map((row) =>
          row.user_a_id === user.id ? row.user_b_id : row.user_a_id,
        );

        const { data: profilesData } = await supabase
          .from('profiles')
          .select('id, display_name, avatar_url')
          .in('id', otherIds);

        if (active) {
          setFriends(profilesData ?? []);
        }
      } finally {
        if (active) setFriendsLoading(false);
      }
    }

    void loadAcceptedFriends();
    return () => {
      active = false;
    };
  }, [user]);

  function toggleTag(tag: string) {
    setTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  }

  function handleAddCustomTag() {
    const cleaned = customTagInput.trim().replace(/^#+/, '');
    if (!cleaned) return;
    if (cleaned.length > 16) {
      setErrorMessage('單一標籤請控制在 16 字以內。');
      return;
    }
    if (!tags.includes(cleaned)) {
      setTags((prev) => [...prev, cleaned]);
    }
    setCustomTagInput('');
  }

  function toggleReminder(minutes: number) {
    setReminderOffsets((prev) =>
      prev.includes(minutes)
        ? prev.filter((m) => m !== minutes)
        : [...prev, minutes].sort((a, b) => b - a),
    );
  }

  function toggleFriend(friendId: string) {
    setSelectedFriendIds((prev) =>
      prev.includes(friendId) ? prev.filter((id) => id !== friendId) : [...prev, friendId],
    );
  }

  function addItineraryDraft() {
    const localId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setItineraryDrafts((prev) => [
      ...prev,
      {
        localId,
        timeLabel: '',
        title: '',
        details: '',
        estimatedCost: '',
      },
    ]);
  }

  function updateItineraryDraft(
    localId: string,
    field: keyof Omit<ItineraryDraftItem, 'localId'>,
    value: string,
  ) {
    setItineraryDrafts((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, [field]: value } : item)),
    );
  }

  function removeItineraryDraft(localId: string) {
    setItineraryDrafts((prev) => prev.filter((item) => item.localId !== localId));
  }

  function moveItineraryDraft(index: number, direction: -1 | 1) {
    setItineraryDrafts((prev) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  }

  const draftEstimatedTotal = itineraryDrafts.reduce((sum, item) => {
    const parsed = parseEstimatedCostInput(item.estimatedCost);
    return parsed === 'invalid' ? sum : sum + parsed;
  }, 0);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setErrorMessage(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMessage('請輸入活動名稱。');
      return;
    }

    let insertPayload: TablesInsert<'events'>;

    if (mode === 'poll') {
      if (!dateRangeStart || !dateRangeEnd) {
        setErrorMessage('請選擇投票的開始與結束日期範圍。');
        return;
      }
      if (dateRangeEnd < dateRangeStart) {
        setErrorMessage('結束日期不可早於開始日期。');
        return;
      }

      const parsedMin = parseOptionalPositiveInt(minParticipants);
      const parsedTarget = parseOptionalPositiveInt(targetParticipants);
      if (parsedMin === 'invalid' || parsedTarget === 'invalid') {
        setErrorMessage('必須人數與期望人數請輸入大於 0 的整數，或留空。');
        return;
      }
      if (parsedMin !== null && parsedTarget !== null && parsedTarget < parsedMin) {
        setErrorMessage('期望人數不可小於必須人數。');
        return;
      }

      const deadlineIso = localDateTimeInputToIsoUtc(votingDeadline);
      if (votingDeadline.trim() && !deadlineIso) {
        setErrorMessage('截止時間格式不正確，請重新選擇。');
        return;
      }
      if (deadlineIso && new Date(deadlineIso).getTime() <= Date.now()) {
        setErrorMessage('投票截止時間必須晚於現在時間。');
        return;
      }

      let parsedDuration: number | null = null;
      if (expectedDurationChoice === 'undecided') {
        parsedDuration = null;
      } else if (expectedDurationChoice === 'custom') {
        const customMinutes = parseCustomDurationMinutes(customDurationValue, customDurationUnit);
        if (customMinutes === 'invalid') {
          setErrorMessage('自訂活動時長請輸入大於 0 的有效數值（最多 7 天）。');
          return;
        }
        parsedDuration = customMinutes;
      } else {
        parsedDuration = Number.parseInt(expectedDurationChoice, 10);
      }

      insertPayload = {
        host_id: user.id,
        mode: 'poll',
        status: 'voting',
        title: trimmedTitle,
        location: location.trim(),
        notes: notes.trim(),
        tags,
        date_range_start: dateRangeStart,
        date_range_end: dateRangeEnd,
        voting_deadline: deadlineIso,
        min_participants: parsedMin,
        target_participants: parsedTarget,
        expected_duration_minutes: parsedDuration,
        max_participants: null,
        final_start_at: null,
        final_end_at: null,
        reminder_offsets_minutes: [...reminderOffsets].sort((a, b) => b - a),
      };
    } else {
      const startIso = localDateTimeInputToIsoUtc(instantStart);
      const endIso = localDateTimeInputToIsoUtc(instantEnd);

      if (!startIso || !endIso) {
        setErrorMessage('即時成團必須填寫完整的開始與結束時間。');
        return;
      }
      if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
        setErrorMessage('結束時間必須晚於開始時間。');
        return;
      }

      const parsedMax = parseOptionalPositiveInt(maxParticipants);
      if (parsedMax === 'invalid') {
        setErrorMessage('名額上限請輸入大於 0 的整數，或留空表示不限。');
        return;
      }

      insertPayload = {
        host_id: user.id,
        mode: 'instant',
        status: 'confirmed',
        title: trimmedTitle,
        location: location.trim(),
        notes: notes.trim(),
        tags,
        date_range_start: null,
        date_range_end: null,
        voting_deadline: null,
        min_participants: null,
        target_participants: null,
        expected_duration_minutes: null,
        max_participants: parsedMax,
        final_start_at: startIso,
        final_end_at: endIso,
        reminder_offsets_minutes: [...reminderOffsets].sort((a, b) => b - a),
      };
    }

    // Validate optional itinerary drafts before creating the event
    const preparedItineraryRows: Omit<EventItineraryInsert, 'event_id'>[] = [];
    for (let i = 0; i < itineraryDrafts.length; i += 1) {
      const draft = itineraryDrafts[i];
      const timeLabel = draft.timeLabel.trim();
      const itemTitle = draft.title.trim();
      const details = draft.details.trim();
      const costRaw = draft.estimatedCost.trim();

      // Skip completely empty rows
      if (!timeLabel && !itemTitle && !details && !costRaw) {
        continue;
      }

      if (!itemTitle) {
        setErrorMessage(`第 ${i + 1} 筆活動行程請填寫活動名稱，或移除該筆行程。`);
        return;
      }

      const parsedCost = parseEstimatedCostInput(costRaw);
      if (parsedCost === 'invalid') {
        setErrorMessage(`第 ${i + 1} 筆活動行程的預估金額請輸入大於或等於 0 的整數。`);
        return;
      }

      preparedItineraryRows.push({
        time_label: timeLabel,
        title: itemTitle,
        details,
        estimated_cost: parsedCost,
        sort_order: preparedItineraryRows.length,
        created_by: user.id,
      });
    }

    setSubmitting(true);
    try {
      // Note: DB trigger `on_event_created` automatically enrolls the host into
      // `event_participants` (role='host', rsvp_status='joined'). We do NOT insert
      // the host manually from the client (RLS restricts client inserts to invited members).
      const { data: created, error: createError } = await supabase
        .from('events')
        .insert(insertPayload)
        .select('id, title, invite_code')
        .single();

      if (createError || !created) {
        setErrorMessage(`建立活動失敗：${createError?.message ?? '請稍後再試'}`);
        setSubmitting(false);
        return;
      }

      // Optionally insert initial itinerary items created during event setup.
      if (preparedItineraryRows.length > 0) {
        const rowsWithEventId: EventItineraryInsert[] = preparedItineraryRows.map((row) => ({
          ...row,
          event_id: created.id,
        }));
        const { errorMessage: itineraryErr } = await insertEventItineraryItems(rowsWithEventId);
        if (itineraryErr) {
          console.warn('Initial itinerary items failed to insert:', itineraryErr);
        }
      }

      // Optionally invite selected friends (permitted by `event_participants_insert_by_host` RLS).
      const inviteIds = selectedFriendIds.filter((fid) => fid !== user.id);
      if (inviteIds.length > 0) {
        const inviteRows: TablesInsert<'event_participants'>[] = inviteIds.map((friendId) => ({
          event_id: created.id,
          user_id: friendId,
          role: 'member',
          rsvp_status: 'invited',
        }));

        const { error: inviteError } = await supabase
          .from('event_participants')
          .insert(inviteRows);

        if (inviteError) {
          // Event is already created; surface warning only in console and continue to bulletin.
          console.warn('Some friend invitations failed to insert:', inviteError.message);
        } else {
          const hostName =
            profile?.display_name?.trim() ||
            (typeof user.user_metadata?.full_name === 'string'
              ? user.user_metadata.full_name.trim()
              : '') ||
            '好友';

          triggerPushNotification({
            event_type: 'new_invite',
            event_id: created.id,
            target_user_ids: inviteIds,
            title: '收到新揪團邀請',
            body: `${hostName} 邀請你參加「${created.title}」`,
            url: `/events/${created.id}`,
          });
        }
      }

      navigate('/', {
        replace: true,
        state: {
          createdEvent: {
            id: created.id,
            title: created.title,
            invite_code: created.invite_code,
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '建立活動時發生未預期錯誤。';
      setErrorMessage(msg);
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#faf8f5] text-stone-900">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
        {/* Sticky Top Bar */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-stone-200 bg-[#faf8f5] px-4 pt-[calc(0.875rem+env(safe-area-inset-top))] pb-3.5">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900"
          >
            <ChevronLeftIcon className="h-4 w-4" />
            返回
          </button>
          <h1 className="text-base font-extrabold tracking-tight text-stone-900">發起新活動</h1>
          <span className="w-14" aria-hidden="true" />
        </header>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-5 px-4 pt-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
          {/* Dual-Track Mode Switcher */}
          <section aria-label="揪團模式選擇">
            <div className="grid grid-cols-2 gap-2.5 rounded-2xl bg-stone-200/70 p-1.5">
              <button
                type="button"
                onClick={() => {
                  setMode('poll');
                  setErrorMessage(null);
                }}
                className={`flex cursor-pointer flex-col items-start rounded-xl px-3.5 py-2.5 text-left transition ${
                  mode === 'poll'
                    ? 'bg-white text-stone-900 shadow-xs ring-1 ring-amber-300/80'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <span className="flex items-center gap-1.5 text-sm font-bold">
                  <PollIcon
                    className={`h-4 w-4 ${mode === 'poll' ? 'text-amber-500' : 'text-stone-400'}`}
                  />
                  投票揪團
                </span>
                <span className="mt-0.5 text-[11px] leading-snug text-stone-500">
                  熱力圖挑時段
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('instant');
                  setErrorMessage(null);
                }}
                className={`flex cursor-pointer flex-col items-start rounded-xl px-3.5 py-2.5 text-left transition ${
                  mode === 'instant'
                    ? 'bg-white text-stone-900 shadow-xs ring-1 ring-emerald-300/80'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <span className="flex items-center gap-1.5 text-sm font-bold">
                  <BoltIcon
                    className={`h-4 w-4 ${mode === 'instant' ? 'text-emerald-500' : 'text-stone-400'}`}
                  />
                  即時成團
                </span>
                <span className="mt-0.5 text-[11px] leading-snug text-stone-500">
                  固定時段一鍵 +1
                </span>
              </button>
            </div>
          </section>

          {/* Basic Info Card */}
          <section className="space-y-4 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
            <h2 className="text-xs font-bold tracking-wide text-stone-500 uppercase">活動基本資訊</h2>

            <div>
              <label htmlFor="event-title" className="block text-xs font-semibold text-stone-700">
                活動名稱 <span className="text-rose-500">*</span>
              </label>
              <input
                id="event-title"
                type="text"
                required
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  mode === 'poll' ? '例如：週末師大夜市吃宵夜＋桌遊' : '例如：今晚 8 點體育館打羽球'
                }
                className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3.5 py-2.5 text-sm text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
              />
            </div>

            <div>
              <label
                htmlFor="event-location"
                className="flex items-center gap-1 text-xs font-semibold text-stone-700"
              >
                <MapPinIcon className="h-3.5 w-3.5 text-stone-400" />
                地點
              </label>
              <input
                id="event-location"
                type="text"
                maxLength={120}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="例如：公館捷運站 4 號出口、總圖 B1、待定"
                className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3.5 py-2.5 text-sm text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
              />
            </div>

            <div>
              <label htmlFor="event-notes" className="block text-xs font-semibold text-stone-700">
                備註與說明
              </label>
              <textarea
                id="event-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="可填寫預算、集合細節或貼上 Google 地圖／餐廳連結…"
                className="mt-1.5 w-full resize-y rounded-xl border border-stone-200 bg-stone-50/70 px-3.5 py-2.5 text-sm leading-relaxed text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
              />
            </div>

            {/* Tags */}
            <div>
              <span className="block text-xs font-semibold text-stone-700">標籤</span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {PRESET_TAGS.map((preset) => {
                  const selected = tags.includes(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => toggleTag(preset)}
                      className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition ${
                        selected
                          ? 'bg-orange-500 text-white shadow-2xs'
                          : 'border border-stone-200 bg-stone-50 text-stone-600 hover:border-stone-300'
                      }`}
                    >
                      #{preset}
                    </button>
                  );
                })}
                {tags
                  .filter((tag) => !(PRESET_TAGS as readonly string[]).includes(tag))
                  .map((customTag) => (
                    <button
                      key={customTag}
                      type="button"
                      onClick={() => toggleTag(customTag)}
                      className="cursor-pointer rounded-full bg-orange-500 px-3 py-1 text-xs font-medium text-white shadow-2xs"
                    >
                      #{customTag} ×
                    </button>
                  ))}
              </div>
              <div className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={customTagInput}
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomTag();
                    }
                  }}
                  placeholder="自訂標籤（按新增）"
                  className="flex-1 rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-1.5 text-xs text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={handleAddCustomTag}
                  className="cursor-pointer rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
                >
                  新增
                </button>
              </div>
            </div>
          </section>

          {/* Mode-Specific Card */}
          {mode === 'poll' ? (
            <section className="space-y-4 rounded-3xl border border-amber-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-1.5">
                <PollIcon className="h-4 w-4 text-amber-500" />
                <h2 className="text-xs font-bold tracking-wide text-amber-800 uppercase">
                  投票模式設定
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="date-range-start"
                    className="flex items-center gap-1 text-xs font-semibold text-stone-700"
                  >
                    <CalendarIcon className="h-3.5 w-3.5 text-stone-400" />
                    開始日期 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="date-range-start"
                    type="date"
                    required
                    value={dateRangeStart}
                    onChange={(e) => {
                      setDateRangeStart(e.target.value);
                      if (dateRangeEnd && e.target.value > dateRangeEnd) {
                        setDateRangeEnd(e.target.value);
                      }
                    }}
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="date-range-end"
                    className="flex items-center gap-1 text-xs font-semibold text-stone-700"
                  >
                    <CalendarIcon className="h-3.5 w-3.5 text-stone-400" />
                    結束日期 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="date-range-end"
                    type="date"
                    required
                    min={dateRangeStart}
                    value={dateRangeEnd}
                    onChange={(e) => setDateRangeEnd(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-100"
                  />
                </div>
              </div>

              <div>
                <span className="flex items-center gap-1 text-xs font-semibold text-stone-700">
                  <ClockIcon className="h-3.5 w-3.5 text-stone-400" />
                  預計活動時長
                </span>

                <div className="mt-1.5 rounded-2xl border border-stone-200 bg-stone-50/70 p-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {DURATION_CHOICES.map((opt) => {
                      const active = expectedDurationChoice === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setExpectedDurationChoice(opt.value)}
                          aria-pressed={active}
                          className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                            active
                              ? 'bg-amber-500 text-white shadow-2xs'
                              : 'border border-stone-200 bg-white text-stone-600 hover:border-amber-300 hover:text-stone-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {expectedDurationChoice === 'custom' && (
                    <div className="mt-2.5 flex items-center gap-2 border-t border-stone-200/80 pt-2.5">
                      <input
                        id="custom-expected-duration"
                        type="number"
                        min={customDurationUnit === 'hours' ? 0.5 : 1}
                        step={customDurationUnit === 'hours' ? 0.5 : 5}
                        inputMode="decimal"
                        value={customDurationValue}
                        onChange={(e) => setCustomDurationValue(e.target.value)}
                        placeholder={customDurationUnit === 'hours' ? '例如 2.5' : '例如 90'}
                        aria-label="自訂預計活動時長"
                        className="w-full flex-1 rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm font-medium text-stone-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
                      />
                      <div className="inline-flex shrink-0 rounded-xl border border-stone-200 bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (customDurationUnit !== 'minutes') {
                              const mins = parseCustomDurationMinutes(customDurationValue, 'hours');
                              setCustomDurationUnit('minutes');
                              if (mins !== 'invalid') setCustomDurationValue(String(mins));
                            }
                          }}
                          className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                            customDurationUnit === 'minutes'
                              ? 'bg-stone-900 text-white'
                              : 'text-stone-500 hover:text-stone-800'
                          }`}
                        >
                          分鐘
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (customDurationUnit !== 'hours') {
                              const mins = parseCustomDurationMinutes(customDurationValue, 'minutes');
                              setCustomDurationUnit('hours');
                              if (mins !== 'invalid') {
                                setCustomDurationValue(String(Number((mins / 60).toFixed(2))));
                              }
                            }
                          }}
                          className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                            customDurationUnit === 'hours'
                              ? 'bg-stone-900 text-white'
                              : 'text-stone-500 hover:text-stone-800'
                          }`}
                        >
                          小時
                        </button>
                      </div>
                    </div>
                  )}

                  {expectedDurationChoice === 'custom' && (
                    <p className="mt-1.5 text-[11px] text-stone-500">
                      {(() => {
                        const mins = parseCustomDurationMinutes(
                          customDurationValue,
                          customDurationUnit,
                        );
                        return mins === 'invalid'
                          ? '請輸入大於 0 的有效數字'
                          : `將以 ${mins} 分鐘儲存`;
                      })()}
                    </p>
                  )}

                  {expectedDurationChoice === 'undecided' && (
                    <p className="mt-2 border-t border-stone-200/80 pt-2 text-[11px] text-stone-500">
                      到期改由主揪手動拍板
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="min-participants"
                    className="block text-xs font-semibold text-stone-700"
                  >
                    必須人數（選填）
                  </label>
                  <input
                    id="min-participants"
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={minParticipants}
                    onChange={(e) => setMinParticipants(e.target.value)}
                    placeholder="不設限"
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="target-participants"
                    className="block text-xs font-semibold text-stone-700"
                  >
                    期望人數（選填）
                  </label>
                  <input
                    id="target-participants"
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={targetParticipants}
                    onChange={(e) => setTargetParticipants(e.target.value)}
                    placeholder="不設限"
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="voting-deadline"
                  className="block text-xs font-semibold text-stone-700"
                >
                  投票截止時間（選填）
                </label>
                <input
                  id="voting-deadline"
                  type="datetime-local"
                  value={votingDeadline}
                  onChange={(e) => setVotingDeadline(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-amber-400 focus:bg-white focus:ring-2 focus:ring-amber-100"
                />
                <p className="mt-1.5 text-[11px] text-stone-500">
                  同時設定截止時間、人數門檻與固定時長可自動成團
                </p>
              </div>
            </section>
          ) : (
            <section className="space-y-4 rounded-3xl border border-emerald-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-1.5">
                <BoltIcon className="h-4 w-4 text-emerald-600" />
                <h2 className="text-xs font-bold tracking-wide text-emerald-800 uppercase">
                  即時成團設定
                </h2>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="instant-start"
                    className="flex items-center gap-1 text-xs font-semibold text-stone-700"
                  >
                    <ClockIcon className="h-3.5 w-3.5 text-stone-400" />
                    開始時間 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="instant-start"
                    type="datetime-local"
                    required
                    value={instantStart}
                    onChange={(e) => setInstantStart(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="instant-end"
                    className="flex items-center gap-1 text-xs font-semibold text-stone-700"
                  >
                    <ClockIcon className="h-3.5 w-3.5 text-stone-400" />
                    結束時間 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="instant-end"
                    type="datetime-local"
                    required
                    value={instantEnd}
                    onChange={(e) => setInstantEnd(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="max-participants"
                  className="block text-xs font-semibold text-stone-700"
                >
                  名額上限（選填，含主揪本人）
                </label>
                <input
                  id="max-participants"
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(e.target.value)}
                  placeholder="留空不限名額"
                  className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            </section>
          )}

          {/* Optional Initial Itinerary */}
          <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <ItineraryIcon className="h-4 w-4 text-orange-500" />
                <h2 className="text-xs font-bold tracking-wide text-stone-600 uppercase">
                  活動行程（選填）
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {itineraryDrafts.length > 0 && (
                  <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-700">
                    {itineraryDrafts.length} 項
                    {draftEstimatedTotal > 0 && `・${formatCurrency(draftEstimatedTotal)}`}
                  </span>
                )}
                <button
                  type="button"
                  onClick={addItineraryDraft}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-700 transition hover:bg-orange-100"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  新增行程
                </button>
              </div>
            </div>

            {itineraryDrafts.length === 0 ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-stone-200 bg-stone-50/70 px-3.5 py-3">
                <p className="text-xs leading-relaxed text-stone-500">
                  可先規劃行程與預估金額，建團後全團成員都能一起共編
                </p>
                <button
                  type="button"
                  onClick={addItineraryDraft}
                  className="shrink-0 cursor-pointer rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-100"
                >
                  開始新增
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {itineraryDrafts.map((item, idx) => (
                  <div
                    key={item.localId}
                    className="space-y-2.5 rounded-2xl border border-stone-200/90 bg-stone-50/60 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-stone-500">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-orange-100 text-[10px] font-extrabold text-orange-700">
                          {idx + 1}
                        </span>
                        行程項目
                      </span>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveItineraryDraft(idx, -1)}
                          aria-label={`將第 ${idx + 1} 筆行程上移`}
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-500 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowUpIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === itineraryDrafts.length - 1}
                          onClick={() => moveItineraryDraft(idx, 1)}
                          aria-label={`將第 ${idx + 1} 筆行程下移`}
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-500 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowDownIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeItineraryDraft(item.localId)}
                          aria-label={`刪除第 ${idx + 1} 筆行程`}
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-500 transition hover:bg-rose-50"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor={`draft-time-${item.localId}`}
                          className="block text-[11px] font-semibold text-stone-600"
                        >
                          簡短日期時間
                        </label>
                        <input
                          id={`draft-time-${item.localId}`}
                          type="text"
                          maxLength={60}
                          value={item.timeLabel}
                          onChange={(e) =>
                            updateItineraryDraft(item.localId, 'timeLabel', e.target.value)
                          }
                          placeholder="如 12/20 14:00"
                          className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`draft-cost-${item.localId}`}
                          className="flex items-center gap-1 text-[11px] font-semibold text-stone-600"
                        >
                          <WalletIcon className="h-3 w-3 text-stone-400" />
                          預估金額（元）
                        </label>
                        <input
                          id={`draft-cost-${item.localId}`}
                          type="number"
                          min={0}
                          step={1}
                          inputMode="numeric"
                          value={item.estimatedCost}
                          onChange={(e) =>
                            updateItineraryDraft(item.localId, 'estimatedCost', e.target.value)
                          }
                          placeholder="0"
                          className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={`draft-title-${item.localId}`}
                        className="block text-[11px] font-semibold text-stone-600"
                      >
                        活動名稱 <span className="text-rose-500">*</span>
                      </label>
                      <input
                        id={`draft-title-${item.localId}`}
                        type="text"
                        maxLength={100}
                        value={item.title}
                        onChange={(e) =>
                          updateItineraryDraft(item.localId, 'title', e.target.value)
                        }
                        placeholder="例如：捷運站集合、吃拉麵、密室逃脫"
                        className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`draft-details-${item.localId}`}
                        className="block text-[11px] font-semibold text-stone-600"
                      >
                        活動細節（選填）
                      </label>
                      <textarea
                        id={`draft-details-${item.localId}`}
                        rows={2}
                        value={item.details}
                        onChange={(e) =>
                          updateItineraryDraft(item.localId, 'details', e.target.value)
                        }
                        placeholder="集合出口、交通方式、訂位資訊或網址…"
                        className="mt-1 w-full resize-y rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs leading-relaxed text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                      />
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={addItineraryDraft}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-dashed border-stone-300 bg-stone-50/50 py-2.5 text-xs font-semibold text-stone-600 transition hover:border-orange-300 hover:bg-orange-50/50 hover:text-orange-700"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  再新增一筆行程
                </button>
              </div>
            )}
          </section>

          {/* Reminder Offsets */}
          <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
            <div className="flex items-center gap-1.5">
              <BellIcon className="h-4 w-4 text-orange-500" />
              <h2 className="text-xs font-bold tracking-wide text-stone-600 uppercase">
                行前提醒時間
              </h2>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {REMINDER_OPTIONS.map((option) => {
                const checked = reminderOffsets.includes(option.minutes);
                return (
                  <button
                    key={option.minutes}
                    type="button"
                    onClick={() => toggleReminder(option.minutes)}
                    aria-pressed={checked}
                    className={`flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                      checked
                        ? 'border-orange-300 bg-orange-50 text-orange-800'
                        : 'border-stone-200 bg-stone-50/70 text-stone-600 hover:border-stone-300'
                    }`}
                  >
                    <span>{option.label}</span>
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-md border ${
                        checked
                          ? 'border-orange-500 bg-orange-500 text-white'
                          : 'border-stone-300 bg-white'
                      }`}
                    >
                      {checked && <CheckIcon className="h-3 w-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Optional Invite Friends */}
          <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <UsersIcon className="h-4 w-4 text-orange-500" />
                <h2 className="text-xs font-bold tracking-wide text-stone-600 uppercase">
                  直接邀請好友（選填）
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {friends.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedFriendIds((prev) =>
                        prev.length === friends.length ? [] : friends.map((f) => f.id),
                      )
                    }
                    className="cursor-pointer text-[11px] font-semibold text-orange-600 hover:text-orange-700"
                  >
                    {selectedFriendIds.length === friends.length ? '取消全選' : '全選好友'}
                  </button>
                )}
                {selectedFriendIds.length > 0 && (
                  <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-700">
                    已選 {selectedFriendIds.length} 人
                  </span>
                )}
              </div>
            </div>

            {friendsLoading ? (
              <div className="flex gap-2">
                <div className="h-9 w-24 animate-pulse rounded-full bg-stone-100" />
                <div className="h-9 w-24 animate-pulse rounded-full bg-stone-100" />
              </div>
            ) : friends.length === 0 ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-stone-50 px-3.5 py-2.5">
                <p className="text-xs text-stone-500">尚無好友，建團後可用邀請連結分享</p>
                <Link
                  to="/friends"
                  className="shrink-0 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100"
                >
                  去加好友
                </Link>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {friends.map((friend) => {
                  const selected = selectedFriendIds.includes(friend.id);
                  const friendName = friend.display_name.trim() || '好友';
                  return (
                    <button
                      key={friend.id}
                      type="button"
                      onClick={() => toggleFriend(friend.id)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border py-1 pr-3 pl-1.5 text-xs font-medium transition ${
                        selected
                          ? 'border-orange-400 bg-orange-50 text-orange-800'
                          : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-stone-300'
                      }`}
                    >
                      <Avatar name={friendName} url={friend.avatar_url} size="xs" />
                      <span>{friendName}</span>
                      {selected && <CheckIcon className="h-3 w-3 text-orange-600" />}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Error Banner */}
          {errorMessage && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
            >
              {errorMessage}
            </div>
          )}

          {/* Submit CTA */}
          <button
            type="submit"
            disabled={submitting}
            className={`w-full cursor-pointer rounded-2xl px-4 py-3.5 text-sm font-bold text-white shadow-md transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 ${
              mode === 'poll'
                ? 'bg-gradient-to-r from-orange-500 to-amber-500 shadow-orange-500/20 hover:brightness-105'
                : 'bg-gradient-to-r from-emerald-600 to-teal-500 shadow-emerald-600/20 hover:brightness-105'
            }`}
          >
            {submitting
              ? '正在建立活動…'
              : mode === 'poll'
                ? '發起投票揪團'
                : '發起即時成團'}
          </button>
        </form>
      </div>
    </div>
  );
}
