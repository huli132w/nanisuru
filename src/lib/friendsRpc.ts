import { supabase } from './supabase';

export interface SendFriendRequestResult {
  status: 'pending' | 'accepted';
  friend_id: string;
  display_name: string;
}

/**
 * Typed bridge for `send_friend_request_by_code` defined in
 * `supabase/migrations/0002_friend_request_rpc.sql`.
 * Once the migration is pushed and `database.types.ts` is regenerated,
 * `supabase.rpc('send_friend_request_by_code', ...)` will be natively typed.
 */
type FriendRequestRpcClient = {
  rpc: (
    fn: 'send_friend_request_by_code',
    args: { code: string },
  ) => Promise<{
    data: SendFriendRequestResult | null;
    error: { message: string; code?: string } | null;
  }>;
};

export function translateFriendRpcError(rawMessage: string, errorCode?: string): string {
  const msg = rawMessage.toLowerCase();
  if (
    errorCode === 'PGRST202' ||
    msg.includes('could not find the function') ||
    msg.includes('send_friend_request_by_code')
  ) {
    return '尚未套用好友代碼 RPC（請先執行 0002_friend_request_rpc.sql Migration）。';
  }
  if (msg.includes('friend code not found')) {
    return '找不到這個好友代碼，請確認是否輸入正確。';
  }
  if (msg.includes('cannot add yourself')) {
    return '無法加自己為好友喔！';
  }
  if (msg.includes('already friends')) {
    return '你們已經是好友了。';
  }
  if (msg.includes('already sent')) {
    return '你已經送出過好友申請，正在等待對方確認。';
  }
  if (msg.includes('friend code is required')) {
    return '請輸入對方的好友代碼。';
  }
  return `送出好友申請失敗：${rawMessage}`;
}

export async function sendFriendRequestByCode(code: string): Promise<{
  data: SendFriendRequestResult | null;
  errorMessage: string | null;
}> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) {
    return { data: null, errorMessage: '請輸入對方的好友代碼。' };
  }

  const client = supabase as unknown as FriendRequestRpcClient;
  const { data, error } = await client.rpc('send_friend_request_by_code', {
    code: normalized,
  });

  if (error) {
    return {
      data: null,
      errorMessage: translateFriendRpcError(error.message, error.code),
    };
  }

  return { data, errorMessage: null };
}
