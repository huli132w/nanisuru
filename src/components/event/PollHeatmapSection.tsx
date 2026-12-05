import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  availabilitiesToSlotKeys,
  makeSlotKey,
  mergeSlotKeysToIntervals,
  parseSlotKey,
} from '../../lib/availabilityGrid';
import {
  enumerateLocalDates,
  formatLocalDateBadge,
  formatTimeRange,
  toLocalDateInputValue,
  toLocalDateTimeInputValue,
} from '../../lib/datetime';
import { supabase } from '../../lib/supabase';
import { Avatar } from '../Avatar';
import { CheckIcon, EditIcon, PollIcon, UsersIcon, XIcon } from '../Icons';
import type { MyAvailabilityRow } from './AvailabilityEditorSection';

export interface HeatmapSlot {
  slot_start: string;
  slot_end: string;
  available_count: number;
  user_ids: string[];
}

export interface EventMemberProfile {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  role: string;
  rsvp_status: string;
  is_muted: boolean;
}

interface PollHeatmapSectionProps {
  eventId: string;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  minParticipants: number | null;
  targetParticipants: number | null;
  expectedDurationMinutes: number | null;
  slots: HeatmapSlot[];
  myAvailabilities: MyAvailabilityRow[];
  canEditAvailability: boolean;
  participantsById: Map<string, EventMemberProfile>;
  canFinalize: boolean;
  onPickForFinalize?: (startLocalValue: string, endLocalValue: string) => void;
  onAvailabilitiesSaved?: () => Promise<void>;
}

type HeatmapMode = 'view' | 'edit';
type DragAction = 'add' | 'remove';

interface GridCoord {
  col: number;
  row: number;
}

interface DragPreviewState {
  anchor: GridCoord;
  current: GridCoord;
  action: DragAction;
}

type TouchPhase = 'idle' | 'touch-pending' | 'touch-dragging' | 'touch-scrolling' | 'mouse-dragging';

interface InteractionTracker {
  phase: TouchPhase;
  anchor: GridCoord | null;
  current: GridCoord | null;
  action: DragAction;
  startX: number;
  startY: number;
  longPressTimer: number | null;
  lastTouchEndAt: number;
  lockedScrollTop: number;
  lockedScrollLeft: number;
}

const LONG_PRESS_DELAY_MS = 200;
const TOUCH_MOVE_SLOP_PX = 8;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatHalfHourIndex(index: number): string {
  const hour = Math.floor(index / 2);
  const minute = index % 2 === 0 ? 0 : 30;
  return `${pad2(hour)}:${pad2(minute)}`;
}

function getHeatCellStyle(
  count: number,
  maxCount: number,
  minParticipants: number | null,
  targetParticipants: number | null,
  isSelected: boolean,
): string {
  if (count <= 0) {
    return isSelected
      ? 'bg-stone-100 text-stone-400 ring-2 ring-stone-900 ring-inset'
      : 'bg-stone-50/90 text-transparent hover:bg-stone-100';
  }

  const ratio = maxCount > 0 ? count / maxCount : 0;
  let tone = 'bg-amber-100 text-amber-900';
  if (ratio >= 0.85) {
    tone = 'bg-orange-500 text-white font-bold';
  } else if (ratio >= 0.6) {
    tone = 'bg-orange-400 text-white font-semibold';
  } else if (ratio >= 0.35) {
    tone = 'bg-amber-300/85 text-amber-950 font-semibold';
  }

  const meetsTarget = targetParticipants !== null && count >= targetParticipants;
  const meetsMin = minParticipants !== null && count >= minParticipants;

  if (isSelected) {
    return `${tone} ring-2 ring-stone-900 ring-inset`;
  }
  if (meetsTarget) {
    return `${tone} ring-1 ring-emerald-600/80 ring-inset`;
  }
  if (meetsMin) {
    return `${tone} ring-1 ring-amber-600/50 ring-inset`;
  }
  return tone;
}

function getEditCellStyle(
  count: number,
  maxCount: number,
  isDraftSelected: boolean,
  previewAction: DragAction | null,
): string {
  if (previewAction === 'add') {
    return 'bg-sky-400 text-white font-bold ring-2 ring-sky-700 ring-inset';
  }
  if (previewAction === 'remove') {
    return 'bg-rose-100 text-rose-500 font-semibold ring-2 ring-rose-400/90 ring-inset';
  }
  if (isDraftSelected) {
    return 'bg-sky-500 text-white font-bold ring-1 ring-sky-600/80 ring-inset shadow-2xs';
  }
  if (count <= 0) {
    return 'bg-stone-50/90 text-transparent hover:bg-sky-50';
  }

  const ratio = maxCount > 0 ? count / maxCount : 0;
  if (ratio >= 0.6) {
    return 'bg-orange-100/90 text-orange-700/85 font-semibold hover:bg-sky-50';
  }
  return 'bg-amber-50/95 text-amber-700/75 hover:bg-sky-50';
}

function readGridCoordFromElement(el: Element | null): GridCoord | null {
  const cell = el?.closest<HTMLElement>('[data-grid-col][data-grid-row]');
  if (!cell) return null;
  const col = Number(cell.dataset.gridCol);
  const row = Number(cell.dataset.gridRow);
  if (!Number.isInteger(col) || !Number.isInteger(row)) return null;
  return { col, row };
}

function isCoordInRect(col: number, row: number, preview: DragPreviewState | null): boolean {
  if (!preview) return false;
  const minCol = Math.min(preview.anchor.col, preview.current.col);
  const maxCol = Math.max(preview.anchor.col, preview.current.col);
  const minRow = Math.min(preview.anchor.row, preview.current.row);
  const maxRow = Math.max(preview.anchor.row, preview.current.row);
  return col >= minCol && col <= maxCol && row >= minRow && row <= maxRow;
}

export function PollHeatmapSection({
  eventId,
  dateRangeStart,
  dateRangeEnd,
  minParticipants,
  targetParticipants,
  expectedDurationMinutes,
  slots,
  myAvailabilities,
  canEditAvailability,
  participantsById,
  canFinalize,
  onPickForFinalize,
  onAvailabilitiesSaved,
}: PollHeatmapSectionProps) {
  const [mode, setMode] = useState<HeatmapMode>('view');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showFullDay, setShowFullDay] = useState(false);

  // Edit mode states
  const [draftSelectedKeys, setDraftSelectedKeys] = useState<Set<string>>(() =>
    availabilitiesToSlotKeys(myAvailabilities),
  );
  const [isDirty, setIsDirty] = useState(false);
  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);
  const [isTouchDragLocked, setIsTouchDragLocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const draftKeysRef = useRef<Set<string>>(draftSelectedKeys);
  draftKeysRef.current = draftSelectedKeys;

  const interactionRef = useRef<InteractionTracker>({
    phase: 'idle',
    anchor: null,
    current: null,
    action: 'add',
    startX: 0,
    startY: 0,
    longPressTimer: null,
    lastTouchEndAt: 0,
    lockedScrollTop: 0,
    lockedScrollLeft: 0,
  });

  const baselineKeys = useMemo(
    () => availabilitiesToSlotKeys(myAvailabilities),
    [myAvailabilities],
  );

  // Build map keyed by local "YYYY-MM-DD|slotIndex" (slotIndex: 0..47)
  const { slotMap, dateColumns, minSlotIdx, maxSlotIdx, maxCount, topSlots } = useMemo(() => {
    const map = new Map<string, HeatmapSlot>();
    const dateSet = new Set<string>(enumerateLocalDates(dateRangeStart, dateRangeEnd, 31));
    let earliestIdx = 47;
    let latestIdx = 0;
    let highestCount = 0;
    let hasAnySlot = false;

    for (const slot of slots) {
      const start = new Date(slot.slot_start);
      if (Number.isNaN(start.getTime())) continue;
      const dateStr = toLocalDateInputValue(start);
      const slotIndex = start.getHours() * 2 + (start.getMinutes() >= 30 ? 1 : 0);
      const key = makeSlotKey(dateStr, slotIndex);
      map.set(key, slot);
      dateSet.add(dateStr);

      if (slot.available_count > 0) {
        hasAnySlot = true;
        if (slotIndex < earliestIdx) earliestIdx = slotIndex;
        if (slotIndex > latestIdx) latestIdx = slotIndex;
        if (slot.available_count > highestCount) highestCount = slot.available_count;
      }
    }

    // Ensure all of the current user's saved availability slots are also covered in columns/window.
    for (const key of baselineKeys) {
      const parsed = parseSlotKey(key);
      if (!parsed) continue;
      dateSet.add(parsed.dateStr);
      hasAnySlot = true;
      if (parsed.slotIndex < earliestIdx) earliestIdx = parsed.slotIndex;
      if (parsed.slotIndex > latestIdx) latestIdx = parsed.slotIndex;
    }

    const sortedDates = Array.from(dateSet).sort();
    const sortedTop = [...slots]
      .filter((s) => s.available_count > 0)
      .sort((a, b) => {
        if (b.available_count !== a.available_count) return b.available_count - a.available_count;
        return new Date(a.slot_start).getTime() - new Date(b.slot_start).getTime();
      })
      .slice(0, 3);

    // Default visible window: 09:00 (18) to 21:30 (43), expanded to include all populated slots.
    const computedMin = hasAnySlot ? Math.min(18, Math.max(0, earliestIdx - 2)) : 18;
    const computedMax = hasAnySlot ? Math.max(43, Math.min(47, latestIdx + 2)) : 43;

    return {
      slotMap: map,
      dateColumns: sortedDates,
      minSlotIdx: computedMin,
      maxSlotIdx: computedMax,
      maxCount: highestCount,
      topSlots: sortedTop,
    };
  }, [dateRangeStart, dateRangeEnd, slots, baselineKeys]);

  const rowIndices = useMemo(() => {
    const startIdx = showFullDay ? 0 : minSlotIdx;
    const endIdx = showFullDay ? 47 : maxSlotIdx;
    const list: number[] = [];
    for (let i = startIdx; i <= endIdx; i += 1) {
      list.push(i);
    }
    return list;
  }, [showFullDay, minSlotIdx, maxSlotIdx]);

  const dateColumnsRef = useRef<string[]>(dateColumns);
  dateColumnsRef.current = dateColumns;
  const rowIndicesRef = useRef<number[]>(rowIndices);
  rowIndicesRef.current = rowIndices;

  const clearLongPressTimer = useCallback(() => {
    const tracker = interactionRef.current;
    if (tracker.longPressTimer !== null) {
      window.clearTimeout(tracker.longPressTimer);
      tracker.longPressTimer = null;
    }
  }, []);

  const resetInteraction = useCallback(() => {
    clearLongPressTimer();
    const tracker = interactionRef.current;
    tracker.phase = 'idle';
    tracker.anchor = null;
    tracker.current = null;
    setDragPreview(null);
    setIsTouchDragLocked(false);
  }, [clearLongPressTimer]);

  // Keep draft synced with DB availabilities when not locally modified.
  useEffect(() => {
    if (!isDirty) {
      setDraftSelectedKeys(new Set(baselineKeys));
    }
  }, [baselineKeys, isDirty]);

  // Force back to view mode if voting closes while editing.
  useEffect(() => {
    if (!canEditAvailability && mode === 'edit') {
      resetInteraction();
      setMode('view');
      setIsDirty(false);
      setDraftSelectedKeys(new Set(baselineKeys));
    }
  }, [canEditAvailability, mode, baselineKeys, resetInteraction]);

  const applyRectSelection = useCallback(
    (anchor: GridCoord, current: GridCoord, action: DragAction) => {
      const cols = dateColumnsRef.current;
      const rows = rowIndicesRef.current;
      const minCol = Math.max(0, Math.min(anchor.col, current.col));
      const maxCol = Math.min(cols.length - 1, Math.max(anchor.col, current.col));
      const minRow = Math.max(0, Math.min(anchor.row, current.row));
      const maxRow = Math.min(rows.length - 1, Math.max(anchor.row, current.row));

      setDraftSelectedKeys((prev) => {
        const next = new Set(prev);
        for (let c = minCol; c <= maxCol; c += 1) {
          const dateStr = cols[c];
          if (!dateStr) continue;
          for (let r = minRow; r <= maxRow; r += 1) {
            const slotIdx = rows[r];
            if (slotIdx === undefined) continue;
            const key = makeSlotKey(dateStr, slotIdx);
            if (action === 'add') {
              next.add(key);
            } else {
              next.delete(key);
            }
          }
        }
        return next;
      });
      setIsDirty(true);
      setFeedback(null);
    },
    [],
  );

  // Desktop mouse/pen drag lifecycle on window so releasing outside the table still commits cleanly.
  useEffect(() => {
    if (mode !== 'edit') return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      const tracker = interactionRef.current;
      if (tracker.phase !== 'mouse-dragging' || !tracker.anchor) return;
      const coord = readGridCoordFromElement(document.elementFromPoint(e.clientX, e.clientY));
      if (!coord) return;
      if (
        !tracker.current ||
        tracker.current.col !== coord.col ||
        tracker.current.row !== coord.row
      ) {
        tracker.current = coord;
        setDragPreview({
          anchor: tracker.anchor,
          current: coord,
          action: tracker.action,
        });
      }
    };

    const handleWindowPointerUp = () => {
      const tracker = interactionRef.current;
      if (tracker.phase !== 'mouse-dragging') return;
      const { anchor, current, action } = tracker;
      tracker.phase = 'idle';
      tracker.anchor = null;
      tracker.current = null;
      setDragPreview(null);
      if (anchor && current) {
        applyRectSelection(anchor, current, action);
      }
    };

    const handleWindowPointerCancel = () => {
      const tracker = interactionRef.current;
      if (tracker.phase !== 'mouse-dragging') return;
      resetInteraction();
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
    };
  }, [mode, applyRectSelection, resetInteraction]);

  // Mobile touch lifecycle: short tap toggles single cell, 200ms long press locks scroll & drags rectangle.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || mode !== 'edit') return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        clearLongPressTimer();
        return;
      }
      const target = e.target instanceof Element ? e.target : null;
      const coord = readGridCoordFromElement(target);
      if (!coord) return;

      const dateStr = dateColumnsRef.current[coord.col];
      const slotIdx = rowIndicesRef.current[coord.row];
      if (!dateStr || slotIdx === undefined) return;

      const key = makeSlotKey(dateStr, slotIdx);
      const touch = e.touches[0];
      const action: DragAction = draftKeysRef.current.has(key) ? 'remove' : 'add';

      clearLongPressTimer();
      const tracker = interactionRef.current;
      tracker.phase = 'touch-pending';
      tracker.anchor = coord;
      tracker.current = coord;
      tracker.action = action;
      tracker.startX = touch.clientX;
      tracker.startY = touch.clientY;

      tracker.longPressTimer = window.setTimeout(() => {
        if (tracker.phase !== 'touch-pending' || !tracker.anchor) return;
        tracker.phase = 'touch-dragging';
        tracker.longPressTimer = null;
        tracker.lockedScrollTop = container.scrollTop;
        tracker.lockedScrollLeft = container.scrollLeft;
        setIsTouchDragLocked(true);
        setDragPreview({
          anchor: tracker.anchor,
          current: tracker.anchor,
          action: tracker.action,
        });
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
        } catch {
          // Ignore haptic vibration errors on unsupported environments.
        }
      }, LONG_PRESS_DELAY_MS);
    };

    const handleTouchMove = (e: TouchEvent) => {
      const tracker = interactionRef.current;
      if (tracker.phase === 'idle' || tracker.phase === 'mouse-dragging') return;

      if (e.touches.length !== 1) {
        clearLongPressTimer();
        if (tracker.phase === 'touch-dragging') {
          resetInteraction();
        } else {
          tracker.phase = 'touch-scrolling';
        }
        return;
      }

      const touch = e.touches[0];

      if (tracker.phase === 'touch-pending') {
        const movedDist = Math.hypot(
          touch.clientX - tracker.startX,
          touch.clientY - tracker.startY,
        );
        if (movedDist > TOUCH_MOVE_SLOP_PX) {
          clearLongPressTimer();
          tracker.phase = 'touch-scrolling';
        }
        return;
      }

      if (tracker.phase === 'touch-dragging' && tracker.anchor) {
        // Lock container and page scroll while rectangle dragging is active.
        if (e.cancelable) {
          e.preventDefault();
        }
        const coord = readGridCoordFromElement(
          document.elementFromPoint(touch.clientX, touch.clientY),
        );
        if (
          coord &&
          (!tracker.current ||
            tracker.current.col !== coord.col ||
            tracker.current.row !== coord.row)
        ) {
          tracker.current = coord;
          setDragPreview({
            anchor: tracker.anchor,
            current: coord,
            action: tracker.action,
          });
        }
      }
    };

    const handleTouchEnd = () => {
      const tracker = interactionRef.current;
      clearLongPressTimer();

      if (tracker.phase === 'touch-pending' && tracker.anchor) {
        const { anchor, action } = tracker;
        tracker.phase = 'idle';
        tracker.anchor = null;
        tracker.current = null;
        tracker.lastTouchEndAt = Date.now();
        applyRectSelection(anchor, anchor, action);
        return;
      }

      if (tracker.phase === 'touch-dragging' && tracker.anchor && tracker.current) {
        const { anchor, current, action } = tracker;
        tracker.phase = 'idle';
        tracker.anchor = null;
        tracker.current = null;
        tracker.lastTouchEndAt = Date.now();
        setIsTouchDragLocked(false);
        setDragPreview(null);
        applyRectSelection(anchor, current, action);
        return;
      }

      tracker.phase = 'idle';
      tracker.anchor = null;
      tracker.current = null;
      setIsTouchDragLocked(false);
      setDragPreview(null);
    };

    const handleTouchCancel = () => {
      resetInteraction();
    };

    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });
    container.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      clearLongPressTimer();
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, [mode, applyRectSelection, clearLongPressTimer, resetInteraction]);

  const mergedDraftIntervals = useMemo(
    () => (mode === 'edit' ? mergeSlotKeysToIntervals(draftSelectedKeys) : []),
    [mode, draftSelectedKeys],
  );

  const selectedSlotInfo = useMemo(() => {
    if (!selectedKey) return null;
    const existing = slotMap.get(selectedKey);
    if (existing) {
      return existing;
    }
    const parsed = parseSlotKey(selectedKey);
    if (!parsed) return null;
    const start = new Date(`${parsed.dateStr}T${formatHalfHourIndex(parsed.slotIndex)}:00`);
    if (Number.isNaN(start.getTime())) return null;
    const end = new Date(start.getTime() + 30 * 60_000);
    return {
      slot_start: start.toISOString(),
      slot_end: end.toISOString(),
      available_count: 0,
      user_ids: [],
    };
  }, [selectedKey, slotMap]);

  function handleSwitchMode(nextMode: HeatmapMode) {
    if (nextMode === mode) return;
    if (nextMode === 'edit' && !canEditAvailability) return;
    resetInteraction();
    setFeedback(null);
    if (nextMode === 'edit') {
      setDraftSelectedKeys(new Set(baselineKeys));
      setIsDirty(false);
      setMode('edit');
    } else {
      setDraftSelectedKeys(new Set(baselineKeys));
      setIsDirty(false);
      setMode('view');
    }
  }

  function handleCancelEdit() {
    resetInteraction();
    setDraftSelectedKeys(new Set(baselineKeys));
    setIsDirty(false);
    setFeedback(null);
    setMode('view');
  }

  async function handleSaveEdit() {
    if (saving || !canEditAvailability) return;
    setFeedback(null);
    setSaving(true);
    const mergedSlots = mergeSlotKeysToIntervals(draftSelectedKeys);

    try {
      const { error } = await supabase.rpc('replace_my_availabilities', {
        event_id: eventId,
        slots: mergedSlots,
      });

      if (error) {
        setFeedback({ type: 'error', text: `儲存空檔失敗：${error.message}` });
        return;
      }

      if (onAvailabilitiesSaved) {
        await onAvailabilitiesSaved();
      }
      resetInteraction();
      setIsDirty(false);
      setMode('view');
      setFeedback({
        type: 'success',
        text:
          mergedSlots.length === 0
            ? '已清空你的空檔紀錄並同步更新熱力圖。'
            : `已儲存 ${mergedSlots.length} 筆合併空檔區間並同步更新！`,
      });
    } finally {
      setSaving(false);
    }
  }

  function handleCellPointerDown(
    e: React.PointerEvent<HTMLButtonElement>,
    colIdx: number,
    rowIdx: number,
    key: string,
  ) {
    if (mode !== 'edit') return;
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (e.button !== 0) return;

    const tracker = interactionRef.current;
    // Ignore synthetic mouse events fired right after touch interaction.
    if (Date.now() - tracker.lastTouchEndAt < 500) return;

    e.preventDefault();
    const action: DragAction = draftSelectedKeys.has(key) ? 'remove' : 'add';
    const coord: GridCoord = { col: colIdx, row: rowIdx };

    tracker.phase = 'mouse-dragging';
    tracker.anchor = coord;
    tracker.current = coord;
    tracker.action = action;

    setDragPreview({
      anchor: coord,
      current: coord,
      action,
    });
  }

  function handleCellClick(
    e: React.MouseEvent<HTMLButtonElement>,
    colIdx: number,
    rowIdx: number,
    key: string,
  ) {
    if (mode === 'view') {
      setSelectedKey(key);
      return;
    }
    // Keyboard activation (Enter / Space) in edit mode toggles the focused cell.
    if (e.detail === 0) {
      const action: DragAction = draftSelectedKeys.has(key) ? 'remove' : 'add';
      const coord: GridCoord = { col: colIdx, row: rowIdx };
      applyRectSelection(coord, coord, action);
    }
  }

  function handleSelectTopSlot(slot: HeatmapSlot) {
    const start = new Date(slot.slot_start);
    if (Number.isNaN(start.getTime())) return;
    const dateStr = toLocalDateInputValue(start);
    const idx = start.getHours() * 2 + (start.getMinutes() >= 30 ? 1 : 0);
    setSelectedKey(makeSlotKey(dateStr, idx));
    if (mode !== 'view') {
      handleCancelEdit();
    }
  }

  function handleApplyToFinalize(slotStartIso: string) {
    if (!onPickForFinalize) return;
    const start = new Date(slotStartIso);
    if (Number.isNaN(start.getTime())) return;
    const durationMin = expectedDurationMinutes ?? 60;
    const end = new Date(start.getTime() + durationMin * 60_000);
    onPickForFinalize(toLocalDateTimeInputValue(start), toLocalDateTimeInputValue(end));
  }

  function handleContainerScroll() {
    const tracker = interactionRef.current;
    const container = scrollContainerRef.current;
    if (tracker.phase === 'touch-dragging' && container) {
      if (container.scrollTop !== tracker.lockedScrollTop) {
        container.scrollTop = tracker.lockedScrollTop;
      }
      if (container.scrollLeft !== tracker.lockedScrollLeft) {
        container.scrollLeft = tracker.lockedScrollLeft;
      }
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border border-amber-200/80 bg-white p-4 shadow-2xs">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <PollIcon className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-bold text-stone-900">30 分鐘空檔熱力圖</h2>
        </div>

        {canEditAvailability ? (
          <div
            role="tablist"
            aria-label="熱力圖操作模式"
            className="inline-flex rounded-xl border border-stone-200 bg-stone-100/90 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'view'}
              onClick={() => handleSwitchMode('view')}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                mode === 'view'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <UsersIcon className="h-3 w-3" />
              檢視名單
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'edit'}
              onClick={() => handleSwitchMode('edit')}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                mode === 'edit'
                  ? 'bg-sky-500 text-white shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <EditIcon className="h-3 w-3" />
              框選空檔
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowFullDay((prev) => !prev)}
            className="cursor-pointer rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition hover:bg-stone-100"
          >
            {showFullDay ? '顯示精簡時段' : '展開 24 小時'}
          </button>
        )}
      </div>

      {/* Feedback Banner (Save success / error) */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
            feedback.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="關閉提示"
            className="shrink-0 cursor-pointer rounded p-0.5 opacity-70 transition hover:opacity-100"
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Mode-Specific Top Guidance / Top Voted Summary */}
      {mode === 'edit' ? (
        <div className="rounded-2xl border border-sky-200/80 bg-sky-50/80 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-sky-950">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-bold text-sky-800">
              {isTouchDragLocked
                ? '已啟動拖曳框選（捲動已鎖定，滑動手指框選範圍）'
                : '框選空檔模式：已高亮標示你目前登記的空檔'}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-sky-800/85">
            短按單格即可切換；電腦可直接拖曳、手機長按約 0.2 秒後拖曳即可批次框選或取消，相鄰格儲存時會自動合併。
          </p>
        </div>
      ) : topSlots.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-stone-500">熱門時段：</span>
          {topSlots.map((slot) => (
            <button
              key={slot.slot_start}
              type="button"
              onClick={() => handleSelectTopSlot(slot)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-800 ring-1 ring-orange-200 transition hover:bg-orange-100"
            >
              <span>{formatTimeRange(slot.slot_start, slot.slot_end)}</span>
              <span className="rounded-full bg-orange-500 px-1.5 text-[10px] text-white">
                {slot.available_count}人
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="rounded-2xl bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
          目前還沒有人填寫空檔，點右上角「框選空檔」或在下方手動登記你的有空時段吧！
        </p>
      )}

      {/* Legend + 24h Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-stone-500">
        {mode === 'edit' ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1 font-medium text-sky-700">
              <span className="h-3 w-3 rounded-xs bg-sky-500 ring-1 ring-sky-600/80" />
              我的空檔
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-3 w-3 rounded-xs bg-amber-100 ring-1 ring-amber-200" />
              他人有空參考
            </span>
            <span className="inline-flex items-center gap-1 text-rose-600">
              <span className="h-3 w-3 rounded-xs bg-rose-100 ring-1 ring-rose-400" />
              預覽取消
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span>人數少</span>
              <span className="h-3 w-3 rounded-xs bg-stone-100 ring-1 ring-stone-200" />
              <span className="h-3 w-3 rounded-xs bg-amber-100" />
              <span className="h-3 w-3 rounded-xs bg-amber-300/85" />
              <span className="h-3 w-3 rounded-xs bg-orange-400" />
              <span className="h-3 w-3 rounded-xs bg-orange-500" />
              <span>人數多</span>
            </div>
            {(minParticipants !== null || targetParticipants !== null) && (
              <div className="flex items-center gap-2">
                {minParticipants !== null && <span>必須 {minParticipants} 人</span>}
                {targetParticipants !== null && (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <span className="h-2.5 w-2.5 rounded-xs ring-1 ring-emerald-600" />
                    期望 {targetParticipants} 人
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {canEditAvailability && (
          <button
            type="button"
            onClick={() => setShowFullDay((prev) => !prev)}
            className="cursor-pointer rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition hover:bg-stone-100"
          >
            {showFullDay ? '顯示精簡時段' : '展開 24 小時'}
          </button>
        )}
      </div>

      {/* Heatmap Matrix */}
      {dateColumns.length === 0 ? (
        <p className="py-6 text-center text-xs text-stone-400">尚未設定投票日期範圍。</p>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={handleContainerScroll}
          onContextMenu={mode === 'edit' ? (e) => e.preventDefault() : undefined}
          className={`max-h-80 overflow-auto rounded-2xl border bg-white transition ${
            isTouchDragLocked
              ? 'touch-none border-sky-400 ring-2 ring-sky-300/80'
              : mode === 'edit'
                ? 'border-sky-200/90'
                : 'border-stone-200/90'
          } ${mode === 'edit' ? 'select-none [-webkit-touch-callout:none]' : ''}`}
        >
          <table className="w-full border-collapse text-center">
            <thead className="sticky top-0 z-10 bg-stone-50/95 backdrop-blur-xs">
              <tr>
                <th className="sticky left-0 z-20 w-12 border-r border-b border-stone-200 bg-stone-50 px-1.5 py-2 text-[10px] font-semibold text-stone-500">
                  時間
                </th>
                {dateColumns.map((dateStr) => {
                  const badge = formatLocalDateBadge(dateStr);
                  return (
                    <th
                      key={dateStr}
                      className="min-w-[54px] border-b border-stone-200 px-1 py-1.5 text-[10.5px] font-bold text-stone-700"
                    >
                      <div>{badge.shortDate}</div>
                      <div className="text-[9.5px] font-medium text-stone-400">{badge.weekday}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rowIndices.map((idx, rowIdx) => {
                const isWholeHour = idx % 2 === 0;
                const timeLabel = formatHalfHourIndex(idx);
                return (
                  <tr
                    key={idx}
                    className={
                      isWholeHour ? 'border-t border-stone-200/80' : 'border-t border-stone-100/80'
                    }
                  >
                    <td className="sticky left-0 z-10 border-r border-stone-200 bg-white/95 px-1.5 py-0.5 text-right font-mono text-[10px] text-stone-400">
                      {isWholeHour ? timeLabel : ''}
                    </td>
                    {dateColumns.map((dateStr, colIdx) => {
                      const key = makeSlotKey(dateStr, idx);
                      const slot = slotMap.get(key);
                      const count = slot?.available_count ?? 0;

                      if (mode === 'edit') {
                        const isDraftSelected = draftSelectedKeys.has(key);
                        const inPreview = isCoordInRect(colIdx, rowIdx, dragPreview);
                        const previewAction = inPreview ? dragPreview?.action ?? null : null;
                        const effectiveSelected =
                          previewAction === 'add'
                            ? true
                            : previewAction === 'remove'
                              ? false
                              : isDraftSelected;

                        return (
                          <td
                            key={key}
                            className="border-r border-stone-100/70 p-0.5 last:border-r-0"
                          >
                            <button
                              type="button"
                              data-grid-col={colIdx}
                              data-grid-row={rowIdx}
                              aria-pressed={effectiveSelected}
                              onPointerDown={(e) => handleCellPointerDown(e, colIdx, rowIdx, key)}
                              onClick={(e) => handleCellClick(e, colIdx, rowIdx, key)}
                              title={`${dateStr} ${timeLabel}（${effectiveSelected ? '已選空檔' : '未選'}・目前 ${count} 人有空）`}
                              aria-label={`${dateStr} ${timeLabel} ${effectiveSelected ? '已選空檔' : '未選'}`}
                              className={`flex h-6 w-full cursor-pointer items-center justify-center rounded-sm text-[10.5px] transition-colors ${getEditCellStyle(
                                count,
                                maxCount,
                                isDraftSelected,
                                previewAction,
                              )}`}
                            >
                              {previewAction === 'remove'
                                ? '×'
                                : effectiveSelected
                                  ? count > 0
                                    ? count
                                    : '✓'
                                  : count > 0
                                    ? count
                                    : '·'}
                            </button>
                          </td>
                        );
                      }

                      const isSelected = selectedKey === key;
                      return (
                        <td key={key} className="border-r border-stone-100/70 p-0.5 last:border-r-0">
                          <button
                            type="button"
                            onClick={(e) => handleCellClick(e, colIdx, rowIdx, key)}
                            title={`${dateStr} ${timeLabel}（${count} 人有空）`}
                            aria-label={`${dateStr} ${timeLabel} ${count} 人有空`}
                            className={`flex h-6 w-full cursor-pointer items-center justify-center rounded-sm text-[10.5px] transition ${getHeatCellStyle(
                              count,
                              maxCount,
                              minParticipants,
                              targetParticipants,
                              isSelected,
                            )}`}
                          >
                            {count > 0 ? count : '·'}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Bottom Area: Edit Actions or Selected Slot Detail Panel */}
      {mode === 'edit' ? (
        <div className="space-y-2.5 rounded-2xl border border-sky-200/80 bg-sky-50/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600">
            <span>
              {draftSelectedKeys.size === 0 ? (
                '尚未選取任何空檔（儲存後將清空已登記紀錄）'
              ) : (
                <>
                  已選 <strong className="text-sky-700">{draftSelectedKeys.size}</strong> 格，將合併為{' '}
                  <strong className="text-sky-700">{mergedDraftIntervals.length}</strong> 筆連續區間
                </>
              )}
            </span>

            {draftSelectedKeys.size > 0 && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setDraftSelectedKeys(new Set());
                  setIsDirty(true);
                  setFeedback(null);
                }}
                className="cursor-pointer text-[11px] font-semibold text-stone-400 underline-offset-2 transition hover:text-rose-600 hover:underline disabled:opacity-50"
              >
                清除全部
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleCancelEdit}
              className="flex-1 cursor-pointer rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveEdit()}
              className="flex flex-[2] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm shadow-sky-500/20 transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <CheckIcon className="h-4 w-4" />
              <span>{saving ? '正在儲存空檔…' : '儲存本次選取'}</span>
            </button>
          </div>
        </div>
      ) : selectedSlotInfo ? (
        <div className="rounded-2xl border border-stone-200 bg-stone-50/90 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-stone-900">
                {formatTimeRange(selectedSlotInfo.slot_start, selectedSlotInfo.slot_end)}
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                <span className="inline-flex items-center gap-1 font-medium">
                  <UsersIcon className="h-3.5 w-3.5 text-orange-500" />
                  {selectedSlotInfo.available_count} 人有空
                </span>
                {targetParticipants !== null &&
                  selectedSlotInfo.available_count >= targetParticipants && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                      <CheckIcon className="h-2.5 w-2.5" />
                      達期望人數
                    </span>
                  )}
                {minParticipants !== null &&
                  selectedSlotInfo.available_count >= minParticipants &&
                  (targetParticipants === null ||
                    selectedSlotInfo.available_count < targetParticipants) && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      達必須人數
                    </span>
                  )}
              </div>
            </div>

            {canFinalize && onPickForFinalize && (
              <button
                type="button"
                onClick={() => handleApplyToFinalize(selectedSlotInfo.slot_start)}
                className="cursor-pointer rounded-xl bg-stone-900 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-stone-800"
              >
                以此時段為拍板起點
              </button>
            )}
          </div>

          {selectedSlotInfo.user_ids.length === 0 ? (
            <p className="mt-2.5 text-xs text-stone-400">這個 30 分鐘時段目前沒有人登記有空。</p>
          ) : (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {selectedSlotInfo.user_ids.map((uid) => {
                const member = participantsById.get(uid);
                const name = member?.display_name?.trim() || '成員';
                return (
                  <span
                    key={uid}
                    className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white py-1 pr-2.5 pl-1 text-xs font-medium text-stone-700"
                  >
                    <Avatar name={name} url={member?.avatar_url} size="xs" />
                    <span>{name}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <p className="text-center text-[11px] text-stone-400">點擊熱力圖任一時段格，即可查看當下有空名單</p>
      )}
    </section>
  );
}
