import { useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';

import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService } from '@services/api';
import type { TimetableView } from '@types';
import { WEEK_DAYS, isEntryActiveOn, normalizeTime } from '@/utils/timetable';

const dateKey = (value: Date) =>
  `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;

const minutesOf = (time: string) => {
  const [h, m] = normalizeTime(time).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

const clock = (time: string) => {
  const [h, m] = normalizeTime(time).split(':').map(Number);
  if (Number.isNaN(h)) return time;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

/** Today's classes of the signed-in student (the server sends only their own batch). */
export default function TodayClasses() {
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRun = authReady && sessionReady && schoolContextReady && !!session;
  const schoolId = useEffectiveSchoolId();
  const [entries, setEntries] = useState<TimetableView[] | null>(null);
  const [hidden, setHidden] = useState(false);

  const now = new Date();
  const today = dateKey(now);
  const todayName = WEEK_DAYS[(now.getDay() + 6) % 7];

  useEffect(() => {
    if (!canRun) return;
    apiService.listTimetableEntries({ school_id: schoolId, range_start: today, range_end: today })
      .then((response) => setEntries(Array.isArray(response.data) ? response.data : []))
      .catch(() => setHidden(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRun, schoolId, today]);

  if (hidden) return null;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const todays = (entries || [])
    .filter((entry) => entry.day_of_week === todayName && isEntryActiveOn(entry, today))
    .sort((a, b) => minutesOf(a.start_time) - minutesOf(b.start_time));

  return (
    <section className="rounded-[1.75rem] border border-slate-200/70 bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
        <CalendarDays size={18} className="text-indigo-600" /> Today's classes
      </h2>
      {entries === null ? (
        <div className="mt-4 h-16 animate-pulse rounded-2xl bg-slate-100" />
      ) : todays.length === 0 ? (
        <p className="mt-4 rounded-2xl bg-slate-50 px-4 py-5 text-center text-sm text-slate-500">No classes today.</p>
      ) : (
        <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
          {todays.map((entry) => {
            const start = minutesOf(entry.start_time);
            const end = minutesOf(entry.end_time);
            const isNow = start <= nowMinutes && nowMinutes < end;
            const done = end <= nowMinutes;
            return (
              <div
                key={entry.id}
                className={`min-w-[11rem] shrink-0 rounded-2xl border px-4 py-3 ${
                  isNow ? 'border-emerald-300 bg-emerald-50' : done ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-indigo-100 bg-indigo-50/60'
                }`}
              >
                <p className="text-xs font-semibold text-slate-500">{clock(entry.start_time)} – {clock(entry.end_time)}</p>
                <p className="mt-1 truncate text-base font-bold text-slate-900">{entry.subject || 'Class'}</p>
                <p className="truncate text-sm text-slate-600">
                  {entry.teacher_name || ''}
                  {entry.room_name ? ` · Room ${entry.room_name}` : ''}
                  {entry.session_mode === 'online' ? ' · Online' : ''}
                </p>
                {isNow ? <span className="mt-2 inline-block rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white">Now</span> : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
