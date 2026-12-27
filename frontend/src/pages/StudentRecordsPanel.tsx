import { useEffect, useMemo, useRef, useState } from 'react';
import { FileSearch, RefreshCw } from 'lucide-react';
import { apiService, isRequestCanceled } from '@services/api';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type { Batch, AttendanceStudent, StudentAttendanceRecord } from '@types';
import {
  sectionClass,
  inputClass,
  deleteAllButtonClass,
  fieldLabelClass,
  secondaryButtonClass,
  statusLabel,
  studentRecordDeleteButtonClass,
  studentRecordStatusClass,
  tableHeadClass,
} from '../modules/attendance/utils/styleUtils';
import { formatDate, toDateKey } from '../modules/attendance/utils/dateUtils';
import {
  toArray,
  normalizeClassNameKey,
  buildAttendanceBatchOptionNames,
} from '../modules/attendance/utils/commonUtils';
import {
  getAttendanceRecordBatchLabel,
  shouldDisplayAttendanceSubject,
  shouldDisplayAttendanceTeacher,
  batchMatchesClassSelection,
  resolveManagedAttendanceStudentCount,
  studentMatchesBatchSelection,
  inferAttendanceSelectionParts,
} from '../modules/attendance/utils/batchUtils';
import {
  readStudentRecordCache,
  writeStudentRecordCache,
} from '../modules/attendance/utils/cacheUtils';
import { attendanceStudentRecordPageSize } from '../modules/attendance/utils/commonUtils';

interface StudentRecordsPanelProps {
  isVisible: boolean;
  refreshToken: number;
  students: AttendanceStudent[];
  managedBatches: Batch[];
  managedBatchOptions: string[];
  managedClassOptions: string[];
  onAlert: (alert: { type: 'success' | 'error' | 'warning' | 'info'; message: string } | null) => void;
  onRefresh: () => void;
  isPlatformSuperAdmin?: boolean;
}

// The records endpoint returns at most this many rows per request.
const STUDENT_RECORD_LIMIT = 500;

export default function StudentRecordsPanel({
  isVisible,
  refreshToken,
  students,
  managedBatches,
  managedBatchOptions,
  managedClassOptions,
  onAlert,
  onRefresh,
  isPlatformSuperAdmin = false,
}: StudentRecordsPanelProps) {
  const [recordsLoading, setRecordsLoading] = useState(false);
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunAttendanceRequests = authReady && sessionReady && schoolContextReady && !!session;
  const effectiveSchoolId = useEffectiveSchoolId();
  const [records, setRecords] = useState<StudentAttendanceRecord[]>([]);
  const [filteredRecords, setFilteredRecords] = useState<StudentAttendanceRecord[]>([]);
  const [filters, setFilters] = useState({
    record_batch_name: '',
    record_class_name: '',
    recordStudentName: '',
    date_from: '',
    date_to: '',
  });

  const recordsCacheRef = useRef(
    new Map<string, { timestamp: number; data: StudentAttendanceRecord[] }>()
  );
  const recordsRequestKeyRef = useRef('');
  const recordsRequestPromiseRef = useRef<Promise<void> | null>(null);

  const recordBatchParts = useMemo(
    () => {
      const selectedBatchName = String(filters.record_batch_name || '').trim();
      const selectedClassName = String(filters.record_class_name || '').trim();
      if (selectedBatchName) {
        return inferAttendanceSelectionParts(selectedBatchName, 'batch', students);
      }
      if (selectedClassName) {
        return inferAttendanceSelectionParts(selectedClassName, 'class', students);
      }
      return { className: '', section: '' };
    },
    [filters.record_batch_name, filters.record_class_name, students]
  );

  const selectedRecordStudentCount = useMemo(() => {
    const recordClassName = String(filters.record_class_name || '').trim();
    const recordBatchName = String(filters.record_batch_name || '').trim();
    if (!recordBatchName && !recordClassName) {
      return 0;
    }
    const managedCount = resolveManagedAttendanceStudentCount(
      managedBatches,
      recordBatchName || recordClassName,
      recordBatchName ? 'batch' : 'class'
    );
    if (managedCount > 0) {
      return managedCount;
    }

    const matchedStudents = students.filter((student) =>
      recordBatchName
        ? studentMatchesBatchSelection(student, recordBatchName)
        : recordClassName
          ? normalizeClassNameKey(String(student.class_name || '').trim()) === normalizeClassNameKey(recordClassName)
          : true
    );
    if (matchedStudents.length > 0) {
      return matchedStudents.length;
    }
    return new Set(
      records
        .map((record) => String(record.student_id || '').trim())
        .filter(Boolean)
    ).size;
  }, [managedBatches, filters.record_batch_name, filters.record_class_name, records, students]);

  const getApiErrorMessage = (error: any, fallback: string) =>
    isRequestCanceled(error) ? '' : error?.response?.data?.detail || error?.message || fallback;

  const loadRecords = async (options?: { force?: boolean }) => {
    if (!canRunAttendanceRequests) {
      return;
    }
    const recordBatchName = (filters.record_batch_name || '').trim();
    const resolvedRecordClassName = (recordBatchName ? '' : filters.record_class_name || '').trim();
    const requestKey = `class:${resolvedRecordClassName}|section:|batch:${recordBatchName}|name:${filters.recordStudentName}|dates:${filters.date_from}|${filters.date_to}|limit:${attendanceStudentRecordPageSize}`;
    if (!options?.force) {
      const cachedRecords = readStudentRecordCache(recordsCacheRef.current, requestKey);
      if (cachedRecords) {
        setRecords(cachedRecords);
        setFilteredRecords(cachedRecords);
        return;
      }
    }
    if (
      recordsRequestKeyRef.current === requestKey &&
      recordsRequestPromiseRef.current
    ) {
      return recordsRequestPromiseRef.current;
    }
    recordsRequestKeyRef.current = requestKey;
    const loadPromise = (async () => {
      setRecordsLoading(true);
      try {
        const response = await apiService.listStudentAttendanceRecords({
          school_id: effectiveSchoolId,
          class_name: resolvedRecordClassName || undefined,
          section: undefined,
          batch_name: recordBatchName || undefined,
          student_name: filters.recordStudentName || undefined,
          date_from: filters.date_from || undefined,
          date_to: filters.date_to || undefined,
          limit: STUDENT_RECORD_LIMIT,
        });
        if (recordsRequestKeyRef.current !== requestKey) return;
        const nextRecords = toArray<StudentAttendanceRecord>(response.data);
        writeStudentRecordCache(recordsCacheRef.current, requestKey, nextRecords);
        setRecords(nextRecords);
        setFilteredRecords(nextRecords);
      } catch (error: any) {
        if (isRequestCanceled(error)) {
          return;
        }
        onAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load student attendance records.') });
      } finally {
        if (recordsRequestKeyRef.current === requestKey) setRecordsLoading(false);
      }
    })().finally(() => {
      if (recordsRequestKeyRef.current === requestKey) {
        recordsRequestPromiseRef.current = null;
      }
    });
    recordsRequestPromiseRef.current = loadPromise;
    return loadPromise;
  };

  const handleDeleteRecord = async (recordId: number) => {
    if (!window.confirm('Delete this student attendance record?')) return;
    try {
      await apiService.deleteStudentAttendanceRecord(recordId);
      onAlert({ type: 'success', message: 'Attendance record deleted.' });
      onRefresh();
    } catch (error: any) {
      onAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the attendance record.') });
    }
  };

  const handleDeleteAllRecords = async () => {
    const action = window.confirm(
      isPlatformSuperAdmin
        ? 'Delete every student attendance record that matches the current filters?'
        : 'Send a request to delete every student attendance record that matches the current filters? A Super Admin must approve it.'
    );
    if (!action) return;
    try {
      const selectedRecordBatchName = String(filters.record_batch_name || '').trim();
      const response = await apiService.deleteAllStudentAttendanceRecords({
        school_id: effectiveSchoolId,
        class_name: recordBatchParts.className || undefined,
        section: selectedRecordBatchName ? recordBatchParts.section || undefined : undefined,
        student_name: filters.recordStudentName || undefined,
        date_from: filters.date_from || undefined,
        date_to: filters.date_to || undefined,
      });
      // Non-platform admins only create an approval request; nothing is deleted yet.
      if (response?.data?.mode === 'approval_required') {
        onAlert({ type: 'info', message: response.data?.message || 'Delete request sent for Super Admin approval.' });
        return;
      }
      onAlert({ type: 'success', message: response?.data?.message || 'Matching attendance records deleted.' });
      onRefresh();
    } catch (error: any) {
      onAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the attendance records.') });
    }
  };

  useEffect(() => {
    const dateFromKey = filters.date_from || '';
    const dateToKey = filters.date_to || '';
    const normalizedStudentSearch = (filters.recordStudentName || '').trim().toLowerCase();
    const nextRecords = records.filter((record) => {
      const recordDateKey = toDateKey(record.date);
      if (!recordDateKey) return false;
      if (dateFromKey && recordDateKey < dateFromKey) return false;
      if (dateToKey && recordDateKey > dateToKey) return false;
      if (normalizedStudentSearch) {
        const studentName = String(record.student_name || '').trim().toLowerCase();
        const rollNo = String(record.roll_no || '').trim().toLowerCase();
        if (!studentName.includes(normalizedStudentSearch) && !rollNo.includes(normalizedStudentSearch)) {
          return false;
        }
      }
      return true;
    });
    setFilteredRecords(nextRecords);
  }, [records, filters.date_from, filters.date_to, filters.recordStudentName]);

  useEffect(() => {
    if (!isVisible) return;
    const hasRecordFilters = Boolean(
      String(filters.record_class_name || '').trim()
      || String(filters.record_batch_name || '').trim()
      || String(filters.recordStudentName || '').trim()
      || String(filters.date_from || '').trim()
      || String(filters.date_to || '').trim()
    );
    if (!hasRecordFilters) {
      setRecords([]);
      setFilteredRecords([]);
      return;
    }
    void loadRecords();
  }, [
    canRunAttendanceRequests,
    isVisible,
    filters.record_class_name,
    filters.record_batch_name,
    filters.recordStudentName,
    filters.date_from,
    filters.date_to,
  ]);

  useEffect(() => {
    recordsCacheRef.current.clear();
    recordsRequestKeyRef.current = '';
    if (!isVisible) return;
    if (!canRunAttendanceRequests) return;
    const hasRecordFilters = Boolean(
      String(filters.record_class_name || '').trim()
      || String(filters.record_batch_name || '').trim()
      || String(filters.recordStudentName || '').trim()
      || String(filters.date_from || '').trim()
      || String(filters.date_to || '').trim()
    );
    if (!hasRecordFilters) return;
    void loadRecords({ force: true });
  }, [canRunAttendanceRequests, isVisible, refreshToken]);

  const chevron = (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
  );
  const selectWrapClass = 'relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-100';
  const selectClass = 'w-full cursor-pointer appearance-none bg-transparent px-4 py-3 pr-12 text-sm font-medium text-slate-800 outline-none';
  const chevronClass = 'pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-center text-indigo-500';
  const hasAnyFilter = Boolean(
    filters.record_class_name || filters.record_batch_name || filters.recordStudentName || filters.date_from || filters.date_to
  );

  return (
    <div className={`${sectionClass} min-w-0`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="rounded-2xl bg-gradient-to-br from-sky-500 to-cyan-500 p-3 text-white shadow-sm">
            <FileSearch className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Student Records</h2>
            <p className="mt-1 text-sm text-slate-500">Saved attendance, newest first. Choose a filter to see records.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => loadRecords({ force: true })} className={secondaryButtonClass}>
            <RefreshCw className={`h-4 w-4 ${recordsLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button type="button" onClick={handleDeleteAllRecords} className={deleteAllButtonClass}>
            {isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
          </button>
        </div>
      </div>
      {filters.record_batch_name || filters.record_class_name ? (
        <p className="mt-3 inline-flex rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          {filters.record_batch_name ? 'Batch' : 'Class'} strength: {selectedRecordStudentCount}
        </p>
      ) : null}
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <div>
          <label className={fieldLabelClass}>Class</label>
          <div className={selectWrapClass}>
            <select
              value={filters.record_class_name}
              onChange={(e) => setFilters({ ...filters, record_class_name: e.target.value, record_batch_name: '' })}
              className={selectClass}
              style={{ backgroundImage: 'none' }}
            >
              <option value="">All classes</option>
              {managedClassOptions.map((item: string) => <option key={item} value={item}>{item}</option>)}
            </select>
            <div className={chevronClass}>{chevron}</div>
          </div>
        </div>
        <div>
          <label className={fieldLabelClass}>Batch</label>
          <div className={selectWrapClass}>
            <select
              value={filters.record_batch_name}
              onChange={(e) => {
                const nextBatchName = e.target.value;
                setFilters({
                  ...filters,
                  record_batch_name: nextBatchName,
                });
              }}
              className={selectClass}
              style={{ backgroundImage: 'none' }}
            >
              <option value="">All batches</option>
              {(managedBatchOptions.length ? managedBatchOptions : buildAttendanceBatchOptionNames(students))
                .filter((item: string) => batchMatchesClassSelection(item, filters.record_class_name))
                .map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <div className={chevronClass}>{chevron}</div>
          </div>
        </div>
        <div>
          <label className={fieldLabelClass}>Student</label>
          <input value={filters.recordStudentName} onChange={(e) => setFilters({ ...filters, recordStudentName: e.target.value })} className={inputClass} placeholder="Name or roll no." />
        </div>
        <div>
          <label className={fieldLabelClass}>From</label>
          <input type="date" value={filters.date_from} onChange={(e) => setFilters({ ...filters, date_from: e.target.value })} className={inputClass} />
        </div>
        <div>
          <label className={fieldLabelClass}>To</label>
          <input type="date" min={filters.date_from || undefined} value={filters.date_to} onChange={(e) => setFilters({ ...filters, date_to: e.target.value })} className={inputClass} />
        </div>
      </div>
      {records.length >= STUDENT_RECORD_LIMIT ? (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
          Showing the newest {STUDENT_RECORD_LIMIT} records only. Narrow the dates or pick a batch to see older ones.
        </p>
      ) : null}
      <div className="mt-5 max-h-80 overflow-auto rounded-2xl border border-slate-200">
        <div className={`sticky top-0 z-10 grid min-w-[52rem] grid-cols-[1.2fr_1fr_1fr_0.8fr_0.7fr] gap-4 px-4 py-3 ${tableHeadClass}`}>
          <span>Student</span>
          <span>Batch</span>
          <span>Date / Class</span>
          <span>Status</span>
          <span>Action</span>
        </div>
        <div className="divide-y divide-slate-100">
          {recordsLoading && !filteredRecords.length ? (
            Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="grid min-w-[52rem] grid-cols-[1.2fr_1fr_1fr_0.8fr_0.7fr] gap-4 px-4 py-4">
                <span className="h-4 w-40 animate-pulse rounded bg-slate-100" />
                <span className="h-4 w-28 animate-pulse rounded bg-slate-100" />
                <span className="h-4 w-24 animate-pulse rounded bg-slate-100" />
                <span className="h-5 w-16 animate-pulse rounded-full bg-slate-100" />
                <span className="h-5 w-14 animate-pulse rounded bg-slate-100" />
              </div>
            ))
          ) : null}
          {filteredRecords.map((record) => (
            <div key={record.id} className="grid min-w-[52rem] grid-cols-[1.2fr_1fr_1fr_0.8fr_0.7fr] gap-4 px-4 py-3 text-sm text-slate-700 hover:bg-slate-50/70">
              <div>
                <p className="font-medium text-slate-900">{record.student_name}</p>
                {shouldDisplayAttendanceSubject(record.subject_name) ? <p className="mt-1 text-xs text-slate-500">Subject: {record.subject_name}</p> : null}
                {shouldDisplayAttendanceTeacher(record.marked_by) ? <p className="mt-1 text-xs text-slate-500">Marked by: {record.marked_by}</p> : null}
                {record.absence_reason ? <p className="mt-1 text-xs text-amber-700">Remark: {record.absence_reason}</p> : null}
              </div>
              <span className="text-xs text-slate-600">
                {String(record.batch_name || '').trim()
                  || String(filters.record_batch_name || '').trim()
                  || getAttendanceRecordBatchLabel(managedBatches, record.class_name, record.section)
                  || '—'}
              </span>
              <div>
                <p>{formatDate(record.date)}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {[String(record.class_name || '').trim(), String(record.section || '').trim()].filter(Boolean).join(' | ')}
                </p>
              </div>
              <span className={studentRecordStatusClass(record.status)}>{statusLabel(record.status)}</span>
              <button type="button" onClick={() => handleDeleteRecord(record.id)} className={studentRecordDeleteButtonClass}>
                Delete
              </button>
            </div>
          ))}
          {!filteredRecords.length && !recordsLoading ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <FileSearch className="h-8 w-8 text-sky-300" />
              <p className="text-sm font-semibold text-slate-700">{hasAnyFilter ? 'No records found' : 'Choose a filter'}</p>
              <p className="max-w-sm text-xs text-slate-500">
                {hasAnyFilter
                  ? 'No attendance has been saved for these filters yet.'
                  : 'Pick a class, batch, student or date range to see saved attendance.'}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
