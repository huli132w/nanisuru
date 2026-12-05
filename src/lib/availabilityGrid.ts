import { parseLocalDateString, toLocalDateInputValue } from './datetime';

export type AvailabilityIntervalInput = {
  start_at: string;
  end_at: string;
};

const HALF_HOUR_MS = 30 * 60_000;
const MAX_EXPANSION_SLOTS_PER_ROW = 48 * 62;

/**
 * Formats a 30-minute slot key from local YYYY-MM-DD and slot index (0..47).
 */
export function makeSlotKey(dateStr: string, slotIndex: number): string {
  return `${dateStr}|${slotIndex}`;
}

/**
 * Parses a "YYYY-MM-DD|slotIndex" key back into date string and slot index (0..47).
 */
export function parseSlotKey(key: string): { dateStr: string; slotIndex: number } | null {
  const sep = key.indexOf('|');
  if (sep <= 0) return null;
  const dateStr = key.slice(0, sep);
  const slotIndex = Number(key.slice(sep + 1));
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 47) return null;
  if (!parseLocalDateString(dateStr)) return null;
  return { dateStr, slotIndex };
}

/**
 * Expands UTC ISO availability intervals into local 30-minute grid keys ("YYYY-MM-DD|0..47"),
 * matching PostgreSQL get_event_heatmap's 30-minute binning semantics.
 */
export function availabilitiesToSlotKeys(rows: readonly AvailabilityIntervalInput[]): Set<string> {
  const result = new Set<string>();

  for (const row of rows) {
    const startMs = new Date(row.start_at).getTime();
    const endMs = new Date(row.end_at).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) continue;

    const alignedStartMs = Math.floor(startMs / HALF_HOUR_MS) * HALF_HOUR_MS;
    let guard = 0;
    for (
      let cursor = alignedStartMs;
      cursor < endMs && guard < MAX_EXPANSION_SLOTS_PER_ROW;
      cursor += HALF_HOUR_MS, guard += 1
    ) {
      const localDate = new Date(cursor);
      const dateStr = toLocalDateInputValue(localDate);
      const slotIndex = localDate.getHours() * 2 + (localDate.getMinutes() >= 30 ? 1 : 0);
      result.add(makeSlotKey(dateStr, slotIndex));
    }
  }

  return result;
}

/**
 * Merges contiguous same-day 30-minute slot keys into UTC ISO availability intervals
 * ready for the `replace_my_availabilities` RPC.
 */
export function mergeSlotKeysToIntervals(
  keys: Iterable<string>,
): AvailabilityIntervalInput[] {
  const byDate = new Map<string, Set<number>>();

  for (const key of keys) {
    const parsed = parseSlotKey(key);
    if (!parsed) continue;
    let daySet = byDate.get(parsed.dateStr);
    if (!daySet) {
      daySet = new Set<number>();
      byDate.set(parsed.dateStr, daySet);
    }
    daySet.add(parsed.slotIndex);
  }

  const sortedDates = Array.from(byDate.keys()).sort();
  const intervals: AvailabilityIntervalInput[] = [];

  for (const dateStr of sortedDates) {
    const baseDate = parseLocalDateString(dateStr);
    const daySet = byDate.get(dateStr);
    if (!baseDate || !daySet || daySet.size === 0) continue;

    const sortedIndices = Array.from(daySet).sort((a, b) => a - b);
    let runStart = sortedIndices[0];
    let runEnd = sortedIndices[0];

    const flushRun = (startIdx: number, endIdx: number) => {
      const startDate = new Date(
        baseDate.getFullYear(),
        baseDate.getMonth(),
        baseDate.getDate(),
        Math.floor(startIdx / 2),
        (startIdx % 2) * 30,
        0,
        0,
      );
      // (endIdx + 1) * 30 minutes from local midnight; handles 24:00 (endIdx = 47) cleanly.
      const endTotalMinutes = (endIdx + 1) * 30;
      const endDate = new Date(
        baseDate.getFullYear(),
        baseDate.getMonth(),
        baseDate.getDate(),
        Math.floor(endTotalMinutes / 60),
        endTotalMinutes % 60,
        0,
        0,
      );

      if (endDate.getTime() > startDate.getTime()) {
        intervals.push({
          start_at: startDate.toISOString(),
          end_at: endDate.toISOString(),
        });
      }
    };

    for (let i = 1; i < sortedIndices.length; i += 1) {
      const nextIdx = sortedIndices[i];
      if (nextIdx === runEnd + 1) {
        runEnd = nextIdx;
      } else {
        flushRun(runStart, runEnd);
        runStart = nextIdx;
        runEnd = nextIdx;
      }
    }
    flushRun(runStart, runEnd);
  }

  return intervals;
}
