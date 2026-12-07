import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { formatChatTimestamp } from '../../lib/datetime';
import { triggerPushNotification } from '../../lib/push';
import { supabase } from '../../lib/supabase';
import type { Tables } from '../../types/database.types';
import { Avatar } from '../Avatar';
import { ChatIcon, SendIcon } from '../Icons';
import { LinkifiedText } from '../LinkifiedText';
import type { EventMemberProfile } from './PollHeatmapSection';

export type EventMessageRow = Tables<'event_messages'>;

interface EventChatSectionProps {
  eventId: string;
  eventTitle: string;
  messages: EventMessageRow[];
  participantsById: Map<string, EventMemberProfile>;
  onMessageInserted: (msg: EventMessageRow) => void;
}

export function EventChatSection({
  eventId,
  eventTitle,
  messages,
  participantsById,
  onMessageInserted,
}: EventChatSectionProps) {
  const { user, profile } = useAuth();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef(0);

  useEffect(() => {
    if (messages.length > prevCountRef.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
    prevCountRef.current = messages.length;
  }, [messages.length]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!user || sending) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    setSending(true);
    setSendError(null);
    try {
      const { data, error } = await supabase
        .from('event_messages')
        .insert({
          event_id: eventId,
          sender_id: user.id,
          msg_type: 'text',
          content: trimmed,
        })
        .select('*')
        .single();

      if (error || !data) {
        setSendError(`傳送失敗：${error?.message ?? '請稍後再試'}`);
        return;
      }

      setDraft('');
      onMessageInserted(data);

      const senderName =
        profile?.display_name?.trim() ||
        participantsById.get(user.id)?.display_name?.trim() ||
        '團員';
      const preview = trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed;

      triggerPushNotification({
        event_type: 'chat_message',
        event_id: eventId,
        title: eventTitle,
        body: `${senderName}：${preview}`,
        url: `/events/${eventId}`,
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="flex flex-col rounded-3xl border border-stone-200/90 bg-white shadow-2xs">
      <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
        <div className="flex items-center gap-1.5">
          <ChatIcon className="h-4 w-4 text-orange-500" />
          <h2 className="text-sm font-bold text-stone-900">活動聊天室</h2>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          即時同步
        </span>
      </div>

      {/* Messages Feed */}
      <div
        ref={listRef}
        className="max-h-96 min-h-48 space-y-3 overflow-y-auto px-4 py-3.5"
      >
        {messages.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center text-center">
            <p className="text-xs font-semibold text-stone-500">聊天室還很安靜</p>
            <p className="mt-1 text-[11px] text-stone-400">發一則訊息跟大家打聲招呼或討論細節吧！</p>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.msg_type === 'system') {
              return (
                <div key={msg.id} className="flex justify-center py-0.5">
                  <div className="max-w-[90%] rounded-full bg-stone-100 px-3 py-1 text-center text-[11px] font-medium text-stone-500">
                    <span>{msg.content}</span>
                    <span className="ml-1.5 text-[10px] text-stone-400">
                      {formatChatTimestamp(msg.created_at)}
                    </span>
                  </div>
                </div>
              );
            }

            const isMine = msg.sender_id === user?.id;
            const senderMember = msg.sender_id ? participantsById.get(msg.sender_id) : undefined;
            const senderName = isMine
              ? profile?.display_name?.trim() || senderMember?.display_name?.trim() || '我'
              : senderMember?.display_name?.trim() || '團員';
            const senderAvatar = isMine
              ? profile?.avatar_url ?? senderMember?.avatar_url ?? null
              : senderMember?.avatar_url ?? null;

            return (
              <div
                key={msg.id}
                className={`flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'}`}
              >
                {!isMine && <Avatar name={senderName} url={senderAvatar} size="sm" />}

                <div className={`max-w-[78%] space-y-1 ${isMine ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`flex items-center gap-1.5 px-1 text-[10.5px] text-stone-400 ${
                      isMine ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    <span className="font-semibold text-stone-500">{senderName}</span>
                    <span>{formatChatTimestamp(msg.created_at)}</span>
                  </div>

                  <div
                    className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                      isMine
                        ? 'rounded-br-sm bg-stone-900 text-white'
                        : 'rounded-bl-sm bg-stone-100 text-stone-800'
                    }`}
                  >
                    <LinkifiedText
                      text={msg.content}
                      linkClassName={
                        isMine
                          ? 'font-medium text-amber-300 underline decoration-amber-300/70 underline-offset-2 break-all hover:text-amber-200'
                          : 'font-medium text-orange-600 underline decoration-orange-300 underline-offset-2 break-all hover:text-orange-700'
                      }
                    />
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Input Composer */}
      <div className="border-t border-stone-100 p-3">
        {sendError && (
          <p role="alert" className="mb-2 text-[11px] font-medium text-rose-600">
            {sendError}
          </p>
        )}
        <form onSubmit={(e) => void handleSend(e)} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={1000}
            placeholder="輸入訊息…"
            aria-label="輸入聊天室訊息"
            className="min-w-0 flex-1 rounded-2xl border border-stone-200 bg-stone-50/80 px-3.5 py-2.5 text-xs text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="傳送訊息"
            className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-2xl bg-orange-500 text-white shadow-xs transition hover:bg-orange-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <SendIcon className="h-4 w-4" />
          </button>
        </form>
      </div>
    </section>
  );
}
