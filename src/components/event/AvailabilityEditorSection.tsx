import { useEffect, useState } from 'react';
import {
  combineLocalDateAndTimeToIsoUtc,
  enumerateLocalDates,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '../../lib/datetime';
import { supabase } from '../../lib/supabase';
import { CalendarIcon, CheckIcon, PlusIcon, TrashIcon } from '../Icons';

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
  const [drafts, setDrafts] = useState<DraftInterval[]>(() => existingRows.map(rowToDraft));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  // Sync drafts whenever existingRows reload from DB.
  useEffect(() => {
    setDrafts(existingRows.map(rowToDraft));
  }, [existingRows]);

  function handleAddInterval() {
    setFeedback(null);
    const availableDates = enumerateLocalDates(dateRangeStart, dateRangeEnd, 31);
    let defaultDate = availableDates[0] ?? toLocalDateInputValue(new Date());

    // Suggest the next date in range that hasn't been used yet, if possible.
    const usedDates = new Set(drafts.map((d) => d.startDate));
    const nextUnused = availableDates.find((d) => !usedDates.has(d));
    if (nextUnused) {
      defaultDate = nextUnused;
    } else if (drafts.length > 0) {
      defaultDate = drafts[drafts.length - 1].startDate;
    }

    setDrafts((prev) => [
      ...prev,
      {
        key: nextDraftKey(),
        startDate: defaultDate,
        startTime: '18:00',
        endDate: defaultDate,
        endTime: '21:00',
      },
    ]);
  }

  function handleUpdateDraft(key: string, patch: Partial<DraftInterval>) {
    setFeedback(null);
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.key !== key) return item;
        const next = { ...item, ...patch };
        // Keep same-day endDate synced when startDate changes unless explicitly cross-day.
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
      setFeedback({
        type: 'success',
        text:
          slotsPayload.length === 0
            ? '已清空你的空檔紀錄。'
            : `已成功登記 ${slotsPayload.length} 筆空檔並更新熱力圖！`,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <CalendarIcon className="h-4 w-4 text-orange-500" />
          <h2 className="text-sm font-bold text-stone-900">登記我的空檔</h2>
        </div>
        <button
          type="button"
          onClick={handleAddInterval}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700 transition hover:bg-orange-100"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          新增區間
        </button>
      </div>

      <p className="text-[11px] leading-relaxed text-stone-500">
        可自由新增多筆你有空的起訖時段（送出後將自動換算為 30 分鐘格計入熱力圖）。
      </p>

      {drafts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-200 bg-stone-50/70 px-4 py-6 text-center">
          <p className="text-xs font-medium text-stone-600">尚未新增任何空檔區間</p>
          <button
            type="button"
            onClick={handleAddInterval}
            className="mt-2.5 inline-flex cursor-pointer items-center gap-1 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-stone-800"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            新增第一筆空檔
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {drafts.map((item, idx) => {
            const isCrossDay = item.endDate !== item.startDate;
            return (
              <div
                key={item.key}
                className="rounded-2xl border border-stone-200/80 bg-stone-50/70 p-3"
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
                      onChange={(e) => handleUpdateDraft(item.key, { startDate: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400"
                    />
                  </div>

                  <div>
                    <label className="block text-[10.5px] font-medium text-stone-500">開始時間</label>
                    <input
                      type="time"
                      value={item.startTime}
                      onChange={(e) => handleUpdateDraft(item.key, { startTime: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400"
                    />
                  </div>

                  <div>
                    <label className="block text-[10.5px] font-medium text-stone-500">結束時間</label>
                    <input
                      type="time"
                      value={item.endTime}
                      onChange={(e) => handleUpdateDraft(item.key, { endTime: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400"
                    />
                  </div>
                </div>

                {isCrossDay && (
                  <div className="mt-2">
                    <label className="block text-[10.5px] font-medium text-stone-500">結束日期</label>
                    <input
                      type="date"
                      min={item.startDate}
                      value={item.endDate}
                      onChange={(e) => handleUpdateDraft(item.key, { endDate: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 sm:w-44"
                    />
                  </div>
                )}
              </div>
            );
          })}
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

      <button
        type="button"
        disabled={saving}
        onClick={() => void handleSubmit()}
        className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-3 text-xs font-bold text-white shadow-sm shadow-orange-500/20 transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <CheckIcon className="h-4 w-4" />
        <span>
          {saving
            ? '正在送出空檔…'
            : drafts.length === 0
              ? '清空我的空檔'
              : `送出我的空檔（${drafts.length} 筆）`}
        </span>
      </button>
    </section>
  );
}
