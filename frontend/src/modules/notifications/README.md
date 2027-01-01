# Notifications Module (Frontend)

Independent notification centre for the School ERP: an in-app inbox, browser Web Push
subscriptions, user preferences, and a manager console for composing, scheduling and
tracking school notifications.

Everything lives inside `frontend/src/modules/notifications/` plus the static service worker
`frontend/public/notification-sw.js`. Nothing outside this module is modified by the module
itself.

## Contents

- `types.ts` — shared API types.
- `constants.ts` — categories, priorities, labels, limits, paths.
- `utils.ts` — pure helpers (labels, audience validation/summary, URL safety, relative time, VAPID key decoding).
- `client.ts` — dedicated axios instance mirroring the app's auth/session/school headers and typed API calls.
- `push.ts` — service worker registration, permission request, push subscribe/unsubscribe, test notification.
- `store.ts` — zustand store for `/me` and unread count.
- `hooks/useNotificationSession.ts` — loads `/me`, polls the unread count every 30s and on focus/visibility.
- `components/NotificationBell.tsx` — header bell with unread badge; clicking opens the inbox.
- `pages/NotificationInboxPage.tsx` — inbox (all/unread, load more, mark read, mark all) and preferences (in-app + browser push per category, device push controls).
- `pages/NotificationAdminPage.tsx` — compose (draft/schedule/publish now), history (edit/publish/cancel/retry), templates, activity log.
- `frontend/public/notification-sw.js` — service worker handling `push`, `notificationclick` and `pushsubscriptionchange`.

## Wiring (requires approval before editing app files)

The backend router is intentionally not mounted yet and these pages are intentionally not
routed yet. To activate the module, an approver should add:

1. `backend/app/main.py`: mount `app.modules.notifications.router.router`.
2. `frontend/src/App.tsx`: add routes
   - `/notifications` -> `<NotificationInboxPage />`
   - `/notifications/admin` -> `<NotificationAdminPage />`
   inside the authenticated layout / protected route, matching existing route conventions.
3. `frontend/src/components/Layout.tsx`: render `<NotificationBell />` in the authenticated header.
4. Ensure `frontend/public/notification-sw.js` is served at `/notification-sw.js` (Vite copies `public/` to the build root).
5. Run `supabase/migrations/20270101_081_notification_hub.sql` (additive only) on the target database.
6. Optionally run the scheduler `python -m app.modules.notifications.worker --loop --interval 30` for scheduled notifications; the API also processes due schedules lazily (throttled to 30s) on `/me`, `/inbox*` and `/campaigns` reads.

## Browser Push notes

- VAPID keys are generated automatically and stored by the backend (`notification_push_settings`).
  Optional env overrides: `NOTIFICATION_VAPID_PUBLIC_KEY`, `NOTIFICATION_VAPID_PRIVATE_KEY`,
  `NOTIFICATION_VAPID_SUBJECT`.
- Users can subscribe up to 10 devices; the backend validates push service hosts and prunes older subscriptions.
- `NotificationBell` must be rendered once in an authenticated shell; the inbox and admin pages also call `useNotificationSession` (idempotent).

## Events (for other backend modules, when approved)

Call `app.modules.notifications.events.ingest_event(school_id, payload, actor=...)` with
`event_type` in `fee.reminder | attendance.absent | exam.published | meeting.scheduled`,
a stable `idempotency_key`, and an optional `payload` (title/body/category/priority/action_url/audience).
