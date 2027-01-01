import { Bell } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { INBOX_PATH } from '../constants';
import { useNotificationSession } from '../hooks/useNotificationSession';
import { useNotificationStore } from '../store';

type NotificationBellProps = {
  className?: string;
};

export function NotificationBell({ className = '' }: NotificationBellProps) {
  useNotificationSession();
  const navigate = useNavigate();
  const unreadCount = useNotificationStore((state) => state.unreadCount);

  const toneClasses = className || 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';

  return (
    <button
      type="button"
      onClick={() => navigate(INBOX_PATH)}
      className={`relative inline-flex h-10 w-10 items-center justify-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${toneClasses}`}
      aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
      title="Notifications"
    >
      <Bell className="h-5 w-5" />
      {unreadCount > 0 ? (
        <span className="absolute right-1 top-1 flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold leading-[18px] text-white">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      ) : null}
    </button>
  );
}

export default NotificationBell;
