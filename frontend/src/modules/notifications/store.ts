import { create } from 'zustand';

import { notificationApi } from './client';
import type { MeResponse } from './types';

type NotificationState = {
  me: MeResponse | null;
  unreadCount: number;
  inboxVersion: number;
  loading: boolean;
  ready: boolean;
  error: string | null;
  setMe: (me: MeResponse | null) => void;
  setUnreadCount: (unreadCount: number) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  refreshUnread: () => Promise<number>;
  refreshMe: () => Promise<MeResponse | null>;
  reset: () => void;
};

export const useNotificationStore = create<NotificationState>((set, get) => ({
  me: null,
  unreadCount: 0,
  inboxVersion: 0,
  loading: false,
  ready: false,
  error: null,

  setMe: (me) => set({ me }),
  setUnreadCount: (unreadCount) => set({ unreadCount: Math.max(0, Number(unreadCount) || 0) }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),

  refreshUnread: async () => {
    try {
      const response = await notificationApi.getUnreadCount();
      const count = Math.max(0, Number(response?.unread_count) || 0);
      const previous = get().unreadCount;
      set({
        unreadCount: count,
        ready: true,
        error: null,
        ...(count > previous ? { inboxVersion: get().inboxVersion + 1 } : {}),
      });
      return count;
    } catch (error) {
      set({ ready: true });
      throw error;
    }
  },

  refreshMe: async () => {
    set({ loading: true });
    try {
      const me = await notificationApi.getMe();
      const count = Math.max(0, Number(me?.unread_count) || 0);
      set({ me, unreadCount: count, ready: true, error: null, loading: false });
      return me;
    } catch (error) {
      set({ loading: false, ready: true });
      const message = error instanceof Error ? error.message : 'Could not load notifications';
      set({ error: message });
      return get().me;
    }
  },

  reset: () =>
    set({
      me: null,
      unreadCount: 0,
      inboxVersion: 0,
      loading: false,
      ready: false,
      error: null,
    }),
}));

export default useNotificationStore;
