import type { LiveClassSession, TimetableView } from '../types';

/** Today's date as YYYY-MM-DD in the browser's own time zone (toISOString gave yesterday before 5:30 AM IST). */
export const localDateKey = (value: Date = new Date()): string => {
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${value.getFullYear()}-${month}-${day}`;
};

/** '17:00:00' -> '05:00 PM'. */
export const clockLabel = (value?: string | null): string => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  const hours = Number(match[1]);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const twelve = hours % 12 || 12;
  return `${String(twelve).padStart(2, '0')}:${match[2]} ${suffix}`;
};

/** One line for the timetable picker: time, batch, subject, teacher and whether it is online. */
export const timetableOptionLabel = (entry: Pick<TimetableView, 'start_time' | 'end_time' | 'class_name' | 'subject' | 'teacher_name' | 'session_mode'>): string =>
  [
    `${clockLabel(entry.start_time)} - ${clockLabel(entry.end_time)}`,
    entry.class_name,
    entry.subject,
    entry.teacher_name,
    entry.session_mode === 'online' ? 'Online' : 'Offline',
  ]
    .filter(Boolean)
    .join(' · ');

/** Online classes first, then by start time. */
export const sortTimetableForLive = <T extends Pick<TimetableView, 'start_time' | 'session_mode' | 'class_name'>>(entries: T[]): T[] =>
  [...entries].sort((a, b) => {
    const online = Number(b.session_mode === 'online') - Number(a.session_mode === 'online');
    if (online) return online;
    const time = String(a.start_time || '').localeCompare(String(b.start_time || ''));
    return time || String(a.class_name || '').localeCompare(String(b.class_name || ''));
  });

/** Time range of a session: its own times, else the timetable class times. */
export const sessionTimeLabel = (session: Pick<LiveClassSession, 'scheduled_start_at' | 'scheduled_end_at' | 'timetable_entry'>): string => {
  const fromIso = (value?: string | null) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase();
  };
  const start = fromIso(session.scheduled_start_at) || clockLabel(session.timetable_entry?.start_time);
  const end = fromIso(session.scheduled_end_at) || clockLabel(session.timetable_entry?.end_time);
  return start && end ? `${start} - ${end}` : start || end || 'Time not set';
};

export const STATUS_STYLES: Record<string, { label: string; pill: string; bar: string }> = {
  scheduled: { label: 'Scheduled', pill: 'bg-sky-100 text-sky-800', bar: 'border-l-sky-500' },
  live: { label: 'Live now', pill: 'bg-rose-600 text-white', bar: 'border-l-rose-500' },
  ended: { label: 'Ended', pill: 'bg-slate-200 text-slate-700', bar: 'border-l-slate-400' },
  cancelled: { label: 'Cancelled', pill: 'bg-amber-100 text-amber-800', bar: 'border-l-amber-500' },
};

/**
 * What a student should be told about: classes live right now, and classes scheduled for today
 * or tomorrow (by start time). Cancelled and ended classes are left out.
 */
export const pickLiveClassAlerts = <T extends Pick<LiveClassSession, 'status' | 'session_date' | 'scheduled_start_at'>>(
  sessions: T[],
  now: Date = new Date(),
): { live: T[]; upcoming: T[] } => {
  const today = localDateKey(now);
  const tomorrowDate = new Date(now);
  tomorrowDate.setDate(now.getDate() + 1);
  const tomorrow = localDateKey(tomorrowDate);
  const startOf = (item: T) => String(item.scheduled_start_at || `${item.session_date}T23:59`);
  const live = sessions.filter((item) => item.status === 'live');
  const upcoming = sessions
    .filter((item) => item.status === 'scheduled')
    .filter((item) => {
      const day = String(item.session_date || '').slice(0, 10);
      return day === today || day === tomorrow;
    })
    .sort((a, b) => startOf(a).localeCompare(startOf(b)));
  return { live, upcoming };
};
