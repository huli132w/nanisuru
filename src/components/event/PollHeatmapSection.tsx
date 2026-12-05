import { useMemo, useState } from 'react';
import {
  enumerateLocalDates,
  formatLocalDateBadge,
  formatTimeRange,
  toLocalDateInputValue,
  toLocalDateTimeInputValue,
} from '../../lib/datetime';
import { Avatar } from '../Avatar';
import { CheckIcon, PollIcon, UsersIcon } from '../Icons';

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
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  minParticipants: number | null;
  targetParticipants: number | null;
  expectedDurationMinutes: number | null;
  slots: HeatmapSlot[];
  participantsById: Map<string, EventMemberProfile>;
  canFinalize: boolean;
  onPickForFinalize?: (startLocalValue: string, endLocalValue: string) => void;
}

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

export function PollHeatmapSection({
  dateRangeStart,
  dateRangeEnd,
  minParticipants,
  targetParticipants,
  expectedDurationMinutes,
  slots,
  participantsById,
  canFinalize,
  onPickForFinalize,
}: PollHeatmapSectionProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showFullDay, setShowFullDay] = useState(false);

  // Build map keyed by local "YYYY-MM-DD|slotIndex" (slotIndex: 0..47)
  const { slotMap, dateColumns, minSlotIdx, maxSlotIdx, maxCount, topSlots } = useMemo(() => {
    const map = new Map<string, HeatmapSlot>();
    const dateSet = new Set<string>(enumerateLocalDates(dateRangeStart, dateRangeEnd, 31));
    let earliestIdx = 47;
    let latestIdx = 0;
    let highestCount = 0;

    for (const slot of slots) {
      const start = new Date(slot.slot_start);
      if (Number.isNaN(start.getTime())) continue;
      const dateStr = toLocalDateInputValue(start);
      const slotIndex = start.getHours() * 2 + (start.getMinutes() >= 30 ? 1 : 0);
      const key = `${dateStr}|${slotIndex}`;
      map.set(key, slot);
      dateSet.add(dateStr);

      if (slot.available_count > 0) {
        if (slotIndex < earliestIdx) earliestIdx = slotIndex;
        if (slotIndex > latestIdx) latestIdx = slotIndex;
        if (slot.available_count > highestCount) highestCount = slot.available_count;
      }
    }

    const sortedDates = Array.from(dateSet).sort();
    const sortedTop = [...slots]
      .filter((s) => s.available_count > 0)
      .sort((a, b) => {
        if (b.available_count !== a.available_count) return b.available_count - a.available_count;
        return new Date(a.slot_start).getTime() - new Date(b.slot_start).getTime();
      })
      .slice(0, 3);

    // Default visible window: 09:00 (18) to 22:30 (45), expanded to include all populated slots.
    const computedMin = highestCount > 0 ? Math.min(18, Math.max(0, earliestIdx - 2)) : 18;
    const computedMax = highestCount > 0 ? Math.max(43, Math.min(47, latestIdx + 2)) : 43;

    return {
      slotMap: map,
      dateColumns: sortedDates,
      minSlotIdx: computedMin,
      maxSlotIdx: computedMax,
      maxCount: highestCount,
      topSlots: sortedTop,
    };
  }, [dateRangeStart, dateRangeEnd, slots]);

  const rowIndices = useMemo(() => {
    const startIdx = showFullDay ? 0 : minSlotIdx;
    const endIdx = showFullDay ? 47 : maxSlotIdx;
    const list: number[] = [];
    for (let i = startIdx; i <= endIdx; i += 1) {
      list.push(i);
    }
    return list;
  }, [showFullDay, minSlotIdx, maxSlotIdx]);

  const selectedSlotInfo = useMemo(() => {
    if (!selectedKey) return null;
    const existing = slotMap.get(selectedKey);
    if (existing) {
      return existing;
    }
    const [dateStr, idxStr] = selectedKey.split('|');
    const idx = Number(idxStr);
    if (!dateStr || Number.isNaN(idx)) return null;
    const start = new Date(`${dateStr}T${formatHalfHourIndex(idx)}:00`);
    if (Number.isNaN(start.getTime())) return null;
    const end = new Date(start.getTime() + 30 * 60_000);
    return {
      slot_start: start.toISOString(),
      slot_end: end.toISOString(),
      available_count: 0,
      user_ids: [],
    };
  }, [selectedKey, slotMap]);

  function handleSelectTopSlot(slot: HeatmapSlot) {
    const start = new Date(slot.slot_start);
    if (Number.isNaN(start.getTime())) return;
    const dateStr = toLocalDateInputValue(start);
    const idx = start.getHours() * 2 + (start.getMinutes() >= 30 ? 1 : 0);
    setSelectedKey(`${dateStr}|${idx}`);
  }

  function handleApplyToFinalize(slotStartIso: string) {
    if (!onPickForFinalize) return;
    const start = new Date(slotStartIso);
    if (Number.isNaN(start.getTime())) return;
    const durationMin = expectedDurationMinutes ?? 60;
    const end = new Date(start.getTime() + durationMin * 60_000);
    onPickForFinalize(toLocalDateTimeInputValue(start), toLocalDateTimeInputValue(end));
  }

  return (
    <section className="space-y-3 rounded-3xl border border-amber-200/80 bg-white p-4 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <PollIcon className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-bold text-stone-900">30 分鐘空檔熱力圖</h2>
        </div>

        <button
          type="button"
          onClick={() => setShowFullDay((prev) => !prev)}
          className="cursor-pointer rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition hover:bg-stone-100"
        >
          {showFullDay ? '顯示精簡時段' : '展開 24 小時'}
        </button>
      </div>

      {/* Top Voted Summary */}
      {topSlots.length > 0 ? (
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
          目前還沒有人填寫空檔，快在下方「登記我的空檔」搶先填寫吧！
        </p>
      )}

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-stone-500">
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

      {/* Heatmap Matrix */}
      {dateColumns.length === 0 ? (
        <p className="py-6 text-center text-xs text-stone-400">尚未設定投票日期範圍。</p>
      ) : (
        <div className="max-h-80 overflow-auto rounded-2xl border border-stone-200/90 bg-white">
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
              {rowIndices.map((idx) => {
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
                    {dateColumns.map((dateStr) => {
                      const key = `${dateStr}|${idx}`;
                      const slot = slotMap.get(key);
                      const count = slot?.available_count ?? 0;
                      const isSelected = selectedKey === key;
                      return (
                        <td key={key} className="border-r border-stone-100/70 p-0.5 last:border-r-0">
                          <button
                            type="button"
                            onClick={() => setSelectedKey(key)}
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

      {/* Selected Slot Detail Panel */}
      {selectedSlotInfo ? (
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
