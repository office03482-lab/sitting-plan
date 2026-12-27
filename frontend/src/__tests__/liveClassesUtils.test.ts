import { describe, expect, it } from 'vitest';
import { clockLabel, localDateKey, pickLiveClassAlerts, sessionTimeLabel, sortTimetableForLive, timetableOptionLabel } from '../utils/liveClasses';

describe('live class helpers', () => {
  it('uses the local date, not the UTC one', () => {
    // 28 Dec 2026, 02:00 local time: toISOString could still say the 27th in IST.
    expect(localDateKey(new Date(2026, 11, 28, 2, 0))).toBe('2026-12-28');
  });

  it('formats clock times and picker lines', () => {
    expect(clockLabel('17:00:00')).toBe('05:00 PM');
    expect(clockLabel('09:05')).toBe('09:05 AM');
    expect(
      timetableOptionLabel({ start_time: '17:00:00', end_time: '18:00:00', class_name: 'ONLINE', subject: 'Physics', teacher_name: 'Yogendra Meena', session_mode: 'online' }),
    ).toBe('05:00 PM - 06:00 PM · ONLINE · Physics · Yogendra Meena · Online');
  });

  it('lists online classes first, then by time', () => {
    const sorted = sortTimetableForLive([
      { start_time: '08:00', session_mode: 'offline', class_name: 'D1' },
      { start_time: '17:00', session_mode: 'online', class_name: 'ONLINE' },
      { start_time: '07:00', session_mode: 'offline', class_name: 'D2' },
    ]);
    expect(sorted.map((item) => item.class_name)).toEqual(['ONLINE', 'D2', 'D1']);
  });

  it('falls back to the timetable time when a session has no own time', () => {
    expect(sessionTimeLabel({ scheduled_start_at: null, scheduled_end_at: null, timetable_entry: { start_time: '17:00', end_time: '18:00' } as never }))
      .toBe('05:00 PM - 06:00 PM');
  });
});

describe('live class alerts for students', () => {
  it('keeps live classes and the ones scheduled for today or tomorrow', () => {
    const now = new Date(2026, 11, 27, 20, 0);
    const sessions = [
      { id: 'a', status: 'scheduled', session_date: '2026-12-28', scheduled_start_at: '2026-12-28T17:00:00+05:30' },
      { id: 'b', status: 'scheduled', session_date: '2026-12-27', scheduled_start_at: '2026-12-27T09:00:00+05:30' },
      { id: 'c', status: 'scheduled', session_date: '2026-12-30', scheduled_start_at: null },
      { id: 'd', status: 'live', session_date: '2026-12-27', scheduled_start_at: null },
      { id: 'e', status: 'cancelled', session_date: '2026-12-28', scheduled_start_at: null },
    ];
    const alerts = pickLiveClassAlerts(sessions, now);
    expect(alerts.live.map((item) => item.id)).toEqual(['d']);
    expect(alerts.upcoming.map((item) => item.id)).toEqual(['b', 'a']);
  });
});
