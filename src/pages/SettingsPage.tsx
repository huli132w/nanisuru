import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Avatar } from '../components/Avatar';
import {
  BellIcon,
  BellRingIcon,
  CheckIcon,
  DownloadIcon,
  EditIcon,
  LogOutIcon,
  RefreshIcon,
} from '../components/Icons';
import { PersonalAvailabilityPreviewCard } from '../components/settings/PersonalAvailabilityPreviewCard';
import { useAuth } from '../contexts/AuthContext';
import { useAppUpdate } from '../contexts/UpdateContext';
import { getReleasesPageUrl } from '../lib/appUpdater';
import {
  MAX_BIO_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  updateMyProfileDetails,
} from '../lib/profile';
import {
  disablePushForCurrentDevice,
  enablePushForCurrentDevice,
  getDevicePushState,
  isNativePlatform,
  type DevicePushStatus,
} from '../lib/push';
import { supabase } from '../lib/supabase';
import type { Json } from '../types/database.types';

type NotificationPrefKey =
  | 'new_invite'
  | 'chat_message'
  | 'voting_deadline'
  | 'event_confirmed'
  | 'event_reminder';

type NotificationPrefs = Record<NotificationPrefKey, boolean>;

const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  new_invite: true,
  chat_message: true,
  voting_deadline: true,
  event_confirmed: true,
  event_reminder: true,
};

const NOTIFICATION_ITEMS: {
  key: NotificationPrefKey;
  label: string;
}[] = [
  { key: 'new_invite', label: '新活動邀請' },
  { key: 'chat_message', label: '聊天室訊息' },
  { key: 'voting_deadline', label: '投票截止提醒' },
  { key: 'event_confirmed', label: '成團通知' },
  { key: 'event_reminder', label: '行前提醒' },
];

function parseNotificationPrefs(raw: Json | undefined): NotificationPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
  const obj = raw as Record<string, Json | undefined>;
  return {
    new_invite: typeof obj.new_invite === 'boolean' ? obj.new_invite : true,
    chat_message: typeof obj.chat_message === 'boolean' ? obj.chat_message : true,
    voting_deadline: typeof obj.voting_deadline === 'boolean' ? obj.voting_deadline : true,
    event_confirmed: typeof obj.event_confirmed === 'boolean' ? obj.event_confirmed : true,
    event_reminder: typeof obj.event_reminder === 'boolean' ? obj.event_reminder : true,
  };
}

export function SettingsPage() {
  const { user, profile, signOut, setProfileLocally, refreshProfile } = useAuth();
  const {
    installed,
    checking: checkingUpdate,
    availableUpdate,
    checkForUpdates,
    openUpdateDialog,
  } = useAppUpdate();
  const [signingOut, setSigningOut] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Profile (nickname + bio) editing state
  const [editingProfile, setEditingProfile] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Notification preferences state
  const parsedPrefs = useMemo(
    () => parseNotificationPrefs(profile?.notification_prefs),
    [profile?.notification_prefs],
  );
  const [prefs, setPrefs] = useState<NotificationPrefs>(parsedPrefs);
  const [savingPrefKey, setSavingPrefKey] = useState<NotificationPrefKey | null>(null);
  const [prefError, setPrefError] = useState<string | null>(null);

  // Current device Web Push / Capacitor push status
  const [pushStatus, setPushStatus] = useState<DevicePushStatus | 'checking'>('checking');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  useEffect(() => {
    setPrefs(parsedPrefs);
  }, [parsedPrefs]);

  useEffect(() => {
    let active = true;
    async function inspectDevicePush() {
      const state = await getDevicePushState(user?.id);
      if (active) {
        setPushStatus(state.status);
      }
    }
    void inspectDevicePush();
    return () => {
      active = false;
    };
  }, [user?.id]);

  const displayName =
    profile?.display_name?.trim() ||
    (typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '') ||
    '夥伴';
  const currentBio = profile?.bio?.trim() ?? '';

  function startEditingProfile() {
    setNameDraft(displayName);
    setBioDraft(profile?.bio ?? '');
    setProfileFeedback(null);
    setEditingProfile(true);
  }

  function cancelEditingProfile() {
    setEditingProfile(false);
    setProfileFeedback(null);
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const trimmedName = nameDraft.trim();
    const trimmedBio = bioDraft.trim();

    if (!trimmedName) {
      setProfileFeedback({ type: 'error', text: '暱稱不可為空白。' });
      return;
    }
    if (trimmedName.length > MAX_DISPLAY_NAME_LENGTH) {
      setProfileFeedback({
        type: 'error',
        text: `暱稱請控制在 ${MAX_DISPLAY_NAME_LENGTH} 字以內。`,
      });
      return;
    }
    if (trimmedBio.length > MAX_BIO_LENGTH) {
      setProfileFeedback({
        type: 'error',
        text: `簡介請控制在 ${MAX_BIO_LENGTH} 字以內。`,
      });
      return;
    }

    setSavingProfile(true);
    setProfileFeedback(null);
    try {
      const { data, errorMessage } = await updateMyProfileDetails(user.id, {
        display_name: trimmedName,
        bio: trimmedBio,
      });

      if (errorMessage || !data) {
        setProfileFeedback({
          type: 'error',
          text: `儲存資料失敗：${errorMessage ?? '請稍後再試'}`,
        });
        return;
      }

      setProfileLocally(data);
      setEditingProfile(false);
      setProfileFeedback({ type: 'success', text: '個人資料已更新！' });
      window.setTimeout(() => {
        setProfileFeedback((prev) => (prev?.type === 'success' ? null : prev));
      }, 2400);
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleTogglePref(key: NotificationPrefKey) {
    if (!user || savingPrefKey) return;
    const previous = prefs;
    const next: NotificationPrefs = {
      ...previous,
      [key]: !previous[key],
    };

    // Optimistic update
    setPrefs(next);
    setSavingPrefKey(key);
    setPrefError(null);

    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ notification_prefs: next })
        .eq('id', user.id)
        .select('*')
        .single();

      if (error || !data) {
        setPrefs(previous);
        setPrefError(`更新通知偏好失敗：${error?.message ?? '請稍後再試'}`);
        return;
      }

      setProfileLocally(data);
    } catch (err) {
      setPrefs(previous);
      setPrefError(err instanceof Error ? err.message : '更新通知偏好時發生錯誤。');
      void refreshProfile();
    } finally {
      setSavingPrefKey(null);
    }
  }

  async function handleToggleDevicePush() {
    if (!user || pushBusy || pushStatus === 'checking') return;
    setPushBusy(true);
    setPushError(null);
    try {
      const result =
        pushStatus === 'subscribed'
          ? await disablePushForCurrentDevice(user.id)
          : await enablePushForCurrentDevice(user.id);
      setPushStatus(result.status);
      if (!result.ok) {
        setPushError(result.message);
      }
    } finally {
      setPushBusy(false);
    }
  }

  async function handleCheckForUpdates() {
    setUpdateFeedback(null);
    const outcome = await checkForUpdates({ manual: true });
    if (!outcome) {
      return;
    }
    if (outcome.kind === 'up_to_date') {
      setUpdateFeedback({
        type: 'success',
        text: `目前已是最新版本（v${outcome.currentVersion}）。`,
      });
    } else if (outcome.kind === 'update_available') {
      setUpdateFeedback({
        type: 'info',
        text: `偵測到新版本 v${outcome.latest.version}，可於彈出視窗直接更新。`,
      });
    } else {
      setUpdateFeedback({
        type: 'error',
        text: outcome.message,
      });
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
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-[#faf8f5] px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-3.5">
        <h1 className="text-lg font-extrabold tracking-tight text-stone-900">個人設定</h1>
      </header>

      <main className="flex-1 space-y-4 px-4 py-5">
        {/* Profile Summary & Bio Edit */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-start gap-3.5">
            <Avatar name={displayName} url={profile?.avatar_url} size="lg" />

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold text-stone-900">{displayName}</h2>
                  <p className="truncate text-xs text-stone-500">{user?.email ?? 'Google 帳號'}</p>
                </div>
                {!editingProfile && (
                  <button
                    type="button"
                    onClick={startEditingProfile}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
                  >
                    <EditIcon className="h-3.5 w-3.5" />
                    編輯資料
                  </button>
                )}
              </div>

              {profileFeedback && (
                <p
                  role={profileFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`mt-2 text-xs font-medium ${
                    profileFeedback.type === 'error' ? 'text-rose-600' : 'text-emerald-600'
                  }`}
                >
                  {profileFeedback.text}
                </p>
              )}
            </div>
          </div>

          {editingProfile ? (
            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              className="mt-4 space-y-3 rounded-2xl border border-orange-200 bg-orange-50/40 p-3.5"
            >
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="profile-name-input" className="text-[11px] font-semibold text-stone-600">
                    暱稱
                  </label>
                  <span className="text-[10.5px] text-stone-400">
                    {nameDraft.length}/{MAX_DISPLAY_NAME_LENGTH}
                  </span>
                </div>
                <input
                  id="profile-name-input"
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  maxLength={MAX_DISPLAY_NAME_LENGTH}
                  autoFocus
                  placeholder="輸入暱稱"
                  className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm font-semibold text-stone-900 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="profile-bio-input" className="text-[11px] font-semibold text-stone-600">
                    簡介
                  </label>
                  <span className="text-[10.5px] text-stone-400">
                    {bioDraft.length}/{MAX_BIO_LENGTH}
                  </span>
                </div>
                <textarea
                  id="profile-bio-input"
                  value={bioDraft}
                  onChange={(e) => setBioDraft(e.target.value)}
                  maxLength={MAX_BIO_LENGTH}
                  rows={3}
                  placeholder="尚未填寫簡介"
                  className="mt-1 w-full resize-none rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs leading-relaxed text-stone-900 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={cancelEditingProfile}
                  className="flex-1 cursor-pointer rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-100 disabled:opacity-60"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="flex flex-[2] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-stone-800 disabled:opacity-60"
                >
                  <CheckIcon className="h-3.5 w-3.5" />
                  <span>{savingProfile ? '儲存中…' : '儲存'}</span>
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              onClick={startEditingProfile}
              aria-label="編輯簡介"
              className="mt-4 block w-full cursor-pointer rounded-2xl bg-stone-50 px-3.5 py-2.5 text-left transition hover:bg-stone-100/80"
            >
              {currentBio ? (
                <>
                  <p className="text-[11px] font-medium text-stone-400">簡介</p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-stone-700">
                    {currentBio}
                  </p>
                </>
              ) : (
                <p className="text-xs text-stone-400">尚未填寫簡介</p>
              )}
            </button>
          )}
        </section>

        {/* Personal 4-Week Availability Mini Preview */}
        <PersonalAvailabilityPreviewCard userId={user?.id} />

        {/* Notification Preferences */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-2">
            <BellIcon className="h-4 w-4 text-orange-500" />
            <h3 className="text-sm font-bold text-stone-900">通知設定</h3>
          </div>

          {/* Device Push Toggle Block */}
          <div className="mt-3 rounded-2xl border border-stone-200/80 bg-stone-50/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-stone-800">裝置推播</p>
              <button
                type="button"
                disabled={
                  pushBusy ||
                  pushStatus === 'checking' ||
                  pushStatus === 'unsupported' ||
                  pushStatus === 'missing_vapid'
                }
                onClick={() => void handleToggleDevicePush()}
                className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
                  pushStatus === 'subscribed'
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'bg-orange-500 text-white shadow-2xs hover:bg-orange-600'
                }`}
              >
                {pushStatus === 'subscribed' ? (
                  <>
                    <BellRingIcon className="h-3.5 w-3.5" />
                    <span>{pushBusy ? '處理中…' : '關閉通知'}</span>
                  </>
                ) : (
                  <>
                    <BellIcon className="h-3.5 w-3.5" />
                    <span>
                      {pushBusy || pushStatus === 'checking' ? '處理中…' : '開啟通知'}
                    </span>
                  </>
                )}
              </button>
            </div>

            {(pushError ||
              pushStatus === 'ios_needs_install' ||
              pushStatus === 'denied' ||
              pushStatus === 'missing_vapid' ||
              pushStatus === 'unsupported') && (
              <p role="alert" className="mt-2 text-[11px] font-medium text-rose-600">
                {pushError ??
                  (pushStatus === 'ios_needs_install'
                    ? 'iOS 請先加入主畫面後開啟'
                    : pushStatus === 'denied'
                      ? isNativePlatform()
                        ? '已封鎖通知，請至系統設定開啟'
                        : '已封鎖通知，請至瀏覽器設定允許'
                      : pushStatus === 'missing_vapid'
                        ? '尚未設定 VITE_VAPID_PUBLIC_KEY'
                        : '目前瀏覽器不支援推播')}
              </p>
            )}
          </div>

          {prefError && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
            >
              {prefError}
            </div>
          )}

          <div className="mt-3 divide-y divide-stone-100">
            {NOTIFICATION_ITEMS.map((item) => {
              const enabled = prefs[item.key];
              const isBusy = savingPrefKey === item.key;
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <p className="min-w-0 text-xs font-semibold text-stone-800">{item.label}</p>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={item.label}
                    disabled={isBusy}
                    onClick={() => void handleTogglePref(item.key)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-orange-300 focus:ring-offset-1 disabled:opacity-60 ${
                      enabled ? 'bg-orange-500' : 'bg-stone-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        enabled ? 'translate-x-5.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* App Version & In-App Update */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <DownloadIcon className="h-4 w-4 text-orange-500" />
              <h3 className="text-sm font-bold text-stone-900">應用程式版本與更新</h3>
            </div>
            {installed.isNativeAndroid ? (
              availableUpdate ? (
                <span className="shrink-0 rounded-full bg-orange-100 px-2.5 py-0.5 text-[10px] font-bold text-orange-700">
                  有新版 v{availableUpdate.version}
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-stone-100 px-2.5 py-0.5 text-[10px] font-semibold text-stone-600">
                  {installed.version ? `v${installed.version}` : '讀取中'}
                </span>
              )
            ) : (
              <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                自動同步
              </span>
            )}
          </div>

          {installed.isNativeAndroid ? (
            <>
              <p className="mt-1.5 text-[11px] text-stone-500">
                目前版本：
                <span className="font-mono font-semibold text-stone-700">
                  {installed.version ? `v${installed.version}` : '讀取中…'}
                  {installed.build ? ` (Build ${installed.build})` : ''}
                </span>
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {availableUpdate ? (
                  <>
                    <button
                      type="button"
                      onClick={openUpdateDialog}
                      className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-orange-600 active:scale-[0.98]"
                    >
                      <DownloadIcon className="h-3.5 w-3.5" />
                      <span>更新至 v{availableUpdate.version}</span>
                    </button>
                    <button
                      type="button"
                      disabled={checkingUpdate}
                      onClick={() => void handleCheckForUpdates()}
                      className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-100 disabled:opacity-50"
                    >
                      <RefreshIcon
                        className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                      />
                      <span>{checkingUpdate ? '檢查中…' : '重新檢查'}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={() => void handleCheckForUpdates()}
                    className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs font-bold text-stone-800 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <RefreshIcon
                      className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                    />
                    <span>{checkingUpdate ? '正在檢查更新…' : '檢查更新'}</span>
                  </button>
                )}
              </div>

              {updateFeedback && (
                <p
                  role={updateFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`mt-2 text-[11px] font-medium ${
                    updateFeedback.type === 'error'
                      ? 'text-rose-600'
                      : updateFeedback.type === 'success'
                        ? 'text-emerald-700'
                        : 'text-orange-700'
                  }`}
                >
                  {updateFeedback.text}
                </p>
              )}
            </>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                <span>重新載入</span>
              </button>
              <a
                href={getReleasesPageUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-100"
              >
                <span>Android APK 下載頁</span>
              </a>
            </div>
          )}
        </section>

        {/* Reserved Future Extensions */}
        <section className="space-y-2.5 rounded-3xl border border-stone-200/80 bg-stone-100/70 p-4">
          <h3 className="text-xs font-bold tracking-wide text-stone-500 uppercase">即將推出</h3>
          <div className="flex items-center rounded-2xl bg-white px-3.5 py-2.5">
            <p className="text-xs font-semibold text-stone-600">綁定 Discord</p>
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
