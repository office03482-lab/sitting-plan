import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Clock, Copy, GripVertical, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';

import type { DayOfWeek, Room, Teacher, TimetableSessionMode, TimetableView } from '../../types';
import { isEntryActiveOn, normalizeTime, splitBatchNames, subjectSolid } from '../../utils/timetable';

/**
 * Drag-and-drop period builder: pick one batch, set its periods once, then drag subjects
 * (or existing classes, to copy them) onto a day x period grid. Every drop saves a normal
 * weekly timetable entry through the same API as "Add Entry", so clashes are still checked
 * by the server and the entries show in every other view.
 */

type PeriodKind = 'class' | 'break';
type Period = { id: string; label: string; start: string; end: string; kind: PeriodKind };

type BuilderSettings = {
  periods: Period[];
  teacherBySubject: Record<string, string>;
};

type CellDraft = {
  day: DayOfWeek;
  period: Period;
  subject: string;
  teacher_id: string;
  room_id: string;
  session_mode: TimetableSessionMode;
  online_platform: string;
  online_link: string;
};

type DragPayload = { kind: 'subject'; subject: string } | { kind: 'entry'; id: string };

const DRAG_TYPE = 'application/x-timetable-builder';

const BUILDER_DAYS: DayOfWeek[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const DEFAULT_PERIODS: Period[] = [
  { id: 'p1', label: 'Period 1', start: '09:00', end: '10:00', kind: 'class' },
  { id: 'p2', label: 'Period 2', start: '10:00', end: '11:00', kind: 'class' },
  { id: 'b1', label: 'Break', start: '11:00', end: '11:15', kind: 'break' },
  { id: 'p3', label: 'Period 3', start: '11:15', end: '12:15', kind: 'class' },
  { id: 'p4', label: 'Period 4', start: '12:15', end: '13:15', kind: 'class' },
];

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const storageKey = (schoolId: string | number, batch: string) => `timetable-builder:${schoolId}:${batch}`;

const loadSettings = (schoolId: string | number, batch: string): BuilderSettings | null => {
  try {
    const raw = window.localStorage.getItem(storageKey(schoolId, batch));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BuilderSettings>;
    if (!Array.isArray(parsed.periods)) return null;
    return { periods: parsed.periods, teacherBySubject: parsed.teacherBySubject || {} };
  } catch {
    return null;
  }
};

const saveSettings = (schoolId: string | number, batch: string, settings: BuilderSettings) => {
  try {
    window.localStorage.setItem(storageKey(schoolId, batch), JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the builder still works, it just forgets the periods on reload.
  }
};

/** Periods taken from the batch's existing classes, so the grid matches what is already saved. */
const periodsFromEntries = (entries: TimetableView[]): Period[] => {
  const slots = new Map<string, { start: string; end: string; isBreak: boolean }>();
  entries.forEach((entry) => {
    const start = normalizeTime(entry.start_time);
    const end = normalizeTime(entry.end_time);
    if (!start || !end) return;
    const key = `${start}-${end}`;
    if (!slots.has(key)) slots.set(key, { start, end, isBreak: entry.session_type === 'break_time' });
  });
  let classNumber = 0;
  return Array.from(slots.values())
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
    .map((slot) => {
      if (!slot.isBreak) classNumber += 1;
      return {
        id: newId(),
        label: slot.isBreak ? 'Break' : `Period ${classNumber}`,
        start: slot.start,
        end: slot.end,
        kind: slot.isBreak ? 'break' : 'class',
      };
    });
};

const formatClock = (time: string) => {
  const [h, m] = normalizeTime(time).split(':').map(Number);
  if (Number.isNaN(h)) return time;
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${suffix}`;
};

const errorText = (error: any, fallback: string) => {
  const detail = error?.response?.data?.detail ?? error?.response?.data?.error;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (detail && typeof detail === 'object' && typeof detail.message === 'string') return detail.message;
  return error?.message || fallback;
};

export interface TimetableBuilderProps {
  entries: TimetableView[];
  weekDateKeyByDay: Record<DayOfWeek, string>;
  batchOptions: string[];
  subjectSuggestions: string[];
  teachers: Teacher[];
  rooms: Room[];
  schoolId: string | number;
  dayLabels: Record<DayOfWeek, string>;
  apiService: {
    createTimetableEntry: (data: Record<string, unknown>, schoolId: string | number) => Promise<unknown>;
    updateTimetableEntry: (entryId: string | number, data: Record<string, unknown>, schoolId: string | number) => Promise<unknown>;
  };
  onChanged: () => Promise<unknown> | void;
  onEdit: (entry: TimetableView) => void;
  onDelete: (entryId: string | number) => void;
  /** Opens the teacher's week (busy / free periods). */
  onTeacherClick?: (teacherId: string) => void;
}

const TimetableBuilder: React.FC<TimetableBuilderProps> = ({
  entries,
  weekDateKeyByDay,
  batchOptions,
  subjectSuggestions,
  teachers,
  rooms,
  schoolId,
  dayLabels,
  apiService,
  onChanged,
  onEdit,
  onDelete,
  onTeacherClick,
}) => {
  const [batch, setBatch] = useState('');
  const [periods, setPeriods] = useState<Period[]>(DEFAULT_PERIODS);
  const [teacherBySubject, setTeacherBySubject] = useState<Record<string, string>>({});
  const [showSunday, setShowSunday] = useState(false);
  const [dayMode, setDayMode] = useState<Record<string, TimetableSessionMode>>({});
  const [showPeriodEditor, setShowPeriodEditor] = useState(false);
  const [showTeacherMap, setShowTeacherMap] = useState(false);
  const [extraSubject, setExtraSubject] = useState('');
  const [extraSubjects, setExtraSubjects] = useState<string[]>([]);
  const [draft, setDraft] = useState<CellDraft | null>(null);
  const [showAllTeachers, setShowAllTeachers] = useState(false);
  const [chipEditor, setChipEditor] = useState<string | null>(null);
  // Asked after a subject's teacher changes: also move this batch's saved classes of that subject?
  const [pendingAssign, setPendingAssign] = useState<{
    subject: string;
    teacherId: string;
    entries: TimetableView[];
    shared: number;
  } | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [busyCell, setBusyCell] = useState<string | null>(null);
  // Saved cells waiting for the timetable to reload; other cells stay usable meanwhile.
  const [pendingCells, setPendingCells] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  // Teacher name clicked in a class card: offer to copy that class to the other days of the week.
  const [weekCopy, setWeekCopy] = useState<{ entry: TimetableView; period: Period; days: DayOfWeek[] } | null>(null);
  const [weekCopying, setWeekCopying] = useState(false);

  const days = showSunday ? [...BUILDER_DAYS, 'sunday' as DayOfWeek] : BUILDER_DAYS;

  // Weekly classes of the chosen batch that run in the shown week.
  const batchEntries = useMemo(
    () => entries.filter((entry) =>
      batch
      && splitBatchNames(entry.class_name).includes(batch)
      && isEntryActiveOn(entry, weekDateKeyByDay[entry.day_of_week])),
    [entries, batch, weekDateKeyByDay],
  );

  // Choosing a batch loads its saved periods, else the timings of its existing classes.
  useEffect(() => {
    if (!batch) return;
    const saved = loadSettings(schoolId, batch);
    if (saved) {
      setPeriods(saved.periods.length ? saved.periods : DEFAULT_PERIODS);
      setTeacherBySubject(saved.teacherBySubject);
    } else {
      const fromEntries = periodsFromEntries(
        entries.filter((entry) => splitBatchNames(entry.class_name).includes(batch)),
      );
      setPeriods(fromEntries.length ? fromEntries : DEFAULT_PERIODS);
      setTeacherBySubject({});
    }
    setNotice(null);
    setPendingAssign(null);
    setChipEditor(null);
    // Only when the batch changes; later entry changes must not reset edited periods.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch, schoolId]);

  useEffect(() => {
    if (batch) saveSettings(schoolId, batch, { periods, teacherBySubject });
  }, [batch, schoolId, periods, teacherBySubject]);

  useEffect(() => {
    if (notice?.tone !== 'success') return undefined;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const subjects = useMemo(
    () => Array.from(new Set([...subjectSuggestions, ...extraSubjects, ...batchEntries.map((e) => e.subject)]
      .map((s) => String(s || '').trim())
      .filter((s) => s && s !== 'Break Time')))
      .sort((a, b) => a.localeCompare(b)),
    [subjectSuggestions, extraSubjects, batchEntries],
  );

  const sortedPeriods = useMemo(
    () => [...periods].sort((a, b) => normalizeTime(a.start).localeCompare(normalizeTime(b.start))),
    [periods],
  );

  const periodProblem = useMemo(() => {
    for (const period of sortedPeriods) {
      if (!period.start || !period.end || normalizeTime(period.end) <= normalizeTime(period.start)) {
        return `${period.label || 'A period'}: end time must be after start time.`;
      }
    }
    for (let i = 1; i < sortedPeriods.length; i += 1) {
      if (normalizeTime(sortedPeriods[i].start) < normalizeTime(sortedPeriods[i - 1].end)) {
        return `${sortedPeriods[i - 1].label} and ${sortedPeriods[i].label} overlap.`;
      }
    }
    return null;
  }, [sortedPeriods]);

  const entriesIn = (day: DayOfWeek, period: Period) =>
    batchEntries.filter((entry) =>
      entry.day_of_week === day
      && normalizeTime(entry.start_time) === normalizeTime(period.start)
      && normalizeTime(entry.end_time) === normalizeTime(period.end));

  const shownIds = new Set(
    days.flatMap((day) => sortedPeriods.flatMap((period) => entriesIn(day, period).map((entry) => String(entry.id)))),
  );
  const hiddenCount = batchEntries.filter((entry) => !shownIds.has(String(entry.id))).length;

  /** Teachers of a subject. "Math" and "Mathematics", "Bio" and "Biology" count as the same subject. */
  const teachersFor = (subject: string) => {
    const wanted = subject.trim().toLowerCase();
    const matching = teachers.filter((teacher) => {
      const taught = String(teacher.subject || '').trim().toLowerCase();
      return Boolean(wanted && taught) && (taught.includes(wanted) || wanted.includes(taught));
    });
    const others = teachers.filter((teacher) => !matching.includes(teacher));
    return { matching, others };
  };

  const teacherName = (teacherId: string) =>
    teachers.find((teacher) => String(teacher.id) === String(teacherId))?.name || '';

  const rememberTeacher = (subject: string, teacherId: string) => {
    const name = subject.trim();
    if (name && teacherId) setTeacherBySubject((current) => ({ ...current, [name]: teacherId }));
  };

  const sameSubject = (left: string | null | undefined, right: string) =>
    String(left || '').trim().toLowerCase() === right.trim().toLowerCase();

  /** Teacher chosen in a subject box: remember it, then offer to put it on the batch's saved classes too. */
  const assignTeacher = (subject: string, teacherId: string) => {
    setTeacherBySubject((current) => ({ ...current, [subject]: teacherId }));
    if (!teacherId) {
      setPendingAssign(null);
      return;
    }
    const ofSubject = batchEntries.filter((entry) => sameSubject(entry.subject, subject) && String(entry.teacher_id || '') !== teacherId);
    // A class shared with other batches is left alone: changing it would change their timetable too.
    const ownOnly = ofSubject.filter((entry) => splitBatchNames(entry.class_name).length === 1);
    setPendingAssign(ofSubject.length ? { subject, teacherId, entries: ownOnly, shared: ofSubject.length - ownOnly.length } : null);
  };

  const applyPendingAssign = async () => {
    if (!pendingAssign || assigning) return;
    const { subject, teacherId, entries: targets } = pendingAssign;
    setAssigning(true);
    let updated = 0;
    const problems: string[] = [];
    for (const entry of targets) {
      try {
        await apiService.updateTimetableEntry(entry.id, { teacher_id: teacherId }, schoolId);
        updated += 1;
      } catch (error) {
        problems.push(`${dayLabels[entry.day_of_week]} ${formatClock(entry.start_time)}: ${errorText(error, 'not changed')}`);
      }
    }
    setAssigning(false);
    setPendingAssign(null);
    setNotice(problems.length
      ? { tone: 'error', text: `${updated} ${subject} class(es) now with ${teacherName(teacherId)}. Not changed — ${problems.join('; ')}` }
      : { tone: 'success', text: `${updated} ${subject} class(es) of ${batch} now with ${teacherName(teacherId)}.` });
    await Promise.resolve(onChanged()).catch(() => undefined);
  };

  /** Mapped teacher for a subject, else the only teacher of that subject, else none. */
  const defaultTeacherFor = (subject: string) => {
    const mapped = teacherBySubject[subject];
    if (mapped && teachers.some((teacher) => String(teacher.id) === mapped)) return mapped;
    const { matching } = teachersFor(subject);
    return matching.length === 1 ? String(matching[0].id) : '';
  };

  const cellKey = (day: DayOfWeek, period: Period) => `${day}|${period.id}`;

  const saveEntry = async (values: CellDraft) => {
    const key = cellKey(values.day, values.period);
    setBusyCell(key);
    try {
      await apiService.createTimetableEntry({
        teacher_id: values.teacher_id,
        room_id: values.room_id || undefined,
        session_mode: values.session_mode,
        session_type: 'regular_class',
        online_platform: values.session_mode === 'online' ? values.online_platform || undefined : undefined,
        online_link: values.session_mode === 'online' ? values.online_link || undefined : undefined,
        day_of_week: values.day,
        start_time: normalizeTime(values.period.start),
        end_time: normalizeTime(values.period.end),
        class_name: batch,
        subject: values.subject.trim(),
      }, schoolId);
      setNotice({
        tone: 'success',
        text: `${values.subject} added for ${batch} on ${dayLabels[values.day]}, ${values.period.label}.`,
      });
      setPendingCells((current) => [...current, key]);
      void Promise.resolve(onChanged())
        .catch(() => undefined)
        .finally(() => setPendingCells((current) => current.filter((item) => item !== key)));
      return true;
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error, 'Could not save this class.') });
      return false;
    } finally {
      setBusyCell(null);
    }
  };

  const openDraft = (day: DayOfWeek, period: Period, subject = '') => {
    setDraft({
      day,
      period,
      subject,
      teacher_id: subject ? defaultTeacherFor(subject) : '',
      room_id: '',
      session_mode: dayMode[day] || 'offline',
      online_platform: '',
      online_link: '',
    });
  };

  const handleDrop = async (event: React.DragEvent, day: DayOfWeek, period: Period) => {
    event.preventDefault();
    setDropTarget(null);
    if (busyCell) return;
    let payload: DragPayload | null = null;
    try {
      payload = JSON.parse(event.dataTransfer.getData(DRAG_TYPE) || 'null');
    } catch {
      payload = null;
    }
    if (!payload) return;

    if (payload.kind === 'subject') {
      const teacherId = defaultTeacherFor(payload.subject);
      if (!teacherId) {
        // No teacher known for this subject yet: ask once, in the cell form.
        openDraft(day, period, payload.subject);
        return;
      }
      await saveEntry({
        day,
        period,
        subject: payload.subject,
        teacher_id: teacherId,
        room_id: '',
        session_mode: dayMode[day] || 'offline',
        online_platform: '',
        online_link: '',
      });
      return;
    }

    // Dragging an existing class copies it to the target cell.
    const source = batchEntries.find((entry) => String(entry.id) === payload!.id);
    if (!source) return;
    if (source.day_of_week === day && normalizeTime(source.start_time) === normalizeTime(period.start)) return;
    await saveEntry({
      day,
      period,
      subject: source.subject,
      teacher_id: source.teacher_id ? String(source.teacher_id) : defaultTeacherFor(source.subject),
      room_id: source.room_id ? String(source.room_id) : '',
      session_mode: source.session_mode || 'offline',
      online_platform: source.online_platform || '',
      online_link: source.online_link || '',
    });
  };

  /** What already sits in the same period on another day, for the "copy for week" popup. */
  const weekCopyStatus = (entry: TimetableView, period: Period, day: DayOfWeek) => {
    const inCell = entriesIn(day, period);
    if (inCell.some((other) => sameSubject(other.subject, entry.subject || '') && String(other.teacher_id || '') === String(entry.teacher_id || ''))) {
      return { free: false, text: 'Already has this class' };
    }
    if (inCell.length) {
      return { free: false, text: `Busy: ${inCell.map((other) => other.subject || 'Class').join(', ')}` };
    }
    return { free: true, text: 'Free' };
  };

  const openWeekCopy = (entry: TimetableView, period: Period) => {
    const freeDays = days.filter((day) => day !== entry.day_of_week && weekCopyStatus(entry, period, day).free);
    setWeekCopy({ entry, period, days: freeDays });
  };

  const applyWeekCopy = async () => {
    if (!weekCopy || weekCopying || weekCopy.days.length === 0) return;
    const { entry, period, days: targetDays } = weekCopy;
    setWeekCopying(true);
    const added: string[] = [];
    const problems: string[] = [];
    for (const day of targetDays) {
      try {
        await apiService.createTimetableEntry({
          teacher_id: entry.teacher_id,
          room_id: entry.room_id || undefined,
          session_mode: entry.session_mode || 'offline',
          session_type: 'regular_class',
          online_platform: entry.session_mode === 'online' ? entry.online_platform || undefined : undefined,
          online_link: entry.session_mode === 'online' ? entry.online_link || undefined : undefined,
          day_of_week: day,
          start_time: normalizeTime(period.start),
          end_time: normalizeTime(period.end),
          class_name: batch,
          subject: String(entry.subject || '').trim(),
        }, schoolId);
        added.push(dayLabels[day]);
      } catch (error) {
        problems.push(`${dayLabels[day]}: ${errorText(error, 'not added')}`);
      }
    }
    setWeekCopying(false);
    setWeekCopy(null);
    const what = `${entry.subject || 'Class'} with ${entry.teacher_name || 'the teacher'}`;
    setNotice(problems.length
      ? { tone: 'error', text: `${added.length ? `${what} added on ${added.join(', ')}. ` : ''}Not added — ${problems.join('; ')}` }
      : { tone: 'success', text: `${what} added on ${added.join(', ')} (${period.label}).` });
    await Promise.resolve(onChanged()).catch(() => undefined);
  };

  const startDrag = (event: React.DragEvent, payload: DragPayload) => {
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(payload));
    event.dataTransfer.effectAllowed = 'copy';
  };

  const updatePeriod = (id: string, changes: Partial<Period>) =>
    setPeriods((current) => current.map((period) => (period.id === id ? { ...period, ...changes } : period)));

  const addPeriod = (kind: PeriodKind) => {
    const last = sortedPeriods[sortedPeriods.length - 1];
    const start = last ? normalizeTime(last.end) : '09:00';
    const [h, m] = start.split(':').map(Number);
    const total = h * 60 + m + (kind === 'break' ? 15 : 60);
    const end = `${String(Math.min(Math.floor(total / 60), 23)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    const classCount = periods.filter((period) => period.kind === 'class').length;
    setPeriods((current) => [
      ...current,
      { id: newId(), label: kind === 'break' ? 'Break' : `Period ${classCount + 1}`, start, end, kind },
    ]);
  };

  const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

  return (
    <div className="space-y-4">
      {notice ? (
        <div
          role="status"
          className={`fixed left-1/2 top-4 z-[45] flex w-[min(92vw,40rem)] -translate-x-1/2 items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm shadow-2xl ${notice.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Close message" className="shrink-0 opacity-70 hover:opacity-100">
            <X size={16} />
          </button>
        </div>
      ) : null}

      {/* Batch + setup */}
      <section className="rounded-[1.75rem] border border-slate-200/70 bg-white p-4 shadow-sm md:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid gap-3 sm:grid-cols-[minmax(14rem,20rem)_auto] sm:items-end">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-600">Class / Batch</span>
              <select value={batch} onChange={(e) => setBatch(e.target.value)} className={inputClass}>
                <option value="">Choose a batch…</option>
                {batchOptions.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 pb-1.5 text-sm text-slate-600">
              <input type="checkbox" checked={showSunday} onChange={(e) => setShowSunday(e.target.checked)} className="rounded" />
              Show Sunday
            </label>
          </div>
          {batch ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowPeriodEditor((v) => !v)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${showPeriodEditor ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
              >
                <Clock size={16} /> Periods & timings
              </button>
              <button
                type="button"
                onClick={() => setShowTeacherMap((v) => !v)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${showTeacherMap ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
              >
                Subject teachers
              </button>
            </div>
          ) : null}
        </div>

        {batch && showPeriodEditor ? (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
            <p className="mb-2 text-xs text-slate-500">
              The rows of the grid. Saved on this computer for {batch}; changing a time here does not move classes already saved.
            </p>
            <div className="space-y-2">
              {sortedPeriods.map((period) => (
                <div key={period.id} className="grid grid-cols-[1fr_auto_auto_auto_auto] items-center gap-2 sm:grid-cols-[12rem_8rem_8rem_8rem_auto]">
                  <input
                    value={period.label}
                    onChange={(e) => updatePeriod(period.id, { label: e.target.value })}
                    className={inputClass}
                    aria-label="Period name"
                  />
                  <input type="time" value={period.start} onChange={(e) => updatePeriod(period.id, { start: e.target.value })} className={inputClass} aria-label="Start time" />
                  <input type="time" value={period.end} onChange={(e) => updatePeriod(period.id, { end: e.target.value })} className={inputClass} aria-label="End time" />
                  <select value={period.kind} onChange={(e) => updatePeriod(period.id, { kind: e.target.value as PeriodKind })} className={inputClass} aria-label="Row type">
                    <option value="class">Class</option>
                    <option value="break">Break</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setPeriods((current) => current.filter((item) => item.id !== period.id))}
                    className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
                    title="Remove row"
                    aria-label="Remove row"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
            {periodProblem ? <p className="mt-2 text-xs font-semibold text-rose-600">{periodProblem}</p> : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => addPeriod('class')} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50">
                <Plus size={14} /> Add period
              </button>
              <button type="button" onClick={() => addPeriod('break')} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50">
                <Plus size={14} /> Add break
              </button>
              <button
                type="button"
                onClick={() => {
                  const fromEntries = periodsFromEntries(entries.filter((entry) => splitBatchNames(entry.class_name).includes(batch)));
                  setPeriods(fromEntries.length ? fromEntries : DEFAULT_PERIODS);
                }}
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              >
                Reset from saved classes
              </button>
            </div>
          </div>
        ) : null}

        {batch && showTeacherMap ? (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
            <p className="mb-2 text-xs text-slate-500">
              Teacher used when a subject is dropped on the grid. Left empty, the builder asks for the teacher on the first drop.
            </p>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {subjects.map((subject) => {
                const { matching, others } = teachersFor(subject);
                return (
                  <label key={subject} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-slate-200">
                    <span className="w-28 shrink-0 truncate text-sm font-semibold text-slate-800" title={subject}>{subject}</span>
                    <select
                      value={teacherBySubject[subject] || ''}
                      onChange={(e) => assignTeacher(subject, e.target.value)}
                      className={inputClass}
                    >
                      <option value="">{defaultTeacherFor(subject) ? 'Auto (only teacher of this subject)' : 'Ask on drop'}</option>
                      {matching.map((teacher) => <option key={teacher.id} value={String(teacher.id)}>{teacher.name}</option>)}
                      {others.length ? <option disabled>──────────</option> : null}
                      {others.map((teacher) => <option key={teacher.id} value={String(teacher.id)}>{teacher.name}{teacher.subject ? ` (${teacher.subject})` : ''}</option>)}
                    </select>
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {!batch ? (
        <section className="rounded-[1.75rem] border border-dashed border-slate-300 bg-white p-10 text-center">
          <CalendarDays className="mx-auto text-indigo-400" size={32} />
          <p className="mt-3 text-base font-semibold text-slate-800">Choose a class or batch to build its timetable</p>
          <p className="mt-1 text-sm text-slate-500">Then drag subjects onto the grid, or use + Add in any cell.</p>
        </section>
      ) : (
        <>
          {/* Subject palette */}
          <section className="sticky top-[3.75rem] z-[15] rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Drag a subject</span>
              {subjects.length === 0 ? <span className="text-sm text-slate-500">No subjects yet — add one here.</span> : null}
              {subjects.map((subject) => {
                const assigned = defaultTeacherFor(subject);
                const { matching } = teachersFor(subject);
                return (
                  <span key={subject} className="relative inline-flex">
                    <span
                      draggable
                      data-subject-chip={subject}
                      onDragStart={(e) => startDrag(e, { kind: 'subject', subject })}
                      className={`inline-flex cursor-grab items-center gap-1.5 rounded-lg py-1 pl-2 pr-1 shadow-sm active:cursor-grabbing ${subjectSolid(subject).pill}`}
                      title={assigned ? `Drop on a cell to add ${subject} with ${teacherName(assigned)}` : 'Drop on a cell; you will pick the teacher'}
                    >
                      <GripVertical size={13} className="opacity-60" />
                      <span className="flex flex-col leading-tight">
                        <span className="text-sm font-semibold">{subject}</span>
                        <span className={`text-[11px] font-medium ${assigned ? 'opacity-80' : 'text-rose-700'}`}>
                          {assigned ? teacherName(assigned) : 'No teacher'}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setChipEditor((current) => (current === subject ? null : subject))}
                        className="ml-0.5 rounded-md p-1 hover:bg-white/60"
                        title={`Choose the ${subject} teacher`}
                        aria-label={`Choose the ${subject} teacher`}
                      >
                        <UserPlus size={14} />
                      </button>
                    </span>
                    {chipEditor === subject ? (
                      <span className="absolute left-0 top-full z-30 mt-1 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                        <span className="mb-1 block text-[11px] font-semibold text-slate-500">{subject} teacher for {batch}</span>
                        <select
                          autoFocus
                          value={teacherBySubject[subject] || ''}
                          onChange={(e) => {
                            assignTeacher(subject, e.target.value);
                            setChipEditor(null);
                          }}
                          className={inputClass}
                        >
                          <option value="">{matching.length === 1 ? `Auto (${matching[0].name})` : 'Ask when dropped'}</option>
                          {(matching.length ? matching : teachers).map((teacher) => (
                            <option key={teacher.id} value={String(teacher.id)}>{teacher.name}</option>
                          ))}
                        </select>
                      </span>
                    ) : null}
                  </span>
                );
              })}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = extraSubject.trim();
                  if (name) setExtraSubjects((current) => Array.from(new Set([...current, name])));
                  setExtraSubject('');
                }}
                className="flex items-center gap-1"
              >
                <input
                  value={extraSubject}
                  onChange={(e) => setExtraSubject(e.target.value)}
                  placeholder="Other subject"
                  className="w-36 rounded-lg border border-slate-200 px-2 py-1 text-sm"
                />
                <button type="submit" className="rounded-lg bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200" aria-label="Add subject to the list">
                  <Plus size={14} />
                </button>
              </form>
            </div>
            {subjects.some((subject) => !defaultTeacherFor(subject)) ? (
              <p className="mt-1.5 text-[11px] font-medium text-rose-600">
                * No teacher chosen yet for: {subjects.filter((subject) => !defaultTeacherFor(subject)).join(', ')}. Use the person icon, or pick the teacher when you drop.
              </p>
            ) : null}
            {pendingAssign ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <span className="flex-1">
                  {pendingAssign.entries.length
                    ? `${pendingAssign.entries.length} saved ${pendingAssign.subject} class(es) of ${batch} have another teacher. Change them to ${teacherName(pendingAssign.teacherId)} too?`
                    : `The saved ${pendingAssign.subject} classes of ${batch} are shared with other batches, so they are not changed here.`}
                  {pendingAssign.entries.length && pendingAssign.shared
                    ? ` (${pendingAssign.shared} class(es) shared with other batches stay as they are.)`
                    : ''}
                </span>
                {pendingAssign.entries.length ? (
                  <button
                    type="button"
                    onClick={() => void applyPendingAssign()}
                    disabled={assigning}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-60"
                  >
                    {assigning ? 'Updating…' : `Update ${pendingAssign.entries.length} class(es)`}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setPendingAssign(null)}
                  disabled={assigning}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100"
                >
                  {pendingAssign.entries.length ? 'Only new classes' : 'OK'}
                </button>
              </div>
            ) : null}
            <p className="mt-1 text-[11px] text-slate-500">
              Drag a class already in the grid to another cell to copy it. Every class is saved at once and checked for teacher, room and batch clashes.
            </p>
          </section>

          {periodProblem ? (
            <p className="rounded-xl bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">Fix the periods first: {periodProblem}</p>
          ) : null}

          {/* Grid */}
          <section className="overflow-hidden rounded-[1.75rem] border border-slate-200/70 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-4 py-3 text-center text-lg font-bold text-slate-900">{batch}</div>
            <div className="overflow-x-auto">
              <table className="min-w-full border-separate border-spacing-0 text-sm">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 w-36 border-b border-slate-200 bg-slate-50 px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Period</th>
                    {days.map((day) => (
                      <th key={day} className="min-w-[11rem] border-b border-l border-slate-200 bg-slate-50 px-2 py-2 text-center">
                        <div className="text-sm font-bold text-slate-800">{dayLabels[day]}</div>
                        <select
                          value={dayMode[day] || 'offline'}
                          onChange={(e) => setDayMode((current) => ({ ...current, [day]: e.target.value as TimetableSessionMode }))}
                          className="mt-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600"
                          title="Mode for classes you add to this day"
                          aria-label={`Mode for new ${dayLabels[day]} classes`}
                        >
                          <option value="offline">New: Offline</option>
                          <option value="online">New: Online</option>
                        </select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedPeriods.map((period) => (
                    <tr key={period.id}>
                      <td className={`sticky left-0 z-10 border-b border-slate-200 px-3 py-2 align-middle ${period.kind === 'break' ? 'bg-amber-50' : 'bg-indigo-50'}`}>
                        <div className={`text-sm font-bold ${period.kind === 'break' ? 'text-amber-800' : 'text-indigo-900'}`}>{period.label}</div>
                        <div className="text-[11px] font-medium text-slate-500">{formatClock(period.start)} – {formatClock(period.end)}</div>
                      </td>
                      {days.map((day) => {
                        if (period.kind === 'break') {
                          return (
                            <td key={day} className="border-b border-l border-slate-100 bg-amber-50/60 px-2 py-2 text-center text-xs font-semibold uppercase tracking-wide text-amber-700">
                              {period.label || 'Break'}
                            </td>
                          );
                        }
                        const key = cellKey(day, period);
                        const cellEntries = entriesIn(day, period);
                        const busy = busyCell === key;
                        return (
                          <td
                            key={day}
                            onDragOver={(e) => {
                              if (periodProblem || busyCell) return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'copy';
                              if (dropTarget !== key) setDropTarget(key);
                            }}
                            onDragLeave={() => setDropTarget((current) => (current === key ? null : current))}
                            onDrop={(e) => void handleDrop(e, day, period)}
                            className={`h-24 border-b border-l border-slate-100 px-1.5 py-1.5 align-top transition ${dropTarget === key ? 'bg-indigo-100/80 ring-2 ring-inset ring-indigo-400' : ''}`}
                          >
                            <div className="flex h-full flex-col gap-1.5">
                              {cellEntries.map((entry) => (
                                <div
                                  key={entry.id}
                                  draggable
                                  onDragStart={(e) => startDrag(e, { kind: 'entry', id: String(entry.id) })}
                                  className={`group cursor-grab rounded-lg border-l-4 px-2 py-1.5 shadow-sm active:cursor-grabbing ${subjectSolid(entry.subject).bar} ${subjectSolid(entry.subject).bg}`}
                                  title="Drag to another cell to copy"
                                >
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-[13px] font-bold leading-tight text-slate-900">{entry.subject}</span>
                                    {entry.session_mode === 'online' ? (
                                      <span className="shrink-0 rounded-full bg-sky-600 px-1.5 text-[9px] font-semibold text-white">Online</span>
                                    ) : null}
                                  </div>
                                  {entry.teacher_id ? (
                                    <button
                                      type="button"
                                      onClick={() => openWeekCopy(entry, period)}
                                      className="mt-0.5 block max-w-full truncate text-left text-[13px] font-bold text-slate-800 underline decoration-dotted underline-offset-2 hover:text-indigo-700"
                                      title="Copy this class to the whole week, or see the teacher's schedule"
                                    >
                                      {entry.teacher_name || 'Teacher'}
                                    </button>
                                  ) : (
                                    <div className="mt-0.5 truncate text-[13px] font-bold text-slate-800">{entry.teacher_name || 'No teacher'}</div>
                                  )}
                                  {entry.room_name ? <div className="truncate text-[11px] text-slate-500">Room {entry.room_name}</div> : null}
                                  <div className="mt-1 flex justify-end gap-1">
                                    <button type="button" onClick={() => onEdit(entry)} className="rounded p-1 text-indigo-600 hover:bg-white" title="Edit" aria-label="Edit class">
                                      <Pencil size={12} />
                                    </button>
                                    <button type="button" onClick={() => onDelete(entry.id)} className="rounded p-1 text-rose-600 hover:bg-white" title="Delete" aria-label="Delete class">
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>
                              ))}
                              {busy || pendingCells.includes(key) ? (
                                <div className="rounded-lg bg-indigo-50 px-2 py-1 text-center text-xs font-semibold text-indigo-700">
                                  {busy ? 'Saving…' : 'Updating…'}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(periodProblem)}
                                  onClick={() => openDraft(day, period)}
                                  className={`mt-auto inline-flex items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 px-2 py-1 text-xs font-semibold text-slate-500 transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40 ${cellEntries.length ? '' : 'min-h-[3.5rem]'}`}
                                >
                                  <Plus size={12} /> Add
                                </button>
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hiddenCount > 0 ? (
              <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
                <Copy size={12} className="mr-1 inline" />
                {hiddenCount} class{hiddenCount === 1 ? '' : 'es'} of {batch} run at other times and are not on this grid. Add matching periods, or see them in Week Grid.
              </p>
            ) : null}
          </section>
        </>
      )}

      {/* Copy for week */}
      {weekCopy ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-label="Copy class for the week">
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white shadow-2xl">
            <div className="flex items-start justify-between bg-gradient-to-r from-indigo-700 to-sky-600 px-5 py-4 text-white">
              <div className="min-w-0">
                <h3 className="text-lg font-bold">{weekCopy.entry.teacher_name || 'Teacher'}</h3>
                <p className="text-sm text-white/85">
                  {weekCopy.entry.subject} · {batch} · {weekCopy.period.label} ({formatClock(weekCopy.period.start)} – {formatClock(weekCopy.period.end)})
                </p>
              </div>
              <button type="button" onClick={() => setWeekCopy(null)} aria-label="Close" className="rounded-lg p-1 hover:bg-white/15"><X size={18} /></button>
            </div>
            <div className="space-y-3 p-5">
              <p className="text-sm font-semibold text-slate-800">
                Copy for week? This teacher and subject will be added in the same period on the days ticked below.
              </p>
              <div className="space-y-1.5">
                {days.map((day) => {
                  const isSource = day === weekCopy.entry.day_of_week;
                  const status = isSource ? { free: false, text: 'This class' } : weekCopyStatus(weekCopy.entry, weekCopy.period, day);
                  const checked = weekCopy.days.includes(day);
                  return (
                    <label
                      key={day}
                      className={`flex items-center gap-3 rounded-xl px-3 py-2 ring-1 ${status.free ? 'cursor-pointer bg-white ring-slate-200 hover:bg-indigo-50' : 'bg-slate-50 ring-slate-100'}`}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded"
                        checked={isSource || checked}
                        disabled={!status.free || weekCopying}
                        onChange={(e) => setWeekCopy((current) => current && ({
                          ...current,
                          days: e.target.checked
                            ? days.filter((d) => d === day || current.days.includes(d))
                            : current.days.filter((d) => d !== day),
                        }))}
                      />
                      <span className="w-24 text-sm font-semibold text-slate-800">{dayLabels[day]}</span>
                      <span className={`truncate text-xs font-semibold ${status.free ? 'text-emerald-700' : 'text-slate-500'}`}>{status.text}</span>
                    </label>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">Teacher, room and batch clashes are still checked for each day.</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 px-5 py-3">
              {onTeacherClick && weekCopy.entry.teacher_id ? (
                <button
                  type="button"
                  onClick={() => { const id = String(weekCopy.entry.teacher_id); setWeekCopy(null); onTeacherClick(id); }}
                  className="mr-auto rounded-xl px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
                >
                  See teacher schedule
                </button>
              ) : null}
              <button type="button" onClick={() => setWeekCopy(null)} disabled={weekCopying} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">No</button>
              <button
                type="button"
                onClick={() => void applyWeekCopy()}
                disabled={weekCopying || weekCopy.days.length === 0}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {weekCopying ? 'Copying…' : `Yes, copy to ${weekCopy.days.length} day${weekCopy.days.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Cell form */}
      {draft ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!draft.subject.trim() || !draft.teacher_id) return;
              const saved = await saveEntry(draft);
              if (saved) {
                // Remembered only once the class is really saved, so a refused try leaves no wrong teacher in the box.
                rememberTeacher(draft.subject, draft.teacher_id);
                setDraft(null);
                setShowAllTeachers(false);
              }
            }}
            className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between bg-gradient-to-r from-indigo-700 to-sky-600 px-5 py-4 text-white">
              <div>
                <h3 className="text-lg font-bold">Add class</h3>
                <p className="text-sm text-white/85">
                  {batch} · {dayLabels[draft.day]} · {draft.period.label} ({formatClock(draft.period.start)} – {formatClock(draft.period.end)})
                </p>
              </div>
              <button type="button" onClick={() => { setDraft(null); setShowAllTeachers(false); }} aria-label="Close" className="rounded-lg p-1 hover:bg-white/15"><X size={18} /></button>
            </div>
            <div className="space-y-3 p-5">
              {notice?.tone === 'error' ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{notice.text}</p> : null}
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-600">Subject *</span>
                <input
                  list="timetable-builder-subjects"
                  value={draft.subject}
                  onChange={(e) => setDraft({ ...draft, subject: e.target.value, teacher_id: draft.teacher_id || defaultTeacherFor(e.target.value) })}
                  className={inputClass}
                  required
                  autoFocus
                />
                <datalist id="timetable-builder-subjects">
                  {subjects.map((subject) => <option key={subject} value={subject} />)}
                </datalist>
              </label>
              {(() => {
                const { matching } = teachersFor(draft.subject);
                const listAll = showAllTeachers || matching.length === 0;
                const options = listAll ? teachers : matching;
                const chosenOutside = draft.teacher_id && !options.some((teacher) => String(teacher.id) === draft.teacher_id);
                return (
                  <label className="block">
                    <span className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-600">
                      <span>Teacher *{!listAll && draft.subject.trim() ? ` (${draft.subject.trim()} teachers)` : ''}</span>
                      {matching.length > 0 ? (
                        <span className="flex items-center gap-1 font-normal text-slate-500">
                          <input type="checkbox" checked={showAllTeachers} onChange={(e) => setShowAllTeachers(e.target.checked)} className="rounded" />
                          Show all teachers
                        </span>
                      ) : null}
                    </span>
                    <select value={draft.teacher_id} onChange={(e) => setDraft({ ...draft, teacher_id: e.target.value })} className={inputClass} required>
                      <option value="">Choose teacher…</option>
                      {chosenOutside ? <option value={draft.teacher_id}>{teacherName(draft.teacher_id)}</option> : null}
                      {options.map((teacher) => (
                        <option key={teacher.id} value={String(teacher.id)}>
                          {teacher.name}{listAll && teacher.subject ? ` (${teacher.subject})` : ''}
                        </option>
                      ))}
                    </select>
                    {matching.length === 0 && draft.subject.trim() ? (
                      <span className="mt-1 block text-[11px] text-amber-700">No teacher has {draft.subject.trim()} as subject, so all teachers are listed.</span>
                    ) : null}
                  </label>
                );
              })()}
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-slate-600">Room</span>
                  <select value={draft.room_id} onChange={(e) => setDraft({ ...draft, room_id: e.target.value })} className={inputClass}>
                    <option value="">No room</option>
                    {rooms.map((room) => <option key={room.id} value={String(room.id)}>{room.name}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-slate-600">Mode</span>
                  <select value={draft.session_mode} onChange={(e) => setDraft({ ...draft, session_mode: e.target.value as TimetableSessionMode })} className={inputClass}>
                    <option value="offline">Offline</option>
                    <option value="online">Online</option>
                  </select>
                </label>
              </div>
              {draft.session_mode === 'online' ? (
                <div className="grid grid-cols-2 gap-3">
                  <input value={draft.online_platform} onChange={(e) => setDraft({ ...draft, online_platform: e.target.value })} placeholder="Platform (e.g. Zoom)" className={inputClass} />
                  <input value={draft.online_link} onChange={(e) => setDraft({ ...draft, online_link: e.target.value })} placeholder="Class link" className={inputClass} />
                </div>
              ) : null}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button type="button" onClick={() => setDraft(null)} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button
                type="submit"
                disabled={!draft.subject.trim() || !draft.teacher_id || busyCell !== null}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {busyCell ? 'Saving…' : 'Save class'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
};

export default TimetableBuilder;
