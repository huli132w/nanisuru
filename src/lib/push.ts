import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { PushNotifications, type ActionPerformed, type Token } from '@capacitor/push-notifications';
import { supabase } from './supabase';
import type { Json } from '../types/database.types';

export type PushEventType =
  | 'new_invite'
  | 'chat_message'
  | 'voting_deadline'
  | 'event_confirmed'
  | 'event_reminder';

export type DevicePushStatus =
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

const NATIVE_FCM_TOKEN_STORAGE_KEY = 'nanisuru_native_fcm_token';

/**
 * Checks whether the app is running inside a Capacitor native container (Android APK).
 */
export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

function readStoredNativeFcmToken(): string | null {
  try {
    const val = localStorage.getItem(NATIVE_FCM_TOKEN_STORAGE_KEY)?.trim();
    return val || null;
  } catch {
    return null;
  }
}

function saveStoredNativeFcmToken(token: string): void {
  try {
    localStorage.setItem(NATIVE_FCM_TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore storage quota errors.
  }
}

function clearStoredNativeFcmToken(): void {
  try {
    localStorage.removeItem(NATIVE_FCM_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isClassicIos = /iPad|iPhone|iPod/.test(ua);
  const isIpadOsDesktopUa =
    navigator.platform === 'MacIntel' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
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
 * Registers for Android native FCM via @capacitor/push-notifications and returns the FCM token.
 */
async function requestNativeFcmToken(timeoutMs = 15_000): Promise<string> {
  let timerId: number | null = null;
  let settled = false;
  let resolveToken!: (value: string) => void;
  let rejectToken!: (err: Error) => void;

  const tokenPromise = new Promise<string>((resolve, reject) => {
    resolveToken = (value: string) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    rejectToken = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
  });

  const regHandle: PluginListenerHandle = await PushNotifications.addListener(
    'registration',
    (token: Token) => {
      const cleaned = token.value?.trim();
      if (cleaned) {
        resolveToken(cleaned);
      } else {
        rejectToken(new Error('FCM 回傳空的裝置推播權杖。'));
      }
    },
  );

  const errHandle: PluginListenerHandle = await PushNotifications.addListener(
    'registrationError',
    (err) => {
      rejectToken(
        new Error(
          typeof err?.error === 'string' && err.error.trim()
            ? err.error
            : 'FCM 註冊失敗，請確認已正確設定 google-services.json。',
        ),
      );
    },
  );

  try {
    timerId = window.setTimeout(() => {
      rejectToken(new Error('取得 FCM 裝置推播權杖逾時，請確認網路與 Google Play 服務正常。'));
    }, timeoutMs);

    await PushNotifications.register();
    return await tokenPromise;
  } finally {
    if (timerId !== null) window.clearTimeout(timerId);
    await regHandle.remove().catch(() => {});
    await errHandle.remove().catch(() => {});
  }
}

async function enableNativeFcmPush(userId: string): Promise<EnablePushResult> {
  try {
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
      permission = await PushNotifications.requestPermissions();
    }

    if (permission.receive === 'denied') {
      return {
        ok: false,
        status: 'denied',
        message: '你已封鎖通知權限，請至 Android 系統「應用程式通知設定」中開啟 Nanisuru 通知。',
      };
    }

    if (permission.receive !== 'granted') {
      return {
        ok: false,
        status: 'prompt',
        message: '尚未授予通知權限，若要接收推播請再次點擊並選擇「允許」。',
      };
    }

    const fcmToken = await requestNativeFcmToken();

    const { error } = await supabase.from('device_tokens').upsert(
      {
        user_id: userId,
        channel: 'fcm',
        endpoint_or_token: fcmToken,
        subscription_payload: null,
      },
      { onConflict: 'endpoint_or_token' },
    );

    if (error) {
      return {
        ok: false,
        status: 'prompt',
        message: `儲存 Android 推播裝置失敗：${error.message}`,
      };
    }

    saveStoredNativeFcmToken(fcmToken);

    return {
      ok: true,
      status: 'subscribed',
      message: '已成功開啟此 Android 裝置的 FCM 推播通知！',
    };
  } catch (err) {
    return {
      ok: false,
      status: 'prompt',
      message: `啟用 Android 推播時發生錯誤：${err instanceof Error ? err.message : '請稍後再試'}`,
    };
  }
}

/**
 * Inspects current device push capability and active subscription status (FCM on Android, Web Push on Web/PWA).
 */
export async function getDevicePushState(userId?: string): Promise<DevicePushState> {
  if (isNativePlatform()) {
    try {
      const permission = await PushNotifications.checkPermissions();
      if (permission.receive === 'denied') {
        return { status: 'denied', endpoint: null };
      }

      const cachedToken = readStoredNativeFcmToken();
      if (permission.receive === 'granted' && cachedToken) {
        if (!userId) {
          return { status: 'subscribed', endpoint: cachedToken };
        }
        const { data } = await supabase
          .from('device_tokens')
          .select('endpoint_or_token')
          .eq('user_id', userId)
          .eq('channel', 'fcm')
          .eq('endpoint_or_token', cachedToken)
          .maybeSingle();

        if (data?.endpoint_or_token) {
          return { status: 'subscribed', endpoint: data.endpoint_or_token };
        }
      }

      return { status: 'prompt', endpoint: null };
    } catch (err) {
      console.warn('[push/native] Failed to inspect native push permissions:', err);
      return { status: 'prompt', endpoint: null };
    }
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
 * Requests notification permission, subscribes to FCM (Android native) or Web Push (Web / iOS PWA),
 * and persists the device token into public.device_tokens.
 */
export async function enablePushForCurrentDevice(userId: string): Promise<EnablePushResult> {
  if (isNativePlatform()) {
    return enableNativeFcmPush(userId);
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
 * Unsubscribes the current device (FCM on Android native or Web Push on browser/PWA)
 * and removes its record from device_tokens.
 */
export async function disablePushForCurrentDevice(userId: string): Promise<EnablePushResult> {
  if (isNativePlatform()) {
    try {
      const cachedToken = readStoredNativeFcmToken();
      await PushNotifications.unregister().catch(() => {});

      if (cachedToken) {
        await supabase
          .from('device_tokens')
          .delete()
          .eq('user_id', userId)
          .eq('channel', 'fcm')
          .eq('endpoint_or_token', cachedToken);
      }
      clearStoredNativeFcmToken();

      return {
        ok: true,
        status: 'prompt',
        message: '已關閉此 Android 裝置的推播通知。',
      };
    } catch (err) {
      return {
        ok: false,
        status: 'prompt',
        message: `關閉 Android 推播時發生錯誤：${err instanceof Error ? err.message : '請稍後再試'}`,
      };
    }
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
 * Attaches a native Android notification tap listener so tapping an FCM notification navigates
 * directly to the target in-app route (e.g. `/events/:id`). Returns a cleanup function.
 */
export function subscribeNativePushNotificationClicks(onNavigate: (path: string) => void): () => void {
  if (!isNativePlatform()) {
    return () => {};
  }

  const handlePromise = PushNotifications.addListener(
    'pushNotificationActionPerformed',
    (action: ActionPerformed) => {
      const rawUrl = action.notification?.data?.url;
      if (typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
        onNavigate(rawUrl);
      }
    },
  );

  return () => {
    void handlePromise.then((handle) => handle.remove());
  };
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
