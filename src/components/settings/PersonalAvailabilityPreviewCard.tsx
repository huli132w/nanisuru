import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  buildFourWeekWindow,
  fetchPersonalAvailabilitiesInRange,
  pruneExpiredPersonalAvailabilities,
  rowsToSlotMap,
  SLOTS_PER_DAY,
  TOTAL_WEEKS,
} from '../../lib/personalAvailabilities';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, EditIcon } from '../Icons';

interface PersonalAvailabilityPreviewCardProps {
  userId: string | undefined;
}

const PREVIEW_HOUR_MARKERS = [
  { slotIdx: 0, label: '00' },
  { slotIdx: 12, label: '06' },
  { slotIdx: 24, label: '12' },
  { slotIdx: 36, label: '18' },
] as const;

const SLOT_INDICES = Array.from({ length: SLOTS_PER_DAY }, (_, i) => i);

export function PersonalAvailabilityPreviewCard({
  userId,
}: PersonalAvailabilityPreviewCardProps) {
  const fourWeekWindow = useMemo(() => buildFourWeekWindow(), []);
  const [weekIndex, setWeekIndex] = useState(0);
  const [slotsByDate, setSlotsByDate] = useState<Map<string, Set<number>>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);

  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      if (!userId) {
        if (active) {
          setSlotsByDate(new Map());
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      setErrorText(null);

      // Background cleanup of expired records strictly before this week's Monday.
      void pruneExpiredPersonalAvailabilities(userId, fourWeekWindow.startDateStr);

      const { data, errorMessage } = await fetchPersonalAvailabilitiesInRange(
        userId,
        fourWeekWindow.startDateStr,
        fourWeekWindow.endDateStr,
      );

      if (!active) return;
      if (errorMessage) {
        setErrorText(errorMessage);
      } else {
        setSlotsByDate(rowsToSlotMap(data));
      }
      setLoading(false);
    }

    void load();
    return () => {
      active = false;
    };
  }, [userId, fourWeekWindow.startDateStr, fourWeekWindow.endDateStr]);

  const currentWeek = fourWeekWindow.weeks[weekIndex] ?? fourWeekWindow.weeks[0];

  function handlePrevWeek() {
    setWeekIndex((prev) => Math.max(0, prev - 1));
  }

  function handleNextWeek() {
    setWeekIndex((prev) => Math.min(TOTAL_WEEKS - 1, prev + 1));
  }

  function handleTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1) return;
    swipeStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  }

  function handleTouchEnd(e: TouchEvent<HTMLDivElement>) {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;

    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;

    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) {
        handleNextWeek();
      } else {
        handlePrevWeek();
      }
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
      {/* Zero-filler Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <CalendarIcon className="h-4 w-4 text-orange-500" />
          <h3 className="text-sm font-bold text-stone-900">個人空檔</h3>
        </div>
        <Link
          to="/settings/availability"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
        >
          <EditIcon className="h-3.5 w-3.5" />
          編輯
        </Link>
      </div>

      {errorText && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
        >
          {errorText}
        </div>
      )}

      {/* Compact Week Navigation Bar */}
      <div className="flex items-center justify-between gap-2 rounded-2xl bg-stone-50 px-2 py-1.5">
        <button
          type="button"
          onClick={handlePrevWeek}
          disabled={weekIndex === 0}
          aria-label="上一週"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-xl text-stone-600 transition hover:bg-white hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronLeftIcon className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-1.5 text-xs">
          <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10.5px] font-bold text-orange-700">
            {currentWeek.tabLabel}
          </span>
          <span className="font-mono font-semibold text-stone-700 tabular-nums">
            {currentWeek.rangeLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={handleNextWeek}
          disabled={weekIndex === TOTAL_WEEKS - 1}
          aria-label="下一週"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-xl text-stone-600 transition hover:bg-white hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronRightIcon className="h-4 w-4" />
        </button>
      </div>

      {/* Mini Read-Only Weekly Grid (Swipeable) */}
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="select-none"
      >
        {/* Day Headers (Mon..Sun) */}
        <div className="mb-1.5 grid grid-cols-[22px_repeat(7,minmax(0,1fr))] gap-x-1 text-center">
          <span />
          {currentWeek.dates.map((day) => (
            <div key={day.dateStr} className="leading-tight">
              <div
                className={`text-[10px] font-semibold ${
                  day.isToday ? 'text-orange-600' : 'text-stone-400'
                }`}
              >
                {day.weekdayLabel}
              </div>
              <div
                className={`font-mono text-[10.5px] font-bold tabular-nums ${
                  day.isToday
                    ? 'mx-auto inline-flex h-4 w-5 items-center justify-center rounded-full bg-orange-500 text-white'
                    : 'text-stone-700'
                }`}
              >
                {day.dayNumber}
              </div>
            </div>
          ))}
        </div>

        {loading ? (
          <div className="h-48 animate-pulse rounded-2xl bg-stone-100" />
        ) : (
          <div className="grid grid-cols-[22px_minmax(0,1fr)] items-stretch">
            {/* Left Hour Labels (00, 06, 12, 18) */}
            <div className="relative h-48 pr-1">
              {PREVIEW_HOUR_MARKERS.map((marker) => (
                <span
                  key={marker.label}
                  style={{ top: `${(marker.slotIdx / SLOTS_PER_DAY) * 100}%` }}
                  className="absolute right-1 -translate-y-1/2 font-mono text-[9px] leading-none text-stone-400 tabular-nums first:translate-y-0"
                >
                  {marker.label}
                </span>
              ))}
            </div>

            {/* 7 Columns × 48 Compact Cells (4px each = 192px / h-48) */}
            <div className="relative grid h-48 grid-cols-7 gap-x-1 overflow-hidden rounded-xl border border-stone-200/80 bg-stone-100/70 p-0.5">
              {/* Subtle 06 / 12 / 18 Horizontal Reference Lines */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-1/4 border-t border-stone-300/50"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-stone-300/60"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-3/4 border-t border-stone-300/50"
              />

              {currentWeek.dates.map((day) => {
                const daySlots = slotsByDate.get(day.dateStr);
                return (
                  <div
                    key={day.dateStr}
                    className="grid h-full grid-rows-[repeat(48,minmax(0,1fr))] overflow-hidden rounded-md bg-stone-100"
                  >
                    {SLOT_INDICES.map((slotIdx) => {
                      const active = daySlots?.has(slotIdx) ?? false;
                      return (
                        <div
                          key={slotIdx}
                          className={active ? 'bg-orange-400' : 'bg-stone-100'}
                        />
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 4-Week Pagination Dots */}
      <div className="flex items-center justify-center gap-1.5 pt-0.5">
        {fourWeekWindow.weeks.map((week) => {
          const isCurrent = week.weekIndex === weekIndex;
          return (
            <button
              key={week.weekIndex}
              type="button"
              onClick={() => setWeekIndex(week.weekIndex)}
              aria-label={`切換至${week.tabLabel}（${week.rangeLabel}）`}
              aria-current={isCurrent ? 'page' : undefined}
              className={`h-1.5 cursor-pointer rounded-full transition-all ${
                isCurrent ? 'w-5 bg-orange-500' : 'w-1.5 bg-stone-300 hover:bg-stone-400'
              }`}
            />
          );
        })}
      </div>
    </section>
  );
}
