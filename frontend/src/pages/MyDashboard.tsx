import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  Clock3,
  FileQuestion,
  GraduationCap,
  Hotel,
  LayoutGrid,
  MonitorPlay,
  Package,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { usePlatformAdminSchoolStore } from '@store/platformAdminSchool';
import { apiService } from '@services/api';
import type { DayOfWeek, TimetableView } from '@types';
import { WEEK_DAYS, isEntryActiveOn, normalizeTime } from '@/utils/timetable';

/**
 * Home page for teachers and non-teaching staff: who they are, today's classes (teachers),
 * and one tile for every part of the app their role opens.
 */

type Tool = {
  key: string;
  title: string;
  text: string;
  path: string;
  permissions: string[];
  icon: LucideIcon;
  tone: string;
};

const TOOLS: Tool[] = [
  { key: 'attendance', title: 'Attendance', text: 'Mark and check attendance', path: '/attendance-management', permissions: ['attendance', 'attendance.student', 'attendance.overview', 'attendance.staff'], icon: UserCheck, tone: 'from-emerald-500 to-teal-600' },
  { key: 'timetable', title: 'Time Table', text: 'Your classes for the week', path: '/timetable', permissions: ['timetable', 'timetable.view'], icon: CalendarDays, tone: 'from-indigo-500 to-violet-600' },
  { key: 'courses', title: 'Courses', text: 'Lessons and study material', path: '/courses', permissions: ['lms.view', 'lms.manage'], icon: BookOpen, tone: 'from-sky-500 to-cyan-600' },
  { key: 'assignments', title: 'Assignments', text: 'Give and check homework', path: '/assignments', permissions: ['lms.assignments'], icon: ClipboardCheck, tone: 'from-amber-500 to-orange-600' },
  { key: 'question-bank', title: 'Question Bank', text: 'Questions for your tests', path: '/question-bank', permissions: ['online_tests', 'online_tests.manage'], icon: FileQuestion, tone: 'from-fuchsia-500 to-pink-600' },
  { key: 'online-tests', title: 'Online Tests', text: 'Tests, results and grading', path: '/online-tests', permissions: ['online_tests', 'online_tests.view', 'online_tests.manage', 'online_tests.grade', 'online_tests.reports'], icon: GraduationCap, tone: 'from-violet-500 to-purple-600' },
  { key: 'offline-exams', title: 'Offline Exams', text: 'Exam schedule and marks', path: '/offline-exams', permissions: ['offline_exams', 'offline_exams.view', 'offline_exams.manage', 'offline_exams.reports'], icon: CalendarClock, tone: 'from-rose-500 to-red-600' },
  { key: 'live-classes', title: 'Live Classes', text: 'Online class sessions', path: '/live-classes', permissions: ['live_classes.view', 'live_classes.manage', 'live_classes.join'], icon: MonitorPlay, tone: 'from-cyan-500 to-blue-600' },
  { key: 'seating', title: 'Seating Plans', text: 'Exam rooms and seats', path: '/seating/plans', permissions: ['admin_office.seating_plans', 'admin_office.seating_generation'], icon: LayoutGrid, tone: 'from-slate-600 to-slate-800' },
  { key: 'students', title: 'Students', text: 'Student records', path: '/students/directory', permissions: ['admin_office.students'], icon: Users, tone: 'from-blue-500 to-indigo-600' },
  { key: 'fees', title: 'Fee Management', text: 'Fees and payments', path: '/edupay', permissions: ['edupay', 'edupay.dashboard', 'edupay.fees', 'edupay.payments'], icon: Wallet, tone: 'from-green-500 to-emerald-600' },
  { key: 'inventory', title: 'Inventory', text: 'Stock and materials', path: '/inventory', permissions: ['inventory'], icon: Package, tone: 'from-orange-500 to-amber-600' },
  { key: 'hostel', title: 'Hostel', text: 'Rooms and allocations', path: '/hostels', permissions: ['admin_office.hostels'], icon: Hotel, tone: 'from-teal-500 to-emerald-700' },
  { key: 'access', title: 'Users & Access', text: 'Logins and roles', path: '/admin/portal-access', permissions: ['admin_office.access_control'], icon: ShieldCheck, tone: 'from-slate-500 to-slate-700' },
];

const DAY_NAMES: Record<DayOfWeek, string> = {
  monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday',
};

const dateKey = (value: Date) =>
  `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;

const clock = (time: string) => {
  const [h, m] = normalizeTime(time).split(':').map(Number);
  if (Number.isNaN(h)) return time;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

const minutesOf = (time: string) => {
  const [h, m] = normalizeTime(time).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

const greeting = (hour: number) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening');

const ROLE_LABELS: Record<string, string> = {
  teacher: 'Teacher',
  staff: 'Staff',
  store_manager: 'Store Manager',
  viewer: 'Viewer',
  admin: 'Admin',
};

export default function MyDashboard() {
  const { user, canAccess, authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRun = authReady && sessionReady && schoolContextReady && !!session;
  const schoolId = useEffectiveSchoolId();
  const schoolName = usePlatformAdminSchoolStore((state) => state.schoolBranding?.portal_name || state.activeSchoolName) || '';
  const now = new Date();
  const todayKey = dateKey(now);
  const todayName = WEEK_DAYS[(now.getDay() + 6) % 7];

  const tools = useMemo(() => TOOLS.filter((tool) => canAccess({ permissions: tool.permissions })), [canAccess]);
  const isTeacher = user?.role === 'teacher';
  const seesTimetable = isTeacher && canAccess({ permissions: ['timetable', 'timetable.view'] });

  const [weekEntries, setWeekEntries] = useState<TimetableView[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(seesTimetable);
  const [classesError, setClassesError] = useState('');

  useEffect(() => {
    if (!canRun || !seesTimetable) return;
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    setLoadingClasses(true);
    // A teacher's login only ever receives the classes of their own teacher record.
    apiService.listTimetableEntries({ school_id: schoolId, range_start: dateKey(monday), range_end: dateKey(sunday) })
      .then((response) => {
        setWeekEntries(Array.isArray(response.data) ? response.data : []);
        setClassesError('');
      })
      .catch(() => setClassesError('Your classes could not be loaded right now.'))
      .finally(() => setLoadingClasses(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRun, seesTimetable, schoolId]);

  const weekDates = useMemo(() => {
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return Object.fromEntries(WEEK_DAYS.map((day, index) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + index);
      return [day, dateKey(date)];
    })) as Record<DayOfWeek, string>;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayKey]);

  const activeWeek = weekEntries.filter((entry) => isEntryActiveOn(entry, weekDates[entry.day_of_week]));
  const today = activeWeek
    .filter((entry) => entry.day_of_week === todayName)
    .sort((a, b) => minutesOf(a.start_time) - minutesOf(b.start_time));
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const current = today.find((entry) => minutesOf(entry.start_time) <= nowMinutes && nowMinutes < minutesOf(entry.end_time));
  const next = today.find((entry) => minutesOf(entry.start_time) > nowMinutes);
  const minutesToNext = next ? minutesOf(next.start_time) - nowMinutes : null;

  const roleLabel = ROLE_LABELS[user?.role || ''] || 'Staff';
  const firstName = (user?.full_name || user?.username || 'there').split(' ')[0];

  return (
    <div className="min-h-full bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40 p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <section className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-indigo-700 via-violet-700 to-fuchsia-600 p-6 text-white shadow-lg md:p-8">
          <div className="pointer-events-none absolute -right-12 -top-16 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-20 left-1/3 h-48 w-48 rounded-full bg-fuchsia-300/20 blur-2xl" />
          <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/75">{schoolName || 'Your school'}</p>
              <h1 className="mt-2 text-2xl font-bold md:text-3xl">{greeting(now.getHours())}, {firstName}</h1>
              <p className="mt-1.5 text-sm text-white/85">
                {now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm font-semibold ring-1 ring-white/30">
                <Sparkles size={15} /> {roleLabel}
              </span>
            </div>
          </div>
        </section>

        {seesTimetable ? (
          <>
            <section className="grid gap-3 sm:grid-cols-3">
              {[
                { label: 'Classes today', value: loadingClasses ? '…' : String(today.length), tone: 'from-indigo-500 to-violet-600', icon: CalendarDays },
                { label: 'Classes this week', value: loadingClasses ? '…' : String(activeWeek.length), tone: 'from-sky-500 to-cyan-600', icon: LayoutGrid },
                {
                  label: current ? 'In class now' : 'Next class',
                  value: loadingClasses ? '…' : current ? `till ${clock(current.end_time)}` : minutesToNext !== null ? (minutesToNext < 60 ? `in ${minutesToNext} min` : clock(next!.start_time)) : 'None today',
                  tone: 'from-emerald-500 to-teal-600',
                  icon: Clock3,
                },
              ].map((card) => (
                <div key={card.label} className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${card.tone} p-5 text-white shadow-md`}>
                  <card.icon size={60} className="absolute -right-2 -top-2 opacity-20" />
                  <p className="text-xs font-semibold uppercase tracking-wide text-white/80">{card.label}</p>
                  <p className="mt-2 text-2xl font-bold">{card.value}</p>
                </div>
              ))}
            </section>

            <section className="rounded-[1.75rem] border border-slate-200/70 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-slate-900">Today · {DAY_NAMES[todayName]}</h2>
                <Link to="/timetable" className="text-sm font-semibold text-indigo-700 hover:text-indigo-900">Full week →</Link>
              </div>
              {classesError ? <p className="mt-3 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{classesError}</p> : null}
              {!loadingClasses && !classesError && today.length === 0 ? (
                <p className="mt-4 rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">No classes today. Enjoy the free time!</p>
              ) : null}
              <ol className="mt-4 space-y-2">
                {today.map((entry) => {
                  const isNow = entry === current;
                  const done = minutesOf(entry.end_time) <= nowMinutes;
                  return (
                    <li
                      key={entry.id}
                      className={`flex items-center gap-4 rounded-2xl border px-4 py-3 transition ${
                        isNow ? 'border-emerald-300 bg-emerald-50 shadow-sm' : done ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="w-24 shrink-0 text-sm font-bold text-slate-900">
                        {clock(entry.start_time)}
                        <span className="block text-xs font-medium text-slate-500">to {clock(entry.end_time)}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-bold text-slate-900">{entry.subject || 'Class'}</p>
                        <p className="truncate text-sm text-slate-600">
                          {entry.class_name}
                          {entry.room_name ? ` · Room ${entry.room_name}` : ''}
                          {entry.session_mode === 'online' ? ' · Online' : ''}
                        </p>
                      </div>
                      {isNow ? <span className="shrink-0 rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white">Now</span> : null}
                      {done ? <span className="shrink-0 text-xs font-semibold text-slate-400">Done</span> : null}
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        ) : null}

        <section className="rounded-[1.75rem] border border-slate-200/70 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">Your tools</h2>
          {tools.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center">
              <ShieldCheck className="mx-auto h-9 w-9 text-slate-400" />
              <p className="mt-3 text-base font-semibold text-slate-800">No modules are given to your login yet</p>
              <p className="mt-1 text-sm text-slate-500">Ask the school admin to give your role the parts of the app you work with.</p>
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {tools.map((tool) => (
                <Link
                  key={tool.key}
                  to={tool.path}
                  className="group flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 transition hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md"
                >
                  <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${tool.tone} text-white shadow-sm`}>
                    <tool.icon size={22} />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-900 group-hover:text-indigo-700">{tool.title}</span>
                    <span className="block truncate text-sm text-slate-500">{tool.text}</span>
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
