import { useEffect, useState } from 'react';
import {
  combineLocalDateAndTimeToIsoUtc,
  enumerateLocalDates,
  formatCompactAvailabilityRange,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '../../lib/datetime';
import { supabase } from '../../lib/supabase';
import { CalendarIcon, CheckIcon, ChevronDownIcon, PlusIcon, TrashIcon } from '../Icons';

export interface MyAvailabilityRow {
  id: string;
  start_at: string;
  end_at: string;
}

interface DraftInterval {
  key: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

interface AvailabilityEditorSectionProps {
  eventId: string;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  existingRows: MyAvailabilityRow[];
  onSaved: () => Promise<void>;
}

let draftCounter = 0;
function nextDraftKey(): string {
  draftCounter += 1;
  return `slot-${Date.now()}-${draftCounter}`;
}

function rowToDraft(row: MyAvailabilityRow): DraftInterval {
  const start = new Date(row.start_at);
  const end = new Date(row.end_at);
  return {
    key: row.id || nextDraftKey(),
    startDate: toLocalDateInputValue(start),
    startTime: toLocalTimeInputValue(start),
    endDate: toLocalDateInputValue(end),
    endTime: toLocalTimeInputValue(end),
  };
}

export function AvailabilityEditorSection({
  eventId,
  dateRangeStart,
  dateRangeEnd,
  existingRows,
  onSaved,
}: AvailabilityEditorSectionProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [drafts, setDrafts] = useState<DraftInterval[]>(() => existingRows.map(rowToDraft));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  // Sync drafts whenever existingRows reload from DB while collapsed.
  useEffect(() => {
    if (!isExpanded) {
      setDrafts(existingRows.map(rowToDraft));
    }
  }, [existingRows, isExpanded]);

  function buildSuggestedInterval(currentDrafts: DraftInterval[]): DraftInterval {
    const availableDates = enumerateLocalDates(dateRangeStart, dateRangeEnd, 31);
    let defaultDate = availableDates[0] ?? toLocalDateInputValue(new Date());

    const usedDates = new Set(currentDrafts.map((d) => d.startDate));
    const nextUnused = availableDates.find((d) => !usedDates.has(d));
    if (nextUnused) {
      defaultDate = nextUnused;
    } else if (currentDrafts.length > 0) {
      defaultDate = currentDrafts[currentDrafts.length - 1].startDate;
    }

    return {
      key: nextDraftKey(),
      startDate: defaultDate,
      startTime: '18:00',
      endDate: defaultDate,
      endTime: '21:00',
    };
  }

  function handleOpenEditor() {
    setFeedback(null);
    const synced = existingRows.map(rowToDraft);
    setDrafts(synced.length > 0 ? synced : [buildSuggestedInterval([])]);
    setIsExpanded(true);
  }

  function handleCloseEditor() {
    setIsExpanded(false);
    setDrafts(existingRows.map(rowToDraft));
    setFeedback(null);
  }

  function handleToggleEditor() {
    if (isExpanded) {
      handleCloseEditor();
    } else {
      handleOpenEditor();
    }
  }

  function handleAddInterval() {
    setFeedback(null);
    setDrafts((prev) => [...prev, buildSuggestedInterval(prev)]);
  }

  function handleUpdateDraft(key: string, patch: Partial<DraftInterval>) {
    setFeedback(null);
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.key !== key) return item;
        const next = { ...item, ...patch };
        if (patch.startDate && item.endDate === item.startDate && !patch.endDate) {
          next.endDate = patch.startDate;
        }
        return next;
      }),
    );
  }

  function handleRemoveDraft(key: string) {
    setFeedback(null);
    setDrafts((prev) => prev.filter((item) => item.key !== key));
  }

  async function handleSubmit() {
    setFeedback(null);
    const slotsPayload: { start_at: string; end_at: string }[] = [];

    for (let i = 0; i < drafts.length; i += 1) {
      const d = drafts[i];
      const startIso = combineLocalDateAndTimeToIsoUtc(d.startDate, d.startTime);
      const endIso = combineLocalDateAndTimeToIsoUtc(d.endDate, d.endTime);

      if (!startIso || !endIso) {
        setFeedback({ type: 'error', text: `第 ${i + 1} 筆空檔時間格式不完整，請確認日期與時間。` });
        return;
      }
      if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
        setFeedback({
          type: 'error',
          text: `第 ${i + 1} 筆空檔的結束時間必須晚於開始時間（若跨日請勾選跨日）。`,
        });
        return;
      }
      slotsPayload.push({ start_at: startIso, end_at: endIso });
    }

    setSaving(true);
    try {
      const { error } = await supabase.rpc('replace_my_availabilities', {
        event_id: eventId,
        slots: slotsPayload,
      });

      if (error) {
        setFeedback({ type: 'error', text: `送出空檔失敗：${error.message}` });
        return;
      }

      await onSaved();
      setIsExpanded(false);
      setFeedback({
        type: 'success',
        text:
          slotsPayload.length === 0
            ? '已清空你的空檔紀錄。'
            : `已登記 ${slotsPayload.length} 段空檔並更新熱力圖！`,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
      {/* Header + Collapsible Trigger */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <CalendarIcon className="h-4 w-4 text-orange-500" />
          <h2 className="text-sm font-bold text-stone-900">登記空檔</h2>
          {existingRows.length > 0 && (
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10.5px] font-bold text-orange-700">
              {existingRows.length} 段
            </span>
          )}
        </div>

        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={handleToggleEditor}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
            isExpanded
              ? 'border-stone-200 bg-stone-100 text-stone-700 hover:bg-stone-200/80'
              : 'border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100'
          }`}
        >
          <span>{isExpanded ? '收起' : existingRows.length > 0 ? '編輯時段' : '挑選時段'}</span>
          <ChevronDownIcon
            className={`h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
          />
        </button>
      </div>

      {/* Collapsible Time-Slot Editor */}
      {isExpanded && (
        <div className="space-y-2.5 rounded-2xl border border-stone-200/80 bg-stone-50/70 p-3">
          {drafts.length === 0 ? (
            <p className="py-2 text-center text-xs text-stone-500">
              已清除所有時段，按「儲存空檔」將清空紀錄
            </p>
          ) : (
            <div className="space-y-2.5">
              {drafts.map((item, idx) => {
                const isCrossDay = item.endDate !== item.startDate;
                return (
                  <div
                    key={item.key}
                    className="rounded-2xl border border-stone-200/80 bg-white p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-stone-500">時段 #{idx + 1}</span>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-stone-500">
                          <input
                            type="checkbox"
                            checked={isCrossDay}
                            onChange={(e) => {
                              if (e.target.checked) {
                                const start = new Date(`${item.startDate}T00:00:00`);
                                start.setDate(start.getDate() + 1);
                                handleUpdateDraft(item.key, {
                                  endDate: toLocalDateInputValue(start),
                                });
                              } else {
                                handleUpdateDraft(item.key, { endDate: item.startDate });
                              }
                            }}
                            className="rounded border-stone-300 accent-orange-500"
                          />
                          跨日
                        </label>
                        <button
                          type="button"
                          onClick={() => handleRemoveDraft(item.key)}
                          aria-label={`刪除第 ${idx + 1} 筆空檔`}
                          className="inline-flex cursor-pointer items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-stone-400 transition hover:bg-rose-50 hover:text-rose-600"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                          刪除
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div>
                        <label className="block text-[10.5px] font-medium text-stone-500">
                          {isCrossDay ? '開始日期' : '日期'}
                        </label>
                        <input
                          type="date"
                          min={dateRangeStart ?? undefined}
                          max={dateRangeEnd ?? undefined}
                          value={item.startDate}
                          onChange={(e) =>
                            handleUpdateDraft(item.key, { startDate: e.target.value })
                          }
                          className="mt-1 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[10.5px] font-medium text-stone-500">
                          開始時間
                        </label>
                        <input
                          type="time"
                          value={item.startTime}
                          onChange={(e) =>
                            handleUpdateDraft(item.key, { startTime: e.target.value })
                          }
                          className="mt-1 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[10.5px] font-medium text-stone-500">
                          結束時間
                        </label>
                        <input
                          type="time"
                          value={item.endTime}
                          onChange={(e) =>
                            handleUpdateDraft(item.key, { endTime: e.target.value })
                          }
                          className="mt-1 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:bg-white"
                        />
                      </div>
                    </div>

                    {isCrossDay && (
                      <div className="mt-2">
                        <label className="block text-[10.5px] font-medium text-stone-500">
                          結束日期
                        </label>
                        <input
                          type="date"
                          min={item.startDate}
                          value={item.endDate}
                          onChange={(e) =>
                            handleUpdateDraft(item.key, { endDate: e.target.value })
                          }
                          className="mt-1 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:bg-white sm:w-44"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={handleAddInterval}
            className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-dashed border-orange-300 bg-white px-3 py-2 text-xs font-semibold text-orange-700 transition hover:bg-orange-50"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            新增時段
          </button>

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={saving}
              onClick={handleCloseEditor}
              className="flex-1 cursor-pointer rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-xs font-semibold text-stone-600 transition hover:bg-stone-100 disabled:opacity-60"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSubmit()}
              className="flex flex-[2] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <CheckIcon className="h-4 w-4" />
              <span>
                {saving
                  ? '儲存中…'
                  : drafts.length === 0
                    ? '清空空檔'
                    : `儲存空檔（${drafts.length} 段）`}
              </span>
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-3 py-2 text-xs font-medium ${
            feedback.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Compact Single-Row Saved Availabilities List (aligned with 熱門時段 style) */}
      {existingRows.length > 0 ? (
        <ul aria-label="已登記空檔" className="space-y-1.5">
          {existingRows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={handleOpenEditor}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-full bg-orange-50 px-3 py-1.5 text-left text-xs font-semibold text-orange-800 ring-1 ring-orange-200 transition hover:bg-orange-100"
              >
                <span className="truncate font-mono tabular-nums">
                  {formatCompactAvailabilityRange(row.start_at, row.end_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        !isExpanded && <p className="text-xs text-stone-400">尚未登記空檔</p>
      )}
    </section>
  );
}
