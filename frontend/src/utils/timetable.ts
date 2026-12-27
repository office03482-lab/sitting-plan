import type { DayOfWeek, TimetableView } from '../types';

export type TimetableSessionModeFilter = 'all' | 'offline' | 'online' | 'merged';

export const WEEK_DAYS: DayOfWeek[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** '9:05', '09:05' and '09:05:00' all become '09:05', so times sort and compare as text. */
export const normalizeTime = (value: string | null | undefined): string => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value ?? '').trim());
  if (!match) return String(value ?? '').trim();
  return `${match[1].padStart(2, '0')}:${match[2]}`;
};

const toMinutes = (value: string | null | undefined): number | null => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value ?? '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
};

/** Minutes from start to end, or null when either is missing or end is not after start. */
export const minutesBetween = (start: string | null | undefined, end: string | null | undefined): number | null => {
  const from = toMinutes(start);
  const to = toMinutes(end);
  if (from === null || to === null || to <= from) return null;
  return to - from;
};

/** start + minutes as 'HH:MM'; null when it would pass midnight or the input is not a time. */
export const addMinutesToTime = (start: string | null | undefined, minutes: number): string | null => {
  const from = toMinutes(start);
  if (from === null || !Number.isFinite(minutes) || minutes <= 0) return null;
  const total = from + Math.round(minutes);
  if (total > 23 * 60 + 59) return null;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** 90 → '1 hr 30 min', 45 → '45 min', 120 → '2 hr'. */
export const formatDuration = (minutes: number | null): string => {
  if (minutes === null || minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
};

/**
 * Week grid rows: the times classes actually start at. Fixed hourly rows are only a
 * fallback for an empty week; mixed with 12:20-style starts they showed every class a
 * second time as "till 01:20 PM" in a 01:00 PM row where nothing starts.
 */
export const buildGridTimeSlots = (startTimes: Array<string | null | undefined>, fallback: string[]): string[] => {
  const starts = new Set(startTimes.filter(Boolean).map((value) => normalizeTime(value)));
  return Array.from(starts.size ? starts : new Set(fallback)).sort();
};

export const splitBatchNames = (className: string | null | undefined): string[] =>
  String(className ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export const isBreakOrSelfStudy = (entry: Pick<TimetableView, 'session_type' | 'teacher_name'>): boolean =>
  entry.session_type === 'break_time'
  || entry.session_type === 'self_study'
  || entry.teacher_name === 'BREAK TIME'
  || entry.teacher_name === 'SELF STUDY';

/**
 * An entry runs on its week day from its start date (if any) until its end date (if any),
 * the same rule the server uses for the reference date. Break time and self study run every
 * week unless they have an end date (for example one set for "only this date").
 */
export const isEntryActiveOn = (
  entry: Pick<TimetableView, 'session_type' | 'teacher_name' | 'start_date' | 'end_date'>,
  dateKey: string,
): boolean => {
  const start = String(entry.start_date ?? '').slice(0, 10);
  const end = String(entry.end_date ?? '').slice(0, 10);
  if (isBreakOrSelfStudy(entry) && !end) return true;
  if (start && dateKey < start) return false;
  if (end && dateKey > end) return false;
  return true;
};

/** True when the entry runs at the given time slot (start inclusive, end exclusive). */
export const entryCoversSlot = (entry: Pick<TimetableView, 'start_time' | 'end_time'>, slot: string): boolean => {
  const start = normalizeTime(entry.start_time);
  const end = normalizeTime(entry.end_time);
  const at = normalizeTime(slot);
  return start <= at && end > at;
};

export const matchesSessionModeFilter = (
  entry: Pick<TimetableView, 'session_mode'>,
  filter: TimetableSessionModeFilter,
): boolean => {
  if (filter === 'online' || filter === 'offline') return (entry.session_mode || 'offline') === filter;
  return true;
};

/** Move a YYYY-MM-DD date by whole days (local calendar, no time zone shift). */
export const shiftDateKey = (dateKey: string | null | undefined, days: number): string | undefined => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateKey ?? ''));
  if (!match) return undefined;
  const value = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  value.setDate(value.getDate() + days);
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${value.getFullYear()}-${month}-${day}`;
};

/** Days to add to go from one week day to another inside the same Monday-first week. */
export const dayOffset = (from: DayOfWeek, to: DayOfWeek): number => WEEK_DAYS.indexOf(to) - WEEK_DAYS.indexOf(from);

const SUBJECT_TONES = [
  'border-sky-200 bg-sky-50 text-sky-900',
  'border-violet-200 bg-violet-50 text-violet-900',
  'border-emerald-200 bg-emerald-50 text-emerald-900',
  'border-amber-200 bg-amber-50 text-amber-900',
  'border-rose-200 bg-rose-50 text-rose-900',
  'border-cyan-200 bg-cyan-50 text-cyan-900',
  'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-900',
  'border-lime-200 bg-lime-50 text-lime-900',
  'border-indigo-200 bg-indigo-50 text-indigo-900',
  'border-orange-200 bg-orange-50 text-orange-900',
];

/** The same subject always gets the same soft colour; breaks are grey. */
/** Strong colours for the week grid, readable from a distance: [solid pill, left bar]. */
const SUBJECT_SOLID: Record<string, [string, string, string]> = {
  physics: ['bg-blue-700 text-white', 'border-l-blue-700', 'bg-blue-100'],
  chemistry: ['bg-emerald-700 text-white', 'border-l-emerald-700', 'bg-emerald-100'],
  biology: ['bg-rose-700 text-white', 'border-l-rose-700', 'bg-rose-100'],
  mathematics: ['bg-amber-600 text-white', 'border-l-amber-600', 'bg-amber-100'],
  maths: ['bg-amber-600 text-white', 'border-l-amber-600', 'bg-amber-100'],
  math: ['bg-amber-600 text-white', 'border-l-amber-600', 'bg-amber-100'],
};
const OTHER_SOLID: Array<[string, string, string]> = [
  ['bg-violet-700 text-white', 'border-l-violet-700', 'bg-violet-100'],
  ['bg-cyan-700 text-white', 'border-l-cyan-700', 'bg-cyan-100'],
  ['bg-fuchsia-700 text-white', 'border-l-fuchsia-700', 'bg-fuchsia-100'],
  ['bg-teal-700 text-white', 'border-l-teal-700', 'bg-teal-100'],
];

export const subjectSolid = (subject: string | null | undefined): { pill: string; bar: string; bg: string } => {
  const key = String(subject || '').trim().toLowerCase();
  let pair = SUBJECT_SOLID[key];
  if (!pair) {
    let hash = 0;
    for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
    pair = OTHER_SOLID[hash % OTHER_SOLID.length];
  }
  return { pill: pair[0], bar: pair[1], bg: pair[2] };
};

export const subjectTone = (entry: Pick<TimetableView, 'subject' | 'session_type' | 'teacher_name'>): string => {
  if (entry.session_type === 'break_time' || entry.teacher_name === 'BREAK TIME') {
    return 'border-slate-200 bg-slate-100 text-slate-700';
  }
  const key = String(entry.subject || '').trim().toLowerCase();
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return SUBJECT_TONES[hash % SUBJECT_TONES.length];
};

export interface WeekReportRow {
  key: string;
  label: string;
  classes: number;
  minutes: number;
  detail?: string;
}

export interface WeekReport {
  totals: { classes: number; minutes: number; breaks: number; selfStudy: number; online: number; teachers: number; batches: number; rooms: number };
  teachers: WeekReportRow[];
  subjects: WeekReportRow[];
  batches: WeekReportRow[];
  rooms: WeekReportRow[];
}

type ReportEntry = Pick<TimetableView, 'subject' | 'session_type' | 'session_mode' | 'teacher_name' | 'class_name' | 'room_name' | 'start_time' | 'end_time'>;

/** Teaching load of the shown week: classes and hours per teacher, subject, batch and room. */
export const buildWeekReport = (entries: ReportEntry[]): WeekReport => {
  const add = (map: Map<string, WeekReportRow & { detailSet: Set<string> }>, label: string, minutes: number, detail?: string) => {
    const key = label.trim().toLowerCase();
    if (!key) return;
    const row = map.get(key) ?? { key, label: label.trim(), classes: 0, minutes: 0, detailSet: new Set<string>() };
    row.classes += 1;
    row.minutes += minutes;
    if (detail) row.detailSet.add(detail);
    map.set(key, row);
  };
  const teachers = new Map<string, WeekReportRow & { detailSet: Set<string> }>();
  const subjects = new Map<string, WeekReportRow & { detailSet: Set<string> }>();
  const batches = new Map<string, WeekReportRow & { detailSet: Set<string> }>();
  const rooms = new Map<string, WeekReportRow & { detailSet: Set<string> }>();
  const totals = { classes: 0, minutes: 0, breaks: 0, selfStudy: 0, online: 0, teachers: 0, batches: 0, rooms: 0 };

  entries.forEach((entry) => {
    if (entry.session_type === 'break_time') { totals.breaks += 1; return; }
    if (entry.session_type === 'self_study') { totals.selfStudy += 1; return; }
    const minutes = minutesBetween(entry.start_time, entry.end_time) ?? 0;
    const subject = String(entry.subject || '').trim();
    totals.classes += 1;
    totals.minutes += minutes;
    if (entry.session_mode === 'online') totals.online += 1;
    add(teachers, entry.teacher_name || 'No teacher', minutes, subject);
    add(subjects, subject || 'No subject', minutes);
    splitBatchNames(entry.class_name).forEach((batch) => add(batches, batch, minutes));
    if (entry.room_name) add(rooms, entry.room_name.replace(/\s+/g, ' '), minutes);
  });

  const finish = (map: Map<string, WeekReportRow & { detailSet: Set<string> }>): WeekReportRow[] =>
    Array.from(map.values())
      .map(({ detailSet, ...row }) => ({ ...row, detail: Array.from(detailSet).sort().join(', ') || undefined }))
      .sort((a, b) => b.minutes - a.minutes || b.classes - a.classes || a.label.localeCompare(b.label, undefined, { numeric: true }));

  const report = { totals, teachers: finish(teachers), subjects: finish(subjects), batches: finish(batches), rooms: finish(rooms) };
  report.totals.teachers = report.teachers.length;
  report.totals.batches = report.batches.length;
  report.totals.rooms = report.rooms.length;
  return report;
};
