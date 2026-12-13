import { parseLocalDateString } from './datetime';
import { supabase } from './supabase';

export interface EventItineraryItem {
  id: string;
  event_id: string;
  time_label: string;
  item_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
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
  item_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  title: string;
  details?: string;
  estimated_cost?: number;
  sort_order?: number;
  created_by?: string | null;
}

export interface EventItineraryUpdate {
  time_label?: string;
  item_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  title?: string;
  details?: string;
  estimated_cost?: number;
  sort_order?: number;
}

export interface ItineraryDraftItem {
  localId: string;
  itemDate: string;
  startTime: string;
  endTime: string;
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
 * `supabase/migrations/0005_event_itinerary_items.sql` and
 * `supabase/migrations/0006_itinerary_structured_time.sql`.
 * Preserves `src/types/database.types.ts` as strictly auto-generated until
 * migrations are applied and types are regenerated via Supabase CLI.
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

/**
 * Normalizes a Postgres TIME value (e.g. "14:00:00" or "14:00") to "HH:mm".
 */
export function normalizeTimeToHHMM(raw: string | null | undefined): string {
  if (!raw) return '';
  const match = /^(\d{2}):(\d{2})/.exec(raw.trim());
  if (!match) return '';
  return `${match[1]}:${match[2]}`;
}

/**
 * Validates structured itinerary date/time inputs.
 * Date, start time, and end time are optional, with consistency checks.
 */
export function validateItineraryTimeFields(
  itemDate: string,
  startTime: string,
  endTime: string,
): string | null {
  const d = itemDate.trim();
  const s = startTime.trim();
  const e = endTime.trim();

  if (e && !s) {
    return '填寫結束時間時，請一併填寫開始時間。';
  }
  if ((s || e) && !d) {
    return '填寫時間時，請一併選擇日期。';
  }
  if (s && e && e <= s) {
    return '結束時間必須晚於開始時間。';
  }
  return null;
}

/**
 * Builds the canonical display string from structured date/time fields:
 * - date + start + end -> "12/20 14:00~16:00"
 * - date + start       -> "12/20 14:00"
 * - date only          -> "12/20"
 * Falls back to legacy `time_label` when structured fields are empty.
 */
export function formatItineraryTimeDisplay(item: {
  item_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  time_label?: string | null;
}): string {
  const dateStr = item.item_date?.trim() ?? '';
  const start = normalizeTimeToHHMM(item.start_time);
  const end = normalizeTimeToHHMM(item.end_time);

  if (dateStr) {
    const parsed = parseLocalDateString(dateStr);
    const datePart = parsed ? `${parsed.getMonth() + 1}/${parsed.getDate()}` : dateStr;
    if (start && end) return `${datePart} ${start}~${end}`;
    if (start) return `${datePart} ${start}`;
    return datePart;
  }

  if (start && end) return `${start}~${end}`;
  if (start) return start;

  return item.time_label?.trim() ?? '';
}

function compareScheduleKeys(
  aDate: string,
  aStart: string,
  aEnd: string,
  bDate: string,
  bStart: string,
  bEnd: string,
): number {
  const aHasDate = Boolean(aDate);
  const bHasDate = Boolean(bDate);
  if (aHasDate !== bHasDate) return aHasDate ? -1 : 1;

  if (aHasDate && bHasDate && aDate !== bDate) {
    return aDate.localeCompare(bDate);
  }

  const aHasStart = Boolean(aStart);
  const bHasStart = Boolean(bStart);
  if (aHasStart !== bHasStart) return aHasStart ? -1 : 1;

  if (aHasStart && bHasStart && aStart !== bStart) {
    return aStart.localeCompare(bStart);
  }

  const aHasEnd = Boolean(aEnd);
  const bHasEnd = Boolean(bEnd);
  if (aHasEnd !== bHasEnd) return aHasEnd ? -1 : 1;

  if (aHasEnd && bHasEnd && aEnd !== bEnd) {
    return aEnd.localeCompare(bEnd);
  }

  return 0;
}

/**
 * Sorts itinerary items chronologically by (item_date ASC, start_time ASC, end_time ASC),
 * placing items without a date/time at the end.
 */
export function sortItineraryItems(items: EventItineraryItem[]): EventItineraryItem[] {
  return [...items].sort((a, b) => {
    const scheduleDiff = compareScheduleKeys(
      a.item_date?.trim() ?? '',
      normalizeTimeToHHMM(a.start_time),
      normalizeTimeToHHMM(a.end_time),
      b.item_date?.trim() ?? '',
      normalizeTimeToHHMM(b.start_time),
      normalizeTimeToHHMM(b.end_time),
    );
    if (scheduleDiff !== 0) return scheduleDiff;

    const createdDiff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (createdDiff !== 0) return createdDiff;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Sorts draft itinerary items in CreateEventPage chronologically by (itemDate, startTime, endTime),
 * keeping undated items at the end in their insertion order.
 */
export function sortItineraryDrafts(drafts: ItineraryDraftItem[]): ItineraryDraftItem[] {
  return [...drafts].sort((a, b) =>
    compareScheduleKeys(
      a.itemDate.trim(),
      normalizeTimeToHHMM(a.startTime),
      normalizeTimeToHHMM(a.endTime),
      b.itemDate.trim(),
      normalizeTimeToHHMM(b.startTime),
      normalizeTimeToHHMM(b.endTime),
    ),
  );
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
    errorCode === '42703' ||
    errorCode === 'PGRST204' ||
    lower.includes('item_date') ||
    lower.includes('start_time') ||
    lower.includes('end_time')
  ) {
    return '資料表尚未新增日期時間欄位，請先執行 0006_itinerary_structured_time.sql。';
  }
  if (
    errorCode === '42P01' ||
    errorCode === 'PGRST205' ||
    lower.includes('event_itinerary_items')
  ) {
    return '尚未建立行程資料表，請先執行 0005_event_itinerary_items.sql。';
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
