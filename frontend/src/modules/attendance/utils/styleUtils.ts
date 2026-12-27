import type { StudentAttendanceStatus, StaffAttendanceStatus } from '@types';

export const studentRecordStatusBaseClass =
  'inline-flex w-fit items-center justify-center rounded-full border px-3 py-1 text-xs font-semibold leading-none';

export const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100';

export const fieldLabelClass = 'mb-1.5 block text-xs font-semibold uppercase tracking-[0.14em] text-slate-500';

export const primaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:from-indigo-700 hover:to-sky-700 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-60';

export const tableHeadClass = 'bg-gradient-to-r from-indigo-50 to-sky-50 text-xs font-semibold uppercase tracking-[0.14em] text-indigo-700';

/** "half_day" -> "Half day" for status pills and buttons. */
export function statusLabel(status?: string | null) {
  const text = String(status || '').replace(/_/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export const sectionClass = 'rounded-[1.75rem] border border-slate-200/70 bg-white p-5 shadow-sm sm:p-6';

export const statusButtonBase = 'rounded-full px-3 py-1.5 text-xs font-semibold transition';

export const deleteButtonClass = 'rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100';

export const studentRecordDeleteButtonClass =
  'inline-flex w-fit items-center justify-center rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold leading-none text-rose-700 transition hover:border-rose-300 hover:bg-rose-100';

export const deleteAllButtonClass = 'rounded-xl border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-700 shadow-sm transition hover:bg-rose-50';

export function studentStatusClass(status: StudentAttendanceStatus) {
  if (status === 'present') return 'bg-emerald-100 text-emerald-700';
  if (status === 'absent') return 'bg-rose-100 text-rose-700';
  return 'bg-amber-100 text-amber-700';
}

export function studentRecordStatusClass(status: StudentAttendanceStatus) {
  if (status === 'present') return `${studentRecordStatusBaseClass} border-emerald-200 bg-emerald-50 text-emerald-700`;
  if (status === 'absent') return `${studentRecordStatusBaseClass} border-rose-200 bg-rose-50 text-rose-700`;
  return `${studentRecordStatusBaseClass} border-amber-200 bg-amber-50 text-amber-700`;
}

export function studentCalendarShadeClass(status: StudentAttendanceStatus | null) {
  if (status === 'present') return 'border-emerald-300 bg-emerald-200 text-emerald-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]';
  if (status === 'absent') return 'border-rose-300 bg-rose-200 text-rose-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]';
  return 'border-slate-200 bg-slate-50 text-slate-500';
}

export function staffStatusClass(status: StaffAttendanceStatus) {
  if (status === 'present') return 'bg-emerald-100 text-emerald-700';
  if (status === 'absent') return 'bg-rose-100 text-rose-700';
  if (status === 'late') return 'bg-amber-100 text-amber-700';
  return 'bg-orange-100 text-orange-700';
}

export function staffCalendarShadeClass(status: string | null) {
  if (status === 'present') return 'border-emerald-200 bg-emerald-100 text-emerald-900';
  if (status === 'absent') return 'border-rose-200 bg-rose-100 text-rose-900';
  if (status === 'late') return 'border-amber-200 bg-amber-100 text-amber-900';
  if (status === 'half_day') return 'border-orange-200 bg-orange-100 text-orange-900';
  if (status === 'leave') return 'border-sky-200 bg-sky-100 text-sky-900';
  return 'border-slate-200 bg-white text-slate-500';
}
