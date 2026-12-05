import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  BoltIcon,
  GoogleLogoIcon,
  MapPinIcon,
  PollIcon,
  SparklePinIcon,
  UsersIcon,
} from '../components/Icons';
import { savePostLoginRedirect, useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';

interface EventPreview {
  title: string;
  location: string;
  mode: string;
  host_display_name: string;
  participant_count: number;
}

function translateJoinError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('maximum capacity')) {
    return '哎呀！這場活動已經額滿，暫時無法加入。';
  }
  if (lower.includes('no longer active')) {
    return '這場活動已經結束或取消，無法再加入。';
  }
  if (lower.includes('invalid invite code')) {
    return '邀請代碼無效或已失效。';
  }
  if (lower.includes('authentication required')) {
    return '請先登入 Google 帳號後再加入活動。';
  }
  return `加入活動失敗：${message}`;
}

export function InviteLandingPage() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();

  const [preview, setPreview] = useState<EventPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const normalizedCode = (code ?? '').trim();

  useEffect(() => {
    let active = true;

    async function fetchPreview() {
      if (!normalizedCode) {
        setPreview(null);
        setLoadingPreview(false);
        return;
      }

      setLoadingPreview(true);
      setPreviewError(null);
      try {
        const { data, error } = await supabase.rpc('preview_event_by_code', {
          code: normalizedCode,
        });

        if (!active) return;

        if (error) {
          setPreviewError(`無法讀取活動邀請資訊：${error.message}`);
          setPreview(null);
          return;
        }

        const first = Array.isArray(data) ? data[0] ?? null : null;
        setPreview(first);
      } finally {
        if (active) setLoadingPreview(false);
      }
    }

    void fetchPreview();
    return () => {
      active = false;
    };
  }, [normalizedCode]);

  async function handleJoinClick() {
    if (!normalizedCode) return;
    setJoinError(null);

    if (!user) {
      const targetPath = `/invite/${encodeURIComponent(normalizedCode)}`;
      savePostLoginRedirect(targetPath);
      navigate(`/login?redirect=${encodeURIComponent(targetPath)}`);
      return;
    }

    setJoining(true);
    try {
      const { data: eventId, error } = await supabase.rpc('join_event_by_code', {
        code: normalizedCode,
      });

      if (error || !eventId) {
        setJoinError(translateJoinError(error?.message ?? '請稍後再試'));
        setJoining(false);
        return;
      }

      navigate(`/events/${eventId}`, { replace: true });
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : '加入活動時發生未預期錯誤。');
      setJoining(false);
    }
  }

  const isPoll = preview?.mode === 'poll';

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#faf8f5] px-5 py-10 text-stone-900">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-orange-200/45 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-amber-200/40 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-md shadow-orange-500/20">
            <SparklePinIcon className="h-6 w-6" />
          </div>
          <p className="text-xs font-bold tracking-wide text-orange-600 uppercase">Nanisuru 活動邀請</p>
        </div>

        <section className="rounded-3xl border border-stone-200/90 bg-white p-6 shadow-sm">
          {loadingPreview ? (
            <div aria-busy="true" className="space-y-3 py-2">
              <div className="mx-auto h-5 w-20 animate-pulse rounded-full bg-stone-200" />
              <div className="mx-auto h-6 w-3/4 animate-pulse rounded bg-stone-200" />
              <div className="h-20 w-full animate-pulse rounded-2xl bg-stone-100" />
              <div className="h-11 w-full animate-pulse rounded-2xl bg-stone-200" />
            </div>
          ) : previewError ? (
            <div className="text-center">
              <h1 className="text-base font-extrabold text-stone-900">暫時無法載入邀請</h1>
              <p className="mt-2 text-xs leading-relaxed text-rose-600">{previewError}</p>
              <Link
                to={user ? '/' : '/login'}
                className="mt-5 inline-flex w-full items-center justify-center rounded-2xl bg-stone-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-stone-800"
              >
                {user ? '回到大公布欄' : '前往登入頁'}
              </Link>
            </div>
          ) : !preview ? (
            <div className="text-center">
              <h1 className="text-base font-extrabold text-stone-900">邀請連結無效或活動已結束</h1>
              <p className="mt-2 text-xs leading-relaxed text-stone-500">
                找不到代碼「<span className="font-mono font-semibold">{normalizedCode || '—'}</span>」對應的進行中活動，請向主揪確認連結是否正確。
              </p>
              <Link
                to={user ? '/' : '/login'}
                className="mt-5 inline-flex w-full items-center justify-center rounded-2xl bg-stone-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-stone-800"
              >
                {user ? '回到大公布欄' : '前往登入頁'}
              </Link>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-center">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold ${
                    isPoll
                      ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                      : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  }`}
                >
                  {isPoll ? (
                    <>
                      <PollIcon className="h-3.5 w-3.5" />
                      投票揪團
                    </>
                  ) : (
                    <>
                      <BoltIcon className="h-3.5 w-3.5" />
                      即時成團
                    </>
                  )}
                </span>
              </div>

              <h1 className="mt-3 text-center text-xl font-extrabold tracking-tight text-stone-900">
                {preview.title}
              </h1>
              <p className="mt-1 text-center text-xs text-stone-500">
                由 <span className="font-semibold text-stone-800">{preview.host_display_name}</span> 發起邀請
              </p>

              <div className="mt-5 space-y-2.5 rounded-2xl bg-stone-50 p-4 text-xs text-stone-700">
                <div className="flex items-start gap-2">
                  <MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
                  <span>{preview.location.trim() || '地點待定'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <UsersIcon className="h-4 w-4 shrink-0 text-stone-400" />
                  <span>目前已有 {preview.participant_count} 人加入</span>
                </div>
              </div>

              <p className="mt-3 text-center text-[11px] leading-relaxed text-stone-400">
                熟人私密圈保護：加入活動後即可查看完整成員名單、時間熱力圖與活動聊天室。
              </p>

              {joinError && (
                <div
                  role="alert"
                  className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                >
                  {joinError}
                </div>
              )}

              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={joining || authLoading}
                  onClick={() => void handleJoinClick()}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-3.5 text-sm font-bold text-white shadow-md shadow-orange-500/20 transition hover:brightness-105 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {!user && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white p-0.5">
                      <GoogleLogoIcon className="h-4 w-4" />
                    </span>
                  )}
                  <span>
                    {joining
                      ? '正在加入活動…'
                      : user
                        ? '加入活動'
                        : '登入 Google 並加入活動'}
                  </span>
                </button>

                {user && (
                  <Link
                    to="/"
                    className="w-full rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-center text-xs font-semibold text-stone-600 transition hover:bg-stone-50"
                  >
                    先回大公布欄
                  </Link>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
