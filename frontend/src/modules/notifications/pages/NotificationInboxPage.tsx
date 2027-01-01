import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Loader2,
  Megaphone,
  RefreshCw,
  Settings2,
  ShieldAlert,
} from 'lucide-react';

import { useAuthStore } from '@store/auth';
import { notificationApi } from '../client';
import {
  ADMIN_PATH,
  INBOX_PATH,
  MAX_BODY_LENGTH,
  MAX_TITLE_LENGTH,
  UNREAD_POLL_INTERVAL_MS,
} from '../constants';
import { useNotificationSession } from '../hooks/useNotificationSession';
import {
  disableBrowserPush,
  enableBrowserPush,
  getCurrentPushSubscription,
  getNotificationPermission,
  isPushSupported,
  showTestNotification,
} from '../push';
import { useNotificationStore } from '../store';
import type { InboxItem, PreferenceItem } from '../types';
import {
  categoryBadgeClass,
  categoryLabel,
  extractErrorMessage,
  formatDateTime,
  isUrgentPriority,
  priorityBadgeClass,
  priorityLabel,
  safeActionUrl,
  timeAgoLabel,
  truncateText,
} from '../utils';

type TabKey = 'inbox' | 'preferences';

const PAGE_SIZE = 20;

export function NotificationInboxPage() {
  useNotificationSession();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const setUnreadCount = useNotificationStore((state) => state.setUnreadCount);
  const unreadCount = useNotificationStore((state) => state.unreadCount);
  const inboxVersion = useNotificationStore((state) => state.inboxVersion);
  const [tab, setTab] = useState<TabKey>('inbox');

  const [items, setItems] = useState<InboxItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [preferences, setPreferences] = useState<PreferenceItem[]>([]);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  const [pushSupported, setPushSupported] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [permission, setPermission] = useState<string>('default');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);

  const loadInbox = useCallback(async (options: { unreadOnly?: boolean; append?: boolean; before?: string | null } = {}) => {
    const onlyUnread = options.unreadOnly ?? unreadOnly;
    if (options.append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const response = await notificationApi.getInbox({
        limit: PAGE_SIZE,
        before: options.before || undefined,
        unread_only: onlyUnread,
      });
      const nextItems = response.items || [];
      setItems((current) => (options.append ? [...current, ...nextItems] : nextItems));
      setCursor(response.next_cursor || null);
      setHasMore(Boolean(response.next_cursor));
      setUnreadCount(response.unread_count || 0);
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not load your notifications'));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [setUnreadCount, unreadOnly]);

  const seenInboxVersion = useRef(inboxVersion);
  useEffect(() => {
    if (inboxVersion <= seenInboxVersion.current) return;
    seenInboxVersion.current = inboxVersion;
    if (!loadingMore) loadInbox({ unreadOnly });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inboxVersion]);

  useEffect(() => {
    loadInbox({ unreadOnly: false });
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && !loadingMore) {
        notificationApi.getUnreadCount().then((response) => {
          setUnreadCount(response.unread_count || 0);
        }).catch(() => undefined);
      }
    }, UNREAD_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setPushSupported(isPushSupported());
    setPermission(getNotificationPermission());
    getCurrentPushSubscription().then((subscription) => {
      setPushActive(Boolean(subscription));
    }).catch(() => setPushActive(false));
  }, []);

  useEffect(() => {
    if (tab !== 'preferences' || prefsLoaded) return;
    setPrefsLoading(true);
    setPushError(null);
    notificationApi.getPreferences().then((response) => {
      setPreferences(response.preferences || []);
      setPrefsLoaded(true);
    }).catch((requestError) => {
      setPushError(extractErrorMessage(requestError, 'Could not load notification preferences'));
    }).finally(() => setPrefsLoading(false));
  }, [prefsLoaded, tab]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const openItem = (item: InboxItem) => {
    const target = safeActionUrl(item.action_url);
    if (target && target.startsWith('/')) navigate(target);
    else if (target) window.open(target, '_blank', 'noopener,noreferrer');
  };

  const handleItemClick = async (item: InboxItem) => {
    setBusyId(item.id);
    try {
      if (!item.is_read) {
        const response = await notificationApi.markRead(item.id);
        setItems((current) =>
          current.map((entry) =>
            entry.id === item.id
              ? { ...entry, is_read: true, read_at: new Date().toISOString() }
              : entry
          )
        );
        setUnreadCount(response.unread_count || 0);
      }
      openItem(item);
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not update this notification'));
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAll = async () => {
    if (markingAll) return;
    setMarkingAll(true);
    setError(null);
    try {
      const response = await notificationApi.markAllRead();
      const now = new Date().toISOString();
      setItems((current) =>
        unreadOnly
          ? []
          : current.map((entry) => (entry.is_read ? entry : { ...entry, is_read: true, read_at: now }))
      );
      setUnreadCount(response.unread_count || 0);
      setNotice(response.updated ? `Marked ${response.updated} notification${response.updated === 1 ? '' : 's'} as read` : 'You are all caught up');
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not mark notifications as read'));
    } finally {
      setMarkingAll(false);
    }
  };

  const toggleUnreadOnly = () => {
    const next = !unreadOnly;
    setUnreadOnly(next);
    loadInbox({ unreadOnly: next });
  };

  const refreshAll = () => {
    loadInbox({ unreadOnly });
    if (prefsLoaded) {
      notificationApi.getPreferences().then((response) => setPreferences(response.preferences || [])).catch(() => undefined);
    }
  };

  const updatePreference = (category: string, field: 'in_app_enabled' | 'push_enabled', value: boolean) => {
    setPreferences((current) =>
      current.map((entry) =>
        entry.category === category && !entry.locked ? { ...entry, [field]: value } : entry
      )
    );
  };

  const savePreferences = async () => {
    setPrefsSaving(true);
    setPushError(null);
    try {
      const response = await notificationApi.updatePreferences(
        preferences.map((entry) => ({
          category: entry.category,
          in_app_enabled: entry.locked ? true : entry.in_app_enabled,
          push_enabled: entry.locked ? true : entry.push_enabled,
        }))
      );
      setPreferences(response.preferences || preferences);
      setNotice('Preferences saved');
    } catch (requestError) {
      setPushError(extractErrorMessage(requestError, 'Could not save preferences'));
    } finally {
      setPrefsSaving(false);
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushError(null);
    setPushMessage(null);
    try {
      await enableBrowserPush();
      setPushActive(true);
      setPermission(getNotificationPermission());
      setPushMessage('Browser notifications are on for this device');
    } catch (requestError) {
      setPushError(extractErrorMessage(requestError, 'Could not turn on browser notifications'));
      setPermission(getNotificationPermission());
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushError(null);
    setPushMessage(null);
    try {
      await disableBrowserPush();
      setPushActive(false);
      setPushMessage('Browser notifications are off for this device');
    } catch (requestError) {
      setPushError(extractErrorMessage(requestError, 'Could not turn off browser notifications'));
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    setPushBusy(true);
    setPushError(null);
    try {
      await showTestNotification();
      setPushMessage('Test notification sent');
    } catch (requestError) {
      setPushError(extractErrorMessage(requestError, 'Could not show a test notification'));
    } finally {
      setPushBusy(false);
    }
  };

  const displayName = user?.full_name || user?.email || 'there';

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">Notifications</p>
            <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 sm:text-3xl">Your notification centre</h1>
            <p className="mt-1 text-sm text-slate-500">Hello {displayName}, here is what your school wants you to know.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm transition hover:bg-slate-100"
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
            {tab === 'inbox' ? (
              <button
                type="button"
                onClick={handleMarkAll}
                disabled={markingAll || unreadCount === 0}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {markingAll ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}
                Mark all read
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3 border-b border-slate-200">
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setTab('inbox')}
              className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                tab === 'inbox' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Bell className="h-4 w-4" /> Inbox
              {unreadCount > 0 ? (
                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">{unreadCount}</span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setTab('preferences')}
              className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                tab === 'preferences' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Settings2 className="h-4 w-4" /> Preferences
            </button>
          </div>
          <button
            type="button"
            onClick={() => navigate(ADMIN_PATH)}
            className="mb-2 hidden text-sm font-medium text-indigo-600 hover:text-indigo-800 sm:inline-flex"
          >
            Notification admin
          </button>
        </div>

        {notice ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        ) : null}
        {error ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {tab === 'inbox' ? (
          <div className="mt-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={toggleUnreadOnly}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Show unread only
              </label>
              <span className="text-xs text-slate-400">{items.length} loaded</span>
            </div>

            {loading ? (
              <div className="space-y-3">
                {[0, 1, 2].map((key) => (
                  <div key={key} className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                  <Megaphone className="h-7 w-7" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900">
                  {unreadOnly ? 'No unread notifications' : 'No notifications yet'}
                </h2>
                <p className="mt-1 max-w-sm text-sm text-slate-500">
                  {unreadOnly
                    ? 'You have read everything in your inbox.'
                    : 'School updates, fee reminders, exam news and emergencies will appear here.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {items.map((item) => {
                  const urgent = isUrgentPriority(item.priority);
                  const busy = busyId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleItemClick(item)}
                      className={`block w-full rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-indigo-300 hover:shadow-md ${
                        item.is_read ? 'border-slate-200' : 'border-indigo-200 ring-1 ring-indigo-100'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`mt-1.5 h-2.5 w-2.5 flex-none rounded-full ${
                            item.is_read ? 'bg-slate-200' : urgent ? 'bg-rose-500' : 'bg-indigo-500'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${categoryBadgeClass(item.category)}`}>
                              {categoryLabel(item.category)}
                            </span>
                            {item.priority !== 'normal' ? (
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${priorityBadgeClass(item.priority)}`}>
                                {priorityLabel(item.priority)}
                              </span>
                            ) : null}
                            <span className="text-xs text-slate-400">{timeAgoLabel(item.published_at || item.created_at)}</span>
                            {!item.is_read ? (
                              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">New</span>
                            ) : null}
                          </div>
                          <h3 className={`mt-1.5 text-base ${item.is_read ? 'font-medium text-slate-800' : 'font-bold text-slate-900'}`}>
                            {item.title}
                          </h3>
                          <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                            {truncateText(item.body, 360)}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                            <span>From {item.sender_name || 'School'}</span>
                            {item.published_at ? <span>{formatDateTime(item.published_at)}</span> : null}
                            {item.action_url ? <span className="font-medium text-indigo-600">Open link</span> : null}
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          </div>
                        </div>
                        {item.is_read && item.read_at ? (
                          <span className="hidden items-center gap-1 text-[11px] text-slate-400 sm:inline-flex">
                            <Check className="h-3.5 w-3.5" /> Read
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
                {hasMore ? (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => loadInbox({ append: true, before: cursor, unreadOnly })}
                      disabled={loadingMore}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
                    >
                      {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Load more
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Choose what reaches you</h2>
                  <p className="mt-0.5 text-sm text-slate-500">Emergency alerts are always delivered and cannot be turned off.</p>
                </div>
              </div>
              {prefsLoading ? (
                <div className="mt-4 space-y-3">
                  {[0, 1, 2].map((key) => (
                    <div key={key} className="h-12 animate-pulse rounded-xl bg-slate-100" />
                  ))}
                </div>
              ) : (
                <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
                  <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <span>Category</span>
                    <span className="w-16 text-center">In-app</span>
                    <span className="w-16 text-center">Browser</span>
                  </div>
                  {preferences.map((pref) => (
                    <div key={pref.category} className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-t border-slate-100 px-4 py-3">
                      <div>
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${categoryBadgeClass(pref.category)}`}>
                          {categoryLabel(pref.category)}
                        </span>
                        {pref.locked ? <span className="ml-2 text-[11px] text-slate-400">Always on</span> : null}
                      </div>
                      <label className="flex w-16 justify-center">
                        <input
                          type="checkbox"
                          checked={pref.locked ? true : pref.in_app_enabled}
                          disabled={pref.locked}
                          onChange={(event) => updatePreference(pref.category, 'in_app_enabled', event.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
                          aria-label={`${categoryLabel(pref.category)} in-app notifications`}
                        />
                      </label>
                      <label className="flex w-16 justify-center">
                        <input
                          type="checkbox"
                          checked={pref.locked ? true : pref.push_enabled}
                          disabled={pref.locked}
                          onChange={(event) => updatePreference(pref.category, 'push_enabled', event.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
                          aria-label={`${categoryLabel(pref.category)} browser notifications`}
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  onClick={savePreferences}
                  disabled={prefsSaving || prefsLoading || preferences.length === 0}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
                >
                  {prefsSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  Save preferences
                </button>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <BellRing className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Browser notifications</h2>
                  <p className="text-xs text-slate-500">Get alerts even when this tab is in the background.</p>
                </div>
              </div>

              {!pushSupported ? (
                <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
                  This browser does not support push notifications. You will still see everything in your in-app inbox.
                </p>
              ) : (
                <>
                  <div className="mt-4 space-y-2 rounded-xl border border-slate-100 bg-slate-50 p-3 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Permission</span>
                      <span className="font-medium text-slate-800">
                        {permission === 'granted' ? 'Allowed' : permission === 'denied' ? 'Blocked in browser' : 'Not asked yet'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">This device</span>
                      <span className={`font-medium ${pushActive ? 'text-emerald-700' : 'text-slate-700'}`}>
                        {pushActive ? 'Subscribed' : 'Not subscribed'}
                      </span>
                    </div>
                  </div>

                  {permission === 'denied' ? (
                    <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Notifications are blocked for this site. Allow them in your browser settings, then try again.
                    </p>
                  ) : null}

                  <div className="mt-4 flex flex-wrap gap-2">
                    {pushActive ? (
                      <>
                        <button
                          type="button"
                          onClick={handleDisablePush}
                          disabled={pushBusy}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
                        >
                          {pushBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                          Turn off on this device
                        </button>
                        <button
                          type="button"
                          onClick={handleTestPush}
                          disabled={pushBusy}
                          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
                        >
                          Send test
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={handleEnablePush}
                        disabled={pushBusy}
                        className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
                      >
                        {pushBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />}
                        Turn on browser notifications
                      </button>
                    )}
                  </div>
                </>
              )}

              {pushMessage ? (
                <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{pushMessage}</p>
              ) : null}
              {pushError ? (
                <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{pushError}</p>
              ) : null}
              <p className="mt-4 text-[11px] leading-relaxed text-slate-400">
                You can subscribe on up to 10 devices. Notifications appear only while the school has published them to you. Max title {MAX_TITLE_LENGTH}, body {MAX_BODY_LENGTH} characters in admin.
              </p>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

export const NOTIFICATION_INBOX_ROUTE = INBOX_PATH;
export default NotificationInboxPage;
