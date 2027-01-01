import { useEffect } from 'react';

import { useAuthStore } from '@store/auth';
import { usePlatformAdminSchoolStore } from '@store/platformAdminSchool';
import { UNREAD_POLL_INTERVAL_MS } from '../constants';
import { recoverPushSubscription } from '../push';
import { useNotificationStore } from '../store';

const isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
let recoverInFlight: Promise<boolean> | null = null;

const recoverPushOnce = (): void => {
  if (recoverInFlight) return;
  recoverInFlight = recoverPushSubscription().finally(() => {
    recoverInFlight = null;
  });
};

export const useNotificationSession = (): void => {
  const token = useAuthStore((state) => state.token);
  const refreshToken = useAuthStore((state) => state.refresh_token);
  const userId = useAuthStore((state) => state.user?.id || '');
  const activeSchoolId = usePlatformAdminSchoolStore((state) => state.activeSchoolId || '');
  const isAuthenticated = Boolean(token || refreshToken) && Boolean(userId);

  useEffect(() => {
    const store = useNotificationStore.getState();
    if (!isAuthenticated) {
      store.reset();
      return undefined;
    }

    let cancelled = false;
    let inFlight = false;
    store.reset();
    store.refreshMe().catch(() => undefined);
    recoverPushOnce();

    const tick = async () => {
      if (cancelled || inFlight || !isVisible()) return;
      if (!useAuthStore.getState().isLoggedIn()) return;
      inFlight = true;
      try {
        await useNotificationStore.getState().refreshUnread();
      } catch {
        // transient polling failures are ignored until the next tick
      } finally {
        inFlight = false;
      }
    };

    const intervalId = window.setInterval(tick, UNREAD_POLL_INTERVAL_MS);
    const onFocus = () => { tick(); };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    const onWorkerMessage = (event: MessageEvent) => {
      const payload = event?.data;
      if (!payload || payload.source !== 'notification-sw') return;
      if (payload.type === 'subscription-change') recoverPushOnce();
      if (payload.type === 'notification-click' || payload.type === 'push-received') tick();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    }

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onWorkerMessage);
      }
    };
  }, [isAuthenticated, token, refreshToken, userId, activeSchoolId]);
};

export default useNotificationSession;
