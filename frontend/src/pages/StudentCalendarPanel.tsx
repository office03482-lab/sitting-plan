import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiService, isRequestCanceled } from '@services/api';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import {
  inputClass,
  studentCalendarShadeClass,
} from '../modules/attendance/utils/styleUtils';
import {
  formatCalendarMonthLabel,
  toMonthInputValue,
  shiftMonthValue,
  applyMonthInputValue,
  getMonthRange,
  formatDate,
  monthLeadingBlankDays,
  todayDateKey,
} from '../modules/attendance/utils/dateUtils';
import {
  readStudentCalendarCache,
  writeStudentCalendarCache,
} from '../modules/attendance/utils/cacheUtils';
import { attendanceStudentDashboardPageSize } from '../modules/attendance/utils/commonUtils';

interface StudentCalendarPanelProps {
  isVisible: boolean;
  refreshToken: number;
  selection: {
    scope: 'batch' | 'class';
    batchLabel: string;
    className: string;
    section: string;
  };
  onAlert: (alert: { type: 'success' | 'error' | 'warning' | 'info'; message: string } | null) => void;
}

export default function StudentCalendarPanel({
  isVisible,
  refreshToken,
  selection,
  onAlert,
}: StudentCalendarPanelProps) {
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunAttendanceRequests = authReady && sessionReady && schoolContextReady && !!session;
  const effectiveSchoolId = useEffectiveSchoolId();
  const [calendarDate, setCalendarDate] = useState(todayDateKey());
  const [calendarPayload, setCalendarPayload] = useState<any | null>(null);
  const [, setUsingMonthFallback] = useState(false);

  const calendarCacheRef = useRef(
    new Map<string, { timestamp: number; data: any }>()
  );
  const calendarRequestKeyRef = useRef('');
  const calendarRequestPromiseRef = useRef<Promise<void> | null>(null);

  const studentCalendar = useMemo(() => {
    return calendarPayload?.day_summary || [];
  }, [calendarPayload]);

  const studentCalendarMarkedDates = useMemo(() => {
    return calendarPayload?.marked_dates || [];
  }, [calendarPayload]);

  const getApiErrorMessage = (error: any, fallback: string) =>
    isRequestCanceled(error) ? '' : error?.response?.data?.detail || error?.message || fallback;

  const loadCalendarRecords = async () => {
    if (!canRunAttendanceRequests) {
      return;
    }
    const selectedDashboardBatchName = selection.batchLabel;
    const requestedClassName =
      selection.scope === 'batch'
        ? undefined
        : selection.className || undefined;
    if (
      (selection.scope === 'batch' && !selectedDashboardBatchName)
      || (selection.scope === 'class' && !requestedClassName)
    ) {
      setCalendarPayload(null);
      setUsingMonthFallback(false);
      return;
    }
    const monthRange = getMonthRange(calendarDate);
    const requestKey = `${selection.scope}|${requestedClassName || ''}|${selectedDashboardBatchName}|${monthRange.from}|${monthRange.to}|${attendanceStudentDashboardPageSize}`;
    const cachedRecords = readStudentCalendarCache(calendarCacheRef.current, requestKey);
    if (cachedRecords) {
      setUsingMonthFallback(false);
      setCalendarPayload(cachedRecords);
      return;
    }
    if (
      calendarRequestKeyRef.current === requestKey &&
      calendarRequestPromiseRef.current
    ) {
      return calendarRequestPromiseRef.current;
    }
    calendarRequestKeyRef.current = requestKey;
    const loadPromise = (async () => {
      try {
        const monthParam = (calendarDate || '').slice(0, 7);
        const response = await apiService.getStudentAttendanceCalendar({
          school_id: effectiveSchoolId,
          month: monthParam,
          class_name: requestedClassName,
          batch_name: selection.scope === 'batch' ? selectedDashboardBatchName || undefined : undefined,
          scope: selection.scope,
        });
        if (calendarRequestKeyRef.current !== requestKey) return;
        const payload = response.data || null;
        writeStudentCalendarCache(calendarCacheRef.current, requestKey, payload);
        setUsingMonthFallback(false);
        setCalendarPayload(payload);
      } catch (error: any) {
        if (isRequestCanceled(error)) {
          return;
        }
        setCalendarPayload(null);
        setUsingMonthFallback(false);
        onAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load the attendance calendar.') });
      }
    })().finally(() => {
      if (calendarRequestKeyRef.current === requestKey) {
        calendarRequestPromiseRef.current = null;
      }
    });
    calendarRequestPromiseRef.current = loadPromise;
    return loadPromise;
  };

  useEffect(() => {
    if (!isVisible) return;
    if (!canRunAttendanceRequests) return;
    if (!selection.className) return;
    if (selection.scope === 'batch' && !selection.section) return;

    const hydratePromise = (async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 40));
      await loadCalendarRecords();
    })();

    void hydratePromise;
  }, [
    canRunAttendanceRequests,
    isVisible,
    selection.className,
    selection.scope,
    selection.section,
    calendarDate,
  ]);

  useEffect(() => {
    calendarCacheRef.current.clear();
    calendarRequestKeyRef.current = '';
    if (!isVisible) return;
    if (!canRunAttendanceRequests) return;
    void loadCalendarRecords();
  }, [canRunAttendanceRequests, isVisible, refreshToken]);

  const monthLabel = formatCalendarMonthLabel(calendarDate);
  const monthInputValue = toMonthInputValue(calendarDate);

  const leadingBlanks = monthLeadingBlankDays(calendarDate);
  const todayKey = todayDateKey();
  const hasSelection = selection.scope === 'batch' ? Boolean(selection.batchLabel) : Boolean(selection.className);

  return (
    <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-b from-white to-indigo-50/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5 text-indigo-500" />
          <div>
            <h3 className="text-base font-semibold text-slate-900">Monthly Calendar</h3>
            <p className="text-sm font-medium text-indigo-700">{monthLabel}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={monthInputValue}
            onChange={(e) =>
              setCalendarDate(applyMonthInputValue(calendarDate, e.target.value))
            }
            className={`${inputClass} min-w-[10rem] py-2`}
          />
          <div className="inline-flex overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <button
              type="button"
              onClick={() => setCalendarDate(shiftMonthValue(calendarDate, -1))}
              className="inline-flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-indigo-50"
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" /> Prev
            </button>
            <button
              type="button"
              onClick={() => setCalendarDate(shiftMonthValue(calendarDate, 1))}
              className="inline-flex items-center gap-1 border-l border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-indigo-50"
              aria-label="Next month"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full border border-emerald-200 bg-emerald-100 px-3 py-1 font-medium text-emerald-800">All present</span>
        <span className="rounded-full border border-rose-200 bg-rose-100 px-3 py-1 font-medium text-rose-800">Someone absent</span>
        <span className="text-slate-500">
          {studentCalendarMarkedDates.length
            ? `${studentCalendarMarkedDates.length} day${studentCalendarMarkedDates.length === 1 ? '' : 's'} marked: ${studentCalendarMarkedDates.map((item: string) => formatDate(item)).join(', ')}`
            : hasSelection
              ? 'No attendance marked in this month.'
              : 'Choose a class or batch to fill the calendar.'}
        </span>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day}</span>)}
      </div>
      <div className="mt-1.5 grid grid-cols-7 gap-1.5">
        {studentCalendar.length
          ? Array.from({ length: leadingBlanks }, (_, index) => <div key={`blank-${index}`} />)
          : null}
        {studentCalendar.map((record: any) => (
          <div
            key={record.date || record.day}
            className={`rounded-xl border p-2 text-center text-xs transition ${studentCalendarShadeClass(record.status)} ${record.date === todayKey ? 'ring-2 ring-indigo-400' : ''}`}
            title={record.total ? `${record.present} present, ${record.absent} absent` : 'No attendance'}
          >
            <p className="text-sm font-semibold">{record.day}</p>
            {record.total ? (
              <p className="mt-0.5 text-[10px] font-medium opacity-80">
                {record.present}P · {record.absent}A
              </p>
            ) : (
              <p className="mt-0.5 text-[10px] opacity-50">—</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
