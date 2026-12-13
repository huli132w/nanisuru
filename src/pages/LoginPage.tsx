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
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#faf8f5] px-5 pt-[calc(2.5rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] text-stone-900">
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
          <h2 className="text-base font-bold text-stone-900">使用 Google 帳號登入</h2>

          <ul className="mt-4 space-y-3">
            <li className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <PollIcon className="h-4 w-4" />
              </span>
              <p className="text-xs font-semibold text-stone-800">投票揪團熱力圖</p>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <BoltIcon className="h-4 w-4" />
              </span>
              <p className="text-xs font-semibold text-stone-800">即時成團一鍵 +1</p>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
                <UsersIcon className="h-4 w-4" />
              </span>
              <p className="text-xs font-semibold text-stone-800">熟人私密圈與即時聊天室</p>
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
            首次登入自動建立個人檔案與好友代碼
          </p>
        </section>
      </div>
    </main>
  );
}
