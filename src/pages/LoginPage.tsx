import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BoltIcon,
  GoogleLogoIcon,
  PollIcon,
  SparklePinIcon,
  UsersIcon,
} from '../components/Icons';
import { consumePostLoginRedirect, useAuth } from '../contexts/AuthContext';

export function LoginPage() {
  const { user, loading, signInWithGoogle } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const queryRedirect = searchParams.get('redirect');
  const oauthError = searchParams.get('error_description') ?? searchParams.get('error');

  useEffect(() => {
    if (!loading && user) {
      const savedRedirect = consumePostLoginRedirect();
      const target =
        queryRedirect && queryRedirect.startsWith('/') && !queryRedirect.startsWith('//')
          ? queryRedirect
          : savedRedirect ?? '/';
      navigate(target, { replace: true });
    }
  }, [loading, user, navigate, queryRedirect]);

  async function handleGoogleLogin() {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const { error } = await signInWithGoogle(queryRedirect ?? undefined);
      if (error) {
        setErrorMessage(`無法啟動 Google 登入：${error.message}`);
        setSubmitting(false);
      } else if (Capacitor.isNativePlatform()) {
        // External browser handles OAuth; re-enable button in case user closes browser without signing in.
        setSubmitting(false);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '發生未知錯誤，請稍後再試。';
      setErrorMessage(message);
      setSubmitting(false);
    }
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#faf8f5] px-5 py-10 text-stone-900">
      {/* Subtle warm radial accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-orange-200/45 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-amber-200/40 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-sm">
        {/* Brand Header */}
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-md shadow-orange-500/20">
            <SparklePinIcon className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-stone-900">Nanisuru</h1>
          <p className="mt-1.5 text-sm text-stone-500">熟人私密圈・學生揪團大公布欄</p>
        </div>

        {/* Main Card */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-6 shadow-sm">
          <h2 className="text-base font-bold text-stone-900">用 Google 帳號開始揪團</h2>
          <p className="mt-1 text-xs leading-relaxed text-stone-500">
            沒有公開探索牆，只讓你與好友、受邀團員看見彼此的活動與聊天紀錄。
          </p>

          <ul className="mt-5 space-y-3">
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <PollIcon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-stone-800">投票揪團熱力圖</p>
                <p className="text-[11px] text-stone-500">自由填寫空檔區間，一眼找到最多人有空的時段</p>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <BoltIcon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-stone-800">即時成團一鍵 +1</p>
                <p className="text-[11px] text-stone-500">鎖定時間地點與名額上限，搶位額滿自動鎖團</p>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
                <UsersIcon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-stone-800">熟人私密圈與專屬聊天</p>
                <p className="text-[11px] text-stone-500">透過好友名單或邀請連結加入，每團內建即時聊天室</p>
              </div>
            </li>
          </ul>

          {(errorMessage || oauthError) && (
            <div
              role="alert"
              className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
            >
              {errorMessage ?? `登入未完成：${oauthError}`}
            </div>
          )}

          <button
            type="button"
            disabled={submitting || loading}
            onClick={handleGoogleLogin}
            className="mt-6 flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl border border-stone-200 bg-stone-900 px-4 py-3.5 text-sm font-semibold text-white shadow-xs transition active:scale-[0.99] hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white p-0.5">
              <GoogleLogoIcon className="h-4 w-4" />
            </span>
            <span>{submitting ? '正在前往 Google 登入…' : '使用 Google 帳號登入'}</span>
          </button>

          <p className="mt-3 text-center text-[11px] text-stone-400">
            首次登入將自動建立個人檔案與專屬好友代碼
          </p>
        </section>
      </div>
    </main>
  );
}
