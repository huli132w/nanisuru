import { useState } from 'react';
import { Avatar } from '../components/Avatar';
import { BellIcon, CheckIcon, CopyIcon, LogOutIcon } from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';

export function SettingsPage() {
  const { user, profile, signOut } = useAuth();
  const [copiedCode, setCopiedCode] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const displayName =
    profile?.display_name?.trim() ||
    (typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '') ||
    '夥伴';

  async function handleCopyFriendCode() {
    if (!profile?.friend_code) return;
    try {
      await navigator.clipboard.writeText(profile.friend_code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      window.prompt('你的好友代碼：', profile.friend_code);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b border-stone-200/75 bg-[#faf8f5]/92 px-4 py-4 backdrop-blur-md">
        <h1 className="text-lg font-extrabold tracking-tight text-stone-900">個人設定</h1>
        <p className="text-[11px] text-stone-500">帳號資訊、通知與未來擴充入口</p>
      </header>

      <main className="flex-1 space-y-4 px-4 py-5">
        {/* Profile Summary */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-3.5">
            <Avatar name={displayName} url={profile?.avatar_url} size="lg" />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-bold text-stone-900">{displayName}</h2>
              <p className="truncate text-xs text-stone-500">{user?.email ?? 'Google 帳號'}</p>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between rounded-2xl bg-stone-50 px-3.5 py-2.5">
            <div>
              <p className="text-[11px] font-medium text-stone-400">我的專屬好友代碼</p>
              <p className="font-mono text-sm font-bold tracking-widest text-stone-800">
                {profile?.friend_code ?? '載入中…'}
              </p>
            </div>
            <button
              type="button"
              disabled={!profile?.friend_code}
              onClick={() => void handleCopyFriendCode()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-100 disabled:opacity-50"
            >
              {copiedCode ? (
                <>
                  <CheckIcon className="h-3.5 w-3.5 text-emerald-600" />
                  已複製
                </>
              ) : (
                <>
                  <CopyIcon className="h-3.5 w-3.5" />
                  複製
                </>
              )}
            </button>
          </div>
        </section>

        {/* Placeholder: Notification Prefs */}
        <section className="rounded-3xl border border-dashed border-stone-300 bg-white/80 p-4">
          <div className="flex items-center gap-2">
            <BellIcon className="h-4 w-4 text-orange-500" />
            <h3 className="text-sm font-bold text-stone-800">通知偏好設定</h3>
            <span className="ml-auto rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
              下一階段補齊
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-stone-500">
            將提供各類推播開關（新活動邀請、聊天訊息、投票截止提醒、成團通知、行前提醒）與 Web Push 訂閱設定。
          </p>
        </section>

        {/* Reserved Future Extensions */}
        <section className="space-y-2.5 rounded-3xl border border-stone-200/80 bg-stone-100/70 p-4 opacity-75">
          <h3 className="text-xs font-bold tracking-wide text-stone-500 uppercase">未來擴充預留</h3>
          <div className="flex items-center justify-between rounded-2xl bg-white/80 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-stone-700">個人常用空檔預設</p>
              <p className="text-[11px] text-stone-400">設定每週固定空閒時段一鍵帶入投票</p>
            </div>
            <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
              即將推出
            </span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-white/80 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-stone-700">綁定 Discord 帳號</p>
              <p className="text-[11px] text-stone-400">同步活動討論串與機器人快速開團</p>
            </div>
            <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
              即將推出
            </span>
          </div>
        </section>

        {/* Sign Out */}
        <button
          type="button"
          disabled={signingOut}
          onClick={() => void handleSignOut()}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-white px-4 py-3 text-sm font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60"
        >
          <LogOutIcon className="h-4 w-4" />
          <span>{signingOut ? '正在登出…' : '登出 Google 帳號'}</span>
        </button>
      </main>
    </div>
  );
}
