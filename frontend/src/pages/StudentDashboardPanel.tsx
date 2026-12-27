import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { apiService, isRequestCanceled } from '@services/api';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type { AttendanceStudent, StudentAttendanceDashboardBucket, StudentAttendanceDashboardSummary } from '@types';
import {
  fieldLabelClass,
  inputClass,
  secondaryButtonClass,
  tableHeadClass,
} from '../modules/attendance/utils/styleUtils';
import { formatDate, todayDateKey } from '../modules/attendance/utils/dateUtils';
import {
  toArray,
} from '../modules/attendance/utils/commonUtils';
import {
  batchMatchesClassSelection,
  inferAttendanceSelectionParts,
} from '../modules/attendance/utils/batchUtils';
import {
  readStudentDashboardCache,
  writeStudentDashboardCache,
} from '../modules/attendance/utils/cacheUtils';
import { emptyStudentDashboardSummary } from '../modules/attendance/utils/overviewUtils';
import StudentCalendarPanel from './StudentCalendarPanel';

interface StudentDashboardPanelProps {
  isVisible: boolean;
  refreshToken: number;
  students: AttendanceStudent[];
  managedBatchOptions: string[];
  managedClassOptions: string[];
  onAlert: (alert: { type: 'success' | 'error' | 'warning' | 'info'; message: string } | null) => void;
}

export default function StudentDashboardPanel({
  isVisible,
  refreshToken,
  students,
  managedBatchOptions,
  managedClassOptions,
  onAlert,
}: StudentDashboardPanelProps) {
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunAttendanceRequests = authReady && sessionReady && schoolContextReady && !!session;
  const effectiveSchoolId = useEffectiveSchoolId();
  const [filters, setFilters] = useState({
    dashboard_scope: 'batch' as 'batch' | 'class',
    dashboard_class_name: '',
    dashboard_batch_name: '',
    dashboard_date: todayDateKey(),
  });

  const [dashboardSummary, setDashboardSummary] = useState<StudentAttendanceDashboardSummary | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);

  const dashboardCacheRef = useRef(
    new Map<string, { timestamp: number; data: StudentAttendanceDashboardSummary }>()
  );
  const dashboardRequestKeyRef = useRef('');
  const dashboardRequestPromiseRef = useRef<Promise<void> | null>(null);

  const getApiErrorMessage = (error: any, fallback: string) =>
    isRequestCanceled(error) ? '' : error?.response?.data?.detail || error?.message || fallback;

  const dashboardBatchParts = useMemo(
    () => {
      const selectedBatchName = String(filters.dashboard_batch_name || '').trim();
      const selectedClassName = String(filters.dashboard_class_name || '').trim();
      if (selectedBatchName) {
        return inferAttendanceSelectionParts(selectedBatchName, 'batch', students);
      }
      if (selectedClassName) {
        return inferAttendanceSelectionParts(selectedClassName, 'class', students);
      }
      return { className: '', section: '' };
    },
    [filters.dashboard_batch_name, filters.dashboard_class_name, students]
  );

  const effectiveDashboardScope = useMemo<'batch' | 'class'>(() => {
    if (String(filters.dashboard_batch_name || '').trim()) return 'batch';
    if (String(filters.dashboard_class_name || '').trim()) return 'class';
    return filters.dashboard_scope;
  }, [filters.dashboard_batch_name, filters.dashboard_class_name, filters.dashboard_scope]);

  const effectiveDashboardBatchLabel = useMemo(
    () => String(filters.dashboard_batch_name || '').trim(),
    [filters.dashboard_batch_name]
  );

  const effectiveDashboardClassName = useMemo(
    () =>
      String(dashboardBatchParts.className || '').trim()
      || String(filters.dashboard_class_name || '').trim(),
    [dashboardBatchParts.className, filters.dashboard_class_name]
  );

  const effectiveDashboardSection = useMemo(
    () => String(dashboardBatchParts.section || '').trim(),
    [dashboardBatchParts.section]
  );

  const dashboardBatchOptions = useMemo(
    () => {
      const filteredManagedOptions = managedBatchOptions.filter((item) =>
        batchMatchesClassSelection(item, filters.dashboard_class_name)
      );
      return filteredManagedOptions.length ? filteredManagedOptions : managedBatchOptions;
    },
    [managedBatchOptions, filters.dashboard_class_name],
  );

  const todayOverallSummary = useMemo(
    () => ({
      present: Number(dashboardSummary?.present_count || 0),
      absent: Number(dashboardSummary?.absent_count || 0),
      late: Number(dashboardSummary?.late_count || 0),
      total: Number(dashboardSummary?.total_count || 0),
    }),
    [dashboardSummary]
  );

  const todayBatchWiseSummary = useMemo(
    () =>
      toArray<StudentAttendanceDashboardBucket>(dashboardSummary?.batch_summary)
        .map((item) => ({
          batch_name: String(item.batch_name || item.label || '').trim(),
          present: Number(item.present || 0),
          absent: Number(item.absent || 0),
          late: Number(item.late || 0),
          total: Number(item.total || 0),
        }))
        .filter((item) => item.batch_name),
    [dashboardSummary]
  );

  const loadDashboard = async (targetDate: string = filters.dashboard_date) => {
    if (!canRunAttendanceRequests) {
      return;
    }
    const selectedDashboardBatchName = effectiveDashboardBatchLabel;
    const requestedClassName =
      effectiveDashboardScope === 'batch'
        ? undefined
        : effectiveDashboardClassName || undefined;
    if (!selectedDashboardBatchName && !requestedClassName) {
      setDashboardSummary(null);
      return;
    }
    const requestKey = `${targetDate}|scope:${effectiveDashboardScope}|class:${requestedClassName || ''}|batch:${selectedDashboardBatchName}`;
    const cachedSummary = readStudentDashboardCache(dashboardCacheRef.current, requestKey);
    if (cachedSummary) {
      setDashboardSummary(cachedSummary);
      return;
    }
    if (
      dashboardRequestKeyRef.current === requestKey &&
      dashboardRequestPromiseRef.current
    ) {
      return dashboardRequestPromiseRef.current;
    }
    dashboardRequestKeyRef.current = requestKey;
    const loadPromise = (async () => {
      setDashboardLoading(true);
      try {
        const response = await apiService.getStudentAttendanceDashboardSummary({
          school_id: effectiveSchoolId,
          date: targetDate,
          class_name: requestedClassName,
          batch_name: effectiveDashboardScope === 'batch' ? selectedDashboardBatchName || undefined : undefined,
          scope: effectiveDashboardScope,
        });
        if (dashboardRequestKeyRef.current !== requestKey) return;
        const nextSummary = {
          ...emptyStudentDashboardSummary,
          ...(response.data || {}),
          class_summary: toArray(response.data?.class_summary),
          batch_summary: toArray(response.data?.batch_summary),
          date_summary: toArray(response.data?.date_summary),
        } as StudentAttendanceDashboardSummary;
        writeStudentDashboardCache(dashboardCacheRef.current, requestKey, nextSummary);
        setDashboardSummary(nextSummary);
      } catch (error: any) {
        if (isRequestCanceled(error)) {
          return;
        }
        setDashboardSummary(null);
        onAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load the attendance summary for this date.') });
      } finally {
        if (dashboardRequestKeyRef.current === requestKey) setDashboardLoading(false);
      }
    })().finally(() => {
      if (dashboardRequestKeyRef.current === requestKey) {
        dashboardRequestPromiseRef.current = null;
      }
    });
    dashboardRequestPromiseRef.current = loadPromise;
    return loadPromise;
  };

  useEffect(() => {
    if (!isVisible) return;
    if (!canRunAttendanceRequests) return;
    if (!effectiveDashboardClassName) return;
    if (effectiveDashboardScope === 'batch' && !effectiveDashboardSection) return;

    const hydratePromise = (async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 40));
      await loadDashboard(filters.dashboard_date);
    })();

    void hydratePromise;
  }, [
    canRunAttendanceRequests,
    isVisible,
    effectiveDashboardClassName,
    effectiveDashboardScope,
    effectiveDashboardSection,
    filters.dashboard_date,
  ]);

  useEffect(() => {
    dashboardCacheRef.current.clear();
    dashboardRequestKeyRef.current = '';
    if (!isVisible) return;
    if (!canRunAttendanceRequests) return;
    void loadDashboard(filters.dashboard_date);
  }, [canRunAttendanceRequests, isVisible, refreshToken]);

  const chevron = (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
  );
  const selectWrapClass = 'relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-100';
  const selectClass = 'w-full cursor-pointer appearance-none bg-transparent px-4 py-3 pr-12 text-sm font-medium text-slate-800 outline-none';
  const chevronClass = 'pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-center text-indigo-500';
  const hasSelection = Boolean(effectiveDashboardBatchLabel || effectiveDashboardClassName);
  const attendanceRate = todayOverallSummary.total
    ? Math.round(((todayOverallSummary.present + todayOverallSummary.late) / todayOverallSummary.total) * 100)
    : null;
  const metricCards = [
    { label: 'Present', value: todayOverallSummary.present, tone: 'from-emerald-500 to-teal-600' },
    { label: 'Absent', value: todayOverallSummary.absent, tone: 'from-rose-500 to-pink-600' },
    { label: 'Late', value: todayOverallSummary.late, tone: 'from-amber-500 to-orange-600' },
    { label: 'Total entries', value: todayOverallSummary.total, tone: 'from-indigo-500 to-sky-600' },
  ];

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-500 p-3 text-white shadow-sm">
            <BarChart3 className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Student Dashboard</h2>
            <p className="mt-1 text-sm text-slate-500">
              {hasSelection
                ? `Attendance on ${formatDate(filters.dashboard_date)} for ${effectiveDashboardBatchLabel ? `batch ${effectiveDashboardBatchLabel}` : `class ${effectiveDashboardClassName}`}.`
                : 'Choose a class or batch to see its present / absent summary and monthly calendar.'}
            </p>
          </div>
        </div>
        {attendanceRate !== null ? (
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700">
            {attendanceRate}% present
          </span>
        ) : null}
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)_auto]">
        <div>
          <label className={fieldLabelClass}>Class</label>
          <div className={selectWrapClass}>
            <select
              value={filters.dashboard_class_name}
              onChange={(e) =>
                setFilters({
                  ...filters,
                  dashboard_class_name: e.target.value,
                  dashboard_scope: 'class',
                  dashboard_batch_name: '',
                })
              }
              className={selectClass}
              style={{ backgroundImage: 'none' }}
            >
              <option value="">Select class</option>
              {managedClassOptions.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
            <div className={chevronClass}>{chevron}</div>
          </div>
        </div>
        <div>
          <label className={fieldLabelClass}>Batch</label>
          <div className={selectWrapClass}>
            <select
              value={filters.dashboard_scope === 'batch' ? filters.dashboard_batch_name : ''}
              onChange={(e) =>
                setFilters({
                  ...filters,
                  dashboard_scope: e.target.value ? 'batch' : 'class',
                  dashboard_batch_name: e.target.value,
                })
              }
              className={selectClass}
              style={{ backgroundImage: 'none' }}
            >
              <option value="">Select batch</option>
              {dashboardBatchOptions.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
            <div className={chevronClass}>{chevron}</div>
          </div>
        </div>
        <div>
          <label className={fieldLabelClass}>Date</label>
          <input
            type="date"
            value={filters.dashboard_date}
            onChange={(e) => setFilters({ ...filters, dashboard_date: e.target.value })}
            className={inputClass}
          />
        </div>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => loadDashboard(filters.dashboard_date)}
            disabled={!hasSelection}
            className={secondaryButtonClass}
          >
            <RefreshCw className={`h-4 w-4 ${dashboardLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {metricCards.map((card) => (
          <div key={card.label} className={`rounded-2xl bg-gradient-to-br ${card.tone} p-4 text-white shadow-sm`}>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/80">{card.label}</p>
            <p className="mt-2 text-2xl font-bold">{dashboardLoading ? '…' : card.value}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">Counts are subject-wise entries: a student marked in two subjects counts twice.</p>
      <div className="mt-4 max-h-56 overflow-auto rounded-2xl border border-slate-200">
        <div className={`sticky top-0 grid grid-cols-[1.2fr_0.6fr_0.6fr_0.6fr_0.6fr] gap-4 px-4 py-3 ${tableHeadClass}`}>
          <span>Batch</span>
          <span>Present</span>
          <span>Absent</span>
          <span>Late</span>
          <span>Total</span>
        </div>
        <div className="divide-y divide-slate-100">
          {todayBatchWiseSummary.map((item) => (
            <div key={item.batch_name} className="grid grid-cols-[1.2fr_0.6fr_0.6fr_0.6fr_0.6fr] gap-4 px-4 py-3 text-sm text-slate-700">
              <span className="font-medium text-slate-900">{item.batch_name}</span>
              <span className="font-semibold text-emerald-700">{item.present}</span>
              <span className="font-semibold text-rose-700">{item.absent}</span>
              <span className="font-semibold text-amber-700">{item.late}</span>
              <span>{item.total}</span>
            </div>
          ))}
          {!todayBatchWiseSummary.length ? (
            <div className="px-4 py-6 text-center text-sm text-slate-500">
              {hasSelection ? 'No attendance was saved for this date.' : 'Select a class or batch above.'}
            </div>
          ) : null}
        </div>
      </div>

      <StudentCalendarPanel
        isVisible={isVisible}
        refreshToken={refreshToken}
        selection={{
          scope: effectiveDashboardScope,
          batchLabel: effectiveDashboardBatchLabel,
          className: effectiveDashboardClassName,
          section: effectiveDashboardSection,
        }}
        onAlert={onAlert}
      />
    </div>
  );
}
