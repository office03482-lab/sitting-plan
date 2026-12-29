import React, { useEffect, useMemo, useState } from 'react';
import { Download, UserRound, X } from 'lucide-react';
import type { DayOfWeek, Teacher, TimetableView } from '../../types';
import { WEEK_DAYS, isBreakOrSelfStudy, isEntryActiveOn, normalizeTime, subjectSolid } from '../../utils/timetable';

/**
 * One teacher's week while the timetable is being made: every period of the school
 * (taken from the classes saved this week) is shown as busy — with the batch and
 * subject — or free, so a free slot for the teacher is seen at a glance.
 */

type Slot = { start: string; end: string };

const toMinutes = (time: string) => {
  const [h, m] = normalizeTime(time).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

const formatTime = (time: string) => {
  const [h, m] = normalizeTime(time).split(':').map(Number);
  const suffix = (h || 0) >= 12 ? 'PM' : 'AM';
  return `${(((h || 0) + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${suffix}`;
};

const formatDate = (dateKey?: string) => {
  if (!dateKey) return '';
  const [y, m, d] = dateKey.split('-');
  return y && m && d ? `${d}/${m}/${y}` : dateKey;
};

const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

type SheetRow = {
  key: string;
  day: string;
  date: string;
  period: string;
  status: 'Used' | 'Free';
  batch: string;
  subject: string;
  room: string;
  classTime: string;
};

const overlaps = (entry: Pick<TimetableView, 'start_time' | 'end_time'>, slot: Slot) =>
  toMinutes(entry.start_time) < toMinutes(slot.end) && toMinutes(slot.start) < toMinutes(entry.end_time);

export interface TeacherScheduleProps {
  entries: TimetableView[];
  teachers: Teacher[];
  weekDateKeyByDay: Record<DayOfWeek, string>;
  dayLabels: Record<DayOfWeek, string>;
  /** Teacher to show first, e.g. after a click on a name in the timetable. */
  initialTeacherId?: string;
  /** Told when the teacher is changed in the panel's own list. */
  onTeacherChange?: (teacherId: string) => void;
  onClose: () => void;
}

const TeacherSchedule: React.FC<TeacherScheduleProps> = ({ entries, teachers, weekDateKeyByDay, dayLabels, initialTeacherId, onTeacherChange, onClose }) => {
  const [teacherId, setTeacherId] = useState(initialTeacherId || '');
  // A click on another teacher's name while the panel is open switches to that teacher.
  useEffect(() => {
    if (initialTeacherId) setTeacherId(initialTeacherId);
  }, [initialTeacherId]);
  const [showSunday, setShowSunday] = useState(false);

  // Classes that really run on their day in the week on screen.
  const weekEntries = useMemo(
    () => entries.filter((entry) => isEntryActiveOn(entry, weekDateKeyByDay[entry.day_of_week])),
    [entries, weekDateKeyByDay],
  );

  // The school's periods: every distinct start–end of a taught class this week.
  const slots = useMemo<Slot[]>(() => {
    const seen = new Map<string, Slot>();
    weekEntries.forEach((entry) => {
      if (isBreakOrSelfStudy(entry) || !entry.start_time || !entry.end_time) return;
      const slot = { start: normalizeTime(entry.start_time), end: normalizeTime(entry.end_time) };
      if (toMinutes(slot.end) <= toMinutes(slot.start)) return;
      seen.set(`${slot.start}-${slot.end}`, slot);
    });
    const sorted = Array.from(seen.values()).sort((a, b) => toMinutes(a.start) - toMinutes(b.start) || toMinutes(a.end) - toMinutes(b.end));
    // Batches with shifted timings (10:00–11:00 and 10:20–11:20) would give two rows for
    // the same hour; overlapping periods are joined into one row instead.
    const merged: Slot[] = [];
    sorted.forEach((slot) => {
      const last = merged[merged.length - 1];
      if (last && toMinutes(slot.start) < toMinutes(last.end)) {
        if (toMinutes(slot.end) > toMinutes(last.end)) last.end = slot.end;
      } else {
        merged.push({ ...slot });
      }
    });
    return merged;
  }, [weekEntries]);

  const days = useMemo(() => {
    const hasSunday = weekEntries.some((entry) => entry.day_of_week === 'sunday');
    return WEEK_DAYS.filter((day) => day !== 'sunday' || showSunday || hasSunday);
  }, [weekEntries, showSunday]);

  const teacherEntries = useMemo(
    () => (teacherId ? weekEntries.filter((entry) => String(entry.teacher_id ?? '') === teacherId) : []),
    [weekEntries, teacherId],
  );

  const sortedTeachers = useMemo(
    () => [...teachers].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
    [teachers],
  );

  const cellEntries = (day: DayOfWeek, slot: Slot) =>
    teacherEntries.filter((entry) => entry.day_of_week === day && overlaps(entry, slot));

  const totals = useMemo(() => {
    let busy = 0;
    let free = 0;
    days.forEach((day) => slots.forEach((slot) => {
      if (teacherEntries.some((entry) => entry.day_of_week === day && overlaps(entry, slot))) busy += 1;
      else free += 1;
    }));
    return { busy, free };
  }, [days, slots, teacherEntries]);

  const chosen = sortedTeachers.find((teacher) => String(teacher.id) === teacherId);

  const [sheetFilter, setSheetFilter] = useState<'all' | 'Used' | 'Free'>('all');

  // The same week as a sheet: one line per period, and one per class when a period is used.
  const sheetRows = useMemo<SheetRow[]>(() => {
    const rows: SheetRow[] = [];
    days.forEach((day) => slots.forEach((slot) => {
      const period = `${formatTime(slot.start)} - ${formatTime(slot.end)}`;
      const base = { day: dayLabels[day], date: formatDate(weekDateKeyByDay[day]), period };
      const busy = teacherEntries.filter((entry) => entry.day_of_week === day && overlaps(entry, slot));
      if (busy.length === 0) {
        rows.push({ ...base, key: `${day}-${slot.start}`, status: 'Free', batch: '', subject: '', room: '', classTime: '' });
        return;
      }
      busy.forEach((entry) => rows.push({
        ...base,
        key: `${day}-${slot.start}-${entry.id}`,
        status: 'Used',
        batch: String(entry.class_name || ''),
        subject: String(entry.subject || ''),
        room: String(entry.room_name || ''),
        classTime: `${formatTime(entry.start_time)} - ${formatTime(entry.end_time)}`,
      }));
    }));
    return rows;
  }, [days, slots, teacherEntries, dayLabels, weekDateKeyByDay]);

  const visibleSheetRows = sheetFilter === 'all' ? sheetRows : sheetRows.filter((row) => row.status === sheetFilter);

  const downloadSheet = () => {
    if (!chosen) return;
    const header = ['Day', 'Date', 'Period', 'Status', 'Batch', 'Subject', 'Room', 'Class time'];
    const lines = [
      [`Teacher: ${chosen.name}`].map(csvCell).join(','),
      header.join(','),
      ...visibleSheetRows.map((row) => [row.day, row.date, row.period, row.status, row.batch, row.subject, row.room, row.classTime].map(csvCell).join(',')),
    ];
    // BOM so Excel reads the file as UTF-8.
    const blob = new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = String(chosen.name || 'teacher').trim().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
    link.href = url;
    link.download = `teacher-schedule-${safeName || 'teacher'}-${weekDateKeyByDay.monday || 'week'}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[54rem] flex-col border-l border-slate-200 bg-white shadow-2xl"
      role="dialog"
      aria-label="Teacher schedule"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700"><UserRound size={18} /></span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Teacher schedule</h3>
            <p className="text-xs text-slate-500">Pick a teacher to see where they are free this week.</p>
          </div>
        </div>
        <button type="button" onClick={onClose} className="ml-auto rounded-full p-1.5 text-slate-500 hover:bg-slate-100" title="Close (Esc)" aria-label="Close teacher schedule">
          <X size={18} />
        </button>
        <select
          value={teacherId}
          onChange={(event) => {
            setTeacherId(event.target.value);
            onTeacherChange?.(event.target.value);
          }}
          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          aria-label="Teacher for schedule"
        >
          <option value="">Choose a teacher…</option>
          {sortedTeachers.map((teacher) => (
            <option key={teacher.id} value={String(teacher.id)}>
              {teacher.name}{teacher.subject ? ` (${teacher.subject})` : ''}
            </option>
          ))}
        </select>
        {chosen ? (
          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full bg-rose-50 px-3 py-1 text-rose-700 ring-1 ring-rose-200">Busy {totals.busy}</span>
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-700 ring-1 ring-emerald-200">Free {totals.free}</span>
          </div>
        ) : null}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={showSunday} onChange={(event) => setShowSunday(event.target.checked)} />
          Sunday
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
      {!chosen ? (
        <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">Choose a teacher above. Green boxes are the periods where the teacher is free.</p>
      ) : null}

      {!chosen ? null : slots.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">No periods are set for this week yet, so there is nothing to compare.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[36rem] table-fixed border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-20 w-[5.5rem] border-b border-slate-200 bg-slate-50 px-2 py-2 text-left font-semibold uppercase tracking-wide text-slate-500">Period</th>
                {days.map((day) => (
                  <th key={day} className="sticky top-0 z-10 border-b border-l border-slate-200 bg-slate-50 px-2 py-2 text-left font-bold uppercase tracking-wide text-slate-600">
                    {dayLabels[day]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slots.map((slot) => (
                <tr key={`${slot.start}-${slot.end}`}>
                  <td className="sticky left-0 z-10 whitespace-nowrap border-b border-slate-200 bg-indigo-50 px-2 py-2 font-bold text-indigo-900">
                    {formatTime(slot.start)}
                    <span className="block text-[10px] font-medium text-indigo-500">to {formatTime(slot.end)}</span>
                  </td>
                  {days.map((day) => {
                    const busy = cellEntries(day, slot);
                    return (
                      <td key={day} className="border-b border-l border-slate-100 p-1 align-top">
                        {busy.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-emerald-300 bg-emerald-50 px-2 py-1.5 text-center font-semibold text-emerald-700">Free</div>
                        ) : (
                          <div className="space-y-1">
                            {busy.map((entry) => (
                              <div key={entry.id} className={`rounded-lg border-l-4 px-2 py-1 ${subjectSolid(entry.subject).bar} ${subjectSolid(entry.subject).bg}`}>
                                <div className="break-words text-[11.5px] font-bold leading-snug text-slate-900" title={entry.class_name}>{entry.class_name}</div>
                                <div className="break-words text-[11px] leading-snug text-slate-600">{entry.subject || 'Class'}{entry.room_name ? ` · ${entry.room_name}` : ''}</div>
                              </div>
                            ))}
                            {busy.length > 1 ? <div className="text-[10px] font-semibold text-rose-600">Clash: {busy.length} classes</div> : null}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {chosen && slots.length > 0 ? (
        <div className="mt-5">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-bold text-slate-900">Period list</h4>
            <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
              {(['all', 'Free', 'Used'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSheetFilter(option)}
                  className={`rounded-md px-2.5 py-1 ${sheetFilter === option ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  {option === 'all' ? 'All' : option === 'Free' ? 'Free only' : 'Used only'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={downloadSheet}
              disabled={visibleSheetRows.length === 0}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Download size={14} />
              Download Excel
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-300">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-left text-slate-700">
                  {['Day', 'Period', 'Status', 'Batch', 'Subject', 'Room', 'Class time'].map((label) => (
                    <th key={label} className="whitespace-nowrap border border-slate-300 px-2 py-1.5 font-semibold">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleSheetRows.map((row) => (
                  <tr key={row.key} className={row.status === 'Free' ? 'bg-emerald-50/60' : 'bg-white'}>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1 font-semibold text-slate-800">
                      {row.day}
                      <span className="block text-[10px] font-normal text-slate-500">{row.date}</span>
                    </td>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1 text-slate-800">{row.period}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1">
                      <span className={`rounded px-1.5 py-0.5 font-bold ${row.status === 'Free' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>{row.status}</span>
                    </td>
                    <td className="min-w-[9rem] border border-slate-200 px-2 py-1 font-semibold text-slate-800">{row.batch || '—'}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1 text-slate-800">{row.subject || '—'}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1 text-slate-800">{row.room || '—'}</td>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1 text-slate-600">{row.classTime || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      </div>
    </aside>
  );
};

export default TeacherSchedule;
