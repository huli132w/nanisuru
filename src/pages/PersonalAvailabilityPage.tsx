import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  TrashIcon,
  XIcon,
} from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';
import {
  buildFourWeekWindow,
  cloneSlotMap,
  fetchPersonalAvailabilitiesInRange,
  pruneExpiredPersonalAvailabilities,
  rowsToSlotMap,
  savePersonalAvailabilitiesWindow,
  SLOTS_PER_DAY,
  TOTAL_WEEKS,
} from '../lib/personalAvailabilities';

type PaintAction = 'paint' | 'erase';

interface PaintTracker {
  active: boolean;
  pointerId: number | null;
  action: PaintAction;
  lastDate: string | null;
  lastSlot: number | null;
}

const SLOT_INDICES = Array.from({ length: SLOTS_PER_DAY }, (_, i) => i);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function readCellFromElement(el: Element | null): { dateStr: string; slotIdx: number } | null {
  const cell = el?.closest<HTMLElement>('[data-date][data-slot]');
  if (!cell) return null;
  const dateStr = cell.dataset.date;
  const slotIdx = Number(cell.dataset.slot);
  if (!dateStr || !Number.isInteger(slotIdx) || slotIdx < 0 || slotIdx >= SLOTS_PER_DAY) {
    return null;
  }
  return { dateStr, slotIdx };
}

export function PersonalAvailabilityPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const fourWeekWindow = useMemo(() => buildFourWeekWindow(), []);
  const [weekIndex, setWeekIndex] = useState(0);
  const [draftByDate, setDraftByDate] = useState<Map<string, Set<number>>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const draftRef = useRef<Map<string, Set<number>>>(draftByDate);
  draftRef.current = draftByDate;

  const paintTrackerRef = useRef<PaintTracker>({
    active: false,
    pointerId: null,
    action: 'paint',
    lastDate: null,
    lastSlot: null,
  });

  const headerSwipeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      if (!user) {
        if (active) setLoading(false);
        return;
      }

      setLoading(true);
      setErrorText(null);

      // Background cleanup of expired records strictly before this week's Monday.
      void pruneExpiredPersonalAvailabilities(user.id, fourWeekWindow.startDateStr);

      const { data, errorMessage } = await fetchPersonalAvailabilitiesInRange(
        user.id,
        fourWeekWindow.startDateStr,
        fourWeekWindow.endDateStr,
      );

      if (!active) return;
      if (errorMessage) {
        setErrorText(errorMessage);
      } else {
        setDraftByDate(rowsToSlotMap(data));
      }
      setLoading(false);
    }

    void load();
    return () => {
      active = false;
    };
  }, [user, fourWeekWindow.startDateStr, fourWeekWindow.endDateStr]);

  const currentWeek = fourWeekWindow.weeks[weekIndex] ?? fourWeekWindow.weeks[0];

  const weekHasSlots = useMemo(
    () =>
      fourWeekWindow.weeks.map((week) =>
        week.dates.some((day) => (draftByDate.get(day.dateStr)?.size ?? 0) > 0),
      ),
    [fourWeekWindow.weeks, draftByDate],
  );

  const currentWeekHasSlots = weekHasSlots[weekIndex] ?? false;

  const applyCells = useCallback(
    (cells: { dateStr: string; slotIdx: number }[], action: PaintAction) => {
      if (cells.length === 0) return;

      setDraftByDate((prev) => {
        let changed = false;
        let next: Map<string, Set<number>> | null = null;

        for (const { dateStr, slotIdx } of cells) {
          const currentSet = (next ?? prev).get(dateStr);
          const hasSlot = currentSet?.has(slotIdx) ?? false;

          if (action === 'paint' && !hasSlot) {
            if (!next) next = cloneSlotMap(prev);
            let targetSet = next.get(dateStr);
            if (!targetSet) {
              targetSet = new Set<number>();
              next.set(dateStr, targetSet);
            }
            targetSet.add(slotIdx);
            changed = true;
          } else if (action === 'erase' && hasSlot) {
            if (!next) next = cloneSlotMap(prev);
            const targetSet = next.get(dateStr);
            if (targetSet) {
              targetSet.delete(slotIdx);
              if (targetSet.size === 0) {
                next.delete(dateStr);
              }
            }
            changed = true;
          }
        }

        return changed && next ? next : prev;
      });
      setIsDirty(true);
    },
    [],
  );

  function resetPaintTracker() {
    const tracker = paintTrackerRef.current;
    tracker.active = false;
    tracker.pointerId = null;
    tracker.lastDate = null;
    tracker.lastSlot = null;
  }

  function handleGridPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (loading || saving) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const targetEl = e.target instanceof Element ? e.target : null;
    const cell = readCellFromElement(targetEl);
    if (!cell) return;

    e.preventDefault();
    const isCurrentlyFilled = draftRef.current.get(cell.dateStr)?.has(cell.slotIdx) ?? false;
    const action: PaintAction = isCurrentlyFilled ? 'erase' : 'paint';

    paintTrackerRef.current = {
      active: true,
      pointerId: e.pointerId,
      action,
      lastDate: cell.dateStr,
      lastSlot: cell.slotIdx,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic environments where pointer capture is unavailable.
    }

    applyCells([cell], action);
  }

  function handleGridPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const tracker = paintTrackerRef.current;
    if (!tracker.active || tracker.pointerId !== e.pointerId) return;

    const cell = readCellFromElement(document.elementFromPoint(e.clientX, e.clientY));
    if (!cell) return;

    if (cell.dateStr === tracker.lastDate && cell.slotIdx === tracker.lastSlot) {
      return;
    }

    const batch: { dateStr: string; slotIdx: number }[] = [];
    if (
      cell.dateStr === tracker.lastDate &&
      tracker.lastSlot !== null &&
      Math.abs(cell.slotIdx - tracker.lastSlot) > 1
    ) {
      const start = Math.min(tracker.lastSlot, cell.slotIdx);
      const end = Math.max(tracker.lastSlot, cell.slotIdx);
      for (let s = start; s <= end; s += 1) {
        batch.push({ dateStr: cell.dateStr, slotIdx: s });
      }
    } else {
      batch.push(cell);
    }

    tracker.lastDate = cell.dateStr;
    tracker.lastSlot = cell.slotIdx;
    applyCells(batch, tracker.action);
  }

  function handleGridPointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
    const tracker = paintTrackerRef.current;
    if (tracker.pointerId !== null && tracker.pointerId !== e.pointerId) return;
    resetPaintTracker();
  }

  function handleHeaderTouchStart(e: ReactTouchEvent<HTMLElement>) {
    if (e.touches.length !== 1) return;
    headerSwipeStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  }

  function handleHeaderTouchEnd(e: ReactTouchEvent<HTMLElement>) {
    const start = headerSwipeStartRef.current;
    headerSwipeStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;

    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) {
        setWeekIndex((prev) => Math.min(TOTAL_WEEKS - 1, prev + 1));
      } else {
        setWeekIndex((prev) => Math.max(0, prev - 1));
      }
    }
  }

  function handleClearCurrentWeek() {
    if (saving || !currentWeekHasSlots) return;
    setDraftByDate((prev) => {
      const next = cloneSlotMap(prev);
      for (const day of currentWeek.dates) {
        next.delete(day.dateStr);
      }
      return next;
    });
    setIsDirty(true);
  }

  function handleBack() {
    if (saving) return;
    if (isDirty && !window.confirm('尚有未儲存的空檔變更，確定要離開嗎？')) {
      return;
    }
    navigate('/settings');
  }

  async function handleSave() {
    if (!user || saving) return;
    setSaving(true);
    setErrorText(null);

    try {
      const { errorMessage } = await savePersonalAvailabilitiesWindow(
        user.id,
        fourWeekWindow,
        draftByDate,
      );
      if (errorMessage) {
        setErrorText(errorMessage);
        return;
      }
      setIsDirty(false);
      navigate('/settings', { replace: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="h-dvh w-full overflow-hidden bg-[#faf8f5] text-stone-900">
      <div className="relative mx-auto flex h-dvh w-full max-w-xl flex-col overflow-hidden">
        {/* Compact Sticky-Top Navigation Bar (Swipeable Across 4 Weeks) */}
        <header
          onTouchStart={handleHeaderTouchStart}
          onTouchEnd={handleHeaderTouchEnd}
          className="shrink-0 space-y-2 border-b border-stone-200 bg-[#faf8f5] px-2.5 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 select-none"
        >
          {/* Row 1: Back, Week Range + Arrows, Clear Week, Save */}
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              disabled={saving}
              onClick={handleBack}
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-xl px-1.5 py-1.5 text-xs font-semibold text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900 disabled:opacity-50"
            >
              <ChevronLeftIcon className="h-4 w-4" />
              返回
            </button>

            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                disabled={weekIndex === 0}
                onClick={() => setWeekIndex((prev) => Math.max(0, prev - 1))}
                aria-label="上一週"
                className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-stone-600 transition hover:bg-stone-200/60 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ChevronLeftIcon className="h-4 w-4" />
              </button>
              <span className="truncate font-mono text-xs font-bold text-stone-800 tabular-nums">
                {currentWeek.rangeLabel}
              </span>
              <button
                type="button"
                disabled={weekIndex === TOTAL_WEEKS - 1}
                onClick={() => setWeekIndex((prev) => Math.min(TOTAL_WEEKS - 1, prev + 1))}
                aria-label="下一週"
                className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-stone-600 transition hover:bg-stone-200/60 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ChevronRightIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={saving || !currentWeekHasSlots}
                onClick={handleClearCurrentWeek}
                aria-label="清除本週空檔"
                title="清除本週"
                className="inline-flex cursor-pointer items-center gap-0.5 rounded-xl border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-stone-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <TrashIcon className="h-3.5 w-3.5" />
                <span className="hidden xs:inline sm:inline">清除</span>
              </button>
              <button
                type="button"
                disabled={saving || loading}
                onClick={() => void handleSave()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-orange-500 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-orange-600 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <CheckIcon className="h-3.5 w-3.5" />
                <span>{saving ? '儲存中' : '儲存'}</span>
              </button>
            </div>
          </div>

          {/* Row 2: 4-Week Quick Switch Tabs */}
          <div
            role="tablist"
            aria-label="選擇週次"
            className="grid grid-cols-4 gap-1 rounded-xl bg-stone-200/65 p-0.5"
          >
            {fourWeekWindow.weeks.map((week) => {
              const isSelected = week.weekIndex === weekIndex;
              const hasAny = weekHasSlots[week.weekIndex];
              return (
                <button
                  key={week.weekIndex}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setWeekIndex(week.weekIndex)}
                  className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg py-1 text-[11px] font-bold transition ${
                    isSelected
                      ? 'bg-white text-orange-600 shadow-2xs'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  <span>{week.tabLabel}</span>
                  {hasAny && (
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-orange-500' : 'bg-orange-400/80'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </header>

        {/* Floating Error Toast (does not displace fixed grid height) */}
        {errorText && (
          <div
            role="alert"
            className="absolute inset-x-3 top-[calc(5.75rem+env(safe-area-inset-top))] z-30 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 shadow-sm"
          >
            <span className="min-w-0 flex-1">{errorText}</span>
            <button
              type="button"
              onClick={() => setErrorText(null)}
              aria-label="關閉錯誤提示"
              className="shrink-0 cursor-pointer rounded p-0.5 text-rose-500 hover:bg-rose-100"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Full-Height Non-Scrolling 7×48 Weekly Calendar Grid */}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {/* Weekday + Date Column Headers */}
          <div className="mb-1 grid shrink-0 grid-cols-[24px_repeat(7,minmax(0,1fr))] text-center select-none">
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
                  className={`font-mono text-[11px] font-bold tabular-nums ${
                    day.isToday
                      ? 'mx-auto inline-flex h-4 w-5 items-center justify-center rounded-full bg-orange-500 text-white'
                      : day.isPast
                        ? 'text-stone-400'
                        : 'text-stone-700'
                  }`}
                >
                  {day.dayNumber}
                </div>
              </div>
            ))}
          </div>

          {/* 48-Row Grid Container Filling Remaining Viewport Height */}
          {loading ? (
            <div className="min-h-0 flex-1 animate-pulse rounded-xl bg-stone-200/70" />
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-[24px_minmax(0,1fr)]">
              {/* Left 2-Hour Time Axis (00, 02, ..., 22) */}
              <div
                aria-hidden="true"
                className="grid h-full min-h-0 grid-rows-[repeat(48,minmax(0,1fr))] pr-1 select-none"
              >
                {SLOT_INDICES.map((slotIdx) => (
                  <div key={slotIdx} className="relative min-h-0">
                    {slotIdx % 4 === 0 && (
                      <span
                        className={`absolute right-0.5 font-mono text-[9px] leading-none text-stone-400 tabular-nums ${
                          slotIdx === 0 ? 'top-0' : '-top-1'
                        }`}
                      >
                        {pad2(slotIdx / 2)}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {/* 7 Columns × 48 Half-Hour Paintable Cells */}
              <div
                role="grid"
                aria-label={`${currentWeek.tabLabel}（${currentWeek.rangeLabel}）個人空檔網格`}
                onPointerDown={handleGridPointerDown}
                onPointerMove={handleGridPointerMove}
                onPointerUp={handleGridPointerEnd}
                onPointerCancel={handleGridPointerEnd}
                onLostPointerCapture={handleGridPointerEnd}
                onContextMenu={(e) => e.preventDefault()}
                className="grid h-full min-h-0 touch-none grid-cols-7 grid-rows-[repeat(48,minmax(0,1fr))] overflow-hidden rounded-xl border border-stone-200/90 bg-white select-none [-webkit-touch-callout:none]"
              >
                {SLOT_INDICES.map((slotIdx) => {
                  const isWholeHour = slotIdx > 0 && slotIdx % 2 === 0;
                  const isTwoHour = slotIdx > 0 && slotIdx % 4 === 0;
                  return currentWeek.dates.map((day, dayIdx) => {
                    const isFilled = draftByDate.get(day.dateStr)?.has(slotIdx) ?? false;
                    const rightBorder =
                      dayIdx < 6
                        ? isFilled
                          ? 'border-r border-orange-300/50'
                          : 'border-r border-stone-100'
                        : '';
                    const topBorder = isTwoHour
                      ? isFilled
                        ? 'border-t border-orange-300/65'
                        : 'border-t border-stone-200'
                      : isWholeHour
                        ? isFilled
                          ? 'border-t border-orange-300/45'
                          : 'border-t border-stone-200/60'
                        : '';

                    return (
                      <div
                        key={`${day.dateStr}-${slotIdx}`}
                        data-date={day.dateStr}
                        data-slot={slotIdx}
                        className={`min-h-0 min-w-0 cursor-pointer ${
                          isFilled ? 'bg-orange-400' : 'bg-white'
                        } ${rightBorder} ${topBorder}`}
                      />
                    );
                  });
                })}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
