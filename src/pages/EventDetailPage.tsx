import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CheckIcon,
  ChevronLeftIcon,
  CopyIcon,
  MapPinIcon,
  SparklePinIcon,
} from '../components/Icons';
import { formatDateRange, formatDurationMinutes, formatTimeRange } from '../lib/datetime';
import { supabase } from '../lib/supabase';
import type { Tables } from '../types/database.types';

type EventRow = Tables<'events'>;

export function EventDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [event, setEvent] = useState<EventRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadBasicEvent() {
      if (!id) {
        setLoading(false);
        return;
      }
      const { data } = await supabase.from('events').select('*').eq('id', id).maybeSingle();
      if (active) {
        setEvent(data ?? null);
        setLoading(false);
      }
    }
    void loadBasicEvent();
    return () => {
      active = false;
    };
  }, [id]);

  async function handleCopyInvite() {
    if (!event?.invite_code) return;
    const url = `${window.location.origin}/invite/${event.invite_code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('複製邀請連結：', url);
    }
  }

  return (
    <div className="min-h-dvh bg-[#faf8f5] text-stone-900">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-stone-200/80 bg-[#faf8f5]/95 px-4 py-3.5 backdrop-blur-md">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900"
          >
            <ChevronLeftIcon className="h-4 w-4" />
            公布欄
          </button>
          <h1 className="text-base font-extrabold tracking-tight text-stone-900">活動詳情</h1>
          <span className="w-14" aria-hidden="true" />
        </header>

        <main className="flex-1 space-y-4 px-4 py-5">
          {loading ? (
            <div className="space-y-3 rounded-3xl border border-stone-200/80 bg-white p-5">
              <div className="h-6 w-2/3 animate-pulse rounded bg-stone-200" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-stone-100" />
              <div className="h-16 w-full animate-pulse rounded-2xl bg-stone-100" />
            </div>
          ) : event ? (
            <section className="space-y-3 rounded-3xl border border-stone-200/90 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-[11px] font-semibold text-orange-700">
                  {event.mode === 'poll' ? '投票揪團' : '即時成團'}
                </span>
                <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
                  狀態：{event.status}
                </span>
              </div>

              <h2 className="text-xl font-extrabold tracking-tight text-stone-900">{event.title}</h2>

              <div className="flex items-center gap-1.5 text-xs text-stone-600">
                <MapPinIcon className="h-4 w-4 text-stone-400" />
                <span>{event.location.trim() || '地點待定'}</span>
              </div>

              <div className="rounded-2xl bg-stone-50 p-3 text-xs text-stone-700">
                {event.mode === 'poll' ? (
                  <div className="space-y-1">
                    <p>日期範圍：{formatDateRange(event.date_range_start, event.date_range_end)}</p>
                    <p>預計時長：{formatDurationMinutes(event.expected_duration_minutes)}</p>
                  </div>
                ) : (
                  <p>活動時段：{formatTimeRange(event.final_start_at, event.final_end_at)}</p>
                )}
              </div>

              {event.notes && (
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-stone-600">
                  {event.notes}
                </p>
              )}

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-stone-800"
                >
                  {copied ? (
                    <>
                      <CheckIcon className="h-3.5 w-3.5" />
                      已複製邀請連結
                    </>
                  ) : (
                    <>
                      <CopyIcon className="h-3.5 w-3.5" />
                      複製邀請連結（{event.invite_code}）
                    </>
                  )}
                </button>
              </div>
            </section>
          ) : (
            <section className="rounded-3xl border border-stone-200/90 bg-white p-6 text-center">
              <p className="text-sm font-semibold text-stone-800">找不到這場活動或尚未受邀</p>
              <Link
                to="/"
                className="mt-4 inline-flex rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white"
              >
                返回公布欄
              </Link>
            </section>
          )}

          {/* Phase 2B Placeholder Notice */}
          <section className="rounded-3xl border border-dashed border-stone-300 bg-white/75 p-6 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <SparklePinIcon className="h-5 w-5" />
            </div>
            <h3 className="mt-3 text-sm font-bold text-stone-800">完整活動互動功能建置中</h3>
            <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-stone-500">
              下一階段將在此補齊 30 分鐘格熱力圖、多區間空檔填寫、即時 +1 搶位、主揪手動拍板與活動內即時聊天室。
            </p>
            <p className="mt-3 font-mono text-[11px] text-stone-400">Event ID: {id}</p>
          </section>
        </main>
      </div>
    </div>
  );
}
