import { supabase } from './supabase';
import type { Tables } from '../types/database.types';

export const MAX_DISPLAY_NAME_LENGTH = 32;
export const MAX_BIO_LENGTH = 100;

export type ProfileWithBio = Tables<'profiles'> & {
  bio?: string | null;
};

export interface CircleProfileSummary {
  id: string;
  display_name: string;
  avatar_url: string | null;
  friend_code: string;
  bio: string;
}

interface PostgrestErrorLike {
  message: string;
  code?: string;
}

interface QueryResult<T> {
  data: T | null;
  error: PostgrestErrorLike | null;
}

interface ProfilesBridgeClient {
  from: (table: 'profiles') => {
    select: (columns: string) => {
      in: (column: string, values: string[]) => Promise<QueryResult<Record<string, unknown>[]>>;
    };
    update: (values: Record<string, unknown>) => {
      eq: (column: string, value: string) => {
        select: (columns: string) => {
          single: () => Promise<QueryResult<ProfileWithBio>>;
        };
      };
    };
  };
}

function profilesBridge() {
  return (supabase as unknown as ProfilesBridgeClient).from('profiles');
}

export function isMissingBioColumnError(error: PostgrestErrorLike | null | undefined): boolean {
  if (!error) return false;
  const lower = error.message.toLowerCase();
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    (lower.includes('bio') && (lower.includes('column') || lower.includes('schema cache')))
  );
}

export function translateProfileUpdateError(error: PostgrestErrorLike): string {
  if (isMissingBioColumnError(error)) {
    return '資料表尚未新增簡介欄位，請先執行 0007_profile_bio_and_default_availabilities.sql。';
  }
  if (error.message.toLowerCase().includes('profiles_bio_length_check')) {
    return `簡介請控制在 ${MAX_BIO_LENGTH} 字以內。`;
  }
  return error.message;
}

/**
 * Updates display_name and bio for the authenticated user's profile row.
 * Preserves `src/types/database.types.ts` as strictly auto-generated until
 * 0007_profile_bio_and_default_availabilities.sql is applied and types are regenerated.
 */
export async function updateMyProfileDetails(
  userId: string,
  payload: { display_name: string; bio: string },
): Promise<{ data: ProfileWithBio | null; errorMessage: string | null }> {
  const { data, error } = await profilesBridge()
    .update({
      display_name: payload.display_name,
      bio: payload.bio,
    })
    .eq('id', userId)
    .select('*')
    .single();

  if (error || !data) {
    return {
      data: null,
      errorMessage: error ? translateProfileUpdateError(error) : '請稍後再試',
    };
  }

  return { data, errorMessage: null };
}

/**
 * Fetches circle member summaries (including bio) by user IDs.
 * Falls back cleanly if the `bio` migration has not been applied yet.
 */
export async function fetchCircleProfilesByIds(userIds: string[]): Promise<{
  data: CircleProfileSummary[];
  errorMessage: string | null;
}> {
  if (userIds.length === 0) {
    return { data: [], errorMessage: null };
  }

  const withBioRes = await profilesBridge()
    .select('id, display_name, avatar_url, friend_code, bio')
    .in('id', userIds);

  if (!withBioRes.error && withBioRes.data) {
    return {
      data: withBioRes.data.map((row) => ({
        id: String(row.id ?? ''),
        display_name: typeof row.display_name === 'string' ? row.display_name : '',
        avatar_url: typeof row.avatar_url === 'string' ? row.avatar_url : null,
        friend_code: typeof row.friend_code === 'string' ? row.friend_code : '',
        bio: typeof row.bio === 'string' ? row.bio.trim() : '',
      })),
      errorMessage: null,
    };
  }

  if (isMissingBioColumnError(withBioRes.error)) {
    const fallbackRes = await supabase
      .from('profiles')
      .select('id, display_name, avatar_url, friend_code')
      .in('id', userIds);

    if (fallbackRes.error) {
      return { data: [], errorMessage: fallbackRes.error.message };
    }

    return {
      data: (fallbackRes.data ?? []).map((row) => ({
        id: row.id,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
        friend_code: row.friend_code,
        bio: '',
      })),
      errorMessage: null,
    };
  }

  return {
    data: [],
    errorMessage: withBioRes.error?.message ?? '無法讀取個人資料',
  };
}
