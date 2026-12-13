/**
 * Date/time formatting and timezone conversion helpers.
 * All timestamps stored in Supabase are UTC ISO strings and displayed in the user's local timezone.
 */

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Formats a Date object as local YYYY-MM-DD for <input type="date">.
 */
export function toLocalDateInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Formats a Date object as local HH:mm for <input type="time">.
 */
export function toLocalTimeInputValue(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Formats a Date object as local YYYY-MM-DDTHH:mm for <input type="datetime-local">.
 */
export function toLocalDateTimeInputValue(date: Date): string {
  return `${toLocalDateInputValue(date)}T${toLocalTimeInputValue(date)}`;
}

/**
 * Combines a local YYYY-MM-DD date string and HH:mm time string into an ISO UTC string.
 */
export function combineLocalDateAndTimeToIsoUtc(dateStr: string, timeStr: string): string | null {
  const datePart = dateStr.trim();
  const timePart = timeStr.trim();
  if (!datePart || !timePart) return null;
  const parsed = new Date(`${datePart}T${timePart}`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

/**
 * Converts a local <input type="datetime-local"> string to an ISO UTC string.
 * Returns null if the input is empty or invalid.
 */
export function localDateTimeInputToIsoUtc(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

/**
 * Parses a YYYY-MM-DD date string in local timezone without UTC midnight shift.
 */
export function parseLocalDateString(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Formats a YYYY-MM-DD range concisely in Traditional Chinese, e.g. "12/06 (日) - 12/12 (六)".
 */
export function formatDateRange(startDate: string | null, endDate: string | null): string {
  if (!startDate && !endDate) return '日期範圍待定';

  const formatSingle = (raw: string): string => {
    const parsed = parseLocalDateString(raw);
    if (!parsed) return raw;
    return `${parsed.getMonth() + 1}/${parsed.getDate()} (${WEEKDAYS_ZH[parsed.getDay()]})`;
  };

  if (startDate && (!endDate || startDate === endDate)) {
    return formatSingle(startDate);
  }
  if (!startDate && endDate) {
    return `至 ${formatSingle(endDate)}`;
  }
  return `${formatSingle(startDate!)} - ${formatSingle(endDate!)}`;
}

/**
 * Formats a confirmed UTC start/end timestamp range in the user's local timezone.
 * Same-day example: "12/06 (日) 19:00 - 21:30"
 * Multi-day example: "12/06 19:00 - 12/07 10:00"
 */
export function formatTimeRange(startIso: string | null, endIso: string | null): string {
  if (!startIso) return '時段未定';
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return '時段未定';

  const startDatePart = `${start.getMonth() + 1}/${start.getDate()} (${WEEKDAYS_ZH[start.getDay()]})`;
  const startTimePart = `${pad2(start.getHours())}:${pad2(start.getMinutes())}`;

  if (!endIso) {
    return `${startDatePart} ${startTimePart}`;
  }

  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) {
    return `${startDatePart} ${startTimePart}`;
  }

  const endTimePart = `${pad2(end.getHours())}:${pad2(end.getMinutes())}`;
  const isSameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();

  if (isSameDay) {
    return `${startDatePart} ${startTimePart}–${endTimePart}`;
  }

  const endDatePart = `${end.getMonth() + 1}/${end.getDate()}`;
  return `${start.getMonth() + 1}/${start.getDate()} ${startTimePart} – ${endDatePart} ${endTimePart}`;
}

/**
 * Formats a voting deadline countdown relative to `nowMs`.
 */
export function formatDeadlineCountdown(
  deadlineIso: string | null,
  nowMs: number = Date.now(),
): { label: string; isExpired: boolean; isUrgent: boolean } {
  if (!deadlineIso) {
    return { label: '彈性投票中', isExpired: false, isUrgent: false };
  }

  const deadlineMs = new Date(deadlineIso).getTime();
  if (Number.isNaN(deadlineMs)) {
    return { label: '投票中', isExpired: false, isUrgent: false };
  }

  const diffMs = deadlineMs - nowMs;
  if (diffMs <= 0) {
    return { label: '已截止・待主揪拍板', isExpired: true, isUrgent: true };
  }

  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days >= 1) {
    return {
      label: hours > 0 ? `剩 ${days} 天 ${hours} 小時截止` : `剩 ${days} 天截止`,
      isExpired: false,
      isUrgent: days < 1,
    };
  }

  if (hours >= 1) {
    return {
      label: minutes > 0 ? `剩 ${hours} 小時 ${minutes} 分截止` : `剩 ${hours} 小時截止`,
      isExpired: false,
      isUrgent: hours < 6,
    };
  }

  return {
    label: `剩 ${Math.max(1, minutes)} 分鐘截止`,
    isExpired: false,
    isUrgent: true,
  };
}

/**
 * Formats a duration in minutes into readable Traditional Chinese.
 */
export function formatDurationMinutes(minutes: number | null): string {
  if (!minutes) return '未定（由主揪決定）';
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours === 0) return `${rem} 分鐘`;
  if (rem === 0) return `${hours} 小時`;
  return `${hours} 小時 ${rem} 分`;
}

/**
 * Formats a single YYYY-MM-DD date string as "M/D (週X)".
 */
export function formatLocalDateBadge(dateStr: string): { shortDate: string; weekday: string } {
  const parsed = parseLocalDateString(dateStr);
  if (!parsed) return { shortDate: dateStr, weekday: '' };
  return {
    shortDate: `${parsed.getMonth() + 1}/${parsed.getDate()}`,
    weekday: `週${WEEKDAYS_ZH[parsed.getDay()]}`,
  };
}

/**
 * Enumerates YYYY-MM-DD dates from startDate through endDate (inclusive), capped by maxDays.
 */
export function enumerateLocalDates(
  startDate: string | null,
  endDate: string | null,
  maxDays = 31,
): string[] {
  if (!startDate) return [];
  const start = parseLocalDateString(startDate);
  if (!start) return [];
  const end = endDate ? parseLocalDateString(endDate) : start;
  if (!end || end < start) return [toLocalDateInputValue(start)];

  const dates: string[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  while (cursor <= end && dates.length < maxDays) {
    dates.push(toLocalDateInputValue(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

/**
 * Formats a chat timestamp concisely in local timezone (HH:mm if today, else M/D HH:mm).
 */
export function formatChatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const timePart = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) return timePart;
  return `${d.getMonth() + 1}/${d.getDate()} ${timePart}`;
}

/**
 * Formats an availability interval as compact "M/D / HH:mm~HH:mm" (or cross-day "M/D / HH:mm~M/D HH:mm").
 */
export function formatCompactAvailabilityRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return '時段無效';
  }

  const startDatePart = `${start.getMonth() + 1}/${start.getDate()}`;
  const startTimePart = `${pad2(start.getHours())}:${pad2(start.getMinutes())}`;
  const endTimePart = `${pad2(end.getHours())}:${pad2(end.getMinutes())}`;

  const isSameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();

  if (isSameDay) {
    return `${startDatePart} / ${startTimePart}~${endTimePart}`;
  }

  const endDatePart = `${end.getMonth() + 1}/${end.getDate()}`;
  return `${startDatePart} / ${startTimePart}~${endDatePart} ${endTimePart}`;
}
