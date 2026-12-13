import {
  makeSlotKey,
  mergeSlotKeysToIntervals,
  type AvailabilityIntervalInput,
} from './availabilityGrid';
import { enumerateLocalDates, toLocalDateInputValue } from './datetime';
import { supabase } from './supabase';

export const TOTAL_WEEKS = 4;
export const DAYS_PER_WEEK = 7;
export const TOTAL_DAYS = TOTAL_WEEKS * DAYS_PER_WEEK;
export const SLOTS_PER_DAY = 48;

export const WEEKDAY_SHORT_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;
export const WEEK_TAB_LABELS = ['本週', '第2週', '第3週', '第4週'] as const;

export interface PersonalAvailabilityDayMeta {
  dateStr: string;
  shortDate: string;
  dayNumber: number;
  weekdayLabel: string;
  isToday: boolean;
  isPast: boolean;
}

export interface WeekWindow {
  weekIndex: number;
  tabLabel: string;
  rangeLabel: string;
  dates: PersonalAvailabilityDayMeta[];
}

export interface FourWeekWindow {
  startDateStr: string;
  endDateStr: string;
  todayStr: string;
  weeks: WeekWindow[];
}

export interface PersonalAvailabilityRow {
  id: string;
  user_id: string;
  slot_date: string;
  slots: number[];
  updated_at: string;
}

interface PostgrestErrorLike {
  message: string;
  code?: string;
}

interface QueryResult<T> {
  data: T | null;
  error: PostgrestErrorLike | null;
}

interface PersonalAvailSelectChain<T> extends PromiseLike<QueryResult<T>> {
  eq: (column: string, value: string) => PersonalAvailSelectChain<T>;
  gte: (column: string, value: string) => PersonalAvailSelectChain<T>;
  lte: (column: string, value: string) => PersonalAvailSelectChain<T>;
  lt: (column: string, value: string) => PersonalAvailSelectChain<T>;
  in: (column: string, values: string[]) => PersonalAvailSelectChain<T>;
  order: (column: string, options?: { ascending?: boolean }) => PersonalAvailSelectChain<T>;
}

interface PersonalAvailBridgeClient {
  from: (table: 'user_personal_availabilities') => {
    select: <T = Record<string, unknown>[]>(columns: string) => PersonalAvailSelectChain<T>;
    upsert: (
      values: Record<string, unknown>[],
      options?: { onConflict?: string },
    ) => Promise<QueryResult<Record<string, unknown>[]>>;
    delete: () => PersonalAvailSelectChain<null>;
  };
}

/**
 * Typed bridge for `public.user_personal_availabilities` created in
 * `supabase/migrations/0008_user_personal_availabilities.sql`.
 * Preserves `src/types/database.types.ts` as strictly auto-generated until
 * migrations are applied and types are regenerated via Supabase CLI.
 */
function personalAvailTable() {
  return (supabase as unknown as PersonalAvailBridgeClient).from('user_personal_availabilities');
}

/**
 * Computes Monday of the current week in the user's local timezone (00:00 local).
 */
export function getThisWeekMonday(now: Date = new Date()): Date {
  const localMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const jsDay = localMidnight.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const offsetFromMonday = jsDay === 0 ? 6 : jsDay - 1;
  localMidnight.setDate(localMidnight.getDate() - offsetFromMonday);
  return localMidnight;
}

/**
 * Builds the rolling 4-week (28-day) calendar window starting on `thisWeekMonday`.
 */
export function buildFourWeekWindow(now: Date = new Date()): FourWeekWindow {
  const monday = getThisWeekMonday(now);
  const todayStr = toLocalDateInputValue(now);
  const weeks: WeekWindow[] = [];

  for (let weekIdx = 0; weekIdx < TOTAL_WEEKS; weekIdx += 1) {
    const dates: PersonalAvailabilityDayMeta[] = [];
    for (let dayIdx = 0; dayIdx < DAYS_PER_WEEK; dayIdx += 1) {
      const d = new Date(
        monday.getFullYear(),
        monday.getMonth(),
        monday.getDate() + weekIdx * DAYS_PER_WEEK + dayIdx,
      );
      const dateStr = toLocalDateInputValue(d);
      dates.push({
        dateStr,
        shortDate: `${d.getMonth() + 1}/${d.getDate()}`,
        dayNumber: d.getDate(),
        weekdayLabel: WEEKDAY_SHORT_LABELS[dayIdx],
        isToday: dateStr === todayStr,
        isPast: dateStr < todayStr,
      });
    }

    const first = dates[0];
    const last = dates[dates.length - 1];
    weeks.push({
      weekIndex: weekIdx,
      tabLabel: WEEK_TAB_LABELS[weekIdx],
      rangeLabel: `${first.shortDate} – ${last.shortDate}`,
      dates,
    });
  }

  return {
    startDateStr: weeks[0].dates[0].dateStr,
    endDateStr: weeks[TOTAL_WEEKS - 1].dates[DAYS_PER_WEEK - 1].dateStr,
    todayStr,
    weeks,
  };
}

export function normalizeSlotIndices(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<number>();
  for (const item of raw) {
    const num = Number(item);
    if (Number.isInteger(num) && num >= 0 && num < SLOTS_PER_DAY) {
      valid.add(num);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

export function rowsToSlotMap(rows: PersonalAvailabilityRow[]): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  for (const row of rows) {
    if (row.slots.length > 0) {
      map.set(row.slot_date, new Set(row.slots));
    }
  }
  return map;
}

export function cloneSlotMap(source: Map<string, Set<number>>): Map<string, Set<number>> {
  const next = new Map<string, Set<number>>();
  for (const [dateStr, slotSet] of source.entries()) {
    if (slotSet.size > 0) {
      next.set(dateStr, new Set(slotSet));
    }
  }
  return next;
}

export function translatePersonalAvailabilityError(error: PostgrestErrorLike): string {
  const lower = error.message.toLowerCase();
  if (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    lower.includes('user_personal_availabilities')
  ) {
    return '尚未建立個人空檔資料表，請先執行 0008_user_personal_availabilities.sql。';
  }
  return error.message;
}

/**
 * Deletes any expired personal availability rows (`slot_date < thisWeekMonday`) for the user.
 */
export async function pruneExpiredPersonalAvailabilities(
  userId: string,
  thisWeekMondayStr: string,
): Promise<void> {
  const { error } = await personalAvailTable()
    .delete()
    .eq('user_id', userId)
    .lt('slot_date', thisWeekMondayStr);

  if (error) {
    console.warn('[personalAvailabilities] Failed to prune expired rows:', error.message);
  }
}

/**
 * Fetches personal availability rows within [startDateStr, endDateStr] (inclusive).
 */
export async function fetchPersonalAvailabilitiesInRange(
  userId: string,
  startDateStr: string,
  endDateStr: string,
): Promise<{
  data: PersonalAvailabilityRow[];
  errorMessage: string | null;
}> {
  const { data, error } = await personalAvailTable()
    .select<Record<string, unknown>[]>('id, user_id, slot_date, slots, updated_at')
    .eq('user_id', userId)
    .gte('slot_date', startDateStr)
    .lte('slot_date', endDateStr)
    .order('slot_date', { ascending: true });

  if (error) {
    return {
      data: [],
      errorMessage: translatePersonalAvailabilityError(error),
    };
  }

  const parsed: PersonalAvailabilityRow[] = (data ?? [])
    .map((row) => ({
      id: String(row.id ?? ''),
      user_id: String(row.user_id ?? ''),
      slot_date: String(row.slot_date ?? ''),
      slots: normalizeSlotIndices(row.slots),
      updated_at: String(row.updated_at ?? ''),
    }))
    .filter((row) => Boolean(row.slot_date));

  return { data: parsed, errorMessage: null };
}

/**
 * Fetches all non-expired personal availability rows (`slot_date >= thisWeekMondayStr`) for the user.
 */
export async function fetchActivePersonalAvailabilities(
  userId: string,
  thisWeekMondayStr: string,
): Promise<{
  data: PersonalAvailabilityRow[];
  errorMessage: string | null;
}> {
  const { data, error } = await personalAvailTable()
    .select<Record<string, unknown>[]>('id, user_id, slot_date, slots, updated_at')
    .eq('user_id', userId)
    .gte('slot_date', thisWeekMondayStr)
    .order('slot_date', { ascending: true });

  if (error) {
    return {
      data: [],
      errorMessage: translatePersonalAvailabilityError(error),
    };
  }

  const parsed: PersonalAvailabilityRow[] = (data ?? [])
    .map((row) => ({
      id: String(row.id ?? ''),
      user_id: String(row.user_id ?? ''),
      slot_date: String(row.slot_date ?? ''),
      slots: normalizeSlotIndices(row.slots),
      updated_at: String(row.updated_at ?? ''),
    }))
    .filter((row) => Boolean(row.slot_date) && row.slots.length > 0);

  return { data: parsed, errorMessage: null };
}

/**
 * Batch saves the 4-week window state:
 * - Prunes expired records (`slot_date < window.startDateStr`)
 * - Upserts dates with >= 1 selected slot
 * - Deletes dates in the window that now have 0 selected slots
 */
export async function savePersonalAvailabilitiesWindow(
  userId: string,
  window: FourWeekWindow,
  slotsByDate: Map<string, Set<number>>,
): Promise<{ errorMessage: string | null }> {
  const rowsToUpsert: Record<string, unknown>[] = [];
  const datesToDelete: string[] = [];

  for (const week of window.weeks) {
    for (const day of week.dates) {
      const slotSet = slotsByDate.get(day.dateStr);
      const sortedSlots = slotSet ? normalizeSlotIndices(Array.from(slotSet)) : [];
      if (sortedSlots.length > 0) {
        rowsToUpsert.push({
          user_id: userId,
          slot_date: day.dateStr,
          slots: sortedSlots,
        });
      } else {
        datesToDelete.push(day.dateStr);
      }
    }
  }

  // Prune expired rows in the same save cycle.
  const pruneRes = await personalAvailTable()
    .delete()
    .eq('user_id', userId)
    .lt('slot_date', window.startDateStr);

  if (pruneRes.error) {
    return { errorMessage: translatePersonalAvailabilityError(pruneRes.error) };
  }

  if (rowsToUpsert.length > 0) {
    const upsertRes = await personalAvailTable().upsert(rowsToUpsert, {
      onConflict: 'user_id,slot_date',
    });
    if (upsertRes.error) {
      return { errorMessage: translatePersonalAvailabilityError(upsertRes.error) };
    }
  }

  if (datesToDelete.length > 0) {
    const deleteRes = await personalAvailTable()
      .delete()
      .eq('user_id', userId)
      .in('slot_date', datesToDelete);

    if (deleteRes.error) {
      return { errorMessage: translatePersonalAvailabilityError(deleteRes.error) };
    }
  }

  return { errorMessage: null };
}

/**
 * Converts personal daily 30-minute slot rows matching an event's candidate date range
 * into contiguous UTC ISO availability intervals (handling index 47 -> next day 00:00
 * identically to PollHeatmapSection) and skips exact duplicates of existing slots.
 */
export function expandPersonalAvailabilitiesToEventSlots(
  rows: PersonalAvailabilityRow[],
  dateRangeStart: string | null,
  dateRangeEnd: string | null,
  existingSlots: readonly AvailabilityIntervalInput[],
  maxDays = 31,
): {
  newSlots: AvailabilityIntervalInput[];
  skippedCount: number;
  matchedCount: number;
} {
  const candidateDates = enumerateLocalDates(dateRangeStart, dateRangeEnd, maxDays);
  if (candidateDates.length === 0 || rows.length === 0) {
    return { newSlots: [], skippedCount: 0, matchedCount: 0 };
  }

  const candidateSet = new Set(candidateDates);
  const slotKeys: string[] = [];

  for (const row of rows) {
    if (!candidateSet.has(row.slot_date)) continue;
    for (const slotIdx of row.slots) {
      if (slotIdx >= 0 && slotIdx < SLOTS_PER_DAY) {
        slotKeys.push(makeSlotKey(row.slot_date, slotIdx));
      }
    }
  }

  if (slotKeys.length === 0) {
    return { newSlots: [], skippedCount: 0, matchedCount: 0 };
  }

  const mergedIntervals = mergeSlotKeysToIntervals(slotKeys);

  const existingKeys = new Set<string>();
  for (const row of existingSlots) {
    const startMs = new Date(row.start_at).getTime();
    const endMs = new Date(row.end_at).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
      existingKeys.add(`${startMs}|${endMs}`);
    }
  }

  const newSlots: AvailabilityIntervalInput[] = [];
  let skippedCount = 0;

  for (const interval of mergedIntervals) {
    const startMs = new Date(interval.start_at).getTime();
    const endMs = new Date(interval.end_at).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) continue;

    const key = `${startMs}|${endMs}`;
    if (existingKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    existingKeys.add(key);
    newSlots.push(interval);
  }

  return {
    newSlots,
    skippedCount,
    matchedCount: mergedIntervals.length,
  };
}
