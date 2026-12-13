import { useState, type FormEvent } from 'react';
import { localDateTimeInputToIsoUtc, toLocalDateTimeInputValue } from '../../lib/datetime';
import { supabase } from '../../lib/supabase';
import type { Tables, TablesUpdate } from '../../types/database.types';
import { EditIcon, MapPinIcon, XIcon } from '../Icons';

type EventRow = Tables<'events'>;

const PRESET_TAGS = ['吃飯', '桌遊', '運動', '讀書', '出遊', '唱歌', '宵夜', '電影'] as const;

interface EditEventModalProps {
  event: EventRow;
  joinedCount: number;
  onClose: () => void;
  onUpdated: (updated: EventRow) => void;
}

function parseOptionalPositiveInt(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0) return 'invalid';
  return num;
}

export function EditEventModal({
  event,
  joinedCount,
  onClose,
  onUpdated,
}: EditEventModalProps) {
  const isVotingPoll = event.mode === 'poll' && event.status === 'voting';

  const [title, setTitle] = useState(event.title);
  const [location, setLocation] = useState(event.location);
  const [notes, setNotes] = useState(event.notes);
  const [tags, setTags] = useState<string[]>(event.tags ?? []);
  const [customTagInput, setCustomTagInput] = useState('');
  const [maxParticipants, setMaxParticipants] = useState(
    event.max_participants !== null ? String(event.max_participants) : '',
  );
  const [minParticipants, setMinParticipants] = useState(
    event.min_participants !== null ? String(event.min_participants) : '',
  );
  const [targetParticipants, setTargetParticipants] = useState(
    event.target_participants !== null ? String(event.target_participants) : '',
  );
  const [votingDeadline, setVotingDeadline] = useState(
    event.voting_deadline ? toLocalDateTimeInputValue(new Date(event.voting_deadline)) : '',
  );

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function toggleTag(tag: string) {
    setTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  }

  function handleAddCustomTag() {
    const cleaned = customTagInput.trim().replace(/^#+/, '');
    if (!cleaned) return;
    if (cleaned.length > 16) {
      setErrorMessage('單一標籤請控制在 16 字以內。');
      return;
    }
    if (!tags.includes(cleaned)) {
      setTags((prev) => [...prev, cleaned]);
    }
    setCustomTagInput('');
    setErrorMessage(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setErrorMessage(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMessage('請輸入活動名稱。');
      return;
    }

    const parsedMax = parseOptionalPositiveInt(maxParticipants);
    if (parsedMax === 'invalid') {
      setErrorMessage('人數上限請輸入大於 0 的整數，或留空。');
      return;
    }
    if (parsedMax !== null && event.mode === 'instant' && parsedMax < joinedCount) {
      setErrorMessage(`人數上限不可小於目前已報名人數（${joinedCount} 人）。`);
      return;
    }

    const patch: TablesUpdate<'events'> = {
      title: trimmedTitle,
      location: location.trim(),
      notes: notes.trim(),
      tags,
      max_participants: parsedMax,
    };

    if (isVotingPoll) {
      const parsedMin = parseOptionalPositiveInt(minParticipants);
      const parsedTarget = parseOptionalPositiveInt(targetParticipants);
      if (parsedMin === 'invalid' || parsedTarget === 'invalid') {
        setErrorMessage('必須人數與期望人數請輸入大於 0 的整數，或留空。');
        return;
      }
      if (parsedMin !== null && parsedTarget !== null && parsedTarget < parsedMin) {
        setErrorMessage('期望人數不可小於必須人數。');
        return;
      }
      if (parsedMin !== null && parsedMax !== null && parsedMax < parsedMin) {
        setErrorMessage('人數上限不可小於必須人數。');
        return;
      }

      const deadlineIso = localDateTimeInputToIsoUtc(votingDeadline);
      if (votingDeadline.trim() && !deadlineIso) {
        setErrorMessage('截止時間格式不正確。');
        return;
      }

      patch.min_participants = parsedMin;
      patch.target_participants = parsedTarget;
      patch.voting_deadline = deadlineIso;
      if (deadlineIso !== event.voting_deadline) {
        patch.deadline_notified_at = null;
      }
    }

    setSaving(true);
    try {
      const { data, error } = await supabase
        .from('events')
        .update(patch)
        .eq('id', event.id)
        .select('*')
        .single();

      if (error || !data) {
        setErrorMessage(`更新活動失敗：${error?.message ?? '請稍後再試'}`);
        return;
      }

      onUpdated(data);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-event-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/45 p-0 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl sm:rounded-3xl sm:pb-5">
        <div className="flex items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div className="flex items-center gap-1.5">
            <EditIcon className="h-4 w-4 text-orange-500" />
            <h2
              id="edit-event-modal-title"
              className="text-base font-extrabold tracking-tight text-stone-900"
            >
              編輯活動
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="關閉視窗"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          <div>
            <label htmlFor="edit-event-title" className="block text-xs font-semibold text-stone-700">
              活動名稱 <span className="text-rose-500">*</span>
            </label>
            <input
              id="edit-event-title"
              type="text"
              required
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="輸入活動名稱"
              className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
            />
          </div>

          <div>
            <label
              htmlFor="edit-event-location"
              className="flex items-center gap-1 text-xs font-semibold text-stone-700"
            >
              <MapPinIcon className="h-3.5 w-3.5 text-stone-400" />
              地點
            </label>
            <input
              id="edit-event-location"
              type="text"
              maxLength={120}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="輸入地點"
              className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
            />
          </div>

          <div>
            <label htmlFor="edit-event-notes" className="block text-xs font-semibold text-stone-700">
              備註與說明
            </label>
            <textarea
              id="edit-event-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="備註或相關連結"
              className="mt-1.5 w-full resize-y rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm leading-relaxed text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
            />
          </div>

          {/* Tags */}
          <div>
            <span className="block text-xs font-semibold text-stone-700">標籤</span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESET_TAGS.map((preset) => {
                const selected = tags.includes(preset);
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => toggleTag(preset)}
                    className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition ${
                      selected
                        ? 'bg-orange-500 text-white shadow-2xs'
                        : 'border border-stone-200 bg-stone-50 text-stone-600 hover:border-stone-300'
                    }`}
                  >
                    #{preset}
                  </button>
                );
              })}
              {tags
                .filter((tag) => !(PRESET_TAGS as readonly string[]).includes(tag))
                .map((customTag) => (
                  <button
                    key={customTag}
                    type="button"
                    onClick={() => toggleTag(customTag)}
                    className="cursor-pointer rounded-full bg-orange-500 px-3 py-1 text-xs font-medium text-white shadow-2xs"
                  >
                    #{customTag} ×
                  </button>
                ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomTag();
                  }
                }}
                placeholder="自訂標籤"
                className="flex-1 rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-1.5 text-xs text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white"
              />
              <button
                type="button"
                onClick={handleAddCustomTag}
                className="cursor-pointer rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
              >
                新增
              </button>
            </div>
          </div>

          {/* Capacity & Poll Settings */}
          <div className={isVotingPoll ? 'grid grid-cols-3 gap-2.5' : ''}>
            {isVotingPoll && (
              <>
                <div>
                  <label
                    htmlFor="edit-min-participants"
                    className="block text-xs font-semibold text-stone-700"
                  >
                    必須人數
                  </label>
                  <input
                    id="edit-min-participants"
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={minParticipants}
                    onChange={(e) => setMinParticipants(e.target.value)}
                    placeholder="不限"
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-target-participants"
                    className="block text-xs font-semibold text-stone-700"
                  >
                    期望人數
                  </label>
                  <input
                    id="edit-target-participants"
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={targetParticipants}
                    onChange={(e) => setTargetParticipants(e.target.value)}
                    placeholder="不限"
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                  />
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="edit-max-participants"
                className="block text-xs font-semibold text-stone-700"
              >
                人數上限
              </label>
              <input
                id="edit-max-participants"
                type="number"
                min={1}
                inputMode="numeric"
                value={maxParticipants}
                onChange={(e) => setMaxParticipants(e.target.value)}
                placeholder="不限"
                className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
              />
            </div>
          </div>

          {isVotingPoll && (
            <div>
              <label
                htmlFor="edit-voting-deadline"
                className="block text-xs font-semibold text-stone-700"
              >
                投票截止時間
              </label>
              <input
                id="edit-voting-deadline"
                type="datetime-local"
                value={votingDeadline}
                onChange={(e) => setVotingDeadline(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs font-medium text-stone-900 outline-none focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
              />
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              {errorMessage}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="cursor-pointer rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50 disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="cursor-pointer rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? '儲存中…' : '儲存變更'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
