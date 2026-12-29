import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit,
  FileSpreadsheet,
  Filter,
  LayoutGrid,
  Layers3,
  Plus,
  Trash2,
  Upload,
  UserRound,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  apiService,
  getRequestErrorMessage as getSharedRequestErrorMessage,
  isTemporarilyUnavailableDataError,
} from '../services/api';
import { useAuth } from '@/contexts/AuthProvider';
import WeekReport from '../components/timetable/WeekReport';
import TimetableBuilder from '../components/timetable/TimetableBuilder';
import TeacherSchedule from '../components/timetable/TeacherSchedule';
import { useAuthStore } from '@store/auth';
import { useRefDataStore } from '@store/referenceData';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type {
  Batch,
  DayOfWeek,
  Room,
  Student,
  Teacher,
  TimetableEntry,
  TimetableExtraClassScope,
  TimetableSessionMode,
  TimetableSessionType,
  TimetableView,
} from '../types';
import {
  WEEK_DAYS,
  dayOffset,
  entryCoversSlot,
  isEntryActiveOn,
  matchesSessionModeFilter,
  normalizeTime,
  addMinutesToTime,
  buildGridTimeSlots,
  formatDuration,
  subjectSolid,
  minutesBetween,
  shiftDateKey,
  splitBatchNames,
  subjectTone,
  type TimetableSessionModeFilter,
} from '../utils/timetable';

const DAY_INDEX: Record<DayOfWeek, number> = {
  monday: 0,
  tuesday: 1,
  wednesday: 2,
  thursday: 3,
  friday: 4,
  saturday: 5,
  sunday: 6,
};

const DAY_LABELS: Record<DayOfWeek, string> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

const DEFAULT_TIME_SLOTS = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'];

const formatDateBadge = (value: Date) =>
  value.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const formatDateKey = (value?: string) => {
  if (!value) return '';
  const parts = value.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((part) => Number.isNaN(part))) return value;
  return formatDateBadge(new Date(parts[0], parts[1] - 1, parts[2]));
};

const compareTimeValues = (left: string, right: string) => {
  const a = normalizeTime(left);
  const b = normalizeTime(right);
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

const DURATION_PRESETS = [30, 45, 60, 90, 120];

/**
 * Start, End and Duration together: set the start and either the end or the
 * duration, the other one is filled in. Changing the start keeps the duration.
 */
const TimeRangeFields: React.FC<{
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
  inputClass: string;
  labelClass: string;
  idPrefix: string;
}> = ({ start, end, onChange, inputClass, labelClass, idPrefix }) => {
  const [durationText, setDurationText] = useState(() => {
    const minutes = minutesBetween(start, end);
    return minutes === null ? '' : String(minutes);
  });

  useEffect(() => {
    const minutes = minutesBetween(start, end);
    if (minutes !== null) setDurationText(String(minutes));
    else if (!start && !end) setDurationText('');
  }, [start, end]);

  const typedDuration = Number(durationText);
  const pendingDuration = durationText.trim() && Number.isFinite(typedDuration) && typedDuration > 0 ? typedDuration : null;
  const pastMidnight = Boolean(start && pendingDuration && addMinutesToTime(start, pendingDuration) === null);

  const handleStart = (value: string) => {
    const keep = minutesBetween(start, end) ?? pendingDuration;
    const nextEnd = keep && value ? addMinutesToTime(value, keep) : null;
    onChange(value, nextEnd ?? end);
  };

  const handleDuration = (value: string) => {
    setDurationText(value);
    const minutes = Number(value);
    if (!start || !value.trim() || !Number.isFinite(minutes) || minutes <= 0) return;
    const nextEnd = addMinutesToTime(start, minutes);
    if (nextEnd) onChange(start, nextEnd);
  };

  const currentMinutes = minutesBetween(start, end);

  return (
    <>
      <div>
        <label className={labelClass} htmlFor={`${idPrefix}-start`}>Start Time *</label>
        <input
          id={`${idPrefix}-start`}
          type="time"
          value={start}
          onChange={(e) => handleStart(e.target.value)}
          step={60}
          className={inputClass}
          required
        />
        <p className="mt-1 text-xs text-slate-500">{start ? formatTime(start) : 'Example: 01:10 PM'}</p>
      </div>

      <div>
        <label className={labelClass} htmlFor={`${idPrefix}-end`}>End Time *</label>
        <input
          id={`${idPrefix}-end`}
          type="time"
          value={end}
          onChange={(e) => onChange(start, e.target.value)}
          step={60}
          className={inputClass}
          required
        />
        <p className="mt-1 text-xs text-slate-500">{end ? formatTime(end) : 'Example: 02:10 PM'}</p>
      </div>

      <div className="sm:col-span-2 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
        <label className={labelClass} htmlFor={`${idPrefix}-duration`}>Duration (minutes)</label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id={`${idPrefix}-duration`}
            type="number"
            min={5}
            max={720}
            step={5}
            inputMode="numeric"
            value={durationText}
            onChange={(e) => handleDuration(e.target.value)}
            placeholder="e.g. 60"
            className={`${inputClass} !w-28`}
          />
          {DURATION_PRESETS.map((minutes) => (
            <button
              key={minutes}
              type="button"
              onClick={() => handleDuration(String(minutes))}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                currentMinutes === minutes
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100'
              }`}
            >
              {formatDuration(minutes)}
            </button>
          ))}
        </div>
        <p className={`mt-1 text-xs ${pastMidnight ? 'text-rose-600' : 'text-slate-500'}`}>
          {pastMidnight
            ? 'This would end after midnight. Pick an earlier start or a shorter duration.'
            : !start && pendingDuration
              ? 'Now pick the start time and the end time is filled in.'
              : currentMinutes
                ? `Class length: ${formatDuration(currentMinutes)}`
                : 'Type minutes or pick one, and the end time is set from the start time.'}
        </p>
      </div>
    </>
  );
};

const toInputDateValue = (value: Date) => {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getDayOfWeekFromDate = (value: string): DayOfWeek => {
  const parts = value.split('-').map(Number);
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  const jsDay = date.getDay();
  const normalizedIndex = jsDay === 0 ? 6 : jsDay - 1;
  return WEEK_DAYS[normalizedIndex] || 'monday';
};

const getWeekDateForDay = (referenceDate: string, day: DayOfWeek) => {
  const parts = referenceDate.split('-').map(Number);
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  const referenceDay = getDayOfWeekFromDate(referenceDate);
  const diff = DAY_INDEX[day] - DAY_INDEX[referenceDay];
  date.setDate(date.getDate() + diff);
  return date;
};

const isNoTeacherSession = (sessionType?: TimetableSessionType) =>
  sessionType === 'break_time' || sessionType === 'self_study';

const ensureArray = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** Server message in plain English; validation lists (422) are joined instead of showing "status code 422". */
const getRequestErrorMessage = (error: any, fallback: string) => {
  const detail = error?.response?.data?.detail;
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item: any) => (typeof item === 'string' ? item : item?.msg))
      .filter((item: unknown) => typeof item === 'string' && item.trim());
    if (parts.length) return parts.join(' | ');
  }
  return getSharedRequestErrorMessage(error, fallback) || fallback;
};

const hasValue = (value: unknown) => String(value ?? '').trim().length > 0;
const sameId = (left: string | number | null | undefined, right: string | number | null | undefined) =>
  String(left ?? '').trim() === String(right ?? '').trim();

const isEntryInDateRange = (entry: TimetableView, fromDate: string, toDate: string): boolean => {
  if (!fromDate && !toDate) return true;
  // Break time and self study always show.
  if (entry.session_type === 'break_time' || entry.session_type === 'self_study'
    || entry.teacher_name === 'BREAK TIME' || entry.teacher_name === 'SELF STUDY') return true;
  const entryStart = entry.start_date || '';
  const entryEnd = entry.end_date || '';
  if (!entryStart && !entryEnd) return true;
  if (fromDate && entryEnd && entryEnd < fromDate) return false;
  if (toDate && entryStart && entryStart > toDate) return false;
  return true;
};

const sortTimetableEntries = (items: TimetableView[]) =>
  [...items].sort((left, right) => {
    const dayDiff = DAY_INDEX[left.day_of_week] - DAY_INDEX[right.day_of_week];
    if (dayDiff !== 0) return dayDiff;
    const startDiff = compareTimeValues(left.start_time, right.start_time);
    if (startDiff !== 0) return startDiff;
    return String(left.id).localeCompare(String(right.id));
  });

const formatTime = (time: string) => {
  const [hours, minutes] = normalizeTime(time).split(':').map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return time || '-';
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const normalizedHour = hours % 12 || 12;
  return `${normalizedHour.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')} ${suffix}`;
};

const getSessionTypeLabel = (value?: TimetableSessionType) => {
  switch (value) {
    case 'break_time':
      return 'Break Time';
    case 'doubt_session':
      return 'Doubt Session';
    case 'extra_class':
      return 'Extra Class';
    case 'self_study':
      return 'Self Study';
    default:
      return 'Regular Class';
  }
};


const getRoomModeSummary = (entry: TimetableView | TimetableEntry) => {
  const roomName = entry.room_name || '';
  const platformName = entry.online_platform || '';
  if (entry.session_mode === 'online') {
    if (roomName && platformName) return `${roomName} | ${platformName}`;
    return roomName || platformName || 'Online';
  }
  return roomName || '-';
};

const getDateRangeLabel = (entry: TimetableView) => {
  if (!entry.start_date && !entry.end_date) return 'Every week';
  if (entry.start_date && entry.end_date) return `${formatDateKey(entry.start_date)} to ${formatDateKey(entry.end_date)}`;
  if (entry.start_date) return `From ${formatDateKey(entry.start_date)}`;
  return `Until ${formatDateKey(entry.end_date)}`;
};

const teacherOptionLabel = (teacher: Teacher) =>
  teacher.subject && teacher.subject.trim() ? `${teacher.name} - ${teacher.subject}` : teacher.name;

// ---------------------------------------------------------------- shared look
const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-400';
const compactInputClass =
  'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-400';
const labelClass = 'mb-1.5 block text-xs font-semibold text-slate-600';
const cardClass = 'rounded-[1.75rem] border border-slate-200/70 bg-white shadow-sm';

type Notice = { type: 'success' | 'error' | 'warning'; message: string };

const NoticeBox: React.FC<{ notice: Notice; onClose?: () => void }> = ({ notice, onClose }) => {
  const tone =
    notice.type === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : notice.type === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-rose-200 bg-rose-50 text-rose-700';
  const Icon = notice.type === 'success' ? CheckCircle2 : AlertCircle;
  return (
    <div className={`flex items-start gap-2 rounded-2xl border px-4 py-3 text-sm ${tone}`} role={notice.type === 'success' ? 'status' : 'alert'}>
      <Icon size={18} className="mt-0.5 shrink-0" />
      <div className="max-h-72 flex-1 overflow-y-auto whitespace-pre-line">{notice.message}</div>
      {onClose ? (
        <button type="button" onClick={onClose} className="shrink-0 rounded-lg p-0.5 opacity-70 hover:opacity-100" aria-label="Close message">
          <X size={16} />
        </button>
      ) : null}
    </div>
  );
};

const EmptyState: React.FC<{ icon: React.ReactNode; title: string; text: string }> = ({ icon, title, text }) => (
  <div className={`${cardClass} flex flex-col items-center justify-center px-6 py-14 text-center`}>
    <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-500">{icon}</div>
    <h3 className="text-base font-semibold text-slate-800">{title}</h3>
    <p className="mt-1 max-w-md text-sm text-slate-500">{text}</p>
  </div>
);

const IconButton: React.FC<{ title: string; onClick: () => void; tone: 'edit' | 'delete'; size?: number }> = ({ title, onClick, tone, size = 14 }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={title}
    className={`rounded-lg p-1.5 transition ${tone === 'edit' ? 'text-indigo-600 hover:bg-indigo-50' : 'text-rose-600 hover:bg-rose-50'}`}
  >
    {tone === 'edit' ? <Edit size={size} /> : <Trash2 size={size} />}
  </button>
);

const EntryCard: React.FC<{
  entry: TimetableView;
  canManage: boolean;
  dateLabel?: string;
  onEdit: (entry: TimetableView) => void;
  onDelete: (id: string | number) => void;
  hideTeacher?: boolean;
}> = ({ entry, canManage, dateLabel, onEdit, onDelete, hideTeacher }) => (
  <div className={`rounded-2xl border p-4 ${subjectTone(entry)}`}>
    <div className="mb-2 flex items-start justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200">
          {DAY_LABELS[entry.day_of_week]}
        </span>
        {entry.session_mode === 'online' ? (
          <span className="rounded-full bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white">Online</span>
        ) : null}
      </div>
      {canManage ? (
        <div className="flex">
          <IconButton title="Edit entry" tone="edit" onClick={() => onEdit(entry)} />
          <IconButton title="Delete entry" tone="delete" onClick={() => onDelete(entry.id)} />
        </div>
      ) : null}
    </div>
    <div className="text-sm font-bold">{entry.subject || getSessionTypeLabel(entry.session_type)}</div>
    <div className="mt-0.5 text-sm font-medium opacity-90">{entry.class_name}</div>
    <div className="mt-2 flex items-center gap-1 text-xs opacity-80">
      <Clock size={12} />
      {formatTime(entry.start_time)} - {formatTime(entry.end_time)}
    </div>
    <div className="mt-1 space-y-0.5 text-xs opacity-75">
      {!hideTeacher && entry.teacher_name ? <div>Teacher: {entry.teacher_name}</div> : null}
      <div>Room: {getRoomModeSummary(entry)}</div>
      {entry.session_type && entry.session_type !== 'regular_class' ? <div>{getSessionTypeLabel(entry.session_type)}</div> : null}
      {dateLabel ? <div>{dateLabel}</div> : null}
      <div>{getDateRangeLabel(entry)}</div>
    </div>
  </div>
);

const TimetableManagement: React.FC = () => {
  const { authReady, sessionReady, schoolContextReady, session, canAccess } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const user = useAuthStore((state) => state.user);
  const effectiveSchoolId = useEffectiveSchoolId();
  const isTeacherSelfView = user?.role === 'teacher' && user?.user_type === 'teaching';
  // Adding, changing and deleting classes needs the timetable module or timetable.manage;
  // with timetable.view a login only reads the timetable.
  const canManageTimetable = !isTeacherSelfView && canAccess({ permissions: ['timetable', 'timetable.manage'] });
  const [entries, setEntries] = useState<TimetableView[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [managedBatchOptions, setManagedBatchOptions] = useState<string[]>([]);
  const [subjectOptions, setSubjectOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimetableEntry | null>(null);
  const [alert, setAlert] = useState<Notice | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [batchSearch, setBatchSearch] = useState('');
  const [referenceUnavailable, setReferenceUnavailable] = useState({
    teachers: false,
    rooms: false,
    batches: false,
    students: false,
  });
  const [viewMode, setViewMode] = useState<'grid' | 'list' | 'teacher' | 'room' | 'batch'>('grid');
  const [selectedDay, setSelectedDay] = useState<DayOfWeek | 'all'>('all');
  const [selectedTeacher, setSelectedTeacher] = useState<string | number | 'all'>('all');
  const [selectedRoom, setSelectedRoom] = useState<string | number | 'all'>('all');
  const [selectedBatch, setSelectedBatch] = useState<string | 'all'>('all');
  const [selectedSessionModeFilter, setSelectedSessionModeFilter] = useState<TimetableSessionModeFilter>('all');
  const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);
  const [copyingDay, setCopyingDay] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [referenceDate, setReferenceDate] = useState(() => toInputDateValue(new Date()));
  const [dateRangeFrom, setDateRangeFrom] = useState('');
  const [dateRangeTo, setDateRangeTo] = useState('');
  const [appliedDateFrom, setAppliedDateFrom] = useState('');
  const [appliedDateTo, setAppliedDateTo] = useState('');
  const [showDeleteFiltered, setShowDeleteFiltered] = useState(false);
  const [deletingFiltered, setDeletingFiltered] = useState<{ done: number; total: number } | null>(null);
  const [showBulkForm, setShowBulkForm] = useState(false);
  const [showCopyDay, setShowCopyDay] = useState(false);
  const [showBuilder, setShowBuilder] = useState(false);
  const [showTeacherSchedule, setShowTeacherSchedule] = useState(false);
  const [scheduleTeacherId, setScheduleTeacherId] = useState('');
  /** A click on a teacher's name opens their week; a second click on the same name closes it. */
  const openTeacherSchedule = (teacherId?: string | number | null) => {
    const nextId = teacherId === undefined || teacherId === null ? '' : String(teacherId);
    if (showTeacherSchedule && nextId && nextId === scheduleTeacherId) {
      setShowTeacherSchedule(false);
      return;
    }
    if (nextId) setScheduleTeacherId(nextId);
    setShowTeacherSchedule(true);
  };
  const [copyDayForm, setCopyDayForm] = useState<{
    source_day: DayOfWeek;
    target_day: DayOfWeek;
    replace_target: boolean;
  }>({
    source_day: 'monday',
    target_day: 'tuesday',
    replace_target: false,
  });
  // Form state
  const [formData, setFormData] = useState({
    teacher_id: '',
    room_id: '',
    session_mode: 'offline' as TimetableSessionMode,
    session_type: 'regular_class' as TimetableSessionType,
    extra_class_scope: 'general' as TimetableExtraClassScope,
    online_platform: '',
    online_link: '',
    notes: '',
    day_of_week: 'monday' as DayOfWeek,
    start_time: '',
    end_time: '',
    class_names: [] as string[],
    subject: '',
    picked_date: '',
    only_this_date: false,
  });

  const daysOfWeek = WEEK_DAYS;

  const visibleTeachers = useMemo(() => {
    const teacherList = ensureArray<Teacher>(teachers);
    const entryList = ensureArray<TimetableView>(entries);
    if (!isTeacherSelfView) return teacherList;
    // A teacher's own view: the server sends only the entries of the teacher record linked to
    // this login (Access Control), so the teacher list comes from those entries, not from names.
    const teacherMap = new Map<string, Teacher>();
    entryList.forEach((entry) => {
      if (!entry.teacher_id) return;
      const teacherKey = String(entry.teacher_id);
      if (teacherMap.has(teacherKey)) return;
      teacherMap.set(teacherKey, {
        id: entry.teacher_id,
        name: String(entry.teacher_name || user?.full_name || 'Teacher'),
        subject: String(entry.subject || 'Assigned Subject'),
        email: user?.email,
        phone: '',
        school_id: effectiveSchoolId,
        is_active: true,
      } as Teacher);
    });
    return Array.from(teacherMap.values());
  }, [entries, isTeacherSelfView, teachers, user?.email, user?.full_name, effectiveSchoolId]);

  useEffect(() => {
    if (!canRunRequests) return;
    void loadData();
  }, [canRunRequests]);

  useEffect(() => {
    if (!canRunRequests) return;
    if (!referenceDate) return;
    void refreshEntries().catch((error) => {
      setAlert({ type: 'error', message: getRequestErrorMessage(error, 'Could not load the timetable for this week.') });
    });
  }, [canRunRequests, referenceDate]);

  useEffect(() => {
    if (!isTeacherSelfView) return;
    setViewMode('teacher');
    if (visibleTeachers[0]?.id) {
      setSelectedTeacher(visibleTeachers[0].id);
    }
  }, [isTeacherSelfView, visibleTeachers]);

  const refreshEntries = async (skipReferenceDate?: boolean) => {
    if (!canRunRequests) {
      return [];
    }
    // The grid shows a whole week, so ask for everything that runs on any day of it;
    // a class set for "only this date" would be missed by a single reference date.
    const weekRange = !skipReferenceDate && referenceDate
      ? { range_start: toInputDateValue(getWeekDateForDay(referenceDate, 'monday')), range_end: toInputDateValue(getWeekDateForDay(referenceDate, 'sunday')) }
      : {};
    const response = await apiService.listTimetableEntries({
      school_id: effectiveSchoolId,
      ...weekRange,
    });
    const nextEntries = sortTimetableEntries(ensureArray<TimetableView>(response.data));
    setEntries(nextEntries);
    return nextEntries;
  };

  const refreshEntriesWithDates = async () => {
    if (!canRunRequests) {
      return [];
    }
    const response = await apiService.listTimetableEntries({ school_id: effectiveSchoolId });
    const nextEntries = sortTimetableEntries(ensureArray<TimetableView>(response.data));
    setEntries(nextEntries);
    return nextEntries;
  };

  const upsertEntry = (entry: TimetableEntry | TimetableView) => {
    setEntries((current) =>
      sortTimetableEntries([
        ...current.filter((item) => !sameId(item.id, entry.id)),
        entry as TimetableView,
      ])
    );
  };

  const loadReferenceData = async () => {
    if (!canRunRequests) {
      return;
    }
    const { getTeachers, getRooms, getBatches } = useRefDataStore.getState();
    if (isTeacherSelfView) {
      try {
        const teachers = await getTeachers(effectiveSchoolId);
        setTeachers(teachers);
      } catch (error) {
        setTeachers([]);
      }
      setReferenceUnavailable({ teachers: false, rooms: false, batches: false, students: false });
      setRooms([]);
      setStudents([]);
      setManagedBatchOptions([]);
      return;
    }

    const [teachersResult, roomsResult, batchResult, classResult] = await Promise.allSettled([
      getTeachers(effectiveSchoolId),
      getRooms(effectiveSchoolId),
      getBatches(effectiveSchoolId, 'batch'),
      getBatches(effectiveSchoolId, 'class'),
    ]);

    setTeachers(teachersResult.status === 'fulfilled' ? teachersResult.value : []);
    setRooms(roomsResult.status === 'fulfilled' ? roomsResult.value : []);
    setStudents([]);
    const nextUnavailable = {
      teachers: false,
      rooms: false,
      batches:
        (batchResult.status === 'rejected' && isTemporarilyUnavailableDataError(batchResult.reason))
        || (classResult.status === 'rejected' && isTemporarilyUnavailableDataError(classResult.reason)),
      students: false,
    };
    const managedOptions = [
      ...ensureArray<Batch>(batchResult.status === 'fulfilled' ? batchResult.value : []),
      ...ensureArray<Batch>(classResult.status === 'fulfilled' ? classResult.value : []),
    ]
      .map((item: Batch) => String(item.name || '').trim())
      .filter(Boolean);
    setManagedBatchOptions(Array.from(new Set(managedOptions)).sort((a, b) => a.localeCompare(b)));
    setReferenceUnavailable(nextUnavailable);
    apiService.listTimetableSubjects(effectiveSchoolId)
      .then((response) => setSubjectOptions(ensureArray<string>(response.data)))
      .catch(() => setSubjectOptions([]));
    useRefDataStore.getState().getStudents(effectiveSchoolId)
      .then((students) => {
        setStudents(students);
        setReferenceUnavailable((current) => ({ ...current, students: false }));
      })
      .catch(() => {
        setStudents([]);
        setReferenceUnavailable((current) => ({ ...current, students: false }));
      });
  };

  const loadData = async () => {
    if (!canRunRequests) {
      return;
    }
    try {
      setLoading(true);
      setAlert(null);
      const [entriesResponse] = await Promise.allSettled([
        refreshEntries(),
      ]);

      if (entriesResponse.status !== 'fulfilled') {
        setAlert({
          type: 'error',
          message: getRequestErrorMessage(entriesResponse.reason, 'Could not load the timetable entries.'),
        });
      }

      setLoading(false);

      loadReferenceData().catch(() => {});
    } catch (error) {
      console.error('Error loading data:', error);
      setAlert({ type: 'error', message: getRequestErrorMessage(error, 'Could not load the timetable data.') });
      setLoading(false);
    }
  };

  const emptyForm = () => ({
    teacher_id: '',
    room_id: '',
    session_mode: 'offline' as TimetableSessionMode,
    session_type: 'regular_class' as TimetableSessionType,
    extra_class_scope: 'general' as TimetableExtraClassScope,
    online_platform: '',
    online_link: '',
    notes: '',
    day_of_week: 'monday' as DayOfWeek,
    start_time: '',
    end_time: '',
    class_names: [] as string[],
    subject: '',
    picked_date: '',
    only_this_date: false,
  });

  const resetForm = () => {
    setBatchSearch('');
    setFormData(emptyForm());
    setEditingEntry(null);
    setFormError(null);
    setShowForm(false);
  };

  const openCreateForm = () => {
    setAlert(null);
    setFormError(null);
    setEditingEntry(null);
    setFormData(emptyForm());
    setShowForm(true);
  };

  const populateFormFromEntry = (entry: Pick<TimetableView, 'teacher_id' | 'room_id' | 'session_mode' | 'session_type' | 'extra_class_scope' | 'online_platform' | 'online_link' | 'notes' | 'day_of_week' | 'start_time' | 'end_time' | 'class_name' | 'subject' | 'start_date' | 'end_date'>) => {
    setFormData({
      teacher_id: entry.teacher_id?.toString() || '',
      room_id: entry.room_id?.toString() || '',
      session_mode: entry.session_mode || 'offline',
      session_type: entry.session_type || 'regular_class',
      extra_class_scope: entry.extra_class_scope || 'general',
      online_platform: entry.online_platform || '',
      online_link: entry.online_link || '',
      notes: entry.notes || '',
      day_of_week: entry.day_of_week,
      start_time: normalizeTime(entry.start_time),
      end_time: normalizeTime(entry.end_time),
      class_names: splitBatchNames(entry.class_name),
      subject: entry.subject || '',
      picked_date: entry.start_date ? String(entry.start_date).slice(0, 10) : '',
      only_this_date: Boolean(
        entry.start_date && entry.end_date && String(entry.start_date).slice(0, 10) === String(entry.end_date).slice(0, 10),
      ),
    });
  };

  /** After a save for another week, show that week so the new entry is visible. */
  const showWeekOf = (dateKey?: string) => {
    if (dateKey && dateKey !== referenceDate) {
      setReferenceDate(dateKey);
      return true;
    }
    return false;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const isBreakSession = formData.session_type === 'break_time';
    const isTeacherFreeSession = isNoTeacherSession(formData.session_type);

    const missing: string[] = [];
    if (!isTeacherFreeSession && !formData.teacher_id) missing.push('teacher');
    if (formData.class_names.length === 0) missing.push('class / batch');
    if (!isBreakSession && !formData.subject.trim()) missing.push('subject');
    if (!formData.start_time) missing.push('start time');
    if (!formData.end_time) missing.push('end time');
    if (missing.length) {
      setFormError(`Please fill in: ${missing.join(', ')}.`);
      return;
    }
    if (compareTimeValues(formData.start_time, formData.end_time) >= 0) {
      setFormError('End time must be after start time.');
      return;
    }

    try {
      setSubmitting(true);
      setFormError(null);
      const submitData = {
        teacher_id: isTeacherFreeSession ? undefined : formData.teacher_id,
        room_id: hasValue(formData.room_id) ? formData.room_id : undefined,
        session_mode: formData.session_mode,
        session_type: formData.session_type,
        extra_class_scope: formData.session_type === 'extra_class' ? formData.extra_class_scope : undefined,
        online_platform: formData.session_mode === 'online' ? formData.online_platform || undefined : undefined,
        online_link: formData.session_mode === 'online' ? formData.online_link || undefined : undefined,
        notes: formData.notes || undefined,
        day_of_week: formData.day_of_week,
        start_time: formData.start_time,
        end_time: formData.end_time,
        class_name: formData.class_names.join(', '),
        subject: isBreakSession ? 'Break Time' : formData.subject.trim(),
        start_date: formData.picked_date || undefined,
        // "Only this date" closes the range on the same day; editing can also reopen it.
        end_date: formData.picked_date && formData.only_this_date
          ? formData.picked_date
          : (editingEntry?.end_date ? null : undefined),
      };

      // The form stays open until the server accepts the entry, so a clash message never loses what was typed.
      const response = editingEntry
        ? await apiService.updateTimetableEntry(editingEntry.id, submitData, effectiveSchoolId)
        : await apiService.createTimetableEntry(submitData, effectiveSchoolId);
      upsertEntry(response.data);
      const movedWeek = showWeekOf(formData.picked_date || undefined);
      setAlert({
        type: 'success',
        message: `${editingEntry ? 'Timetable entry updated.' : 'Timetable entry added.'}${movedWeek ? ` Showing the week of ${formatDateKey(formData.picked_date)}.` : ''}`,
      });
      resetForm();
      if (!movedWeek) void refreshEntries().catch(() => {});
    } catch (error) {
      console.error('Error saving timetable entry:', error);
      setFormError(getRequestErrorMessage(error, 'Could not save the timetable entry.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAllEntries = async () => {
    if (!confirm(`Delete ALL ${entries.length ? `${entries.length} shown ` : ''}timetable entries of this school (every week)? This cannot be undone.`)) {
      return;
    }

    try {
      const response = await apiService.deleteAllTimetableEntries(effectiveSchoolId, true);
      setEntries([]);
      const message = (response?.data as { message?: string } | undefined)?.message;
      setAlert({ type: 'success', message: message || 'All timetable entries deleted.' });
    } catch (error) {
      console.error('Error deleting timetable entries:', error);
      setAlert({ type: 'error', message: getRequestErrorMessage(error, 'Could not delete the timetable entries.') });
    }
  };

  const handleDeleteFiltered = async () => {
    if (deletingFiltered || deleteFilteredTargets.length === 0) return;
    const targets = deleteFilteredTargets;
    const removed: string[] = [];
    const problems: string[] = [];
    setDeletingFiltered({ done: 0, total: targets.length });
    for (const entry of targets) {
      try {
        await apiService.deleteTimetableEntry(entry.id, effectiveSchoolId);
        removed.push(String(entry.id));
      } catch (error) {
        problems.push(`${DAY_LABELS[entry.day_of_week]} ${formatTime(entry.start_time)} ${entry.class_name}: ${getRequestErrorMessage(error, 'not deleted')}`);
      }
      setDeletingFiltered({ done: removed.length + problems.length, total: targets.length });
    }
    setEntries((current) => current.filter((item) => !removed.includes(String(item.id))));
    setDeletingFiltered(null);
    setShowDeleteFiltered(false);
    setAlert(problems.length
      ? { type: 'error', message: `${removed.length} class(es) deleted. Not deleted: ${problems.join('; ')}` }
      : { type: 'success', message: `${removed.length} class${removed.length === 1 ? '' : 'es'} deleted.` });
  };

  const handleEdit = (entry: TimetableView) => {
    setAlert(null);
    setFormError(null);
    populateFormFromEntry(entry);
    setEditingEntry(entry as TimetableEntry);
    setShowForm(true);
  };

  const handleDelete = async (entryId: string | number) => {
    const entry = entries.find((item) => sameId(item.id, entryId));
    const label = entry
      ? `${entry.subject || getSessionTypeLabel(entry.session_type)} for ${entry.class_name} on ${DAY_LABELS[entry.day_of_week]} at ${formatTime(entry.start_time)}`
      : 'this timetable entry';
    if (!confirm(`Delete ${label}?`)) return;

    try {
      await apiService.deleteTimetableEntry(entryId, effectiveSchoolId);
      setEntries((current) => current.filter((item) => !sameId(item.id, entryId)));
      setAlert({ type: 'success', message: 'Timetable entry deleted.' });
    } catch (error) {
      console.error('Error deleting timetable entry:', error);
      setAlert({ type: 'error', message: getRequestErrorMessage(error, 'Could not delete the timetable entry.') });
    }
  };

  const handleCopyDayTimetable = async () => {
    const { source_day, target_day, replace_target } = copyDayForm;

    if (source_day === target_day) {
      setAlert({ type: 'error', message: 'Pick two different days to copy between.' });
      return;
    }

    const sourceEntries = entries.filter((entry) => entry.day_of_week === source_day);
    if (sourceEntries.length === 0) {
      setAlert({ type: 'error', message: `${DAY_LABELS[source_day]} has no timetable entries to copy.` });
      return;
    }

    const targetEntries = entries.filter((entry) => entry.day_of_week === target_day);
    if (replace_target && targetEntries.length > 0
      && !confirm(`Replace the ${targetEntries.length} ${DAY_LABELS[target_day]} entries with a copy of ${DAY_LABELS[source_day]}?`)) {
      return;
    }
    // A dated entry moves to the same week's target day, so it shows in that day's column.
    const shiftDays = dayOffset(source_day, target_day);

    let copied = 0;
    try {
      setCopyingDay(true);

      if (replace_target && targetEntries.length > 0) {
        for (const targetEntry of targetEntries) {
          await apiService.deleteTimetableEntry(targetEntry.id, effectiveSchoolId);
        }
      }

      for (const sourceEntry of sourceEntries) {
        await apiService.createTimetableEntry({
          teacher_id: isNoTeacherSession(sourceEntry.session_type) ? undefined : sourceEntry.teacher_id,
          room_id: sourceEntry.room_id || undefined,
          session_mode: sourceEntry.session_mode || 'offline',
          session_type: sourceEntry.session_type || 'regular_class',
          extra_class_scope: sourceEntry.extra_class_scope || undefined,
          online_platform: sourceEntry.online_platform || undefined,
          online_link: sourceEntry.online_link || undefined,
          notes: sourceEntry.notes || undefined,
          day_of_week: target_day,
          start_time: normalizeTime(sourceEntry.start_time),
          end_time: normalizeTime(sourceEntry.end_time),
          class_name: sourceEntry.class_name,
          subject: sourceEntry.subject,
          start_date: shiftDateKey(sourceEntry.start_date, shiftDays),
          end_date: shiftDateKey(sourceEntry.end_date, shiftDays),
        }, effectiveSchoolId);
        copied += 1;
      }

      setAlert({
        type: 'success',
        message: `Copied ${copied} ${copied === 1 ? 'entry' : 'entries'} from ${DAY_LABELS[source_day]} to ${DAY_LABELS[target_day]}${replace_target && targetEntries.length ? ` (the old ${DAY_LABELS[target_day]} entries were replaced)` : ''}.`,
      });
      setShowCopyDay(false);
    } catch (error: any) {
      console.error('Error copying timetable day:', error);
      setAlert({
        type: 'error',
        message: `Copied ${copied} of ${sourceEntries.length} entries, then stopped: ${getRequestErrorMessage(error, 'Could not copy the day.')}`,
      });
    } finally {
      setCopyingDay(false);
      void refreshEntries().catch(() => {});
    }
  };

  const normalizedEntries = ensureArray<TimetableView>(entries);
  const normalizedRooms = ensureArray<Room>(rooms);
  const normalizedStudents = ensureArray<Student>(students);
  const normalizedManagedBatchOptions = ensureArray<string>(managedBatchOptions);

  const selectedReferenceDay = getDayOfWeekFromDate(referenceDate);
  const weekDateByDay = daysOfWeek.reduce<Record<DayOfWeek, Date>>((acc, day) => {
    acc[day] = getWeekDateForDay(referenceDate, day);
    return acc;
  }, {} as Record<DayOfWeek, Date>);
  const weekDateKeyByDay = daysOfWeek.reduce<Record<DayOfWeek, string>>((acc, day) => {
    acc[day] = toInputDateValue(weekDateByDay[day]);
    return acc;
  }, {} as Record<DayOfWeek, string>);

  const filteredEntries = normalizedEntries.filter(entry => {
    if (selectedDay !== 'all' && entry.day_of_week !== selectedDay) return false;
    if (selectedTeacher !== 'all' && !sameId(entry.teacher_id, selectedTeacher)) return false;
    if (selectedRoom !== 'all' && !sameId(entry.room_id, selectedRoom)) return false;
    if (selectedBatch !== 'all' && !splitBatchNames(entry.class_name).includes(selectedBatch)) return false;
    if (!matchesSessionModeFilter(entry, selectedSessionModeFilter)) return false;
    if (!isEntryInDateRange(entry, appliedDateFrom, appliedDateTo)) return false;
    return true;
  });

  const hasActiveFilter = selectedDay !== 'all' || selectedTeacher !== 'all' || selectedRoom !== 'all'
    || selectedBatch !== 'all' || selectedSessionModeFilter !== 'all' || Boolean(appliedDateFrom) || Boolean(appliedDateTo);
  // A class shared by several batches is kept when deleting by batch: removing it would change the other batches too.
  const deleteFilteredSkipped = selectedBatch === 'all'
    ? []
    : filteredEntries.filter((entry) => splitBatchNames(entry.class_name).length > 1);
  const deleteFilteredTargets = sortTimetableEntries(
    filteredEntries.filter((entry) => !deleteFilteredSkipped.includes(entry)),
  );

  // Entries that actually run in the shown week (a dated entry runs from its start date on).
  const weekEntries = filteredEntries.filter((entry) => isEntryActiveOn(entry, weekDateKeyByDay[entry.day_of_week]));

  const gridDays = selectedDay === 'all' ? daysOfWeek : [selectedDay];

  const gridTimeSlots = useMemo(
    () => buildGridTimeSlots(weekEntries.map((entry) => entry.start_time), DEFAULT_TIME_SLOTS),
    [weekEntries],
  );

  const getEntriesForDayAndTime = (day: DayOfWeek, time: string) =>
    weekEntries.filter((entry) => entry.day_of_week === day && entryCoversSlot(entry, time));

  const batchOptions = Array.from(
    new Set([
      ...normalizedStudents.map((student) => String(student.batch || '').trim()).filter(Boolean),
      ...normalizedManagedBatchOptions,
    ])
  ).sort((a, b) => a.localeCompare(b));
  const batchOptionsForForm = Array.from(new Set([...batchOptions, ...formData.class_names])).sort();
  // Batch view and filter also list batch names that exist only in timetable entries (e.g. from Excel).
  const batchNamesWithEntries = Array.from(
    new Set([...batchOptions, ...normalizedEntries.flatMap((entry) => splitBatchNames(entry.class_name))])
  ).sort((a, b) => a.localeCompare(b));
  const subjectSuggestions = Array.from(
    new Set([
      ...subjectOptions,
      ...ensureArray<Teacher>(teachers).map((teacher) => String(teacher.subject || '').trim()),
    ].filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const roomEntries = normalizedRooms
    .map((room) => ({
      room,
      entries: filteredEntries.filter((entry) => sameId(entry.room_id, room.id)),
    }))
    .filter(({ entries }) => entries.length > 0);
  const batchEntries = batchNamesWithEntries
    .map((batch) => ({
      batch,
      entries: filteredEntries.filter((entry) => splitBatchNames(entry.class_name).includes(batch)),
    }))
    .filter(({ entries }) => entries.length > 0);
  const teacherEntries = visibleTeachers
    .map((teacher) => ({
      teacher,
      entries: filteredEntries.filter((entry) => sameId(entry.teacher_id, teacher.id)),
    }))
    .filter(({ teacher, entries }) => entries.length > 0 || (selectedTeacher !== 'all' && sameId(teacher.id, selectedTeacher)));

  const stats = {
    total: weekEntries.length,
    teachers: new Set(weekEntries.filter((entry) => !isNoTeacherSession(entry.session_type)).map((entry) => String(entry.teacher_id ?? ''))).size,
    batches: new Set(weekEntries.flatMap((entry) => splitBatchNames(entry.class_name))).size,
    online: weekEntries.filter((entry) => entry.session_mode === 'online').length,
  };

  const freeSlotsByDay = daysOfWeek
    .map((day) => {
      const dayEntries = weekEntries.filter((entry) => entry.day_of_week === day);
      if (dayEntries.length === 0) return null;
      const freeSlots = DEFAULT_TIME_SLOTS.filter((slot) => !dayEntries.some((entry) => entryCoversSlot(entry, slot)));
      return { day, freeSlots };
    })
    .filter((item): item is { day: DayOfWeek; freeSlots: string[] } => item !== null);

  const handleExport = async (format: 'excel' | 'pdf') => {
    try {
      setExporting(format);
      const response = await apiService.exportTimetableReport({
        export_format: format,
        view_by:
        viewMode === 'teacher' || viewMode === 'room' || viewMode === 'batch'
            ? viewMode
            : 'day',
        session_mode_filter: selectedSessionModeFilter,
        school_id: effectiveSchoolId,
        day_of_week: selectedDay === 'all' ? undefined : selectedDay,
        teacher_id: selectedTeacher === 'all' ? undefined : selectedTeacher,
        room_id: selectedRoom === 'all' ? undefined : selectedRoom,
        batch_name: selectedBatch === 'all' ? undefined : selectedBatch,
        // Only the shown week, so classes of other dates never mix into the sheet.
        range_start: referenceDate ? toInputDateValue(getWeekDateForDay(referenceDate, 'monday')) : undefined,
        range_end: referenceDate ? toInputDateValue(getWeekDateForDay(referenceDate, 'sunday')) : undefined,
      });

      const extension = format === 'excel' ? 'xlsx' : 'pdf';
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute(
        'download',
        `timetable-${selectedSessionModeFilter}-${viewMode}-${selectedDay === 'all' ? 'all' : selectedDay}.${extension}`
      );
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setAlert({ type: 'success', message: `Timetable ${format === 'excel' ? 'Excel' : 'PDF'} downloaded.` });
    } catch (error: any) {
      console.error('Error exporting timetable:', error);
      const noData = error?.response?.status === 404;
      setAlert({
        type: noData ? 'warning' : 'error',
        message: noData ? 'There are no timetable entries for these filters to export.' : 'Could not export the timetable.',
      });
    } finally {
      setExporting(null);
    }
  };

  const hasUnavailableReferences =
    referenceUnavailable.teachers
    || referenceUnavailable.rooms
    || referenceUnavailable.batches
    || referenceUnavailable.students;

  const weekStartLabel = formatDateBadge(weekDateByDay.monday);
  const weekEndLabel = formatDateBadge(weekDateByDay.sunday);
  const todayKey = toInputDateValue(new Date());
  const filtersActive = selectedDay !== 'all' || selectedTeacher !== 'all' || selectedRoom !== 'all'
    || selectedBatch !== 'all' || selectedSessionModeFilter !== 'all' || Boolean(appliedDateFrom || appliedDateTo);

  const clearFilters = () => {
    setSelectedDay('all');
    if (!isTeacherSelfView) setSelectedTeacher('all');
    setSelectedRoom('all');
    setSelectedBatch('all');
    setSelectedSessionModeFilter('all');
    setDateRangeFrom('');
    setDateRangeTo('');
    setAppliedDateFrom('');
    setAppliedDateTo('');
    // "Apply" on a date range loads every entry of the school; clearing goes back to the
    // week on screen, so load that week again instead of keeping the old list.
    setLoading(true);
    void refreshEntries()
      .catch((error) => {
        setAlert({ type: 'error', message: getRequestErrorMessage(error, 'Could not load the timetable for this week.') });
      })
      .finally(() => setLoading(false));
  };

  const viewTabs: Array<{ key: typeof viewMode; label: string; show: boolean }> = [
    { key: 'grid', label: 'Week Grid', show: true },
    { key: 'list', label: 'List', show: true },
    { key: 'teacher', label: 'By Teacher', show: true },
    { key: 'room', label: 'By Room', show: canManageTimetable },
    { key: 'batch', label: 'By Batch', show: canManageTimetable },
  ];

  const statCards = [
    { label: 'Classes this week', value: stats.total, tone: 'from-indigo-500 to-violet-600', icon: CalendarDays },
    { label: 'Teachers teaching', value: stats.teachers, tone: 'from-sky-500 to-cyan-600', icon: Users },
    { label: 'Batches covered', value: stats.batches, tone: 'from-emerald-500 to-teal-600', icon: Layers3 },
    { label: 'Online classes', value: stats.online, tone: 'from-amber-500 to-orange-600', icon: Wifi },
  ];

  const renderListTable = (rows: TimetableView[], options: { showClass: boolean; showTeacher: boolean; keyPrefix?: string }) => (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-100 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-4 py-3">Day</th>
            <th className="px-4 py-3">Time</th>
            {options.showClass ? <th className="px-4 py-3">Class / Batch</th> : null}
            <th className="px-4 py-3">Subject</th>
            <th className="px-4 py-3">Type</th>
            {options.showTeacher ? <th className="px-4 py-3">Teacher</th> : null}
            <th className="px-4 py-3">Room / Mode</th>
            <th className="px-4 py-3">Runs</th>
            {canManageTimetable ? <th className="px-4 py-3 text-right">Actions</th> : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((entry) => (
            <tr key={`${options.keyPrefix || ''}${entry.id}`} className="hover:bg-indigo-50/40">
              <td className="whitespace-nowrap px-4 py-3">
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                  {DAY_LABELS[entry.day_of_week]}
                </span>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-800">
                {formatTime(entry.start_time)} - {formatTime(entry.end_time)}
              </td>
              {options.showClass ? <td className="px-4 py-3 font-medium text-slate-900">{entry.class_name}</td> : null}
              <td className="px-4 py-3">
                <span className={`inline-block rounded-lg border px-2 py-0.5 text-xs font-semibold ${subjectTone(entry)}`}>
                  {entry.subject || '-'}
                </span>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{getSessionTypeLabel(entry.session_type)}</td>
              {options.showTeacher ? <td className="px-4 py-3 text-slate-700">{entry.teacher_name || '-'}</td> : null}
              <td className="px-4 py-3 text-slate-600">
                {getRoomModeSummary(entry)}
                {entry.session_mode === 'online' ? <span className="ml-1.5 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">Online</span> : null}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{getDateRangeLabel(entry)}</td>
              {canManageTimetable ? (
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  <IconButton title="Edit entry" tone="edit" size={16} onClick={() => handleEdit(entry)} />
                  <IconButton title="Delete entry" tone="delete" size={16} onClick={() => handleDelete(entry.id)} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const noEntriesState = (
    <EmptyState
      icon={<CalendarDays size={26} />}
      title={filtersActive ? 'No entries match these filters' : 'No timetable entries yet'}
      text={filtersActive
        ? 'Try another day, teacher, room or batch, or clear the filters.'
        : canManageTimetable
          ? 'Use "Add Entry" for one class, or "Bulk Entry" to add many batches or upload an Excel sheet.'
          : 'Your classes will show here once the school adds them to the timetable.'}
    />
  );

  return (
    <div className="min-h-full bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40 p-4 md:p-6">
      <div className="mx-auto max-w-[1600px] space-y-5">
        {/* Hero */}
        <section className="overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 p-6 text-white shadow-lg md:p-8">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/70">Academics</p>
              <h1 className="mt-1 text-2xl font-bold md:text-3xl">{isTeacherSelfView ? 'My Timetable' : 'Timetable Management'}</h1>
              <p className="mt-1.5 max-w-2xl text-sm text-white/85">
                {isTeacherSelfView
                  ? 'Your classes for the week, with batch, room and timing.'
                  : 'Plan weekly classes for every batch. Teacher, room and batch clashes are checked when you save.'}
              </p>
            </div>
          </div>
        </section>

        {alert ? <NoticeBox notice={alert} onClose={() => setAlert(null)} /> : null}
        {hasUnavailableReferences ? (
          <NoticeBox notice={{ type: 'warning', message: 'Batch list is not available right now, so adding entries is paused. Reload the page in a moment.' }} />
        ) : null}

        {/* Stats */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {statCards.map((card) => (
            <div key={card.label} className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${card.tone} p-5 text-white shadow-md`}>
              <card.icon size={64} className="absolute -right-2 -top-2 opacity-20" />
              <p className="text-xs font-semibold uppercase tracking-wide text-white/80">{card.label}</p>
              <p className="mt-2 text-3xl font-bold">{loading ? '–' : card.value}</p>
            </div>
          ))}
        </div>

        {/* Week + filters + export */}
        <section className={`${cardClass} space-y-4 p-4 md:p-5`}>
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReferenceDate((current) => shiftDateKey(current, -7) || current)}
                className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-50"
                title="Previous week"
                aria-label="Previous week"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="whitespace-nowrap rounded-xl bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800">
                <span className="hidden sm:inline">Week: </span>{weekStartLabel} – {weekEndLabel}
              </div>
              <button
                type="button"
                onClick={() => setReferenceDate((current) => shiftDateKey(current, 7) || current)}
                className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-50"
                title="Next week"
                aria-label="Next week"
              >
                <ChevronRight size={18} />
              </button>
              </div>
              <input
                type="date"
                value={referenceDate}
                onChange={(e) => e.target.value && setReferenceDate(e.target.value)}
                className={compactInputClass}
                aria-label="Pick a date to show its week"
              />
              {referenceDate !== todayKey ? (
                <button
                  type="button"
                  onClick={() => setReferenceDate(todayKey)}
                  className="rounded-xl bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-200"
                >
                  This week
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setSelectedDay(selectedDay === selectedReferenceDay ? 'all' : selectedReferenceDay)}
                className={`rounded-xl px-3 py-2 text-sm font-medium transition ${selectedDay === selectedReferenceDay ? 'bg-indigo-600 text-white' : 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200'}`}
              >
                {selectedDay === selectedReferenceDay ? 'Show full week' : `Only ${DAY_LABELS[selectedReferenceDay]}`}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleExport('excel')}
                disabled={exporting !== null}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
              >
                <FileSpreadsheet size={16} />
                {exporting === 'excel' ? 'Exporting...' : 'Export Excel'}
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={exporting !== null}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                <Download size={16} />
                {exporting === 'pdf' ? 'Exporting...' : 'Export PDF'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><Filter size={14} /> Filters</span>
            <select
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value as DayOfWeek | 'all')}
              className={compactInputClass}
              aria-label="Day"
            >
              <option value="all">All days</option>
              {daysOfWeek.map(day => (
                <option key={day} value={day}>{DAY_LABELS[day]}</option>
              ))}
            </select>

            <select
              value={selectedTeacher}
              onChange={(e) => setSelectedTeacher(e.target.value === 'all' ? 'all' : e.target.value)}
              disabled={referenceUnavailable.teachers}
              className={compactInputClass}
              aria-label="Teacher"
            >
              <option value="all">{isTeacherSelfView ? 'My timetable' : 'All teachers'}</option>
              {visibleTeachers.map(teacher => (
                <option key={teacher.id} value={teacher.id}>{teacher.name}</option>
              ))}
            </select>

            {canManageTimetable ? (
              <select
                value={selectedRoom}
                onChange={(e) => setSelectedRoom(e.target.value === 'all' ? 'all' : e.target.value)}
                disabled={referenceUnavailable.rooms}
                className={compactInputClass}
                aria-label="Room"
              >
                <option value="all">All rooms</option>
                {normalizedRooms.map(room => (
                  <option key={room.id} value={room.id}>{room.name}</option>
                ))}
              </select>
            ) : null}

            {canManageTimetable ? (
              <select
                value={selectedBatch}
                onChange={(e) => setSelectedBatch(e.target.value)}
                disabled={referenceUnavailable.batches}
                className={compactInputClass}
                aria-label="Batch"
              >
                <option value="all">All batches</option>
                {batchNamesWithEntries.map(batch => (
                  <option key={batch} value={batch}>{batch}</option>
                ))}
              </select>
            ) : null}

            <select
              value={selectedSessionModeFilter}
              onChange={(e) => setSelectedSessionModeFilter(e.target.value as TimetableSessionModeFilter)}
              className={compactInputClass}
              aria-label="Mode"
            >
              <option value="all">All modes</option>
              <option value="offline">Offline only</option>
              <option value="online">Online only</option>
              <option value="merged">Online + offline (export split by mode)</option>
            </select>

            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-2 py-1.5">
              <span className="text-xs font-medium text-slate-500">Runs between</span>
              <input
                type="date"
                value={dateRangeFrom}
                onChange={(e) => setDateRangeFrom(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                aria-label="Date range from"
              />
              <span className="text-xs text-slate-400">and</span>
              <input
                type="date"
                value={dateRangeTo}
                onChange={(e) => setDateRangeTo(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                aria-label="Date range to"
              />
              <button
                type="button"
                onClick={() => {
                  setAppliedDateFrom(dateRangeFrom);
                  setAppliedDateTo(dateRangeTo);
                  void refreshEntriesWithDates().catch((error) => {
                    setAlert({ type: 'error', message: getRequestErrorMessage(error, 'Could not load the timetable entries.') });
                  });
                }}
                className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Apply
              </button>
            </div>

            {filtersActive ? (
              <button type="button" onClick={clearFilters} className="text-xs font-semibold text-rose-600 hover:text-rose-700">
                Clear filters
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-1.5 rounded-2xl bg-slate-100/80 p-1.5">
            {viewTabs.filter((tab) => tab.show).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setViewMode(tab.key)}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${viewMode === tab.key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </section>

        {/* Actions, right above the timetable so they never need a scroll to the top */}
        {canManageTimetable ? (
          <section className="sticky top-0 z-20 -mx-1 rounded-2xl border border-slate-200/80 bg-white/95 px-3 py-2.5 shadow-sm backdrop-blur">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openCreateForm}
                disabled={hasUnavailableReferences}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus size={17} />
                Add Entry
              </button>
              <button
                type="button"
                onClick={() => setShowBulkForm(true)}
                disabled={hasUnavailableReferences}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 ring-1 ring-indigo-200 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Upload size={17} />
                Bulk Entry
              </button>
              <button
                type="button"
                onClick={() => setShowCopyDay((current) => !current)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ring-1 transition ${showCopyDay ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-indigo-50 text-indigo-700 ring-indigo-200 hover:bg-indigo-100'}`}
              >
                <Copy size={17} />
                Copy Day
              </button>
              <button
                type="button"
                onClick={() => setShowBuilder((current) => !current)}
                disabled={hasUnavailableReferences}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ring-1 transition disabled:cursor-not-allowed disabled:opacity-60 ${showBuilder ? 'bg-emerald-600 text-white ring-emerald-600 hover:bg-emerald-500' : 'bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100'}`}
              >
                <LayoutGrid size={17} />
                {showBuilder ? 'Back to Timetable' : 'Drag & Drop Builder'}
              </button>
              <button
                type="button"
                onClick={() => setShowTeacherSchedule((current) => !current)}
                disabled={referenceUnavailable.teachers}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ring-1 transition disabled:cursor-not-allowed disabled:opacity-60 ${showTeacherSchedule ? 'bg-sky-600 text-white ring-sky-600 hover:bg-sky-500' : 'bg-sky-50 text-sky-700 ring-sky-200 hover:bg-sky-100'}`}
                title="See one teacher's busy and free periods this week"
              >
                <UserRound size={17} />
                Teacher Schedule
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteFiltered(true)}
                disabled={hasUnavailableReferences || !hasActiveFilter || filteredEntries.length === 0}
                className="ml-auto inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-rose-700 ring-1 ring-rose-200 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                title={hasActiveFilter ? 'Delete only the classes that match the filters' : 'Choose a day, teacher, room, batch, mode or date range in the filters first'}
              >
                <Trash2 size={17} />
                Delete filtered{hasActiveFilter ? ` (${deleteFilteredTargets.length})` : ''}
              </button>
              <button
                type="button"
                onClick={handleDeleteAllEntries}
                disabled={hasUnavailableReferences || entries.length === 0}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 ring-1 ring-rose-200 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 size={17} />
                Delete All
              </button>
            </div>
          </section>
        ) : null}

        {/* Delete filtered */}
        {canManageTimetable && showDeleteFiltered ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-label="Delete filtered classes">
            <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
              <div className="flex items-start justify-between bg-gradient-to-r from-rose-600 to-rose-500 px-5 py-4 text-white">
                <div>
                  <h3 className="text-lg font-bold">Delete {deleteFilteredTargets.length} class{deleteFilteredTargets.length === 1 ? '' : 'es'}?</h3>
                  <p className="text-sm text-white/90">
                    {[
                      selectedDay !== 'all' ? DAY_LABELS[selectedDay] : '',
                      selectedTeacher !== 'all' ? (ensureArray<Teacher>(teachers).find((t) => sameId(t.id, selectedTeacher))?.name || 'Teacher') : '',
                      selectedRoom !== 'all' ? `Room ${normalizedRooms.find((r) => sameId(r.id, selectedRoom))?.name || ''}` : '',
                      selectedBatch !== 'all' ? selectedBatch : '',
                      selectedSessionModeFilter !== 'all' ? String(selectedSessionModeFilter) : '',
                      appliedDateFrom || appliedDateTo ? `${appliedDateFrom || '…'} to ${appliedDateTo || '…'}` : '',
                    ].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <button type="button" onClick={() => setShowDeleteFiltered(false)} disabled={Boolean(deletingFiltered)} aria-label="Close" className="rounded-lg p-1 hover:bg-white/15"><X size={18} /></button>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
                {deleteFilteredTargets.length === 0 ? (
                  <p className="text-sm text-slate-700">No class can be deleted with these filters.</p>
                ) : (
                <>
                <p className="text-sm text-slate-700">
                  Only these classes are deleted. A weekly class is removed from every week. This cannot be undone.
                </p>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-slate-600">
                        {['Day', 'Time', 'Batch', 'Subject', 'Teacher', 'Room'].map((label) => (
                          <th key={label} className="whitespace-nowrap border-b border-slate-200 px-2 py-1.5 font-semibold">{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {deleteFilteredTargets.map((entry) => (
                        <tr key={entry.id} className="border-b border-slate-100">
                          <td className="whitespace-nowrap px-2 py-1 font-semibold text-slate-800">{DAY_LABELS[entry.day_of_week]}{entry.start_date && entry.end_date && entry.start_date === entry.end_date ? <span className="block text-[10px] font-normal text-slate-500">{entry.start_date}</span> : null}</td>
                          <td className="whitespace-nowrap px-2 py-1 text-slate-700">{formatTime(entry.start_time)} – {formatTime(entry.end_time)}</td>
                          <td className="px-2 py-1 text-slate-800">{entry.class_name}</td>
                          <td className="px-2 py-1 text-slate-700">{entry.subject || getSessionTypeLabel(entry.session_type)}</td>
                          <td className="px-2 py-1 text-slate-700">{entry.teacher_name || '—'}</td>
                          <td className="whitespace-nowrap px-2 py-1 text-slate-700">{entry.room_name || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
                )}
                {deleteFilteredSkipped.length ? (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
                    {deleteFilteredSkipped.length} class{deleteFilteredSkipped.length === 1 ? ' is' : 'es are'} shared with other batches and will be kept
                    ({deleteFilteredSkipped.map((entry) => `${DAY_LABELS[entry.day_of_week]} ${formatTime(entry.start_time)}: ${entry.class_name}`).join('; ')}).
                    Edit or delete them one by one if needed.
                  </p>
                ) : null}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
                <button type="button" onClick={() => setShowDeleteFiltered(false)} disabled={Boolean(deletingFiltered)} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
                <button
                  type="button"
                  onClick={() => void handleDeleteFiltered()}
                  disabled={Boolean(deletingFiltered) || deleteFilteredTargets.length === 0}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  <Trash2 size={15} />
                  {deletingFiltered ? `Deleting… (${deletingFiltered.done}/${deletingFiltered.total})` : `Delete ${deleteFilteredTargets.length}`}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Copy day */}
        {canManageTimetable && showCopyDay ? (
          <section className={`${cardClass} p-5`}>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900"><Copy size={18} className="text-indigo-600" /> Copy a day's timetable</h2>
                <p className="mt-1 text-sm text-slate-500">Copy every class of one day to another day, e.g. Monday to Tuesday. Clashes are still checked.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,auto)] lg:items-end">
                <div>
                  <label className={labelClass}>From</label>
                  <select
                    value={copyDayForm.source_day}
                    onChange={(e) => setCopyDayForm((current) => ({ ...current, source_day: e.target.value as DayOfWeek }))}
                    className={compactInputClass}
                  >
                    {daysOfWeek.map((day) => (
                      <option key={day} value={day}>{DAY_LABELS[day]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>To</label>
                  <select
                    value={copyDayForm.target_day}
                    onChange={(e) => setCopyDayForm((current) => ({ ...current, target_day: e.target.value as DayOfWeek }))}
                    className={compactInputClass}
                  >
                    {daysOfWeek.map((day) => (
                      <option key={day} value={day}>{DAY_LABELS[day]}</option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={copyDayForm.replace_target}
                    onChange={(e) => setCopyDayForm((current) => ({ ...current, replace_target: e.target.checked }))}
                    className="rounded"
                  />
                  Replace the target day's entries
                </label>
                <button
                  type="button"
                  onClick={handleCopyDayTimetable}
                  disabled={copyingDay}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
                >
                  {copyingDay ? 'Copying...' : 'Copy Timetable'}
                </button>
              </div>
            </div>
          </section>
        ) : null}

        {canManageTimetable && showTeacherSchedule && !loading ? (
          <TeacherSchedule
            entries={normalizedEntries}
            teachers={ensureArray<Teacher>(teachers)}
            weekDateKeyByDay={weekDateKeyByDay}
            dayLabels={DAY_LABELS}
            initialTeacherId={scheduleTeacherId}
            onTeacherChange={setScheduleTeacherId}
            onClose={() => setShowTeacherSchedule(false)}
          />
        ) : null}

        {canManageTimetable && showBuilder && !loading ? (
          <TimetableBuilder
            entries={normalizedEntries}
            weekDateKeyByDay={weekDateKeyByDay}
            batchOptions={batchNamesWithEntries}
            subjectSuggestions={subjectSuggestions}
            teachers={ensureArray<Teacher>(teachers)}
            rooms={normalizedRooms}
            schoolId={effectiveSchoolId}
            dayLabels={DAY_LABELS}
            apiService={apiService as any}
            onChanged={() => refreshEntries()}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onTeacherClick={openTeacherSchedule}
          />
        ) : null}

        {loading ? (
          <div className={`${cardClass} space-y-3 p-5`}>
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded-xl bg-slate-100" />
            ))}
          </div>
        ) : null}

        {/* Grid View */}
        {!loading && !showBuilder && viewMode === 'grid' && (
          weekEntries.length === 0 ? noEntriesState : (
            <div className={`${cardClass} overflow-hidden`}>
              <div className="max-h-[calc(100vh-11rem)] overflow-auto">
                <table className="min-w-full border-separate border-spacing-0 text-sm">
                  <thead className="sticky top-0 z-20">
                    <tr>
                      <th className="sticky left-0 z-30 border-b border-slate-200 bg-slate-50 px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Time
                      </th>
                      {gridDays.map(day => {
                        const isToday = weekDateKeyByDay[day] === todayKey;
                        return (
                          <th key={day} className={`min-w-[190px] border-b border-l border-slate-200 px-3 py-2 text-left ${isToday ? 'bg-indigo-50' : 'bg-slate-50'}`}>
                            <div className={`text-xs font-bold uppercase tracking-wide ${isToday ? 'text-indigo-700' : 'text-slate-600'}`}>{DAY_LABELS[day]}</div>
                            <div className="mt-0.5 text-[11px] font-medium text-slate-400">
                              {formatDateBadge(weekDateByDay[day])}{isToday ? ' · Today' : ''}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {gridTimeSlots.map(time => (
                      <tr key={time}>
                        <td className="sticky left-0 z-10 whitespace-nowrap border-b border-slate-200 bg-indigo-50 px-3 py-2.5 align-top text-sm font-extrabold text-indigo-900">
                          {formatTime(time)}
                        </td>
                        {gridDays.map(day => {
                          const dayEntries = getEntriesForDayAndTime(day, time);
                          return (
                            <td key={day} className="border-b border-l border-slate-100 px-2 py-2 align-top">
                              <div className="space-y-1.5">
                                {[...dayEntries].sort((a, b) => String(a.class_name).localeCompare(String(b.class_name), undefined, { numeric: true })).map(entry => {
                                  const startsHere = normalizeTime(entry.start_time) === normalizeTime(time);
                                  if (!startsHere) {
                                    return (
                                      <div key={entry.id} className={`rounded-lg border border-dashed px-2 py-1 text-[11px] opacity-70 ${subjectTone(entry)}`}>
                                        ↳ {entry.subject || getSessionTypeLabel(entry.session_type)} · {entry.class_name} (till {formatTime(entry.end_time)})
                                      </div>
                                    );
                                  }
                                  if (isNoTeacherSession(entry.session_type)) {
                                    return (
                                      <div key={entry.id} className="flex items-center justify-between gap-1 rounded-lg border border-slate-200 bg-slate-100 px-2 py-1 text-[11px] text-slate-600">
                                        <span>
                                          <span className="font-semibold text-slate-700">{getSessionTypeLabel(entry.session_type)}</span> · {entry.class_name}
                                          <span className="text-slate-400"> · till {formatTime(entry.end_time)}</span>
                                        </span>
                                        {canManageTimetable ? (
                                          <span className="flex shrink-0">
                                            <IconButton title="Edit entry" tone="edit" size={11} onClick={() => handleEdit(entry)} />
                                            <IconButton title="Delete entry" tone="delete" size={11} onClick={() => handleDelete(entry.id)} />
                                          </span>
                                        ) : null}
                                      </div>
                                    );
                                  }
                                  return (
                                    <div key={entry.id} className={`group rounded-lg border border-l-[5px] border-slate-300 px-2 py-1.5 shadow-sm ${subjectSolid(entry.subject).bar} ${subjectSolid(entry.subject).bg}`}>
                                      <div className="flex items-center justify-between gap-1">
                                        <div className="truncate text-[13px] font-extrabold leading-tight text-slate-950" title={entry.class_name}>{entry.class_name}</div>
                                        {canManageTimetable ? (
                                          <span className="flex shrink-0">
                                            <IconButton title="Edit entry" tone="edit" size={11} onClick={() => handleEdit(entry)} />
                                            <IconButton title="Delete entry" tone="delete" size={11} onClick={() => handleDelete(entry.id)} />
                                          </span>
                                        ) : null}
                                      </div>
                                      <div className="mt-1 flex min-w-0 items-center gap-1">
                                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold ${subjectSolid(entry.subject).pill}`}>
                                          {entry.subject || getSessionTypeLabel(entry.session_type)}
                                        </span>
                                        {entry.session_type && entry.session_type !== 'regular_class' ? (
                                          <span className="shrink-0 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">{getSessionTypeLabel(entry.session_type)}</span>
                                        ) : null}
                                        {entry.session_mode === 'online' ? (
                                          <span className="shrink-0 rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">Online</span>
                                        ) : null}
                                        <span className="truncate text-[14px] font-bold text-slate-900" title={[entry.teacher_name || 'No teacher', entry.room_name ? `Room ${entry.room_name}` : ''].filter(Boolean).join(' · ')}>
                                          {canManageTimetable && entry.teacher_id ? (
                                            <button
                                              type="button"
                                              onClick={() => openTeacherSchedule(entry.teacher_id)}
                                              className="font-bold underline decoration-dotted underline-offset-2 hover:text-indigo-700"
                                              title={`See ${entry.teacher_name || 'this teacher'}'s free periods`}
                                            >
                                              {entry.teacher_name || 'Teacher'}
                                            </button>
                                          ) : (entry.teacher_name || 'No teacher')}
                                          {entry.room_name ? <span className="text-[12px] font-semibold text-slate-600"> · {entry.room_name}</span> : null}
                                        </span>
                                      </div>
                                      <div className="text-[11px] font-semibold text-slate-600">
                                        {[`${formatTime(entry.start_time)} - ${formatTime(entry.end_time)}`, entry.online_platform || null].filter(Boolean).join(' · ')}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        )}

        {/* List View */}
        {!loading && !showBuilder && viewMode === 'list' && (
          filteredEntries.length === 0 ? noEntriesState : (
            <div className={`${cardClass} overflow-hidden`}>
              {renderListTable(filteredEntries, { showClass: true, showTeacher: true })}
            </div>
          )
        )}

        {/* Teacher View */}
        {!loading && !showBuilder && viewMode === 'teacher' && (
          teacherEntries.length === 0 ? noEntriesState : (
            <div className="space-y-5">
              {teacherEntries.map(({ teacher, entries: rows }) => (
                <section key={teacher.id} className={`${cardClass} p-5`}>
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600"><Users size={18} /></span>
                      {teacher.name}
                      {teacher.subject ? <span className="text-sm font-normal text-slate-500">· {teacher.subject}</span> : null}
                    </h3>
                    <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">{rows.length} {rows.length === 1 ? 'class' : 'classes'}</span>
                  </div>
                  {rows.length === 0 ? (
                    <p className="text-sm text-slate-500">No timetable entries for this teacher.</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {rows.map(entry => (
                        <EntryCard key={entry.id} entry={entry} canManage={canManageTimetable} onEdit={handleEdit} onDelete={handleDelete} hideTeacher />
                      ))}
                    </div>
                  )}
                </section>
              ))}
            </div>
          )
        )}

        {/* Room View */}
        {!loading && !showBuilder && viewMode === 'room' && (
          roomEntries.length === 0 ? (
            <EmptyState icon={<Building2 size={26} />} title="No room bookings" text="No timetable entry with a room matches these filters." />
          ) : (
            <div className="space-y-5">
              {roomEntries.map(({ room, entries: roomWiseEntries }) => (
                <section key={room.id} className={`${cardClass} p-5`}>
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-100 text-cyan-700"><Building2 size={18} /></span>
                      {room.name}
                    </h3>
                    <span className="rounded-full bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-700">{roomWiseEntries.length} bookings</span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {roomWiseEntries.map(entry => (
                      <EntryCard key={entry.id} entry={entry} canManage={canManageTimetable} onEdit={handleEdit} onDelete={handleDelete} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )
        )}

        {/* Batch View */}
        {!loading && !showBuilder && viewMode === 'batch' && (
          batchEntries.length === 0 ? (
            <EmptyState icon={<Layers3 size={26} />} title="No batch timetable" text="No timetable entry matches these batch filters." />
          ) : (
            <div className="space-y-5">
              {batchEntries.map(({ batch, entries: batchWiseEntries }) => (
                <section key={batch} className={`${cardClass} overflow-hidden`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700"><Layers3 size={18} /></span>
                      {batch}
                    </h3>
                    <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">{batchWiseEntries.length} classes</span>
                  </div>
                  {renderListTable(batchWiseEntries, { showClass: false, showTeacher: true, keyPrefix: `${batch}-` })}
                </section>
              ))}
            </div>
          )
        )}

        {/* Week report */}
        {!loading && !showBuilder && canManageTimetable ? (
          <WeekReport
            entries={weekEntries}
            freeSlotsByDay={freeSlotsByDay}
            dayLabels={DAY_LABELS}
            formatTime={formatTime}
            cardClass={cardClass}
          />
        ) : null}

        {!loading ? (
          <p className="text-center text-xs text-slate-500">
            {entries.length} timetable {entries.length === 1 ? 'entry' : 'entries'} loaded
            {filtersActive ? ` · ${filteredEntries.length} match the filters` : ''}
          </p>
        ) : null}
      </div>

      {/* Form Modal */}
      {canManageTimetable && showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 px-6 py-5 text-white">
              <h2 className="text-xl font-bold">
                {editingEntry ? 'Edit Timetable Entry' : 'Add Timetable Entry'}
              </h2>
              <p className="mt-0.5 text-sm text-white/85">One class for one or more batches. The date sets the week day and the week it starts from.</p>
            </div>

            <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
              <div className="space-y-4 overflow-y-auto px-6 py-5">
                {formError ? <NoticeBox notice={{ type: 'error', message: formError }} onClose={() => setFormError(null)} /> : null}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelClass}>Session Type *</label>
                    <select
                      value={formData.session_type}
                      onChange={(e) =>
                        setFormData((current) => {
                          const nextSessionType = e.target.value as TimetableSessionType;
                          return {
                            ...current,
                            session_type: nextSessionType,
                            teacher_id: isNoTeacherSession(nextSessionType) ? '' : current.teacher_id,
                            subject:
                              nextSessionType === 'break_time'
                                ? 'Break Time'
                                : nextSessionType === 'self_study'
                                  ? current.subject === 'Break Time' || !current.subject
                                    ? 'Self Study'
                                    : current.subject
                                  : current.subject === 'Break Time' || current.subject === 'Self Study'
                                    ? ''
                                    : current.subject,
                          };
                        })
                      }
                      className={inputClass}
                      required
                    >
                      <option value="regular_class">Regular Class</option>
                      <option value="break_time">Break Time</option>
                      <option value="doubt_session">Doubt Session</option>
                      <option value="extra_class">Extra Class</option>
                      <option value="self_study">Self Study</option>
                    </select>
                  </div>

                  <div>
                    <label className={labelClass}>Session Mode *</label>
                    <select
                      value={formData.session_mode}
                      onChange={(e) => setFormData({ ...formData, session_mode: e.target.value as TimetableSessionMode })}
                      className={inputClass}
                      required
                    >
                      <option value="offline">Offline Class</option>
                      <option value="online">Online Class</option>
                    </select>
                  </div>

                  {formData.session_type === 'extra_class' ? (
                    <div className="sm:col-span-2">
                      <label className={labelClass}>Extra Class Type</label>
                      <select
                        value={formData.extra_class_scope}
                        onChange={(e) => setFormData({ ...formData, extra_class_scope: e.target.value as TimetableExtraClassScope })}
                        className={inputClass}
                      >
                        <option value="general">General Extra Class</option>
                        <option value="class_wise">Class Wise Extra Class</option>
                        <option value="subject_wise">Subject Wise Extra Class</option>
                      </select>
                    </div>
                  ) : null}

                  {!isNoTeacherSession(formData.session_type) && (
                    <div className="sm:col-span-2">
                      <label className={labelClass}>Teacher *</label>
                      <select
                        value={formData.teacher_id}
                        onChange={(e) => {
                          const selectedTeacherData = visibleTeachers.find((teacher) => sameId(teacher.id, e.target.value));
                          setFormData({
                            ...formData,
                            teacher_id: e.target.value,
                            subject: selectedTeacherData?.subject || formData.subject,
                          });
                        }}
                        className={inputClass}
                        required
                      >
                        <option value="">Select teacher</option>
                        {visibleTeachers.map(teacher => (
                          <option key={teacher.id} value={teacher.id}>{teacherOptionLabel(teacher)}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="sm:col-span-2">
                    <label className={labelClass}>Subject {formData.session_type === 'break_time' ? '' : '*'}</label>
                    <input
                      type="text"
                      list="timetable-subject-options"
                      value={formData.subject}
                      onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                      className={inputClass}
                      placeholder={formData.session_type === 'break_time' ? 'Set to Break Time' : formData.session_type === 'self_study' ? 'Self Study subject' : 'Filled from the teacher; pick from the list'}
                      required={formData.session_type !== 'break_time'}
                      disabled={formData.session_type === 'break_time'}
                    />
                    <datalist id="timetable-subject-options">
                      {subjectSuggestions.map((subject) => <option key={subject} value={subject} />)}
                    </datalist>
                    {formData.session_type !== 'break_time' ? (
                      <p className="mt-1 text-xs text-slate-500">The subject must exist in the school's subject list.</p>
                    ) : null}
                  </div>

                  <div>
                    <label className={labelClass}>Date (week day comes from it)</label>
                    <input
                      type="date"
                      value={formData.picked_date}
                      onChange={(e) => {
                        const dateVal = e.target.value;
                        setFormData((current) => ({
                          ...current,
                          picked_date: dateVal,
                          only_this_date: dateVal ? current.only_this_date : false,
                          day_of_week: dateVal ? getDayOfWeekFromDate(dateVal) : current.day_of_week,
                        }));
                      }}
                      className={inputClass}
                    />
                    {formData.picked_date ? (
                      <label className="mt-2 flex cursor-pointer items-center gap-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                        <input
                          type="checkbox"
                          checked={formData.only_this_date}
                          onChange={(e) => setFormData((current) => ({ ...current, only_this_date: e.target.checked }))}
                          className="h-4 w-4 rounded border-amber-300 text-amber-600"
                        />
                        Only this date (do not repeat every week)
                      </label>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500">Leave empty for a class that runs every week.</p>
                    )}
                  </div>

                  <div>
                    <label className={labelClass}>Day of Week *</label>
                    <select
                      value={formData.day_of_week}
                      onChange={(e) => setFormData({ ...formData, day_of_week: e.target.value as DayOfWeek })}
                      className={inputClass}
                      required
                    >
                      {daysOfWeek.map(day => (
                        <option key={day} value={day}>{DAY_LABELS[day]}</option>
                      ))}
                    </select>
                  </div>

                  <TimeRangeFields
                    idPrefix="timetable-entry"
                    start={formData.start_time}
                    end={formData.end_time}
                    onChange={(start_time, end_time) => setFormData((prev) => ({ ...prev, start_time, end_time }))}
                    inputClass={inputClass}
                    labelClass={labelClass}
                  />

                  <div className="sm:col-span-2">
                    <label className={labelClass}>Room {formData.session_mode === 'online' ? '(optional, e.g. smart board room)' : ''}</label>
                    <select
                      value={formData.room_id}
                      onChange={(e) => setFormData({ ...formData, room_id: e.target.value })}
                      className={inputClass}
                    >
                      <option value="">No room</option>
                      {normalizedRooms.map(room => (
                        <option key={room.id} value={room.id}>{room.name}</option>
                      ))}
                    </select>
                  </div>

                  {formData.session_mode === 'online' && (
                    <>
                      <div>
                        <label className={labelClass}>Online Platform</label>
                        <input
                          type="text"
                          value={formData.online_platform}
                          onChange={(e) => setFormData({ ...formData, online_platform: e.target.value })}
                          className={inputClass}
                          placeholder="Zoom / Google Meet / Teams"
                        />
                      </div>
                      <div>
                        <label className={labelClass}>Meeting Link</label>
                        <input
                          type="url"
                          value={formData.online_link}
                          onChange={(e) => setFormData({ ...formData, online_link: e.target.value })}
                          className={inputClass}
                          placeholder="https://..."
                        />
                      </div>
                    </>
                  )}

                  <div className="sm:col-span-2">
                    <label className={labelClass}>Class / Batch * <span className="font-normal text-slate-400">({formData.class_names.length} selected)</span></label>
                    {batchOptionsForForm.length === 0 ? (
                      <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                        No batches or classes found. Add them in Batch Management first; they will show here.
                      </p>
                    ) : (
                      <>
                      {formData.class_names.length ? (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {formData.class_names.map((name) => (
                            <button
                              key={name}
                              type="button"
                              onClick={() => setFormData((current) => ({ ...current, class_names: current.class_names.filter((item) => item !== name) }))}
                              className="rounded-full bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
                              title="Remove"
                            >
                              {name} ×
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <input
                        type="search"
                        value={batchSearch}
                        onChange={(e) => setBatchSearch(e.target.value)}
                        placeholder={`Search ${batchOptionsForForm.length} batches...`}
                        className={`${inputClass} mb-2`}
                      />
                      <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2 sm:grid-cols-2">
                        {batchOptionsForForm.filter((batch) => !batchSearch.trim() || batch.toLowerCase().includes(batchSearch.trim().toLowerCase())).map((batch) => {
                          const checked = formData.class_names.includes(batch);
                          return (
                            <label
                              key={batch}
                              className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition ${checked ? 'bg-indigo-50 text-indigo-800' : 'hover:bg-slate-50'}`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setFormData((current) => ({
                                    ...current,
                                    class_names: current.class_names.includes(batch)
                                      ? current.class_names.filter((name) => name !== batch)
                                      : [...current.class_names, batch],
                                  }))
                                }
                                className="rounded"
                              />
                              <span className="break-words" title={batch}>{batch}</span>
                            </label>
                          );
                        })}
                      </div>
                      </>
                    )}
                    <p className="mt-1 text-xs text-slate-500">Pick more than one batch for a combined class.</p>
                  </div>

                  <div className="sm:col-span-2">
                    <label className={labelClass}>Notes</label>
                    <textarea
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      className={inputClass}
                      rows={2}
                      placeholder="Break note, doubt session topic, extra class reason, etc."
                    />
                  </div>
                </div>
              </div>

              <div className="flex gap-3 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
                <button
                  type="button"
                  onClick={resetForm}
                  disabled={submitting}
                  className="flex-1 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
                >
                  {submitting ? (editingEntry ? 'Saving...' : 'Adding...') : (editingEntry ? 'Save Changes' : 'Add Entry')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Entry Modal */}
      {showBulkForm && (
        <BulkEntryModal
          onClose={() => { setShowBulkForm(false); void refreshEntries().catch(() => {}); }}
          onCreated={(firstDate) => {
            setShowBulkForm(false);
            if (!showWeekOf(firstDate)) void refreshEntries().catch(() => {});
          }}
          teachers={visibleTeachers}
          rooms={normalizedRooms}
          batchOptions={batchOptions}
          subjectSuggestions={subjectSuggestions}
          effectiveSchoolId={effectiveSchoolId}
          apiService={apiService}
        />
      )}
    </div>
  );
};

interface BulkEntryModalProps {
  onClose: () => void;
  onCreated: (firstDate?: string) => void;
  teachers: Teacher[];
  rooms: Room[];
  batchOptions: string[];
  subjectSuggestions: string[];
  effectiveSchoolId: string | number | undefined;
  apiService: typeof apiService;
}

function BulkEntryModal({ onClose, onCreated, teachers, rooms, batchOptions, subjectSuggestions, effectiveSchoolId, apiService }: BulkEntryModalProps) {
  const [pickedDate, setPickedDate] = useState('');
  const [onlyThisDate, setOnlyThisDate] = useState(false);
  const [excelOnlyThisDate, setExcelOnlyThisDate] = useState(false);
  const [teacherId, setTeacherId] = useState('');
  const [selectedBatches, setSelectedBatches] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [roomId, setRoomId] = useState('');
  const [sessionMode, setSessionMode] = useState<TimetableSessionMode>('offline');
  const [notes, setNotes] = useState('');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [alert, setAlert] = useState<Notice | null>(null);
  const [bulkProgress, setBulkProgress] = useState(0);
  const [bulkTab, setBulkTab] = useState<'manual' | 'excel'>('manual');
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const downloadTemplate = async () => {
    try {
      const response = await apiService.downloadTimetableTemplate();
      const url = window.URL.createObjectURL(response.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'timetable_template.xlsx';
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Template download error:', err);
      setAlert({ type: 'error', message: 'Could not download the template.' });
    }
  };

  const handleExcelUpload = async () => {
    if (!excelFile) return;
    setUploading(true);
    setAlert(null);
    try {
      const response = await apiService.uploadTimetableExcel(excelFile, effectiveSchoolId, excelOnlyThisDate);
      const data = response.data;
      const createdCount = data.created || 0;
      const errorList: string[] = data.errors || [];
      if (errorList.length) {
        setAlert({
          type: createdCount > 0 ? 'warning' : 'error',
          message: `${createdCount} ${createdCount === 1 ? 'entry' : 'entries'} added, ${errorList.length} ${errorList.length === 1 ? 'row' : 'rows'} skipped:\n${errorList.join('\n')}`,
        });
        console.error('Upload errors:', errorList);
      } else if (createdCount > 0) {
        setAlert({ type: 'success', message: `${createdCount} ${createdCount === 1 ? 'entry' : 'entries'} added from Excel.` });
        setTimeout(() => onCreated(), 1200);
      } else {
        setAlert({ type: 'warning', message: 'The sheet has no rows to add.' });
      }
    } catch (err: any) {
      setAlert({ type: 'error', message: getRequestErrorMessage(err, 'Upload failed.') });
    }
    setUploading(false);
  };

  const dayOfWeek = pickedDate ? getDayOfWeekFromDate(pickedDate) : null;

  const handleBatchToggle = (batch: string) => {
    setSelectedBatches(prev =>
      prev.includes(batch) ? prev.filter(b => b !== batch) : [...prev, batch]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickedDate || !dayOfWeek || !teacherId || selectedBatches.length === 0 || !startTime || !endTime || !subject.trim()) {
      setAlert({ type: 'error', message: 'Date, teacher, subject, start time, end time and at least one batch are required.' });
      return;
    }
    if (compareTimeValues(startTime, endTime) >= 0) {
      setAlert({ type: 'error', message: 'End time must be after start time.' });
      return;
    }

    setBulkSubmitting(true);
    setBulkProgress(0);
    setAlert(null);

    let successCount = 0;
    const errorMessages: string[] = [];
    const failedBatches: string[] = [];
    for (let i = 0; i < selectedBatches.length; i++) {
      const batch = selectedBatches[i];
      setBulkProgress(i + 1);
      try {
        await apiService.createTimetableEntry({
          teacher_id: teacherId,
          room_id: roomId || undefined,
          session_mode: sessionMode,
          session_type: 'regular_class',
          notes: notes || undefined,
          day_of_week: dayOfWeek,
          start_time: startTime,
          end_time: endTime,
          class_name: batch,
          subject: subject.trim(),
          start_date: pickedDate,
          end_date: onlyThisDate ? pickedDate : undefined,
        }, effectiveSchoolId);
        successCount += 1;
      } catch (err: any) {
        const msg = `${batch}: ${getRequestErrorMessage(err, 'Failed')}`;
        errorMessages.push(msg);
        failedBatches.push(batch);
        console.error(msg);
      }
    }

    setBulkProgress(selectedBatches.length);
    setBulkSubmitting(false);
    if (errorMessages.length === 0) {
      setAlert({ type: 'success', message: `${successCount} ${successCount === 1 ? 'entry' : 'entries'} added.` });
      setTimeout(() => onCreated(pickedDate), 1200);
    } else {
      // Keep only the failed batches ticked, so a fix-and-retry does not add the good ones twice.
      setSelectedBatches(failedBatches);
      setAlert({
        type: successCount > 0 ? 'warning' : 'error',
        message: `${successCount} added, ${errorMessages.length} failed (still ticked below):\n${errorMessages.join('\n')}`,
      });
    }
  };

  const tabClass = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-semibold transition ${active ? 'bg-white text-indigo-700 shadow-sm' : 'text-white/85 hover:text-white'}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-violet-700 via-indigo-700 to-sky-600 px-6 py-5 text-white">
          <div>
            <h2 className="text-xl font-bold">Bulk Entry</h2>
            <p className="text-sm text-white/85">Same class for many batches, or upload an Excel sheet.</p>
          </div>
          <div className="flex gap-1 rounded-xl bg-white/15 p-1">
            <button type="button" onClick={() => { setBulkTab('manual'); setAlert(null); }} className={tabClass(bulkTab === 'manual')}>
              Manual
            </button>
            <button type="button" onClick={() => { setBulkTab('excel'); setAlert(null); }} className={tabClass(bulkTab === 'excel')}>
              Excel Upload
            </button>
          </div>
        </div>

        {bulkTab === 'manual' ? (
          <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
            <div className="space-y-4 overflow-y-auto p-6">
              {alert ? <NoticeBox notice={alert} onClose={() => setAlert(null)} /> : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelClass}>Date *</label>
                  <input
                    type="date"
                    value={pickedDate}
                    onChange={(e) => setPickedDate(e.target.value)}
                    className={inputClass}
                    required
                  />
                  <p className="mt-1 text-xs text-slate-500">{dayOfWeek ? `Day: ${DAY_LABELS[dayOfWeek]}` : 'The week day comes from the date.'}</p>
                  <label className="mt-2 flex cursor-pointer items-center gap-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                    <input
                      type="checkbox"
                      checked={onlyThisDate}
                      onChange={(e) => setOnlyThisDate(e.target.checked)}
                      className="h-4 w-4 rounded border-amber-300 text-amber-600"
                    />
                    Only this date (do not repeat every week)
                  </label>
                </div>

                <div>
                  <label className={labelClass}>Teacher *</label>
                  <select
                    value={teacherId}
                    onChange={(e) => { setTeacherId(e.target.value); setSubject(teachers.find(t => String(t.id) === e.target.value)?.subject || subject); }}
                    className={inputClass}
                    required
                  >
                    <option value="">Select teacher</option>
                    {teachers.map(t => (
                      <option key={t.id} value={t.id}>{teacherOptionLabel(t)}</option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className={labelClass}>Subject *</label>
                  <input
                    type="text"
                    list="timetable-bulk-subject-options"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className={inputClass}
                    placeholder="Filled from the teacher; pick from the list"
                    required
                  />
                  <datalist id="timetable-bulk-subject-options">
                    {subjectSuggestions.map((item) => <option key={item} value={item} />)}
                  </datalist>
                </div>

                <TimeRangeFields
                  idPrefix="timetable-extra"
                  start={startTime}
                  end={endTime}
                  onChange={(start, end) => {
                    setStartTime(start);
                    setEndTime(end);
                  }}
                  inputClass={inputClass}
                  labelClass={labelClass}
                />

                <div>
                  <label className={labelClass}>Room</label>
                  <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className={inputClass}>
                    <option value="">No room</option>
                    {rooms.map(r => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelClass}>Session Mode</label>
                  <select
                    value={sessionMode}
                    onChange={(e) => setSessionMode(e.target.value as TimetableSessionMode)}
                    className={inputClass}
                  >
                    <option value="offline">Offline</option>
                    <option value="online">Online</option>
                  </select>
                </div>
              </div>

              <div>
                <label className={labelClass}>Batches * <span className="font-normal text-slate-400">({selectedBatches.length} selected; one entry per batch)</span></label>
                {batchOptions.length === 0 ? (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">No batches found. Add them in Batch Management first.</p>
                ) : (
                  <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2">
                    {batchOptions.map(batch => {
                      const checked = selectedBatches.includes(batch);
                      return (
                        <label key={batch} className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition ${checked ? 'bg-indigo-50 text-indigo-800' : 'hover:bg-slate-50'}`}>
                          <input type="checkbox" checked={checked} onChange={() => handleBatchToggle(batch)} className="rounded" />
                          <span className="truncate">{batch}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className={labelClass}>Notes</label>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} rows={2} />
              </div>
            </div>

            <div className="flex gap-3 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
              <button
                type="button"
                onClick={onClose}
                disabled={bulkSubmitting}
                className="flex-1 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={bulkSubmitting || selectedBatches.length === 0}
                className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                {bulkSubmitting ? `Adding... (${bulkProgress}/${selectedBatches.length})` : `Add ${selectedBatches.length} ${selectedBatches.length === 1 ? 'Entry' : 'Entries'}`}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex min-h-0 flex-col">
            <div className="space-y-4 overflow-y-auto p-6">
              {alert ? <NoticeBox notice={alert} onClose={() => setAlert(null)} /> : null}

              <ol className="space-y-2 text-sm text-slate-600">
                <li><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">1</span>Download the template and fill one class per row.</li>
                <li><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">2</span>Upload the filled .xlsx file.</li>
              </ol>
              <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Columns: Date, Day, Teacher, Batch/Class, Subject, Start Time, End Time, Room, Mode. Day can be left empty (it comes from the date); Mode is Online or Offline.
              </p>

              <button
                type="button"
                onClick={downloadTemplate}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500"
              >
                <Download size={16} />
                Download Template
              </button>

              <label
                htmlFor="excel-upload"
                className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 p-6 text-center transition hover:border-indigo-400"
              >
                <input
                  type="file"
                  accept=".xlsx"
                  onChange={(e) => { setExcelFile(e.target.files?.[0] || null); setAlert(null); }}
                  className="hidden"
                  id="excel-upload"
                />
                <FileSpreadsheet size={28} className="mb-2 text-indigo-500" />
                {excelFile ? (
                  <span className="text-sm font-semibold text-indigo-700">{excelFile.name}</span>
                ) : (
                  <span className="text-sm text-slate-500">Click to choose the Excel file</span>
                )}
              </label>

              <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200">
                <input
                  type="checkbox"
                  checked={excelOnlyThisDate}
                  onChange={(e) => setExcelOnlyThisDate(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-amber-300 text-amber-600"
                />
                <span>
                  <span className="font-semibold">Only the dates in the sheet</span>
                  <span className="block text-xs text-amber-800">Each row runs only on its own date, for a day-wise timetable. Leave unticked to repeat every week from that date. A Teacher cell of BREAK or SELF STUDY adds a break or self study slot.</span>
                </span>
              </label>
            </div>

            <div className="flex gap-3 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
              <button
                type="button"
                onClick={onClose}
                disabled={uploading}
                className="flex-1 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleExcelUpload}
                disabled={!excelFile || uploading}
                className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                {uploading ? 'Uploading...' : 'Upload & Add'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default TimetableManagement;
