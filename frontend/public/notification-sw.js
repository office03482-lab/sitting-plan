/* Notification service worker: displays Web Push notifications and handles clicks. */
/* eslint-disable no-restricted-globals */

const DEFAULT_URL = '/notifications';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    payload = { title: 'School notification', body: event.data ? event.data.text() : '' };
  }
  const title = payload.title || 'School notification';
  const options = {
    body: payload.body || '',
    tag: payload.tag || undefined,
    data: payload.data || {},
    requireInteraction: Boolean(payload.requireInteraction),
    icon: payload.icon || undefined,
    badge: payload.badge || undefined,
  };
  event.waitUntil(
    self.registration.showNotification(title, options).then(() => {
      return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => {
          client.postMessage({ source: 'notification-sw', type: 'push-received' });
        });
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = typeof data.url === 'string' && data.url ? data.url : DEFAULT_URL;
  const absolute = new URL(target, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      clients.forEach((client) => {
        client.postMessage({ source: 'notification-sw', type: 'notification-click' });
      });
      const matching = clients.find((client) => client.url === absolute && 'focus' in client);
      if (matching) return matching.focus();
      return self.clients.openWindow(absolute);
    })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      clients.forEach((client) => {
        client.postMessage({ source: 'notification-sw', type: 'subscription-change' });
      });
    })
  );
});
