const CHAT_READ_PREFIX = 'nanisuru_chat_last_read_';

export function getChatLastReadAt(eventId: string): string | null {
  try {
    return localStorage.getItem(`${CHAT_READ_PREFIX}${eventId}`);
  } catch {
    return null;
  }
}

export function markChatRead(eventId: string, isoTimestamp?: string): void {
  try {
    const value = isoTimestamp ?? new Date().toISOString();
    localStorage.setItem(`${CHAT_READ_PREFIX}${eventId}`, value);
  } catch {
    // Ignore storage quota or private mode errors.
  }
}
