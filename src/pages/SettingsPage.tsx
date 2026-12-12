import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Avatar } from '../components/Avatar';
import {
  BellIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  LogOutIcon,
  RefreshIcon,
  XIcon,
} from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';
import { useAppUpdate } from '../contexts/UpdateContext';
import { getReleasesPageUrl } from '../lib/appUpdater';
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
  description: string;
}[] = [
  {
    key: 'new_invite',
    label: '新活動邀請',
    description: '收到好友直接邀請加入新揪團時通知',
  },
  {
    key: 'chat_message',
    label: '聊天室訊息',
    description: '活動聊天室有新留言時通知（可於各活動內單獨靜音）',
  },
  {
    key: 'voting_deadline',
    label: '投票截止提醒',
    description: '投票即將截止或到期需主揪拍板時通知',
  },
  {
    key: 'event_confirmed',
    label: '成團通知',
    description: '投票活動拍板定案正式成團時通知',
  },
  {
    key: 'event_reminder',
    label: '行前提醒',
    description: '於活動開始前依主揪勾選的時間點提醒',
  },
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
  const [copiedCode, setCopiedCode] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Nickname editing state
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameFeedback, setNameFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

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
  const [pushFeedback, setPushFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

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

  function startEditingName() {
    setNameDraft(displayName);
    setNameFeedback(null);
    setEditingName(true);
  }

  function cancelEditingName() {
    setEditingName(false);
    setNameFeedback(null);
  }

  async function handleSaveDisplayName(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setNameFeedback({ type: 'error', text: '暱稱不可為空白。' });
      return;
    }
    if (trimmed.length > 32) {
      setNameFeedback({ type: 'error', text: '暱稱請控制在 32 字以內。' });
      return;
    }

    setSavingName(true);
    setNameFeedback(null);
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ display_name: trimmed })
        .eq('id', user.id)
        .select('*')
        .single();

      if (error || !data) {
        setNameFeedback({
          type: 'error',
          text: `儲存暱稱失敗：${error?.message ?? '請稍後再試'}`,
        });
        return;
      }

      setProfileLocally(data);
      setEditingName(false);
      setNameFeedback({ type: 'success', text: '暱稱已更新！' });
      window.setTimeout(() => {
        setNameFeedback((prev) => (prev?.type === 'success' ? null : prev));
      }, 2400);
    } finally {
      setSavingName(false);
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

  async function handleEnableDevicePush() {
    if (!user || pushBusy) return;
    setPushBusy(true);
    setPushFeedback(null);
    try {
      const result = await enablePushForCurrentDevice(user.id);
      setPushStatus(result.status);
      setPushFeedback({
        type: result.ok ? 'success' : 'error',
        text: result.message,
      });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisableDevicePush() {
    if (!user || pushBusy) return;
    setPushBusy(true);
    setPushFeedback(null);
    try {
      const result = await disablePushForCurrentDevice(user.id);
      setPushStatus(result.status);
      setPushFeedback({
        type: result.ok ? 'info' : 'error',
        text: result.message,
      });
    } finally {
      setPushBusy(false);
    }
  }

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
      <header className="sticky top-0 z-20 border-b border-stone-200/75 bg-[#faf8f5]/92 px-4 py-4 backdrop-blur-md">
        <h1 className="text-lg font-extrabold tracking-tight text-stone-900">個人設定</h1>
        <p className="text-[11px] text-stone-500">個人資料、通知偏好與未來擴充入口</p>
      </header>

      <main className="flex-1 space-y-4 px-4 py-5">
        {/* Profile Summary & Nickname Edit */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-start gap-3.5">
            <Avatar name={displayName} url={profile?.avatar_url} size="lg" />

            <div className="min-w-0 flex-1">
              {editingName ? (
                <form onSubmit={(e) => void handleSaveDisplayName(e)} className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      maxLength={32}
                      autoFocus
                      placeholder="輸入你的顯示暱稱"
                      aria-label="編輯暱稱"
                      className="min-w-0 flex-1 rounded-xl border border-orange-300 bg-stone-50 px-3 py-1.5 text-sm font-semibold text-stone-900 outline-none focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-100"
                    />
                    <button
                      type="submit"
                      disabled={savingName}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-stone-800 disabled:opacity-60"
                    >
                      <CheckIcon className="h-3.5 w-3.5" />
                      {savingName ? '儲存中' : '儲存'}
                    </button>
                    <button
                      type="button"
                      disabled={savingName}
                      onClick={cancelEditingName}
                      aria-label="取消編輯暱稱"
                      className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-xl border border-stone-200 bg-white p-1.5 text-stone-500 transition hover:bg-stone-100"
                    >
                      <XIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-stone-400">
                    修改後會即時套用至大公布欄、活動卡片與聊天室。
                  </p>
                </form>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-bold text-stone-900">{displayName}</h2>
                    <p className="truncate text-xs text-stone-500">{user?.email ?? 'Google 帳號'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={startEditingName}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
                  >
                    <EditIcon className="h-3.5 w-3.5" />
                    編輯暱稱
                  </button>
                </div>
              )}

              {nameFeedback && (
                <p
                  role={nameFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`mt-2 text-xs font-medium ${
                    nameFeedback.type === 'error' ? 'text-rose-600' : 'text-emerald-600'
                  }`}
                >
                  {nameFeedback.text}
                </p>
              )}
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

        {/* Notification Preferences */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-2">
            <BellIcon className="h-4 w-4 text-orange-500" />
            <h3 className="text-sm font-bold text-stone-900">通知偏好設定</h3>
          </div>
          <p className="mt-1 text-[11px] text-stone-500">
            調整各類推播與提醒的總開關，變更會自動同步至個人帳號。
          </p>

          {/* Device Push Registration Block */}
          <div className="mt-3 rounded-2xl border border-orange-200/80 bg-orange-50/55 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-stone-900">此裝置推播通知</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-stone-600">
                  {pushStatus === 'subscribed'
                    ? isNativePlatform()
                      ? '此 Android 裝置已連線至 FCM 推播服務，可即時收到揪團邀請、聊天室與行前提醒。'
                      : '此裝置已連線至推播服務，可即時收到揪團邀請、聊天室與行前提醒。'
                    : pushStatus === 'ios_needs_install'
                      ? 'iOS 請先點選 Safari 底部「分享」→「加入主畫面」，再由桌面圖示開啟即可啟用推播。'
                      : pushStatus === 'denied'
                        ? isNativePlatform()
                          ? '系統目前已封鎖通知權限，請至 Android 系統設定中重新允許 Nanisuru 通知。'
                          : '瀏覽器目前已封鎖通知權限，請至瀏覽器或系統設定中重新允許。'
                        : pushStatus === 'missing_vapid'
                          ? '尚未設定前端 VAPID 公鑰（VITE_VAPID_PUBLIC_KEY）。'
                          : pushStatus === 'unsupported'
                            ? '目前瀏覽器不支援 Web Push 推播通知。'
                            : isNativePlatform()
                              ? '點擊下方按鈕授權此 Android 裝置接收即時 FCM 推播通知。'
                              : '點擊下方按鈕授權此裝置接收即時推播（支援桌面瀏覽器與 iOS PWA）。'}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  pushStatus === 'subscribed'
                    ? 'bg-emerald-100 text-emerald-800'
                    : pushStatus === 'denied'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-white text-stone-600 ring-1 ring-stone-200'
                }`}
              >
                {pushStatus === 'checking'
                  ? '檢查中'
                  : pushStatus === 'subscribed'
                    ? '已開啟'
                    : pushStatus === 'denied'
                      ? '已封鎖'
                      : '未開啟'}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={
                  pushBusy ||
                  pushStatus === 'checking' ||
                  pushStatus === 'unsupported' ||
                  pushStatus === 'missing_vapid'
                }
                onClick={() => void handleEnableDevicePush()}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-orange-600 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <BellIcon className="h-3.5 w-3.5" />
                <span>
                  {pushBusy
                    ? '處理中…'
                    : pushStatus === 'subscribed'
                      ? '重新同步此裝置推播'
                      : '開啟此裝置推播通知'}
                </span>
              </button>

              {pushStatus === 'subscribed' && (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleDisableDevicePush()}
                  className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-100 disabled:opacity-50"
                >
                  關閉此裝置推播
                </button>
              )}
            </div>

            {pushFeedback && (
              <p
                role={pushFeedback.type === 'error' ? 'alert' : 'status'}
                className={`mt-2 text-[11px] font-medium ${
                  pushFeedback.type === 'error'
                    ? 'text-rose-600'
                    : pushFeedback.type === 'success'
                      ? 'text-emerald-700'
                      : 'text-stone-600'
                }`}
              >
                {pushFeedback.text}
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
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-stone-800">{item.label}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-stone-500">
                      {item.description}
                    </p>
                  </div>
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
              <p className="mt-1.5 text-[11px] leading-relaxed text-stone-500">
                目前安裝版本：
                <span className="font-mono font-semibold text-stone-700">
                  {installed.version ? `v${installed.version}` : '讀取中…'}
                  {installed.build ? ` (Build ${installed.build})` : ''}
                </span>
                。可於 App 內直接檢查並下載覆蓋安裝最新簽章版本。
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
            <>
              <p className="mt-1.5 text-[11px] leading-relaxed text-stone-500">
                網頁版與 iOS PWA 會自動同步雲端最新版本，重新開啟或重新整理頁面即可套用。
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs font-semibold text-stone-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
                >
                  <RefreshIcon className="h-3.5 w-3.5" />
                  <span>重新載入最新版</span>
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
            </>
          )}
        </section>

        {/* Reserved Future Extensions */}
        <section className="space-y-2.5 rounded-3xl border border-stone-200/80 bg-stone-100/70 p-4 grayscale opacity-75">
          <h3 className="text-xs font-bold tracking-wide text-stone-500 uppercase">未來擴充預留</h3>
          <div className="flex items-center justify-between rounded-2xl bg-white/80 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-stone-700">個人預設空檔</p>
              <p className="text-[11px] text-stone-400">設定每週固定空閒時段，一鍵帶入投票揪團</p>
            </div>
            <span className="shrink-0 rounded-full bg-stone-200 px-2.5 py-0.5 text-[10px] font-semibold text-stone-600">
              即將推出
            </span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-white/80 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-stone-700">綁定 Discord</p>
              <p className="text-[11px] text-stone-400">同步活動討論串與機器人快速開團</p>
            </div>
            <span className="shrink-0 rounded-full bg-stone-200 px-2.5 py-0.5 text-[10px] font-semibold text-stone-600">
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
