import { supabase } from './supabase';

export interface EventItineraryItem {
  id: string;
  event_id: string;
  time_label: string;
  title: string;
  details: string;
  estimated_cost: number;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EventItineraryInsert {
  event_id: string;
  time_label?: string;
  title: string;
  details?: string;
  estimated_cost?: number;
  sort_order?: number;
  created_by?: string | null;
}

export interface EventItineraryUpdate {
  time_label?: string;
  title?: string;
  details?: string;
  estimated_cost?: number;
  sort_order?: number;
}

export interface ItineraryDraftItem {
  localId: string;
  timeLabel: string;
  title: string;
  details: string;
  estimatedCost: string;
}

interface PostgrestErrorLike {
  message: string;
  code?: string;
}

interface ItineraryQueryResult<T> {
  data: T | null;
  error: PostgrestErrorLike | null;
}

interface ItinerarySelectChain<T> extends PromiseLike<ItineraryQueryResult<T>> {
  eq: (column: string, value: string) => ItinerarySelectChain<T>;
  in: (column: string, values: string[]) => ItinerarySelectChain<T>;
  order: (column: string, options?: { ascending?: boolean }) => ItinerarySelectChain<T>;
  single: () => Promise<ItineraryQueryResult<T>>;
}

interface ItineraryMutationChain<T> extends PromiseLike<ItineraryQueryResult<T>> {
  eq: (column: string, value: string) => ItineraryMutationChain<T>;
  select: (columns?: string) => ItinerarySelectChain<T>;
}

interface ItineraryTableClient {
  from: (table: 'event_itinerary_items') => {
    select: <T = EventItineraryItem[]>(columns: string) => ItinerarySelectChain<T>;
    insert: (
      values: EventItineraryInsert | EventItineraryInsert[],
    ) => ItineraryMutationChain<EventItineraryItem[]>;
    update: (values: EventItineraryUpdate) => ItineraryMutationChain<EventItineraryItem[]>;
    delete: () => ItineraryMutationChain<null>;
  };
}

/**
 * Typed bridge for `public.event_itinerary_items` defined in
 * `supabase/migrations/0005_event_itinerary_items.sql`.
 * Preserves `src/types/database.types.ts` as strictly auto-generated until
 * the migration is applied and types are regenerated via Supabase CLI.
 */
function itineraryTable() {
  return (supabase as unknown as ItineraryTableClient).from('event_itinerary_items');
}

export function formatCurrency(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return `$${safe.toLocaleString('en-US')}`;
}

export function parseEstimatedCostInput(raw: string): number | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) return 'invalid';
  return num;
}

export function sortItineraryItems(items: EventItineraryItem[]): EventItineraryItem[] {
  return [...items].sort((a, b) => {
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    const createdDiff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (createdDiff !== 0) return createdDiff;
    return a.id.localeCompare(b.id);
  });
}

export function sumItineraryCost(items: Pick<EventItineraryItem, 'estimated_cost'>[]): number {
  let total = 0;
  for (const item of items) {
    if (Number.isFinite(item.estimated_cost) && item.estimated_cost > 0) {
      total += item.estimated_cost;
    }
  }
  return total;
}

export function translateItineraryError(rawMessage: string, errorCode?: string): string {
  const lower = rawMessage.toLowerCase();
  if (
    errorCode === '42P01' ||
    errorCode === 'PGRST205' ||
    lower.includes('event_itinerary_items')
  ) {
    return '尚未建立行程資料表，請先在 Supabase SQL Editor 執行 0005_event_itinerary_items.sql。';
  }
  if (lower.includes('row-level security')) {
    return '你沒有編輯此活動行程的權限。';
  }
  return rawMessage;
}

export async function fetchEventItineraryItems(eventId: string): Promise<{
  data: EventItineraryItem[];
  errorMessage: string | null;
}> {
  const { data, error } = await itineraryTable()
    .select<EventItineraryItem[]>('*')
    .eq('event_id', eventId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) {
    return {
      data: [],
      errorMessage: translateItineraryError(error.message, error.code),
    };
  }

  return {
    data: sortItineraryItems(data ?? []),
    errorMessage: null,
  };
}

export async function fetchItineraryCostTotalsByEventIds(eventIds: string[]): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  if (eventIds.length === 0) return totals;

  const { data, error } = await itineraryTable()
    .select<Pick<EventItineraryItem, 'event_id' | 'estimated_cost'>[]>('event_id, estimated_cost')
    .in('event_id', eventIds);

  if (error || !data) {
    if (error) {
      console.warn('Failed to load itinerary cost totals:', error.message);
    }
    return totals;
  }

  for (const row of data) {
    const cost = Number.isFinite(row.estimated_cost) && row.estimated_cost > 0 ? row.estimated_cost : 0;
    if (cost > 0) {
      totals.set(row.event_id, (totals.get(row.event_id) ?? 0) + cost);
    }
  }

  return totals;
}

export async function insertEventItineraryItems(items: EventItineraryInsert[]): Promise<{
  data: EventItineraryItem[];
  errorMessage: string | null;
}> {
  if (items.length === 0) return { data: [], errorMessage: null };

  const { data, error } = await itineraryTable().insert(items).select('*');

  if (error) {
    return {
      data: [],
      errorMessage: translateItineraryError(error.message, error.code),
    };
  }

  return {
    data: sortItineraryItems(data ?? []),
    errorMessage: null,
  };
}

export async function createEventItineraryItem(item: EventItineraryInsert): Promise<{
  data: EventItineraryItem | null;
  errorMessage: string | null;
}> {
  const { data, error } = await itineraryTable().insert(item).select('*').single();

  if (error) {
    return {
      data: null,
      errorMessage: translateItineraryError(error.message, error.code),
    };
  }

  return {
    data: data as unknown as EventItineraryItem | null,
    errorMessage: null,
  };
}

export async function updateEventItineraryItem(
  itemId: string,
  patch: EventItineraryUpdate,
): Promise<{
  data: EventItineraryItem | null;
  errorMessage: string | null;
}> {
  const { data, error } = await itineraryTable()
    .update(patch)
    .eq('id', itemId)
    .select('*')
    .single();

  if (error) {
    return {
      data: null,
      errorMessage: translateItineraryError(error.message, error.code),
    };
  }

  return {
    data: data as unknown as EventItineraryItem | null,
    errorMessage: null,
  };
}

export async function deleteEventItineraryItem(itemId: string): Promise<{
  errorMessage: string | null;
}> {
  const { error } = await itineraryTable().delete().eq('id', itemId);

  if (error) {
    return {
      errorMessage: translateItineraryError(error.message, error.code),
    };
  }

  return { errorMessage: null };
}

export async function persistItineraryOrder(orderedIds: string[]): Promise<{
  errorMessage: string | null;
}> {
  const results = await Promise.all(
    orderedIds.map((id, index) =>
      itineraryTable().update({ sort_order: index }).eq('id', id),
    ),
  );

  const failed = results.find((res) => res.error);
  if (failed?.error) {
    return {
      errorMessage: translateItineraryError(failed.error.message, failed.error.code),
    };
  }

  return { errorMessage: null };
}
