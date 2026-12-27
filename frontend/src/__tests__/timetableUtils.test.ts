import { describe, expect, it } from 'vitest';
import {
  addMinutesToTime,
  buildGridTimeSlots,
  buildWeekReport,
  dayOffset,
  formatDuration,
  minutesBetween,
  entryCoversSlot,
  isEntryActiveOn,
  matchesSessionModeFilter,
  normalizeTime,
  shiftDateKey,
  splitBatchNames,
  subjectTone,
} from '../utils/timetable';

describe('timetable helpers', () => {
  it('normalizes times so they compare as text', () => {
    expect(normalizeTime('9:05')).toBe('09:05');
    expect(normalizeTime('09:05:00')).toBe('09:05');
    expect(normalizeTime('')).toBe('');
  });

  it('treats a dated entry as running from its start date until its end date', () => {
    const entry = { session_type: 'regular_class' as const, teacher_name: 'Asha', start_date: '2026-01-05', end_date: undefined };
    expect(isEntryActiveOn(entry, '2026-01-04')).toBe(false);
    expect(isEntryActiveOn(entry, '2026-01-05')).toBe(true);
    expect(isEntryActiveOn(entry, '2026-03-02')).toBe(true);
    expect(isEntryActiveOn({ ...entry, end_date: '2026-01-31' }, '2026-02-02')).toBe(false);
    expect(isEntryActiveOn({ ...entry, start_date: undefined }, '2020-01-01')).toBe(true);
    expect(isEntryActiveOn({ ...entry, session_type: 'break_time' as const }, '2020-01-01')).toBe(true);
  });

  it('keeps an "only this date" entry, break included, to its one day', () => {
    const oneDay = { session_type: 'regular_class' as const, teacher_name: 'Asha', start_date: '2026-12-28', end_date: '2026-12-28' };
    expect(isEntryActiveOn(oneDay, '2026-12-28')).toBe(true);
    expect(isEntryActiveOn(oneDay, '2027-01-04')).toBe(false);
    const oneDayBreak = { ...oneDay, session_type: 'break_time' as const, teacher_name: 'BREAK TIME' };
    expect(isEntryActiveOn(oneDayBreak, '2026-12-28')).toBe(true);
    expect(isEntryActiveOn(oneDayBreak, '2027-01-04')).toBe(false);
    expect(isEntryActiveOn(oneDayBreak, '2026-12-21')).toBe(false);
  });

  it('places an entry in every slot it covers', () => {
    const entry = { start_time: '09:30', end_time: '11:00' };
    expect(entryCoversSlot(entry, '09:00')).toBe(false);
    expect(entryCoversSlot(entry, '09:30')).toBe(true);
    expect(entryCoversSlot(entry, '10:00')).toBe(true);
    expect(entryCoversSlot(entry, '11:00')).toBe(false);
    expect(entryCoversSlot({ start_time: '9:00', end_time: '10:00' }, '09:00')).toBe(true);
  });

  it('filters by session mode; merged and all keep everything', () => {
    expect(matchesSessionModeFilter({ session_mode: 'online' }, 'offline')).toBe(false);
    expect(matchesSessionModeFilter({ session_mode: undefined as never }, 'offline')).toBe(true);
    expect(matchesSessionModeFilter({ session_mode: 'online' }, 'merged')).toBe(true);
    expect(matchesSessionModeFilter({ session_mode: 'online' }, 'all')).toBe(true);
  });

  it('shifts dates across month ends and finds day offsets', () => {
    expect(shiftDateKey('2026-01-31', 1)).toBe('2026-02-01');
    expect(shiftDateKey('2026-03-02', -2)).toBe('2026-02-28');
    expect(shiftDateKey('', 1)).toBeUndefined();
    expect(dayOffset('monday', 'wednesday')).toBe(2);
    expect(dayOffset('friday', 'monday')).toBe(-4);
  });

  it('splits batch lists and colours subjects consistently', () => {
    expect(splitBatchNames(' 10 A, 10 B ,,')).toEqual(['10 A', '10 B']);
    const physics = subjectTone({ subject: 'Physics', session_type: 'regular_class', teacher_name: 'A' });
    expect(subjectTone({ subject: 'physics ', session_type: 'regular_class', teacher_name: 'B' })).toBe(physics);
    expect(subjectTone({ subject: 'Break Time', session_type: 'break_time', teacher_name: 'BREAK TIME' })).toContain('slate');
  });
});

describe('timetable duration helpers', () => {
  it('measures minutes between start and end', () => {
    expect(minutesBetween('09:00', '10:30')).toBe(90);
    expect(minutesBetween('9:05', '09:50:00')).toBe(45);
    expect(minutesBetween('10:00', '10:00')).toBeNull();
    expect(minutesBetween('11:00', '10:00')).toBeNull();
    expect(minutesBetween('', '10:00')).toBeNull();
  });

  it('adds a duration to a start time and refuses to pass midnight', () => {
    expect(addMinutesToTime('09:00', 60)).toBe('10:00');
    expect(addMinutesToTime('13:10', 45)).toBe('13:55');
    expect(addMinutesToTime('23:30', 29)).toBe('23:59');
    expect(addMinutesToTime('23:30', 30)).toBeNull();
    expect(addMinutesToTime('09:00', 0)).toBeNull();
    expect(addMinutesToTime('', 60)).toBeNull();
  });

  it('formats a duration in hours and minutes', () => {
    expect(formatDuration(45)).toBe('45 min');
    expect(formatDuration(120)).toBe('2 hr');
    expect(formatDuration(90)).toBe('1 hr 30 min');
    expect(formatDuration(null)).toBe('');
  });
});

describe('week grid rows', () => {
  it('uses the real start times, not fixed hours, when the week has classes', () => {
    expect(buildGridTimeSlots(['12:20:00', '08:00', '13:20', '10:00', '12:20'], ['08:00', '09:00', '13:00']))
      .toEqual(['08:00', '10:00', '12:20', '13:20']);
    expect(buildGridTimeSlots([], ['09:00', '08:00'])).toEqual(['08:00', '09:00']);
  });
});

describe('week report', () => {
  it('counts classes and hours per teacher, subject, batch and room, leaving breaks out', () => {
    const base = { session_mode: 'offline' as const, session_type: 'regular_class' as const };
    const report = buildWeekReport([
      { ...base, subject: 'Physics', teacher_name: 'Asha', class_name: 'D1, D2', room_name: 'BLOCK  A - 201', start_time: '08:00', end_time: '09:00' },
      { ...base, subject: 'Physics', teacher_name: 'Asha', class_name: 'D3', room_name: 'BLOCK A - 201', start_time: '09:00', end_time: '09:45' },
      { ...base, subject: 'Biology', teacher_name: 'Ravi', class_name: 'D1', room_name: null as unknown as string, start_time: '10:20', end_time: '11:20', session_mode: 'online' as const },
      { ...base, session_type: 'break_time' as const, subject: 'Break Time', teacher_name: 'BREAK TIME', class_name: 'D1', room_name: '', start_time: '10:00', end_time: '10:20' },
    ]);
    expect(report.totals).toEqual({ classes: 3, minutes: 165, breaks: 1, selfStudy: 0, online: 1, teachers: 2, batches: 3, rooms: 1 });
    expect(report.teachers[0]).toMatchObject({ label: 'Asha', classes: 2, minutes: 105, detail: 'Physics' });
    expect(report.batches.find((row) => row.label === 'D1')).toMatchObject({ classes: 2, minutes: 120 });
    expect(report.rooms).toEqual([{ key: 'block a - 201', label: 'BLOCK A - 201', classes: 2, minutes: 105, detail: undefined }]);
  });
});
