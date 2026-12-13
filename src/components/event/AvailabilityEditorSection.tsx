import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import {
  combineLocalDateAndTimeToIsoUtc,
  enumerateLocalDates,
  formatCompactAvailabilityRange,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '../../lib/datetime';
import {
  expandPersonalAvailabilitiesToEventSlots,
  fetchActivePersonalAvailabilities,
  getThisWeekMonday,
  pruneExpiredPersonalAvailabilities,
} from '../../lib/personalAvailabilities';
import { supabase } from '../../lib/supabase';
import { CalendarIcon, CheckIcon, PlusIcon, TrashIcon } from '../Icons';

export interface MyAvailabilityRow {
  id: string;
  start_at: string;
  end_at: string;
}

interface DraftInterval {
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

const NEW_SLOT_KEY = '__new__';

function rowToDraft(row: MyAvailabilityRow): DraftInterval {
  const start = new Date(row.start_at);
  const end = new Date(row.end_at);
  return {
    startDate: toLocalDateInputValue(start),
    startTime: toLocalTimeInputValue(start),
    endDate: toLocalDateInputValue(end),
    endTime: toLocalTimeInputValue(end),
  };
}

interface EditorFeedback {
  type: 'success' | 'error' | 'link_to_availability';
  text: string;
  linkLabel?: string;
}

export function AvailabilityEditorSection({
  eventId,
  dateRangeStart,
  dateRangeEnd,
  existingRows,
  onSaved,
}: AvailabilityEditorSectionProps) {
  const { user } = useAuth();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftInterval | null>(null);
  const [saving, setSaving] = useState(false);
  const [importingPresets, setImportingPresets] = useState(false);
  const [feedback, setFeedback] = useState<EditorFeedback | null>(null);

  // Close accordion if the row currently being edited was removed externally (e.g. via heatmap).
  useEffect(() => {
    if (activeKey && activeKey !== NEW_SLOT_KEY) {
      const stillExists = existingRows.some((row) => row.id === activeKey);
      if (!stillExists) {
        setActiveKey(null);
        setDraft(null);
      }
    }
  }, [existingRows, activeKey]);

  function buildBlankNewDraft(): DraftInterval {
    const availableDates = enumerateLocalDates(dateRangeStart, dateRangeEnd, 31);
    const usedDates = new Set(existingRows.map((row) => toLocalDateInputValue(new Date(row.start_at))));
    const nextUnused = availableDates.find((d) => !usedDates.has(d));
    const defaultDate = nextUnused ?? availableDates[0] ?? toLocalDateInputValue(new Date());

    return {
      startDate: defaultDate,
      startTime: '',
      endDate: defaultDate,
      endTime: '',
    };
  }

  function handleOpenRow(row: MyAvailabilityRow) {
    if (saving || importingPresets) return;
    setFeedback(null);
    setActiveKey(row.id);
    setDraft(rowToDraft(row));
  }

  function handleOpenNew() {
    if (saving || importingPresets) return;
    setFeedback(null);
    setActiveKey(NEW_SLOT_KEY);
    setDraft(buildBlankNewDraft());
  }

  function handleCancel() {
    if (saving || importingPresets) return;
    setActiveKey(null);
    setDraft(null);
    setFeedback(null);
  }

  function handlePatchDraft(patch: Partial<DraftInterval>) {
    setFeedback(null);
    setDraft((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      if (patch.startDate && prev.endDate === prev.startDate && !patch.endDate) {
        next.endDate = patch.startDate;
      }
      return next;
    });
  }

  async function persistSlots(
    slotsPayload: { start_at: string; end_at: string }[],
    successText: string,
  ) {
    setSaving(true);
    try {
      const { error } = await supabase.rpc('replace_my_availabilities', {
        event_id: eventId,
        slots: slotsPayload,
      });

      if (error) {
        setFeedback({ type: 'error', text: `儲存失敗：${error.message}` });
        return;
      }

      await onSaved();
      setActiveKey(null);
      setDraft(null);
      setFeedback({ type: 'success', text: successText });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveActive() {
    if (!draft || !activeKey || saving || importingPresets) return;
    setFeedback(null);

    const startIso = combineLocalDateAndTimeToIsoUtc(draft.startDate, draft.startTime);
    const endIso = combineLocalDateAndTimeToIsoUtc(draft.endDate, draft.endTime);

    if (!startIso || !endIso) {
      setFeedback({ type: 'error', text: '請完整填寫日期、開始與結束時間。' });
      return;
    }
    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setFeedback({
        type: 'error',
        text: '結束時間必須晚於開始時間（跨日請勾選跨日）。',
      });
      return;
    }

    const slotsPayload =
      activeKey === NEW_SLOT_KEY
        ? [
            ...existingRows.map((row) => ({ start_at: row.start_at, end_at: row.end_at })),
            { start_at: startIso, end_at: endIso },
          ]
        : existingRows.map((row) =>
            row.id === activeKey
              ? { start_at: startIso, end_at: endIso }
              : { start_at: row.start_at, end_at: row.end_at },
          );

    await persistSlots(slotsPayload, activeKey === NEW_SLOT_KEY ? '已新增時段' : '已更新時段');
  }

  async function handleDeleteRow(rowId: string) {
    if (saving || importingPresets) return;
    setFeedback(null);

    const remaining = existingRows
      .filter((row) => row.id !== rowId)
      .map((row) => ({ start_at: row.start_at, end_at: row.end_at }));

    await persistSlots(remaining, '已刪除時段');
  }

  async function handleImportPersonalAvailabilities() {
    if (!user || saving || importingPresets) return;
    setFeedback(null);
    setImportingPresets(true);

    try {
      const thisWeekMondayStr = toLocalDateInputValue(getThisWeekMonday());
      void pruneExpiredPersonalAvailabilities(user.id, thisWeekMondayStr);

      const { data: personalRows, errorMessage } = await fetchActivePersonalAvailabilities(
        user.id,
        thisWeekMondayStr,
      );
      if (errorMessage) {
        setFeedback({ type: 'error', text: errorMessage });
        return;
      }

      if (personalRows.length === 0) {
        setFeedback({
          type: 'link_to_availability',
          text: '尚未設定個人空檔',
          linkLabel: '前往設定',
        });
        return;
      }

      if (!dateRangeStart) {
        setFeedback({
          type: 'error',
          text: '活動尚未設定候選日期範圍，無法自動帶入。',
        });
        return;
      }

      const { newSlots, skippedCount, matchedCount } = expandPersonalAvailabilitiesToEventSlots(
        personalRows,
        dateRangeStart,
        dateRangeEnd,
        existingRows,
        31,
      );

      if (matchedCount === 0) {
        setFeedback({
          type: 'link_to_availability',
          text: '候選日期範圍內尚無個人空檔',
          linkLabel: '前往編輯',
        });
        return;
      }

      if (newSlots.length === 0) {
        setFeedback({
          type: 'success',
          text: '個人空檔皆已登記，無需重複帶入。',
        });
        return;
      }

      const mergedPayload = [
        ...existingRows.map((row) => ({ start_at: row.start_at, end_at: row.end_at })),
        ...newSlots,
      ].sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());

      const successText =
        skippedCount > 0
          ? `已帶入 ${newSlots.length} 段空檔（略過 ${skippedCount} 段重複）`
          : `已帶入 ${newSlots.length} 段個人空檔`;

      await persistSlots(mergedPayload, successText);
    } finally {
      setImportingPresets(false);
    }
  }

  function renderInlineForm(isExistingRow: boolean, rowId?: string) {
    if (!draft) return null;
    const isCrossDay = draft.endDate !== draft.startDate;

    return (
      <div className="space-y-2.5 rounded-2xl border border-orange-200 bg-orange-50/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-stone-600">
            <input
              type="checkbox"
              checked={isCrossDay}
              onChange={(e) => {
                if (e.target.checked) {
                  const base = draft.startDate
                    ? new Date(`${draft.startDate}T00:00:00`)
                    : new Date();
                  base.setDate(base.getDate() + 1);
                  handlePatchDraft({ endDate: toLocalDateInputValue(base) });
                } else {
                  handlePatchDraft({ endDate: draft.startDate });
                }
              }}
              className="rounded border-stone-300 accent-orange-500"
            />
            跨日
          </label>

          {isExistingRow && rowId && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleDeleteRow(rowId)}
              aria-label="刪除此時段"
              className="inline-flex cursor-pointer items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-medium text-stone-500 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              刪除
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-medium text-stone-500">
              {isCrossDay ? '開始日期' : '日期'}
            </label>
            <input
              type="date"
              min={dateRangeStart ?? undefined}
              max={dateRangeEnd ?? undefined}
              value={draft.startDate}
              onChange={(e) => handlePatchDraft({ startDate: e.target.value })}
              className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-stone-500">開始時間</label>
            <input
              type="time"
              value={draft.startTime}
              onChange={(e) => handlePatchDraft({ startTime: e.target.value })}
              className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-stone-500">結束時間</label>
            <input
              type="time"
              value={draft.endTime}
              onChange={(e) => handlePatchDraft({ endTime: e.target.value })}
              className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
            />
          </div>
        </div>

        {isCrossDay && (
          <div>
            <label className="block text-[11px] font-medium text-stone-500">結束日期</label>
            <input
              type="date"
              min={draft.startDate}
              value={draft.endDate}
              onChange={(e) => handlePatchDraft({ endDate: e.target.value })}
              className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100 sm:w-44"
            />
          </div>
        )}

        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={saving}
            onClick={handleCancel}
            className="flex-1 cursor-pointer rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-100 disabled:opacity-60"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveActive()}
            className="flex flex-[2] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <CheckIcon className="h-3.5 w-3.5" />
            <span>{saving ? '儲存中…' : '儲存'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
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
          disabled={saving || importingPresets}
          onClick={() => void handleImportPersonalAvailabilities()}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs font-semibold text-orange-700 transition hover:bg-orange-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {importingPresets ? '帶入中…' : '帶入個人空檔'}
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
            feedback.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : feedback.type === 'link_to_availability'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          <span>{feedback.text}</span>
          {feedback.type === 'link_to_availability' && (
            <Link
              to="/settings/availability"
              className="shrink-0 font-bold text-orange-700 underline underline-offset-2 hover:text-orange-800"
            >
              {feedback.linkLabel ?? '前往設定'}
            </Link>
          )}
        </div>
      )}

      {/* Accordion Availability List */}
      {existingRows.length > 0 && (
        <ul aria-label="已登記空檔" className="space-y-2">
          {existingRows.map((row) => {
            const isEditing = activeKey === row.id;
            return (
              <li key={row.id}>
                {isEditing ? (
                  renderInlineForm(true, row.id)
                ) : (
                  <button
                    type="button"
                    onClick={() => handleOpenRow(row)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-full bg-orange-50 px-3.5 py-2 text-left text-xs font-semibold text-orange-800 ring-1 ring-orange-200 transition hover:bg-orange-100"
                  >
                    <span className="truncate font-mono tabular-nums">
                      {formatCompactAvailabilityRange(row.start_at, row.end_at)}
                    </span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* New Slot Inline Editor or "+ 新增時段" Trigger */}
      {activeKey === NEW_SLOT_KEY ? (
        renderInlineForm(false)
      ) : (
        <button
          type="button"
          onClick={handleOpenNew}
          className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-dashed border-orange-300 bg-orange-50/40 px-3 py-2 text-xs font-semibold text-orange-700 transition hover:bg-orange-50"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          新增時段
        </button>
      )}
    </section>
  );
}
