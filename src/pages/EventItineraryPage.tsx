import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ClockIcon,
  EditIcon,
  ItineraryIcon,
  MapPinIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
  WalletIcon,
  XIcon,
} from '../components/Icons';
import { LinkifiedText } from '../components/LinkifiedText';
import { useAuth } from '../contexts/AuthContext';
import {
  createEventItineraryItem,
  deleteEventItineraryItem,
  fetchEventItineraryItems,
  formatCurrency,
  parseEstimatedCostInput,
  persistItineraryOrder,
  sortItineraryItems,
  sumItineraryCost,
  updateEventItineraryItem,
  type EventItineraryItem,
} from '../lib/itinerary';
import { supabase } from '../lib/supabase';

interface EventBasicInfo {
  id: string;
  title: string;
  location: string;
  status: string;
}

interface EditorModalState {
  mode: 'create' | 'edit';
  editingId: string | null;
  timeLabel: string;
  title: string;
  details: string;
  estimatedCost: string;
}

const EMPTY_MODAL_STATE: EditorModalState = {
  mode: 'create',
  editingId: null,
  timeLabel: '',
  title: '',
  details: '',
  estimatedCost: '',
};

export function EventItineraryPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const [eventInfo, setEventInfo] = useState<EventBasicInfo | null>(null);
  const [items, setItems] = useState<EventItineraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Modal state for adding / editing an itinerary item
  const [modalOpen, setModalOpen] = useState(false);
  const [formState, setFormState] = useState<EditorModalState>(EMPTY_MODAL_STATE);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Busy indicators for reorder / delete
  const [reordering, setReordering] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadItinerary = useCallback(
    async (isManualRefresh = false) => {
      if (!id) return;
      if (isManualRefresh) {
        setRefreshing(true);
      }
      setActionError(null);

      const { data, errorMessage } = await fetchEventItineraryItems(id);
      if (errorMessage) {
        setActionError(errorMessage);
      } else {
        setItems(data);
      }

      if (isManualRefresh) {
        setRefreshing(false);
      }
    },
    [id],
  );

  // Initial load of event metadata & itinerary list
  useEffect(() => {
    let active = true;

    async function loadAll() {
      if (!id || !user) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setLoadError(null);
      setActionError(null);
      try {
        const { data: eventRow, error } = await supabase
          .from('events')
          .select('id, title, location, status')
          .eq('id', id)
          .maybeSingle();

        if (!active) return;

        if (error) {
          setLoadError(`無法載入活動行程：${error.message}`);
          setEventInfo(null);
          return;
        }
        if (!eventRow) {
          setEventInfo(null);
          return;
        }

        setEventInfo(eventRow);

        const { data: itineraryData, errorMessage } = await fetchEventItineraryItems(id);
        if (!active) return;
        if (errorMessage) {
          setActionError(errorMessage);
        } else {
          setItems(itineraryData);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAll();
    return () => {
      active = false;
    };
  }, [id, user]);

  // Supabase Realtime subscription for collaborative live sync
  useEffect(() => {
    if (!id || !user) return;

    const channel = supabase
      .channel(`event-itinerary:${id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'event_itinerary_items',
          filter: `event_id=eq.${id}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const nextRow = payload.new as EventItineraryItem;
            setItems((prev) => {
              if (prev.some((item) => item.id === nextRow.id)) return prev;
              return sortItineraryItems([...prev, nextRow]);
            });
            return;
          }

          if (payload.eventType === 'UPDATE') {
            const updatedRow = payload.new as EventItineraryItem;
            setItems((prev) => {
              const exists = prev.some((item) => item.id === updatedRow.id);
              const next = exists
                ? prev.map((item) => (item.id === updatedRow.id ? updatedRow : item))
                : [...prev, updatedRow];
              return sortItineraryItems(next);
            });
            return;
          }

          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as Partial<EventItineraryItem> | null;
            if (oldRow?.id) {
              setItems((prev) => prev.filter((item) => item.id !== oldRow.id));
            } else {
              void loadItinerary(false);
            }
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [id, user, loadItinerary]);

  const totalEstimatedCost = useMemo(() => sumItineraryCost(items), [items]);

  function handleBack() {
    const state = location.state as { fromEventDetail?: boolean } | null;
    if (state?.fromEventDetail) {
      navigate(-1);
    } else if (id) {
      navigate(`/events/${id}`, { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  }

  function openCreateModal() {
    setFormState(EMPTY_MODAL_STATE);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(item: EventItineraryItem) {
    setFormState({
      mode: 'edit',
      editingId: item.id,
      timeLabel: item.time_label,
      title: item.title,
      details: item.details,
      estimatedCost: item.estimated_cost > 0 ? String(item.estimated_cost) : '',
    });
    setFormError(null);
    setModalOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setModalOpen(false);
    setFormError(null);
  }

  async function handleSubmitForm(e: FormEvent) {
    e.preventDefault();
    if (!id || !user || saving) return;

    const trimmedTitle = formState.title.trim();
    if (!trimmedTitle) {
      setFormError('請輸入活動名稱。');
      return;
    }

    const parsedCost = parseEstimatedCostInput(formState.estimatedCost);
    if (parsedCost === 'invalid') {
      setFormError('預估金額請輸入大於或等於 0 的整數。');
      return;
    }

    setFormError(null);
    setActionError(null);
    setSaving(true);

    try {
      if (formState.mode === 'create') {
        const nextSortOrder =
          items.length > 0 ? Math.max(...items.map((it) => it.sort_order)) + 1 : 0;

        const { data: created, errorMessage } = await createEventItineraryItem({
          event_id: id,
          time_label: formState.timeLabel.trim(),
          title: trimmedTitle,
          details: formState.details.trim(),
          estimated_cost: parsedCost,
          sort_order: nextSortOrder,
          created_by: user.id,
        });

        if (errorMessage || !created) {
          setFormError(`新增行程失敗：${errorMessage ?? '請稍後再試'}`);
          return;
        }

        setItems((prev) => {
          if (prev.some((item) => item.id === created.id)) return prev;
          return sortItineraryItems([...prev, created]);
        });
        setModalOpen(false);
      } else if (formState.editingId) {
        const { data: updated, errorMessage } = await updateEventItineraryItem(
          formState.editingId,
          {
            time_label: formState.timeLabel.trim(),
            title: trimmedTitle,
            details: formState.details.trim(),
            estimated_cost: parsedCost,
          },
        );

        if (errorMessage || !updated) {
          setFormError(`更新行程失敗：${errorMessage ?? '請稍後再試'}`);
          return;
        }

        setItems((prev) =>
          sortItineraryItems(prev.map((item) => (item.id === updated.id ? updated : item))),
        );
        setModalOpen(false);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleMoveItem(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= items.length || reordering) return;

    const previous = items;
    const reordered = [...items];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    const normalized = reordered.map((item, idx) => ({
      ...item,
      sort_order: idx,
    }));

    setActionError(null);
    setReordering(true);
    setItems(normalized);

    try {
      const { errorMessage } = await persistItineraryOrder(normalized.map((item) => item.id));
      if (errorMessage) {
        setItems(previous);
        setActionError(`調整行程順序失敗：${errorMessage}`);
        await loadItinerary(false);
      }
    } finally {
      setReordering(false);
    }
  }

  async function handleDeleteItem(item: EventItineraryItem) {
    if (deletingId) return;
    const confirmed = window.confirm(`確定要刪除行程「${item.title}」嗎？`);
    if (!confirmed) return;

    const previous = items;
    setActionError(null);
    setDeletingId(item.id);
    setItems((prev) => prev.filter((row) => row.id !== item.id));

    try {
      const { errorMessage } = await deleteEventItineraryItem(item.id);
      if (errorMessage) {
        setItems(previous);
        setActionError(`刪除行程失敗：${errorMessage}`);
      }
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="min-h-dvh bg-[#faf8f5] text-stone-900">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-stone-200 bg-[#faf8f5] px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-xl px-1.5 py-1.5 text-sm font-medium text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900"
          >
            <ChevronLeftIcon className="h-4 w-4" />
            返回
          </button>

          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
            <ItineraryIcon className="h-4 w-4 shrink-0 text-orange-500" />
            <h1 className="truncate text-sm font-extrabold tracking-tight text-stone-900">
              活動行程
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadItinerary(true)}
              disabled={refreshing || loading}
              aria-label="重新整理行程"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-stone-200/90 bg-white text-stone-600 transition hover:bg-stone-100 active:scale-95 disabled:opacity-50"
            >
              <RefreshIcon className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              共編
            </span>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 space-y-4 px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))]">
          {loading ? (
            <div aria-busy="true" className="space-y-4">
              <div className="space-y-3 rounded-3xl border border-stone-200/80 bg-white p-5">
                <div className="h-6 w-2/3 animate-pulse rounded bg-stone-200" />
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="h-16 animate-pulse rounded-2xl bg-stone-100" />
                  <div className="h-16 animate-pulse rounded-2xl bg-stone-100" />
                </div>
              </div>
              <div className="h-28 animate-pulse rounded-3xl border border-stone-200/80 bg-white" />
              <div className="h-28 animate-pulse rounded-3xl border border-stone-200/80 bg-white" />
            </div>
          ) : !eventInfo || !id ? (
            <section className="rounded-3xl border border-stone-200/90 bg-white p-6 text-center">
              <p className="text-sm font-bold text-stone-800">
                {loadError ?? '找不到此活動行程，或你尚未受邀進入'}
              </p>
              <Link
                to={id ? `/events/${id}` : '/'}
                className="mt-4 inline-flex rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-orange-600"
              >
                返回活動
              </Link>
            </section>
          ) : (
            <>
              {/* Summary Header Card */}
              <section className="space-y-3.5 rounded-3xl border border-stone-200/90 bg-white p-5 shadow-2xs">
                <div>
                  <h2 className="text-lg leading-snug font-extrabold tracking-tight text-stone-900">
                    {eventInfo.title}
                  </h2>
                  {eventInfo.location.trim() && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-stone-500">
                      <MapPinIcon className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      <span className="truncate">{eventInfo.location}</span>
                    </p>
                  )}
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-2xl bg-stone-50 px-3.5 py-3">
                    <p className="text-[11px] font-semibold text-stone-500">行程項目</p>
                    <p className="mt-1 text-lg font-extrabold tracking-tight text-stone-900">
                      {items.length}
                      <span className="ml-1 text-xs font-semibold text-stone-500">項</span>
                    </p>
                  </div>

                  <div className="rounded-2xl bg-amber-50/80 px-3.5 py-3 ring-1 ring-amber-200/60">
                    <p className="flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                      <WalletIcon className="h-3.5 w-3.5 text-amber-600" />
                      預估總金額
                    </p>
                    <p className="mt-1 text-lg font-extrabold tracking-tight text-amber-950">
                      {formatCurrency(totalEstimatedCost)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <p className="text-[11px] text-stone-500">團內所有成員皆可即時新增與共編</p>
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:brightness-105 active:scale-[0.98]"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    新增行程
                  </button>
                </div>
              </section>

              {/* Action Error Banner */}
              {actionError && (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
                >
                  {actionError}
                </div>
              )}

              {/* Itinerary Items List */}
              {items.length === 0 ? (
                <section className="rounded-3xl border border-dashed border-stone-300 bg-white px-6 py-10 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-orange-500">
                    <ItineraryIcon className="h-6 w-6" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-stone-800">尚未安排任何行程</h3>
                  <p className="mt-1 text-xs text-stone-500">
                    新增集合時間、景點與預估花費，系統會自動計算總預算
                  </p>
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-orange-600"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    新增第一筆行程
                  </button>
                </section>
              ) : (
                <section aria-label="行程列表" className="space-y-3">
                  {items.map((item, idx) => {
                    const isDeleting = deletingId === item.id;
                    return (
                      <article
                        key={item.id}
                        className="rounded-3xl border border-stone-200/90 bg-white p-4 shadow-2xs transition hover:border-orange-200"
                      >
                        {/* Top Meta Row: Index + Time Label + Cost */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-orange-500 px-1.5 text-[10.5px] font-extrabold text-white">
                              {idx + 1}
                            </span>

                            {item.time_label.trim() ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-semibold text-stone-700">
                                <ClockIcon className="h-3 w-3 shrink-0 text-stone-500" />
                                {item.time_label}
                              </span>
                            ) : (
                              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10.5px] font-medium text-stone-400">
                                未填時間
                              </span>
                            )}
                          </div>

                          {item.estimated_cost > 0 && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 ring-1 ring-amber-200/70">
                              <WalletIcon className="h-3 w-3 text-amber-600" />
                              {formatCurrency(item.estimated_cost)}
                            </span>
                          )}
                        </div>

                        {/* Title */}
                        <h3 className="mt-2.5 text-[15px] leading-snug font-bold text-stone-900">
                          {item.title}
                        </h3>

                        {/* Optional Details */}
                        {item.details.trim() && (
                          <p className="mt-1.5 whitespace-pre-wrap rounded-2xl bg-stone-50/90 px-3 py-2 text-xs leading-relaxed text-stone-600">
                            <LinkifiedText text={item.details} />
                          </p>
                        )}

                        {/* Actions Footer: Reorder + Edit + Delete */}
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-stone-100 pt-2.5">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0 || reordering}
                              onClick={() => void handleMoveItem(idx, -1)}
                              aria-label={`將「${item.title}」上移`}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-semibold text-stone-600 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <ArrowUpIcon className="h-3 w-3" />
                              上移
                            </button>
                            <button
                              type="button"
                              disabled={idx === items.length - 1 || reordering}
                              onClick={() => void handleMoveItem(idx, 1)}
                              aria-label={`將「${item.title}」下移`}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-semibold text-stone-600 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <ArrowDownIcon className="h-3 w-3" />
                              下移
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-700 transition hover:bg-stone-100"
                            >
                              <EditIcon className="h-3 w-3 text-stone-500" />
                              編輯
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDeleteItem(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                            >
                              <TrashIcon className="h-3 w-3" />
                              {isDeleting ? '刪除中…' : '刪除'}
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}

                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-dashed border-stone-300 bg-white/80 py-3 text-xs font-semibold text-stone-600 transition hover:border-orange-300 hover:bg-orange-50/50 hover:text-orange-700"
                  >
                    <PlusIcon className="h-4 w-4" />
                    新增一筆行程
                  </button>
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {/* Add / Edit Itinerary Item Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="itinerary-modal-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/45 p-0 sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className="w-full max-w-lg rounded-t-3xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl sm:rounded-3xl sm:pb-5">
            <div className="flex items-center justify-between gap-2 border-b border-stone-100 pb-3">
              <div className="flex items-center gap-1.5">
                <ItineraryIcon className="h-4 w-4 text-orange-500" />
                <h2
                  id="itinerary-modal-title"
                  className="text-base font-extrabold tracking-tight text-stone-900"
                >
                  {formState.mode === 'create' ? '新增行程項目' : '編輯行程項目'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                aria-label="關閉視窗"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="itinerary-time-label"
                    className="block text-xs font-semibold text-stone-700"
                  >
                    簡短日期時間
                  </label>
                  <input
                    id="itinerary-time-label"
                    type="text"
                    maxLength={60}
                    value={formState.timeLabel}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, timeLabel: e.target.value }))
                    }
                    placeholder="如 12/20 14:00 或 Day 1 上午"
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="itinerary-estimated-cost"
                    className="flex items-center gap-1 text-xs font-semibold text-stone-700"
                  >
                    <WalletIcon className="h-3.5 w-3.5 text-stone-400" />
                    預估金額（元）
                  </label>
                  <input
                    id="itinerary-estimated-cost"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={formState.estimatedCost}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, estimatedCost: e.target.value }))
                    }
                    placeholder="0"
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="itinerary-title"
                  className="block text-xs font-semibold text-stone-700"
                >
                  活動名稱 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="itinerary-title"
                  type="text"
                  required
                  maxLength={100}
                  value={formState.title}
                  onChange={(e) => setFormState((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="例如：台北車站東三門集合、吃拉麵、逛市集"
                  className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div>
                <label
                  htmlFor="itinerary-details"
                  className="block text-xs font-semibold text-stone-700"
                >
                  活動細節（選填）
                </label>
                <textarea
                  id="itinerary-details"
                  rows={3}
                  value={formState.details}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, details: e.target.value }))
                  }
                  placeholder="可填寫集合方式、交通路線、訂位備註或 Google 地圖連結…"
                  className="mt-1.5 w-full resize-y rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm leading-relaxed text-stone-900 outline-none placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                />
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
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
                  {saving
                    ? '儲存中…'
                    : formState.mode === 'create'
                      ? '新增行程'
                      : '儲存變更'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
