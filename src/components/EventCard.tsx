import { Link } from 'react-router-dom';
import {
  formatDateRange,
  formatDeadlineCountdown,
  formatTimeRange,
} from '../lib/datetime';
import { formatCurrency } from '../lib/itinerary';
import { Avatar } from './Avatar';
import {
  BoltIcon,
  CalendarIcon,
  ClockIcon,
  MapPinIcon,
  PollIcon,
  UsersIcon,
  WalletIcon,
} from './Icons';

export type BulletinFilter = 'all' | 'voting' | 'confirmed' | 'ended';

export interface BulletinEventItem {
  id: string;
  host_id: string;
  mode: string;
  status: string;
  title: string;
  location: string;
  notes: string;
  tags: string[];
  invite_code: string;
  date_range_start: string | null;
  date_range_end: string | null;
  min_participants: number | null;
  target_participants: number | null;
  max_participants: number | null;
  expected_duration_minutes: number | null;
  voting_deadline: string | null;
  final_start_at: string | null;
  final_end_at: string | null;
  host: {
    id: string;
    display_name: string;
    avatar_url: string | null;
  } | null;
  joinedCount: number;
  myRsvpStatus: string | null;
  myRole: string | null;
  myJoinedAt: string | null;
  estimatedTotalCost: number;
}

export function getEffectiveEventBucket(
  event: Pick<BulletinEventItem, 'status' | 'final_end_at'>,
  nowMs: number,
): Exclude<BulletinFilter, 'all'> {
  if (event.status === 'ended' || event.status === 'cancelled') {
    return 'ended';
  }
  if (
    event.status === 'confirmed' &&
    event.final_end_at &&
    new Date(event.final_end_at).getTime() < nowMs
  ) {
    return 'ended';
  }
  if (event.status === 'voting') {
    return 'voting';
  }
  return 'confirmed';
}

interface EventCardProps {
  event: BulletinEventItem;
  nowMs: number;
}

export function EventCard({ event, nowMs }: EventCardProps) {
  const bucket = getEffectiveEventBucket(event, nowMs);
  const isPoll = event.mode === 'poll';
  const isCancelled = event.status === 'cancelled';
  const isFull =
    event.mode === 'instant' &&
    event.max_participants !== null &&
    event.joinedCount >= event.max_participants;
  const isInvited = event.myRsvpStatus === 'invited';

  const hostName = event.host?.display_name?.trim() || '主揪';
  const hostAvatar = event.host?.avatar_url ?? null;
  const locationText = event.location.trim() || '地點待定';

  const deadlineInfo =
    bucket === 'voting' ? formatDeadlineCountdown(event.voting_deadline, nowMs) : null;

  const pinColorClass =
    bucket === 'voting'
      ? 'bg-amber-400 ring-amber-100'
      : bucket === 'confirmed'
        ? 'bg-emerald-500 ring-emerald-100'
        : 'bg-stone-300 ring-stone-100';

  const cardSurfaceClass =
    bucket === 'ended'
      ? 'border-stone-200 bg-stone-50'
      : isInvited
        ? 'border-orange-300 bg-white'
        : 'border-stone-200 bg-white';

  const visibleTags = event.tags.slice(0, 3);

  return (
    <Link
      to={`/events/${event.id}`}
      className={`group relative block rounded-2xl border p-3.5 shadow-[0_1px_2px_rgba(28,25,23,0.04)] transition active:scale-[0.985] hover:border-orange-300 hover:shadow-sm ${cardSurfaceClass}`}
    >
      {/* Top Pin & Status Row */}
      <div className="mb-2 flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`h-2.5 w-2.5 shrink-0 rounded-full ring-4 ${pinColorClass}`}
          />
          {bucket === 'voting' && (
            <span className="inline-flex items-center gap-0.5 truncate rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              <PollIcon className="h-2.5 w-2.5 shrink-0" />
              投票中
            </span>
          )}
          {bucket === 'confirmed' && (
            <span className="inline-flex items-center gap-0.5 truncate rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
              {!isPoll && <BoltIcon className="h-2.5 w-2.5 shrink-0" />}
              {isFull ? '已額滿' : '已成團'}
            </span>
          )}
          {bucket === 'ended' && (
            <span className="inline-flex items-center truncate rounded-full bg-stone-200/80 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
              {isCancelled ? '已取消' : '已結束'}
            </span>
          )}
        </div>

        {isInvited && bucket !== 'ended' && (
          <span className="shrink-0 rounded-full bg-orange-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
            受邀
          </span>
        )}
      </div>

      {/* Title */}
      <h2
        className={`line-clamp-2 text-[15px] leading-snug font-bold tracking-tight group-hover:text-orange-600 ${
          bucket === 'ended' ? 'text-stone-600' : 'text-stone-900'
        }`}
      >
        {event.title}
      </h2>

      {/* Time or Voting Status Box */}
      <div
        className={`mt-2.5 rounded-xl px-2.5 py-2 text-[11px] leading-relaxed ${
          bucket === 'voting'
            ? deadlineInfo?.isUrgent
              ? 'bg-rose-50/80 text-rose-700'
              : 'bg-amber-50/75 text-amber-900'
            : bucket === 'confirmed'
              ? 'bg-emerald-50/70 text-emerald-900'
              : 'bg-stone-100/80 text-stone-600'
        }`}
      >
        {bucket === 'voting' ? (
          <div className="space-y-1">
            <div className="flex items-start gap-1.5 font-semibold">
              <ClockIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{deadlineInfo?.label ?? '投票中'}</span>
            </div>
            {(event.date_range_start || event.date_range_end) && (
              <div
                className={`flex items-start gap-1.5 text-[10.5px] ${
                  deadlineInfo?.isUrgent ? 'text-rose-600' : 'text-amber-800'
                }`}
              >
                <CalendarIcon className="mt-0.5 h-3 w-3 shrink-0" />
                <span>{formatDateRange(event.date_range_start, event.date_range_end)}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-start gap-1.5 font-semibold">
            <ClockIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{formatTimeRange(event.final_start_at, event.final_end_at)}</span>
          </div>
        )}
      </div>

      {/* Location */}
      <div className="mt-2.5 flex items-start gap-1.5 text-xs text-stone-600">
        <MapPinIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
        <span className="line-clamp-2 leading-snug">{locationText}</span>
      </div>

      {/* Estimated Total Cost */}
      {event.estimatedTotalCost > 0 && (
        <div className="mt-1.5 flex items-start gap-1.5 text-xs text-stone-600">
          <WalletIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
          <span className="leading-snug">{formatCurrency(event.estimatedTotalCost)}</span>
        </div>
      )}

      {/* Optional Tags */}
      {visibleTags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1">
          {visibleTags.map((tag) => (
            <span
              key={tag}
              className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600"
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      {/* Footer: Host & Participant Count */}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-stone-100 pt-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Avatar name={hostName} url={hostAvatar} size="xs" />
          <span className="truncate text-[11px] font-medium text-stone-600">{hostName}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-stone-500">
          <UsersIcon className="h-3 w-3 text-stone-400" />
          <span>
            {event.mode === 'instant' && event.max_participants
              ? `${event.joinedCount}/${event.max_participants}`
              : `${event.joinedCount} 人`}
          </span>
        </div>
      </div>
    </Link>
  );
}
