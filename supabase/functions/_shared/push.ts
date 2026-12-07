import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const PUSH_EVENT_TYPES = [
  'new_invite',
  'chat_message',
  'voting_deadline',
  'event_confirmed',
  'event_reminder',
] as const;

export type PushEventType = (typeof PUSH_EVENT_TYPES)[number];

export function isValidPushEventType(value: unknown): value is PushEventType {
  return typeof value === 'string' && (PUSH_EVENT_TYPES as readonly string[]).includes(value);
}

export interface SendPushParams {
  supabaseAdmin: SupabaseClient;
  event_type: PushEventType;
  event_id: string;
  target_user_ids?: string[];
  exclude_user_id?: string | null;
  title: string;
  body: string;
  url?: string;
}

export interface SendPushResult {
  targeted_users: number;
  eligible_users: number;
  tokens_found: number;
  sent_fcm: number;
  sent_web_push: number;
  failed: number;
  deleted_invalid_tokens: number;
}

interface DeviceTokenRow {
  id: string;
  user_id: string;
  channel: 'fcm' | 'web_push' | string;
  endpoint_or_token: string;
  subscription_payload: unknown;
}

interface WebPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface DeliveryOutcome {
  channel: 'fcm' | 'web_push';
  ok: boolean;
  invalidTokenId?: string;
  error?: string;
}

const textEncoder = new TextEncoder();

// Module-level OAuth2 access token cache for warm Edge Function isolates.
let cachedFcmToken: { accessToken: string; expiresAtMs: number; projectId: string } | null = null;

// ----------------------------------------------------------------------------
// Binary / Base64URL / HKDF Helpers (Pure Web Crypto API)
// ----------------------------------------------------------------------------

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLength);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeJsonBase64Url(obj: unknown): string {
  return bytesToBase64Url(textEncoder.encode(JSON.stringify(obj)));
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, toArrayBuffer(data));
  return new Uint8Array(sig);
}

/**
 * HKDF-Expand for output length <= 32 bytes (single SHA-256 block: HMAC(PRK, info || 0x01)).
 */
async function hkdfExpandSingleBlock(
  prk: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const block = await hmacSha256(prk, concatBytes(info, new Uint8Array([0x01])));
  return block.slice(0, length);
}

// ----------------------------------------------------------------------------
// Channel 1: Firebase Cloud Messaging (FCM HTTP v1 API)
// ----------------------------------------------------------------------------

function parseFirebaseServiceAccount(): FirebaseServiceAccount | null {
  const raw = Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON');
  if (!raw || !raw.trim()) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<FirebaseServiceAccount>;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      console.error('[push/fcm] FIREBASE_SERVICE_ACCOUNT_JSON missing required fields.');
      return null;
    }
    return {
      project_id: parsed.project_id,
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, '\n'),
      token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
    };
  } catch (err) {
    console.error('[push/fcm] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err);
    return null;
  }
}

function pemToPkcs8Bytes(pem: string): Uint8Array {
  const base64Body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(base64Body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getFcmAccessToken(
  serviceAccount: FirebaseServiceAccount,
): Promise<{ accessToken: string; projectId: string }> {
  const nowMs = Date.now();
  if (
    cachedFcmToken &&
    cachedFcmToken.projectId === serviceAccount.project_id &&
    cachedFcmToken.expiresAtMs - 60_000 > nowMs
  ) {
    return {
      accessToken: cachedFcmToken.accessToken,
      projectId: cachedFcmToken.projectId,
    };
  }

  const tokenUri = serviceAccount.token_uri || 'https://oauth2.googleapis.com/token';
  const nowSec = Math.floor(nowMs / 1000);
  const headerB64 = encodeJsonBase64Url({ alg: 'RS256', typ: 'JWT' });
  const claimB64 = encodeJsonBase64Url({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  });

  const signingInput = `${headerB64}.${claimB64}`;
  const privateKeyBytes = pemToPkcs8Bytes(serviceAccount.private_key);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(privateKeyBytes),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    toArrayBuffer(textEncoder.encode(signingInput)),
  );
  const assertion = `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`;

  const tokenRes = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`FCM OAuth2 token exchange failed (${tokenRes.status}): ${errText}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenJson.access_token) {
    throw new Error('FCM OAuth2 token response missing access_token');
  }

  const expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : 3600;
  cachedFcmToken = {
    accessToken: tokenJson.access_token,
    expiresAtMs: nowMs + expiresInSec * 1000,
    projectId: serviceAccount.project_id,
  };

  return {
    accessToken: tokenJson.access_token,
    projectId: serviceAccount.project_id,
  };
}

function isFcmUnregisteredError(status: number, bodyText: string): boolean {
  if (status === 404) return true;
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: {
        status?: string;
        message?: string;
        details?: Array<{ errorCode?: string }>;
      };
    };
    const err = parsed.error;
    if (!err) return false;
    if (err.status === 'UNREGISTERED' || err.status === 'NOT_FOUND') return true;
    if (Array.isArray(err.details) && err.details.some((d) => d.errorCode === 'UNREGISTERED')) {
      return true;
    }
    if (typeof err.message === 'string' && err.message.includes('UNREGISTERED')) {
      return true;
    }
  } catch {
    if (bodyText.includes('UNREGISTERED')) return true;
  }
  return false;
}

async function sendFcmNotification(
  tokenRow: DeviceTokenRow,
  accessToken: string,
  projectId: string,
  payload: { title: string; body: string; url: string; event_id: string; event_type: PushEventType },
): Promise<DeliveryOutcome> {
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;

  const response = await fetch(fcmUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token: tokenRow.endpoint_or_token,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: {
          url: payload.url,
          event_id: payload.event_id,
          event_type: payload.event_type,
        },
        android: {
          priority: 'HIGH',
          notification: {
            channel_id: 'default',
          },
        },
      },
    }),
  });

  if (response.ok) {
    return { channel: 'fcm', ok: true };
  }

  const errText = await response.text();
  if (isFcmUnregisteredError(response.status, errText)) {
    return {
      channel: 'fcm',
      ok: false,
      invalidTokenId: tokenRow.id,
      error: `FCM UNREGISTERED (${response.status})`,
    };
  }

  return {
    channel: 'fcm',
    ok: false,
    error: `FCM send failed (${response.status}): ${errText.slice(0, 300)}`,
  };
}

// ----------------------------------------------------------------------------
// Channel 2: Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
// Compatible with iOS 16.4+ Safari PWA, Chrome, Firefox, and Edge.
// ----------------------------------------------------------------------------

interface VapidConfig {
  publicKeyBase64Url: string;
  privateKeyBase64Url: string;
  subject: string;
}

function getVapidConfig(): VapidConfig | null {
  const pub = Deno.env.get('VAPID_PUBLIC_KEY')?.trim();
  const priv = Deno.env.get('VAPID_PRIVATE_KEY')?.trim();
  const subject = Deno.env.get('VAPID_SUBJECT')?.trim();

  if (!pub || !priv || !subject) {
    return null;
  }

  return {
    publicKeyBase64Url: bytesToBase64Url(base64UrlToBytes(pub)),
    privateKeyBase64Url: bytesToBase64Url(base64UrlToBytes(priv)),
    subject,
  };
}

async function buildVapidAuthHeader(endpoint: string, config: VapidConfig): Promise<string> {
  const audience = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const pubBytes = base64UrlToBytes(config.publicKeyBase64Url);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID_PUBLIC_KEY: expected 65-byte uncompressed P-256 public key');
  }

  const x = bytesToBase64Url(pubBytes.slice(1, 33));
  const y = bytesToBase64Url(pubBytes.slice(33, 65));

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x,
      y,
      d: config.privateKeyBase64Url,
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const headerB64 = encodeJsonBase64Url({ typ: 'JWT', alg: 'ES256' });
  const payloadB64 = encodeJsonBase64Url({
    aud: audience,
    exp,
    sub: config.subject,
  });
  const signingInput = `${headerB64}.${payloadB64}`;

  // Web Crypto ECDSA sign returns raw IEEE P1363 (r || s, 64 bytes), which matches JWS ES256.
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    toArrayBuffer(textEncoder.encode(signingInput)),
  );
  const jwt = `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${config.publicKeyBase64Url}`;
}

/**
 * Encrypts a UTF-8 Web Push payload using RFC 8291 (aes128gcm content encoding).
 */
export async function encryptWebPushPayload(
  plaintext: string,
  uaPublicKeyBase64Url: string,
  authSecretBase64Url: string,
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlToBytes(uaPublicKeyBase64Url);
  const authSecretBytes = base64UrlToBytes(authSecretBase64Url);

  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid subscription p256dh key');
  }
  if (authSecretBytes.length < 16) {
    throw new Error('Invalid subscription auth secret');
  }

  // Generate ephemeral application server ECDH P-256 keypair.
  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeyPair.publicKey),
  );

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  // Derive shared ECDH secret (32 bytes).
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256,
    ),
  );

  // RFC 8291 Section 3.3: Derive IKM from auth_secret and ecdh_secret.
  const prkKey = await hmacSha256(authSecretBytes, ecdhSecret);
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes,
  );
  const ikm = await hkdfExpandSingleBlock(prkKey, keyInfo, 32);

  // RFC 8188: Derive CEK (16 bytes) and NONCE (12 bytes) from salt and IKM.
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpandSingleBlock(
    prk,
    textEncoder.encode('Content-Encoding: aes128gcm\0'),
    16,
  );
  const nonce = await hkdfExpandSingleBlock(
    prk,
    textEncoder.encode('Content-Encoding: nonce\0'),
    12,
  );

  // Plaintext record with RFC 8188 final-record delimiter 0x02.
  const plaintextBytes = textEncoder.encode(plaintext);
  const record = concatBytes(plaintextBytes, new Uint8Array([0x02]));

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
      aesKey,
      toArrayBuffer(record),
    ),
  );

  // RFC 8188 Header: salt (16) || rs (4, BE uint32) || idlen (1 = 65) || asPublic (65)
  const rs = Math.max(4096, record.length + 16);
  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.length);
  header.set(salt, 0);
  const view = new DataView(header.buffer);
  view.setUint32(16, rs, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

function extractWebPushSubscription(row: DeviceTokenRow): WebPushSubscription | null {
  const payload = row.subscription_payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const obj = payload as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  const endpoint =
    typeof obj.endpoint === 'string' && obj.endpoint.trim()
      ? obj.endpoint.trim()
      : row.endpoint_or_token.trim();
  const p256dh = typeof obj.keys?.p256dh === 'string' ? obj.keys.p256dh.trim() : '';
  const auth = typeof obj.keys?.auth === 'string' ? obj.keys.auth.trim() : '';

  if (!endpoint || !p256dh || !auth) {
    return null;
  }
  return { endpoint, keys: { p256dh, auth } };
}

async function sendWebPushNotification(
  tokenRow: DeviceTokenRow,
  vapidConfig: VapidConfig,
  payload: { title: string; body: string; url: string; event_id: string; event_type: PushEventType },
): Promise<DeliveryOutcome> {
  const subscription = extractWebPushSubscription(tokenRow);
  if (!subscription) {
    return {
      channel: 'web_push',
      ok: false,
      invalidTokenId: tokenRow.id,
      error: 'Malformed web_push subscription_payload',
    };
  }

  const encryptedBody = await encryptWebPushPayload(
    JSON.stringify(payload),
    subscription.keys.p256dh,
    subscription.keys.auth,
  );
  const authorization = await buildVapidAuthHeader(subscription.endpoint, vapidConfig);

  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    body: toArrayBuffer(encryptedBody),
  });

  if (response.ok) {
    return { channel: 'web_push', ok: true };
  }

  const errText = await response.text().catch(() => '');
  if (response.status === 404 || response.status === 410) {
    return {
      channel: 'web_push',
      ok: false,
      invalidTokenId: tokenRow.id,
      error: `Web Push expired (${response.status})`,
    };
  }

  return {
    channel: 'web_push',
    ok: false,
    error: `Web Push failed (${response.status}): ${errText.slice(0, 300)}`,
  };
}

// ----------------------------------------------------------------------------
// Main Dual-Channel Orchestrator
// ----------------------------------------------------------------------------

function isNotificationPrefEnabled(prefs: unknown, eventType: PushEventType): boolean {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
    return true;
  }
  const value = (prefs as Record<string, unknown>)[eventType];
  return typeof value === 'boolean' ? value : true;
}

export async function sendPushNotifications(params: SendPushParams): Promise<SendPushResult> {
  const {
    supabaseAdmin,
    event_type,
    event_id,
    target_user_ids,
    exclude_user_id,
    title,
    body,
    url = `/events/${event_id}`,
  } = params;

  const summary: SendPushResult = {
    targeted_users: 0,
    eligible_users: 0,
    tokens_found: 0,
    sent_fcm: 0,
    sent_web_push: 0,
    failed: 0,
    deleted_invalid_tokens: 0,
  };

  // 1. Resolve unmuted participants of this event (enforces private-circle boundary & is_muted = false).
  let participantsQuery = supabaseAdmin
    .from('event_participants')
    .select('user_id')
    .eq('event_id', event_id)
    .eq('is_muted', false);

  if (Array.isArray(target_user_ids) && target_user_ids.length > 0) {
    const dedupTargets = [...new Set(target_user_ids)];
    participantsQuery = participantsQuery.in('user_id', dedupTargets);
  }

  const { data: participantRows, error: participantsError } = await participantsQuery;
  if (participantsError) {
    throw new Error(`Failed to load unmuted event participants: ${participantsError.message}`);
  }

  const candidateUserIds = (participantRows ?? [])
    .map((row: { user_id: string }) => row.user_id)
    .filter((uid: string) => !exclude_user_id || uid !== exclude_user_id);

  summary.targeted_users = candidateUserIds.length;
  if (candidateUserIds.length === 0) {
    return summary;
  }

  // 2. Filter by each user's global profiles.notification_prefs switch for event_type.
  const { data: profileRows, error: profilesError } = await supabaseAdmin
    .from('profiles')
    .select('id, notification_prefs')
    .in('id', candidateUserIds);

  if (profilesError) {
    throw new Error(`Failed to load profiles.notification_prefs: ${profilesError.message}`);
  }

  const eligibleUserIds = (profileRows ?? [])
    .filter((row: { id: string; notification_prefs: unknown }) =>
      isNotificationPrefEnabled(row.notification_prefs, event_type),
    )
    .map((row: { id: string }) => row.id);

  summary.eligible_users = eligibleUserIds.length;
  if (eligibleUserIds.length === 0) {
    return summary;
  }

  // 3. Load device_tokens for eligible users.
  const { data: tokenRows, error: tokensError } = await supabaseAdmin
    .from('device_tokens')
    .select('id, user_id, channel, endpoint_or_token, subscription_payload')
    .in('user_id', eligibleUserIds);

  if (tokensError) {
    throw new Error(`Failed to load device_tokens: ${tokensError.message}`);
  }

  const tokens = (tokenRows ?? []) as DeviceTokenRow[];
  summary.tokens_found = tokens.length;
  if (tokens.length === 0) {
    return summary;
  }

  // 4. Prepare channel credentials lazily only if tokens exist for that channel.
  const hasFcm = tokens.some((t) => t.channel === 'fcm');
  const hasWebPush = tokens.some((t) => t.channel === 'web_push');

  let fcmAuth: { accessToken: string; projectId: string } | null = null;
  if (hasFcm) {
    const serviceAccount = parseFirebaseServiceAccount();
    if (serviceAccount) {
      try {
        fcmAuth = await getFcmAccessToken(serviceAccount);
      } catch (err) {
        console.error('[push/fcm] Unable to obtain FCM access token:', err);
      }
    } else {
      console.warn('[push/fcm] FIREBASE_SERVICE_ACCOUNT_JSON is not configured; skipping FCM sends.');
    }
  }

  const vapidConfig = hasWebPush ? getVapidConfig() : null;
  if (hasWebPush && !vapidConfig) {
    console.warn(
      '[push/web_push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT not fully configured; skipping Web Push sends.',
    );
  }

  const notificationPayload = {
    title,
    body,
    url,
    event_id,
    event_type,
  };

  // 5. Dispatch across FCM and Web Push channels in parallel.
  const deliveryPromises = tokens.map(async (tokenRow): Promise<DeliveryOutcome> => {
    try {
      if (tokenRow.channel === 'fcm') {
        if (!fcmAuth) {
          return { channel: 'fcm', ok: false, error: 'FCM credentials unavailable' };
        }
        return await sendFcmNotification(
          tokenRow,
          fcmAuth.accessToken,
          fcmAuth.projectId,
          notificationPayload,
        );
      }

      if (tokenRow.channel === 'web_push') {
        if (!vapidConfig) {
          return { channel: 'web_push', ok: false, error: 'VAPID credentials unavailable' };
        }
        return await sendWebPushNotification(tokenRow, vapidConfig, notificationPayload);
      }

      return {
        channel: 'web_push',
        ok: false,
        error: `Unsupported channel: ${tokenRow.channel}`,
      };
    } catch (err) {
      return {
        channel: tokenRow.channel === 'fcm' ? 'fcm' : 'web_push',
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  const outcomes = await Promise.all(deliveryPromises);
  const invalidTokenIds: string[] = [];

  for (const outcome of outcomes) {
    if (outcome.ok) {
      if (outcome.channel === 'fcm') summary.sent_fcm += 1;
      else summary.sent_web_push += 1;
    } else {
      summary.failed += 1;
      if (outcome.invalidTokenId) {
        invalidTokenIds.push(outcome.invalidTokenId);
      } else if (outcome.error) {
        console.warn(`[push/${outcome.channel}] Delivery error:`, outcome.error);
      }
    }
  }

  // 6. Clean up expired / unregistered tokens automatically.
  if (invalidTokenIds.length > 0) {
    const { error: deleteError } = await supabaseAdmin
      .from('device_tokens')
      .delete()
      .in('id', invalidTokenIds);

    if (deleteError) {
      console.error('[push] Failed to delete invalid device_tokens:', deleteError.message);
    } else {
      summary.deleted_invalid_tokens = invalidTokenIds.length;
    }
  }

  return summary;
}
