import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Avatar } from '../components/Avatar';
import {
  CheckIcon,
  CopyIcon,
  FriendsIcon,
  RefreshIcon,
  TrashIcon,
  UserPlusIcon,
  XIcon,
} from '../components/Icons';
import { useAuth } from '../contexts/AuthContext';
import { sendFriendRequestByCode } from '../lib/friendsRpc';
import { fetchCircleProfilesByIds } from '../lib/profile';
import { supabase } from '../lib/supabase';

interface FriendshipWithProfile {
  user_a_id: string;
  user_b_id: string;
  requester_id: string;
  status: string;
  created_at: string;
  otherId: string;
  otherName: string;
  otherAvatar: string | null;
  otherCode: string;
  otherBio: string;
}

export function FriendsPage() {
  const { user, profile } = useAuth();

  const [friendships, setFriendships] = useState<FriendshipWithProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [copiedCode, setCopiedCode] = useState(false);
  const [friendCodeInput, setFriendCodeInput] = useState('');
  const [sendingRequest, setSendingRequest] = useState(false);
  const [requestFeedback, setRequestFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [busyPairKey, setBusyPairKey] = useState<string | null>(null);

  const fetchFriendships = useCallback(
    async (isManual = false) => {
      if (!user) return;
      if (isManual) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const { data: rows, error } = await supabase
          .from('friendships')
          .select('user_a_id, user_b_id, requester_id, status, created_at')
          .order('created_at', { ascending: false });

        if (error) {
          setLoadError(`無法載入好友資料：${error.message}`);
          return;
        }

        const list = rows ?? [];
        if (list.length === 0) {
          setFriendships([]);
          return;
        }

        const otherIds = Array.from(
          new Set(
            list.map((row) => (row.user_a_id === user.id ? row.user_b_id : row.user_a_id)),
          ),
        );

        const { data: profilesData, errorMessage: profileError } =
          await fetchCircleProfilesByIds(otherIds);

        if (profileError) {
          setLoadError(`無法讀取好友資訊：${profileError}`);
          return;
        }

        const profileMap = new Map(profilesData.map((p) => [p.id, p]));

        const merged: FriendshipWithProfile[] = list.map((row) => {
          const otherId = row.user_a_id === user.id ? row.user_b_id : row.user_a_id;
          const p = profileMap.get(otherId);
          return {
            ...row,
            otherId,
            otherName: p?.display_name?.trim() || '好友',
            otherAvatar: p?.avatar_url ?? null,
            otherCode: p?.friend_code ?? '',
            otherBio: p?.bio ?? '',
          };
        });

        setFriendships(merged);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user],
  );

  useEffect(() => {
    void fetchFriendships(false);
  }, [fetchFriendships]);

  const incomingRequests = useMemo(
    () =>
      friendships.filter(
        (item) => item.status === 'pending' && item.requester_id !== user?.id,
      ),
    [friendships, user?.id],
  );

  const outgoingRequests = useMemo(
    () =>
      friendships.filter(
        (item) => item.status === 'pending' && item.requester_id === user?.id,
      ),
    [friendships, user?.id],
  );

  const acceptedFriends = useMemo(
    () =>
      friendships
        .filter((item) => item.status === 'accepted')
        .sort((a, b) => a.otherName.localeCompare(b.otherName, 'zh-Hant')),
    [friendships],
  );

  async function handleCopyMyCode() {
    if (!profile?.friend_code) return;
    try {
      await navigator.clipboard.writeText(profile.friend_code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      window.prompt('你的好友代碼：', profile.friend_code);
    }
  }

  async function handleSendRequest(e: FormEvent) {
    e.preventDefault();
    if (!user || sendingRequest) return;

    const normalized = friendCodeInput.trim().toUpperCase();
    if (!normalized) {
      setRequestFeedback({ type: 'error', text: '請先輸入對方的好友代碼。' });
      return;
    }

    if (profile?.friend_code && normalized === profile.friend_code.toUpperCase()) {
      setRequestFeedback({ type: 'error', text: '無法加自己為好友喔！' });
      return;
    }

    setSendingRequest(true);
    setRequestFeedback(null);
    try {
      const { data, errorMessage } = await sendFriendRequestByCode(normalized);
      if (errorMessage || !data) {
        setRequestFeedback({
          type: 'error',
          text: errorMessage ?? '送出好友申請失敗，請稍後再試。',
        });
        return;
      }

      setFriendCodeInput('');
      setRequestFeedback({
        type: 'success',
        text:
          data.status === 'accepted'
            ? `對方也剛加了你，已與「${data.display_name}」成為好友！`
            : `已向「${data.display_name}」送出好友申請！`,
      });
      await fetchFriendships(true);
    } finally {
      setSendingRequest(false);
    }
  }

  async function handleAcceptRequest(item: FriendshipWithProfile) {
    const pairKey = `${item.user_a_id}:${item.user_b_id}`;
    setBusyPairKey(pairKey);
    setLoadError(null);
    try {
      const { error } = await supabase
        .from('friendships')
        .update({ status: 'accepted' })
        .eq('user_a_id', item.user_a_id)
        .eq('user_b_id', item.user_b_id);

      if (error) {
        setLoadError(`接受好友申請失敗：${error.message}`);
        return;
      }

      setFriendships((prev) =>
        prev.map((row) =>
          row.user_a_id === item.user_a_id && row.user_b_id === item.user_b_id
            ? { ...row, status: 'accepted' }
            : row,
        ),
      );
    } finally {
      setBusyPairKey(null);
    }
  }

  async function handleDeleteFriendship(
    item: FriendshipWithProfile,
    confirmText?: string,
  ) {
    if (confirmText && !window.confirm(confirmText)) return;

    const pairKey = `${item.user_a_id}:${item.user_b_id}`;
    setBusyPairKey(pairKey);
    setLoadError(null);
    try {
      const { error } = await supabase
        .from('friendships')
        .delete()
        .eq('user_a_id', item.user_a_id)
        .eq('user_b_id', item.user_b_id);

      if (error) {
        setLoadError(`操作失敗：${error.message}`);
        return;
      }

      setFriendships((prev) =>
        prev.filter(
          (row) => !(row.user_a_id === item.user_a_id && row.user_b_id === item.user_b_id),
        ),
      );
    } finally {
      setBusyPairKey(null);
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-stone-200 bg-[#faf8f5] px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-3.5">
        <h1 className="text-lg font-extrabold tracking-tight text-stone-900">好友圈</h1>
        <button
          type="button"
          onClick={() => void fetchFriendships(true)}
          disabled={refreshing}
          aria-label="重新整理好友名單"
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-stone-200/90 bg-white text-stone-600 transition hover:bg-stone-100 active:scale-95 disabled:opacity-50"
        >
          <RefreshIcon className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <main className="flex-1 space-y-4 px-4 py-5">
        {/* My Friend Code (compact style aligned with SettingsPage) */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between rounded-2xl bg-stone-50 px-3.5 py-2.5">
            <div>
              <p className="text-[11px] font-medium text-stone-400">我的好友代碼</p>
              <p className="font-mono text-sm font-bold tracking-widest text-stone-800">
                {profile?.friend_code ?? '載入中…'}
              </p>
            </div>
            <button
              type="button"
              disabled={!profile?.friend_code}
              onClick={() => void handleCopyMyCode()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-100 disabled:opacity-50"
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

        {/* Add Friend by Code */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-1.5">
            <UserPlusIcon className="h-4 w-4 text-orange-500" />
            <h2 className="text-sm font-bold text-stone-900">加好友</h2>
          </div>

          <form onSubmit={(e) => void handleSendRequest(e)} className="mt-3 flex gap-2">
            <input
              type="text"
              value={friendCodeInput}
              onChange={(e) => setFriendCodeInput(e.target.value.toUpperCase())}
              maxLength={12}
              placeholder="輸入好友代碼"
              aria-label="輸入對方的好友代碼"
              className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-stone-50/70 px-3.5 py-2.5 font-mono text-sm font-semibold tracking-widest text-stone-900 uppercase outline-none placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
            />
            <button
              type="submit"
              disabled={sendingRequest || !friendCodeInput.trim()}
              className="shrink-0 cursor-pointer rounded-xl bg-orange-500 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sendingRequest ? '送出中…' : '送出申請'}
            </button>
          </form>

          {requestFeedback && (
            <div
              role={requestFeedback.type === 'error' ? 'alert' : 'status'}
              className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium ${
                requestFeedback.type === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
            >
              {requestFeedback.text}
            </div>
          )}
        </section>

        {loadError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
          >
            {loadError}
          </div>
        )}

        {/* Incoming Pending Requests */}
        {incomingRequests.length > 0 && (
          <section className="rounded-3xl border border-orange-200/90 bg-white p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">收到的好友申請</h2>
              <span className="rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white">
                {incomingRequests.length}
              </span>
            </div>

            <ul className="mt-3 space-y-2.5">
              {incomingRequests.map((item) => {
                const pairKey = `${item.user_a_id}:${item.user_b_id}`;
                const isBusy = busyPairKey === pairKey;
                return (
                  <li
                    key={pairKey}
                    className="flex items-center justify-between gap-2.5 rounded-2xl bg-orange-50/60 px-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar name={item.otherName} url={item.otherAvatar} size="md" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-stone-900">{item.otherName}</p>
                        {item.otherBio && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-stone-600">
                            {item.otherBio}
                          </p>
                        )}
                        {item.otherCode && (
                          <p className="font-mono text-[11px] text-stone-500">{item.otherCode}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAcceptRequest(item)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckIcon className="h-3.5 w-3.5" />
                        接受
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteFriendship(item)}
                        aria-label={`拒絕 ${item.otherName} 的好友申請`}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-600 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                        拒絕
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Accepted Friends List */}
        <section className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <FriendsIcon className="h-4 w-4 text-orange-500" />
              <h2 className="text-sm font-bold text-stone-900">好友名單</h2>
            </div>
            <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-semibold text-stone-600">
              {acceptedFriends.length} 位好友
            </span>
          </div>

          {loading ? (
            <div className="mt-3 space-y-2.5">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="flex items-center gap-3 rounded-2xl bg-stone-50 p-3">
                  <div className="h-9 w-9 animate-pulse rounded-full bg-stone-200" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 w-24 animate-pulse rounded bg-stone-200" />
                    <div className="h-3 w-16 animate-pulse rounded bg-stone-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : acceptedFriends.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-stone-200 bg-stone-50/70 px-4 py-6 text-center">
              <p className="text-xs font-medium text-stone-500">尚無好友</p>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-stone-100">
              {acceptedFriends.map((item) => {
                const pairKey = `${item.user_a_id}:${item.user_b_id}`;
                const isBusy = busyPairKey === pairKey;
                return (
                  <li
                    key={pairKey}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar name={item.otherName} url={item.otherAvatar} size="md" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-stone-900">
                          {item.otherName}
                        </p>
                        {item.otherBio && (
                          <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-stone-500">
                            {item.otherBio}
                          </p>
                        )}
                        {item.otherCode && (
                          <p className="font-mono text-[11px] text-stone-400">{item.otherCode}</p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleDeleteFriendship(
                          item,
                          `確定要將「${item.otherName}」從好友名單移除嗎？`,
                        )
                      }
                      aria-label={`移除好友 ${item.otherName}`}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-stone-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                      移除
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Outgoing Pending Requests */}
        {outgoingRequests.length > 0 && (
          <section className="rounded-3xl border border-stone-200/80 bg-white/90 p-4 shadow-2xs">
            <h2 className="text-xs font-bold tracking-wide text-stone-500 uppercase">
              等待對方確認（{outgoingRequests.length}）
            </h2>
            <ul className="mt-2.5 space-y-2">
              {outgoingRequests.map((item) => {
                const pairKey = `${item.user_a_id}:${item.user_b_id}`;
                const isBusy = busyPairKey === pairKey;
                return (
                  <li
                    key={pairKey}
                    className="flex items-center justify-between gap-2.5 rounded-2xl bg-stone-50 px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar name={item.otherName} url={item.otherAvatar} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-stone-800">
                          {item.otherName}
                        </p>
                        <p className="text-[10.5px] text-stone-400">等待確認</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteFriendship(item)}
                      className="shrink-0 cursor-pointer rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      收回
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
