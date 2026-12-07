import { supabase } from './supabase';
import type { Json } from '../types/database.types';

export type PushEventType =
  | 'new_invite'
  | 'chat_message'
  | 'voting_deadline'
  | 'event_confirmed'
  | 'event_reminder';

export type DevicePushStatus =
  | 'native_reserved'
  | 'ios_needs_install'
  | 'unsupported'
  | 'missing_vapid'
  | 'denied'
  | 'subscribed'
  | 'prompt';

export interface DevicePushState {
  status: DevicePushStatus;
  endpoint: string | null;
}

export interface EnablePushResult {
  ok: boolean;
  status: DevicePushStatus;
  message: string;
}

export interface TriggerPushPayload {
  event_type: PushEventType;
  event_id: string;
  target_user_ids?: string[];
  exclude_sender?: boolean;
  title: string;
  body: string;
  url?: string;
}

interface CapacitorBridgeLike {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

/**
 * Checks whether the app is running inside a Capacitor native container (Android APK).
 * Uses runtime window inspection so Phase 3 builds cleanly before @capacitor/core is installed in Phase 4.
 */
export function isNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as Window & { Capacitor?: CapacitorBridgeLike }).Capacitor;
  return typeof bridge?.isNativePlatform === 'function' && bridge.isNativePlatform();
}

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isClassicIos = /iPad|iPhone|iPod/.test(ua);
  const isIpadOsDesktopUa =
    navigator.platform === 'MacIntel' && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
  return isClassicIos || isIpadOsDesktopUa;
}

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const mqStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return mqStandalone || iosStandalone;
}

function getConfiguredVapidPublicKey(): string {
  return (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
}

function urlBase64ToUint8Array(base64UrlString: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64UrlString.length % 4)) % 4);
  const base64 = (base64UrlString + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Reserved Phase 4 hook for Android native FCM registration via @capacitor/push-notifications.
 */
async function registerNativePushPlaceholder(_userId: string): Promise<EnablePushResult> {
  return {
    ok: false,
    status: 'native_reserved',
    message: '偵測到原生 Android 環境，FCM 推播將於階段四接入 Capacitor 後自動啟用。',
  };
}

/**
 * Inspects current device push capability and active Web Push subscription status.
 */
export async function getDevicePushState(): Promise<DevicePushState> {
  if (isNativePlatform()) {
    return { status: 'native_reserved', endpoint: null };
  }

  if (typeof window === 'undefined') {
    return { status: 'unsupported', endpoint: null };
  }

  const supportsWebPush =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  if (!supportsWebPush) {
    if (isIosDevice() && !isStandalonePwa()) {
      return { status: 'ios_needs_install', endpoint: null };
    }
    return { status: 'unsupported', endpoint: null };
  }

  if (!getConfiguredVapidPublicKey()) {
    return { status: 'missing_vapid', endpoint: null };
  }

  if (Notification.permission === 'denied') {
    return { status: 'denied', endpoint: null };
  }

  try {
    const existingReg = await navigator.serviceWorker.getRegistration('/');
    const existingSub = existingReg ? await existingReg.pushManager.getSubscription() : null;
    if (existingSub) {
      return { status: 'subscribed', endpoint: existingSub.endpoint };
    }
  } catch (err) {
    console.warn('[push] Failed to inspect existing PushSubscription:', err);
  }

  return { status: 'prompt', endpoint: null };
}

/**
 * Requests notification permission, subscribes to Web Push (or runs native placeholder on Android),
 * and persists the device subscription into public.device_tokens.
 */
export async function enablePushForCurrentDevice(userId: string): Promise<EnablePushResult> {
  if (isNativePlatform()) {
    return registerNativePushPlaceholder(userId);
  }

  const supportsWebPush =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  if (!supportsWebPush) {
    if (isIosDevice() && !isStandalonePwa()) {
      return {
        ok: false,
        status: 'ios_needs_install',
        message: 'iOS 裝置需先點選 Safari「分享」→「加入主畫面」，再從桌面開啟 App 才能啟用推播。',
      };
    }
    return {
      ok: false,
      status: 'unsupported',
      message: '目前瀏覽器不支援 Web Push 推播通知。',
    };
  }

  const vapidPublicKey = getConfiguredVapidPublicKey();
  if (!vapidPublicKey) {
    return {
      ok: false,
      status: 'missing_vapid',
      message: '尚未設定 VITE_VAPID_PUBLIC_KEY 環境變數，請先於前端環境補齊 VAPID 公鑰。',
    };
  }

  // Must be triggered from a user gesture (especially on iOS 16.4+ Safari PWA).
  const permission = await Notification.requestPermission();
  if (permission === 'denied') {
    return {
      ok: false,
      status: 'denied',
      message: '你已封鎖此網站的通知權限，請至瀏覽器或系統設定中重新允許通知。',
    };
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      status: 'prompt',
      message: '尚未授予通知權限，若要接收推播請再次點擊並選擇「允許」。',
    };
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const rawJson = subscription.toJSON();
    const p256dh = rawJson.keys?.p256dh;
    const auth = rawJson.keys?.auth;

    if (!subscription.endpoint || !p256dh || !auth) {
      return {
        ok: false,
        status: 'prompt',
        message: '瀏覽器回傳的推播訂閱資料不完整，請稍後再試。',
      };
    }

    const subscriptionPayload: Json = {
      endpoint: subscription.endpoint,
      expirationTime: subscription.expirationTime ?? null,
      keys: {
        p256dh,
        auth,
      },
    };

    const { error } = await supabase.from('device_tokens').upsert(
      {
        user_id: userId,
        channel: 'web_push',
        endpoint_or_token: subscription.endpoint,
        subscription_payload: subscriptionPayload,
      },
      { onConflict: 'endpoint_or_token' },
    );

    if (error) {
      return {
        ok: false,
        status: 'prompt',
        message: `儲存推播裝置失敗：${error.message}`,
      };
    }

    return {
      ok: true,
      status: 'subscribed',
      message: '已成功開啟此裝置的推播通知！',
    };
  } catch (err) {
    return {
      ok: false,
      status: 'prompt',
      message: `啟用推播時發生錯誤：${err instanceof Error ? err.message : '請稍後再試'}`,
    };
  }
}

/**
 * Unsubscribes the current browser device from Web Push and removes its record from device_tokens.
 */
export async function disablePushForCurrentDevice(userId: string): Promise<EnablePushResult> {
  if (isNativePlatform()) {
    return registerNativePushPlaceholder(userId);
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    const endpoint = subscription?.endpoint ?? null;

    if (subscription) {
      await subscription.unsubscribe();
    }

    if (endpoint) {
      await supabase
        .from('device_tokens')
        .delete()
        .eq('user_id', userId)
        .eq('endpoint_or_token', endpoint);
    }

    return {
      ok: true,
      status: 'prompt',
      message: '已關閉此裝置的推播通知。',
    };
  } catch (err) {
    return {
      ok: false,
      status: 'prompt',
      message: `關閉推播時發生錯誤：${err instanceof Error ? err.message : '請稍後再試'}`,
    };
  }
}

/**
 * Fire-and-forget wrapper that invokes the `send-push` Edge Function in the background.
 * Never throws or blocks user interactions.
 */
export function triggerPushNotification(payload: TriggerPushPayload): void {
  void (async () => {
    try {
      const { error } = await supabase.functions.invoke('send-push', {
        body: payload,
      });
      if (error) {
        console.warn(`[push] send-push (${payload.event_type}) returned error:`, error.message);
      }
    } catch (err) {
      console.warn(`[push] send-push (${payload.event_type}) failed:`, err);
    }
  })();
}
