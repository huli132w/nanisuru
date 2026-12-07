import { useState, type FormEvent } from 'react';
import {
  formatDurationMinutes,
  formatTimeRange,
  localDateTimeInputToIsoUtc,
} from '../../lib/datetime';
import { triggerPushNotification } from '../../lib/push';
import { supabase } from '../../lib/supabase';
import type { Tables } from '../../types/database.types';
import { LockIcon } from '../Icons';

interface FinalizePollSectionProps {
  eventId: string;
  expectedDurationMinutes: number | null;
  startValue: string;
  endValue: string;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  onFinalized: (updatedEvent: Tables<'events'>) => Promise<void>;
}

export function FinalizePollSection({
  eventId,
  expectedDurationMinutes,
  startValue,
  endValue,
  onStartChange,
  onEndChange,
  onFinalized,
}: FinalizePollSectionProps) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleFinalize(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);

    const startIso = localDateTimeInputToIsoUtc(startValue);
    const endIso = localDateTimeInputToIsoUtc(endValue);

    if (!startIso || !endIso) {
      setErrorMessage('請完整選擇拍板定案的開始與結束時間。');
      return;
    }

    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setErrorMessage('結束時間必須晚於開始時間。');
      return;
    }

    const confirmed = window.confirm('拍板定案後將關閉投票並正式成團，確定要鎖定此時段嗎？');
    if (!confirmed) return;

    setSubmitting(true);
    try {
      const { data, error } = await supabase.rpc('finalize_poll_event', {
        event_id: eventId,
        start_at: startIso,
        end_at: endIso,
      });

      if (error || !data) {
        setErrorMessage(`手動拍板失敗：${error?.message ?? '請稍後再試'}`);
        return;
      }

      const confirmedRange = formatTimeRange(data.final_start_at, data.final_end_at);
      triggerPushNotification({
        event_type: 'event_confirmed',
        event_id: eventId,
        title: '活動正式成團！',
        body: `「${data.title}」主揪已拍板定案：${confirmedRange}`,
        url: `/events/${eventId}`,
      });

      await onFinalized(data);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border border-emerald-200/90 bg-gradient-to-b from-emerald-50/50 to-white p-4 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <LockIcon className="h-4 w-4 text-emerald-600" />
          <h2 className="text-sm font-bold text-emerald-950">主揪專屬：手動拍板定案</h2>
        </div>
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
          主揪權限
        </span>
      </div>

      <p className="text-[11px] leading-relaxed text-stone-600">
        可直接點選上方熱力圖任一時段並按「以此時段為拍板起點」，或自行指定最終起訖時間來鎖定成團。
        （預計時長：{formatDurationMinutes(expectedDurationMinutes)}）
      </p>

      <form onSubmit={(e) => void handleFinalize(e)} className="space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="finalize-start"
              className="block text-xs font-semibold text-stone-700"
            >
              最終開始時間
            </label>
            <input
              id="finalize-start"
              type="datetime-local"
              required
              value={startValue}
              onChange={(e) => onStartChange(e.target.value)}
              className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
            />
          </div>
          <div>
            <label htmlFor="finalize-end" className="block text-xs font-semibold text-stone-700">
              最終結束時間
            </label>
            <input
              id="finalize-end"
              type="datetime-local"
              required
              value={endValue}
              onChange={(e) => onEndChange(e.target.value)}
              className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
            />
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {errorMessage}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl bg-emerald-600 px-4 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <LockIcon className="h-4 w-4" />
          <span>{submitting ? '正在鎖定成團…' : '拍板定案並正式成團'}</span>
        </button>
      </form>
    </section>
  );
}
