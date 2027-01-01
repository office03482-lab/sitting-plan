import {
  DEFAULT_ACTION_URL,
  PUSH_ENABLED_STORAGE_KEY,
  SERVICE_WORKER_PATH,
  SERVICE_WORKER_SCOPE,
} from './constants';
import { notificationApi } from './client';
import { deviceLabel, extractErrorMessage, urlBase64ToUint8Array } from './utils';
import type { PushPublicKeyResponse } from './types';

export const isPushSupported = (): boolean =>
  typeof window !== 'undefined'
  && typeof navigator !== 'undefined'
  && 'serviceWorker' in navigator
  && 'PushManager' in window
  && 'Notification' in window;

export const getNotificationPermission = (): NotificationPermission | 'unsupported' => {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
};

export const registerNotificationWorker = async (): Promise<ServiceWorkerRegistration> => {
  if (!isPushSupported()) {
    throw new Error('This browser does not support browser notifications');
  }
  const existing = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_SCOPE);
  if (existing) return existing;
  return navigator.serviceWorker.register(SERVICE_WORKER_PATH, { scope: SERVICE_WORKER_SCOPE });
};

const subscriptionToPayload = (subscription: PushSubscription) => {
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) {
    throw new Error('The browser did not share complete push subscription details');
  }
  return {
    endpoint: json.endpoint,
    keys: { p256dh, auth },
    device_label: deviceLabel(),
  };
};

export const getCurrentPushSubscription = async (): Promise<PushSubscription | null> => {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_SCOPE);
  if (!registration) return null;
  return registration.pushManager.getSubscription();
};

export const enableBrowserPush = async (): Promise<PushPublicKeyResponse> => {
  if (!isPushSupported()) {
    throw new Error('This browser does not support browser notifications');
  }
  const publicKey = await notificationApi.getPushPublicKey();
  if (!publicKey.public_key) {
    throw new Error('Browser notifications are not configured yet');
  }
  if (Notification.permission === 'denied') {
    throw new Error('Browser notifications are blocked. Allow them in your browser site settings and try again.');
  }
  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted');
  }
  await registerNotificationWorker();
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey.public_key) as BufferSource,
      });
    } catch (error) {
      throw new Error(extractErrorMessage(error, 'Could not turn on browser notifications'));
    }
  }
  await notificationApi.savePushSubscription(subscriptionToPayload(subscription));
  try {
    window.localStorage.setItem(PUSH_ENABLED_STORAGE_KEY, '1');
  } catch {
    // storage may be unavailable in private mode; recovery simply stays disabled
  }
  return publicKey;
};

export const disableBrowserPush = async (): Promise<void> => {
  if (!isPushSupported()) return;
  const subscription = await getCurrentPushSubscription();
  if (!subscription) {
    try {
      window.localStorage.removeItem(PUSH_ENABLED_STORAGE_KEY);
    } catch {
      // ignore storage failures
    }
    return;
  }
  try {
    await notificationApi.unsubscribePush(subscription.endpoint);
  } finally {
    try {
      await subscription.unsubscribe();
    } finally {
      try {
        window.localStorage.removeItem(PUSH_ENABLED_STORAGE_KEY);
      } catch {
        // ignore storage failures
      }
    }
  }
};

export const recoverPushSubscription = async (): Promise<boolean> => {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  let enabled = false;
  try {
    enabled = window.localStorage.getItem(PUSH_ENABLED_STORAGE_KEY) === '1';
  } catch {
    enabled = false;
  }
  if (!enabled) return false;
  try {
    const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_SCOPE);
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    if (!subscription) {
      await enableBrowserPush();
      return true;
    }
    await notificationApi.savePushSubscription(subscriptionToPayload(subscription));
    return true;
  } catch {
    return false;
  }
};

export const showTestNotification = async (): Promise<void> => {
  if (!isPushSupported() || Notification.permission !== 'granted') {
    throw new Error('Turn on browser notifications first');
  }
  const registration = await registerNotificationWorker();
  await registration.showNotification('Notifications are on', {
    body: 'You will now see school updates here even when this tab is in the background.',
    tag: 'notification-test',
    data: { url: DEFAULT_ACTION_URL },
  });
};
