import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCheck, ClipboardList, Loader2, Pencil, Save, Search } from 'lucide-react';
import { apiService, isRequestCanceled } from '@services/api';
import { useAuthStore } from '@store/auth';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type {
  Batch,
  AttendanceSubject,
  AttendanceStudent,
  StudentAttendanceMarkingResponse,
  StudentAttendanceMarkingRow,
  StudentAttendanceStatus,
  TeacherAttendanceContext,
} from '@types';
import {
  fieldLabelClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  sectionClass,
  statusButtonBase,
  statusLabel,
  studentStatusClass,
  tableHeadClass,
} from '../modules/attendance/utils/styleUtils';
import {
  getCurrentTimeHHMM,
  todayDateKey,
} from '../modules/attendance/utils/dateUtils';
import {
  normalizeClassNameKey,
  toArray,
  buildAttendanceBatchOptionNames,
} from '../modules/attendance/utils/commonUtils';
import {
  batchMatchesClassSelection,
  inferAttendanceSelectionParts,
  normalizeSubjectId,
  pickPreferredSubjectId,
  resolveManagedAttendanceStudentCount,
  resolveManagedBatchSelection,
  shouldDisplayAttendanceSubject,
  shouldDisplayAttendanceTeacher,
  studentMatchesBatchSelection,
  subjectMatchesBatchSelection,
} from '../modules/attendance/utils/batchUtils';

interface MarkStudentAttendanceProps {
  students: AttendanceStudent[];
  managedBatches: Batch[];
  subjects: AttendanceSubject[];
  managedBatchOptions: string[];
  managedClassOptions: string[];
  onAlert: (alert: { type: 'success' | 'error' | 'warning' | 'info'; message: string } | null) => void;
  onAttendanceSaved: () => void;
}

export default function MarkStudentAttendance({
  students,
  managedBatches,
  subjects,
  managedBatchOptions,
  managedClassOptions,
  onAlert,
  onAttendanceSaved,
}: MarkStudentAttendanceProps) {
  const user = useAuthStore((state) => state.user);
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunAttendanceRequests = authReady && sessionReady && schoolContextReady && !!session;
  const effectiveSchoolId = useEffectiveSchoolId();

  const [filters, setFilters] = useState({
    date: todayDateKey(),
    attendance_scope: 'batch' as 'batch' | 'class',
    attendance_class_name: '',
    batch_name: '',
    subject_id: '',
    search: '',
  });

  const [studentMarking, setStudentMarking] = useState<StudentAttendanceMarkingResponse | null>(null);
  const [teacherAttendanceContext, setTeacherAttendanceContext] = useState<TeacherAttendanceContext | null>(null);
  const [batchAttendanceContext, setBatchAttendanceContext] = useState<TeacherAttendanceContext | null>(null);
  const [batchAttendanceOptions, setBatchAttendanceOptions] = useState<TeacherAttendanceContext[]>([]);
  const [selectedBatchAttendanceEntryId, setSelectedBatchAttendanceEntryId] = useState('');
  const [batchAttendanceOptionsLoading, setBatchAttendanceOptionsLoading] = useState(false);
  const [markingLoading, setMarkingLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [needsSubject, setNeedsSubject] = useState(false);

  const markingBatchOptions = useMemo(() => {
    const filteredManagedOptions = managedBatchOptions.filter(
      (item: string) => batchMatchesClassSelection(item, filters.attendance_class_name)
    );
    if (filteredManagedOptions.length) {
      return filteredManagedOptions;
    }
    return buildAttendanceBatchOptionNames(students).filter(
      (item: string) => batchMatchesClassSelection(item, filters.attendance_class_name)
    );
  }, [managedBatchOptions, filters.attendance_class_name, students]);

  const selectedBatchParts = useMemo(
    () => inferAttendanceSelectionParts(filters.batch_name, filters.attendance_scope, students),
    [filters.attendance_scope, filters.batch_name, students]
  );

  const selectedManagedAttendanceItem = useMemo(
    () => resolveManagedBatchSelection(managedBatches, filters.batch_name, filters.attendance_scope),
    [managedBatches, filters.attendance_scope, filters.batch_name]
  );

  const selectedBatchRosterStudents = useMemo(() => {
    const matchedStudents = students.filter((student) =>
      filters.attendance_scope === 'class'
        ? normalizeClassNameKey(String(student.class_name || '').trim()) === normalizeClassNameKey(filters.batch_name)
        : studentMatchesBatchSelection(student, filters.batch_name)
    );
    if (matchedStudents.length) {
      return matchedStudents;
    }
    if (selectedBatchParts.className && selectedBatchParts.section) {
      return students.filter(
        (student) =>
          String(student.class_name || '').trim().toLowerCase() === selectedBatchParts.className.trim().toLowerCase()
          && String(student.section || '').trim().toLowerCase() === selectedBatchParts.section.trim().toLowerCase()
      );
    }
    if (selectedBatchParts.className) {
      return students.filter(
        (student) =>
          normalizeClassNameKey(String(student.class_name || '').trim()) ===
          normalizeClassNameKey(selectedBatchParts.className)
      );
    }
    return [];
  }, [selectedBatchParts.className, selectedBatchParts.section, filters.attendance_scope, filters.batch_name, students]);

  const selectedTimetableParts = useMemo(() => {
    const managedClassName = String(selectedManagedAttendanceItem?.class_name || '').trim();
    const managedSection = String(selectedManagedAttendanceItem?.section || '').trim();
    const rosterClassName = String(selectedBatchRosterStudents[0]?.class_name || '').trim();
    const rosterSection = String(selectedBatchRosterStudents[0]?.section || '').trim();

    return {
      className: selectedBatchParts.className || managedClassName || rosterClassName,
      section: selectedBatchParts.section || managedSection || rosterSection,
    };
  }, [selectedBatchParts.className, selectedBatchParts.section, selectedBatchRosterStudents, selectedManagedAttendanceItem]);

  const batchSubjectOptions = useMemo(
    () => {
      const exactBatchSubjects = subjects
        .filter((item) =>
          filters.attendance_scope === 'class'
            ? normalizeClassNameKey(item.class_name) === normalizeClassNameKey(selectedBatchParts.className)
            : subjectMatchesBatchSelection(
                item,
                filters.batch_name,
                selectedBatchParts.className,
                selectedBatchParts.section,
              )
        )
        .sort((a, b) => a.name.localeCompare(b.name));

      const matchingSubjects = exactBatchSubjects.length
        ? exactBatchSubjects
        : subjects
          .filter(
            (item) =>
              filters.attendance_scope === 'class'
                ? normalizeClassNameKey(item.class_name) === normalizeClassNameKey(selectedBatchParts.className)
                : item.class_name === selectedBatchParts.className &&
                  item.section === selectedBatchParts.section
          )
          .sort((a, b) => a.name.localeCompare(b.name));

      const specificSubjects = matchingSubjects.filter(
        (item) => item.name.trim().toLowerCase() !== 'general attendance'
      );

      return specificSubjects.length ? specificSubjects : matchingSubjects;
    },
    [filters.attendance_scope, filters.batch_name, subjects, selectedBatchParts.className, selectedBatchParts.section]
  );

  const selectedBatchSubject = useMemo(
    () =>
      batchSubjectOptions.find((item) => normalizeSubjectId(item.id) === normalizeSubjectId(filters.subject_id)) ||
      batchSubjectOptions[0] ||
      null,
    [batchSubjectOptions, filters.subject_id]
  );

  // Subjects the user can pick: the batch's own subjects, else school-wide subjects (no class set).
  // School-wide subjects are never picked automatically, so attendance is not saved under a wrong subject.
  const subjectChoices = useMemo(() => {
    if (batchSubjectOptions.length) return batchSubjectOptions;
    return subjects
      .filter((item) => !String(item.class_name || '').trim() && !String(item.batch_name || '').trim())
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [batchSubjectOptions, subjects]);

  const markingCounts = useMemo(() => {
    const rows = studentMarking?.students || [];
    const absent = rows.filter((row) => row.status === 'absent').length;
    return { total: rows.length, absent, present: rows.length - absent };
  }, [studentMarking]);

  const selectedBatchStudentCount = useMemo(() => {
    const managedCount = resolveManagedAttendanceStudentCount(
      managedBatches,
      filters.batch_name,
      filters.attendance_scope
    );
    return managedCount > 0 ? managedCount : selectedBatchRosterStudents.length;
  }, [
    managedBatches,
    selectedBatchRosterStudents.length,
    filters.attendance_scope,
    filters.batch_name,
  ]);

  const visibleAttendanceContext = useMemo(() => {
    if (batchAttendanceContext && (batchAttendanceContext.subject || batchAttendanceContext.teacher_name)) {
      return batchAttendanceContext;
    }
    if (teacherAttendanceContext && (teacherAttendanceContext.subject || teacherAttendanceContext.teacher_name)) {
      return teacherAttendanceContext;
    }
    return null;
  }, [batchAttendanceContext, teacherAttendanceContext]);

  const getApiErrorMessage = (error: any, fallback: string) =>
    isRequestCanceled(error) ? '' : error?.response?.data?.detail || error?.message || fallback;

  const getAttendanceContextOptionValue = useCallback(
    (context: TeacherAttendanceContext | null | undefined) =>
      String(
        context?.timetable_entry_id
        || `${context?.start_time || ''}|${context?.end_time || ''}|${context?.teacher_id || ''}|${context?.subject_id || ''}`
      ),
    []
  );

  const formatAttendanceContextOptionLabel = useCallback((context: TeacherAttendanceContext) => {
    const parts = [];
    const timeLabel = [context.start_time, context.end_time].filter(Boolean).join(' - ');
    if (timeLabel) parts.push(timeLabel);
    if (shouldDisplayAttendanceTeacher(context.teacher_name)) parts.push(context.teacher_name);
    if (shouldDisplayAttendanceSubject(context.subject)) parts.push(context.subject || '');
    return parts.filter(Boolean).join(' | ') || 'Scheduled Class';
  }, []);

  const loadStudentMarking = useCallback(async (options?: { subjectId?: string; subjectName?: string }) => {
    if (!canRunAttendanceRequests) {
      setStudentMarking(null);
      return;
    }
    if (!selectedTimetableParts.className || !selectedTimetableParts.section) {
      setStudentMarking(null);
      return;
    }

    const effectiveSubjectId = pickPreferredSubjectId(
      options?.subjectId,
      filters.subject_id,
      batchAttendanceContext?.subject_id,
      teacherAttendanceContext?.subject_id,
      selectedBatchSubject?.id,
    );
    if (!effectiveSubjectId) {
      // The server needs a subject; without one it only answered with an error.
      setNeedsSubject(true);
      setStudentMarking(null);
      return;
    }
    setNeedsSubject(false);
    setMarkingLoading(true);
    try {
      const response = await apiService.getStudentAttendanceMarking({
        date: filters.date,
        class_name: selectedTimetableParts.className,
        section: selectedTimetableParts.section,
        subject_id: effectiveSubjectId || undefined,
        search: filters.search || undefined,
        school_id: effectiveSchoolId,
      });
      const payload = response.data;
      if (!payload || typeof payload !== 'object') {
        setStudentMarking(null);
        return;
      }
      const normalizedPayload: StudentAttendanceMarkingResponse = {
        ...(payload as StudentAttendanceMarkingResponse),
        students: toArray<StudentAttendanceMarkingRow>((payload as StudentAttendanceMarkingResponse).students),
        subject_id: effectiveSubjectId || (payload as StudentAttendanceMarkingResponse).subject_id,
        subject_name:
          options?.subjectName
          || (payload as StudentAttendanceMarkingResponse).subject_name
          || '',
      };
      setStudentMarking(normalizedPayload);
    } catch (error: any) {
      if (!isRequestCanceled(error)) {
        console.error('Error loading student attendance marking:', error);
        onAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load the students for attendance.') });
      }
      setStudentMarking(null);
    } finally {
      setMarkingLoading(false);
    }
  }, [canRunAttendanceRequests, selectedTimetableParts, filters.date, filters.subject_id, filters.search, batchAttendanceContext?.subject_id, teacherAttendanceContext?.subject_id, selectedBatchSubject?.id, onAlert, effectiveSchoolId]);

  const loadTeacherAttendanceContext = useCallback(async () => {
    if (!canRunAttendanceRequests || user?.role !== 'teacher') {
      setTeacherAttendanceContext(null);
      return;
    }
    try {
      const response = await apiService.getTeacherAttendanceContext({
        target_date: filters.date,
        current_time: getCurrentTimeHHMM(),
        school_id: effectiveSchoolId,
      });
      const context = response.data || null;
      setTeacherAttendanceContext(context);
    } catch (error: any) {
      if (!isRequestCanceled(error)) {
        console.error('Error loading teacher attendance context:', error);
      }
      setTeacherAttendanceContext(null);
    }
  }, [canRunAttendanceRequests, user?.role, filters.date, effectiveSchoolId]);

  const loadBatchAttendanceContext = useCallback(async () => {
    if (!canRunAttendanceRequests || !selectedTimetableParts.className || !selectedTimetableParts.section) {
      setBatchAttendanceOptions([]);
      setSelectedBatchAttendanceEntryId('');
      setBatchAttendanceContext(null);
      return null;
    }
    try {
      setBatchAttendanceOptionsLoading(true);
      const response = await apiService.getBatchDayClasses({
        class_name: selectedTimetableParts.className,
        section: selectedTimetableParts.section,
        batch_name: filters.attendance_scope === 'batch' ? filters.batch_name : undefined,
        target_date: filters.date,
        current_time: getCurrentTimeHHMM(),
        school_id: effectiveSchoolId,
      });
      const contexts = toArray<TeacherAttendanceContext>(response.data);
      setBatchAttendanceOptions(contexts);
      const preferredContext = contexts.find(
        (item) => getAttendanceContextOptionValue(item) === selectedBatchAttendanceEntryId
      );
      const context = preferredContext || contexts.find((item) => item.matched_by_current_time) || contexts[0] || null;
      setSelectedBatchAttendanceEntryId(context ? getAttendanceContextOptionValue(context) : '');
      setBatchAttendanceContext(context);
      return context;
    } catch (error: any) {
      if (!isRequestCanceled(error)) {
        console.error('Error loading batch attendance context:', error);
      }
      setBatchAttendanceOptions([]);
      setSelectedBatchAttendanceEntryId('');
      setBatchAttendanceContext(null);
      return null;
    } finally {
      setBatchAttendanceOptionsLoading(false);
    }
  }, [canRunAttendanceRequests, selectedTimetableParts, filters.attendance_scope, filters.batch_name, filters.date, getAttendanceContextOptionValue, selectedBatchAttendanceEntryId, effectiveSchoolId]);

  const handleSaveStudentAttendance = useCallback(async () => {
    const markingPayload = studentMarking;
    if (!markingPayload || !markingPayload.students.length) {
      onAlert({ type: 'error', message: 'Load the students of a batch before saving attendance.' });
      return;
    }
    setSaving(true);
    try {
      const effectiveSubjectId = pickPreferredSubjectId(
        filters.subject_id,
        batchAttendanceContext?.subject_id,
        teacherAttendanceContext?.subject_id,
        markingPayload.subject_id,
      );
      const wasAlreadySaved = Boolean(markingPayload.already_saved);
      await apiService.saveStudentAttendance({
        date: filters.date,
        subject_id: effectiveSubjectId || undefined,
        marked_by: visibleAttendanceContext?.teacher_name || user?.full_name || 'Attendance Department',
        entries: markingPayload.students.map((item) => ({
          student_id: item.student_id,
          status: item.status,
          absence_reason: item.status === 'absent' ? item.absence_reason : undefined,
        })),
      });
      onAlert({
        type: 'success',
        message: wasAlreadySaved
          ? `Attendance updated for ${markingPayload.students.length} students.`
          : `Attendance saved for ${markingPayload.students.length} students.`,
      });
      // The list now holds saved attendance: a later save is an update.
      setStudentMarking((current) => (current ? { ...current, already_saved: true } : current));
      onAttendanceSaved();
    } catch (error: any) {
      onAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not save student attendance.') });
    } finally {
      setSaving(false);
    }
  }, [studentMarking, filters.date, filters.subject_id, batchAttendanceContext, teacherAttendanceContext, visibleAttendanceContext, user?.full_name, onAlert, onAttendanceSaved, getApiErrorMessage]);

  const updateStudentMarking = useCallback(
    (
      updater: (current: StudentAttendanceMarkingResponse) => StudentAttendanceMarkingResponse
    ) => {
      setStudentMarking((current) => {
        if (!current) {
          return current;
        }
        return updater(current);
      });
    },
    []
  );

  useEffect(() => {
    if (user?.role !== 'teacher') return;
    void loadTeacherAttendanceContext();
  }, [user?.role, filters.date, loadTeacherAttendanceContext]);

  useEffect(() => {
    setBatchAttendanceContext(null);
    setBatchAttendanceOptions([]);
    setSelectedBatchAttendanceEntryId('');
    setStudentMarking(null);
    setNeedsSubject(false);
    if (user?.role !== 'teacher') {
      setTeacherAttendanceContext(null);
    }
  }, [filters.attendance_scope, filters.batch_name, filters.date, user?.role]);

  useEffect(() => {
    const effectiveSubjectId = pickPreferredSubjectId(
      filters.subject_id,
      selectedBatchSubject?.id,
      batchAttendanceContext?.subject_id,
      teacherAttendanceContext?.subject_id,
    );
    if (!effectiveSubjectId) return;
    setStudentMarking((current) => {
      if (!current) return current;
      const currentSubjectId = normalizeSubjectId(current.subject_id);
      const nextSubjectName =
        selectedBatchSubject?.name
        || current.subject_name
        || batchSubjectOptions.find((item) => normalizeSubjectId(item.id) === effectiveSubjectId)?.name
        || '';
      if (currentSubjectId === effectiveSubjectId && current.subject_name === nextSubjectName) {
        return current;
      }
      return {
        ...current,
        subject_id: effectiveSubjectId,
        subject_name: nextSubjectName,
      };
    });
  }, [batchAttendanceContext?.subject_id, batchSubjectOptions, selectedBatchSubject?.id, selectedBatchSubject?.name, filters.subject_id, teacherAttendanceContext?.subject_id]);

  useEffect(() => {
    if (!canRunAttendanceRequests) return;
    if (!selectedTimetableParts.className && !filters.batch_name) return;
    if (filters.attendance_scope === 'batch' && !selectedTimetableParts.section && !filters.batch_name) return;

    const hydratePromise = (async () => {
      const batchContext = await loadBatchAttendanceContext();
      if (!batchContext && user?.role === 'teacher') {
        await loadTeacherAttendanceContext();
      }
      await loadStudentMarking({
        subjectId: pickPreferredSubjectId(
          batchContext?.subject_id,
          teacherAttendanceContext?.subject_id,
        ),
        subjectName: batchContext?.subject || teacherAttendanceContext?.subject || '',
      });
    })();

    void hydratePromise;
  }, [
    canRunAttendanceRequests,
    selectedTimetableParts.className,
    selectedTimetableParts.section,
    filters.attendance_scope,
    filters.batch_name,
    // Changing the date clears the list above, so it must load again for the new day.
    filters.date,
  ]);


  const chevron = (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
  );
  const selectWrapClass = 'relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-100';
  const selectClass = 'w-full cursor-pointer appearance-none bg-transparent px-4 py-3 pr-12 text-sm font-medium text-slate-800 outline-none disabled:cursor-not-allowed disabled:text-slate-400';
  const chevronClass = 'pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-center text-indigo-500';
  const selectedSubjectId = pickPreferredSubjectId(filters.subject_id, studentMarking?.subject_id);

  return (
    <div className={`${sectionClass} min-w-0`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="rounded-2xl bg-gradient-to-br from-indigo-500 to-sky-500 p-3 text-white shadow-sm">
            <ClipboardList className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Mark Student Attendance</h2>
            <p className="mt-1 text-sm text-slate-500">Pick the date, a class or batch, and the subject. Everyone starts as present.</p>
          </div>
        </div>
        <button
          type="button"
          disabled={!studentMarking?.students?.length}
          onClick={() =>
            updateStudentMarking((current) => ({
              ...current,
              students: current.students.map((student) => ({
                ...student,
                status: 'present',
                absence_reason: undefined,
              })),
            }))
          }
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CheckCheck className="h-4 w-4" />
          Mark All Present
        </button>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div>
          <label className={fieldLabelClass}>Date</label>
          <input type="date" value={filters.date} onChange={(e) => setFilters({ ...filters, date: e.target.value })} className={inputClass} />
        </div>
        <div>
          <label className={fieldLabelClass}>Class</label>
          <div className={selectWrapClass}>
            <select
              value={filters.attendance_class_name}
              onChange={(e) => {
                const nextClassName = e.target.value;
                setFilters({
                  ...filters,
                  attendance_class_name: nextClassName,
                  attendance_scope: 'class',
                  batch_name: nextClassName,
                  subject_id: '',
                });
              }}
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
              value={filters.attendance_scope === 'batch' ? filters.batch_name : ''}
              onChange={(e) => {
                const nextBatchName = e.target.value;
                if (!nextBatchName) {
                  setFilters({
                    ...filters,
                    attendance_scope: 'class',
                    batch_name: filters.attendance_class_name || '',
                    subject_id: '',
                  });
                  return;
                }
                setFilters({
                  ...filters,
                  attendance_scope: 'batch',
                  batch_name: nextBatchName,
                  subject_id: '',
                });
              }}
              className={selectClass}
              style={{ backgroundImage: 'none' }}
            >
              <option value="">Select batch</option>
              {markingBatchOptions.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
            <div className={chevronClass}>{chevron}</div>
          </div>
        </div>
        <div>
          <label className={fieldLabelClass}>Subject</label>
          <div className={selectWrapClass}>
            <select
              value={subjectChoices.some((item) => normalizeSubjectId(item.id) === selectedSubjectId) ? selectedSubjectId : ''}
              disabled={!filters.batch_name || !subjectChoices.length}
              onChange={async (e) => {
                const nextSubjectId = e.target.value;
                const nextSubject = subjectChoices.find((item) => normalizeSubjectId(item.id) === nextSubjectId);
                setFilters((current) => ({ ...current, subject_id: nextSubjectId }));
                if (nextSubjectId) {
                  await loadStudentMarking({ subjectId: nextSubjectId, subjectName: nextSubject?.name || '' });
                }
              }}
              className={selectClass}
              style={{ backgroundImage: 'none' }}
            >
              <option value="">{subjectChoices.length ? 'Select subject' : 'No subjects set up'}</option>
              {subjectChoices.map((item) => (
                <option key={String(item.id)} value={normalizeSubjectId(item.id)}>{item.name}</option>
              ))}
            </select>
            <div className={chevronClass}>{chevron}</div>
          </div>
        </div>
      </div>

      {filters.batch_name ? (
        <div className="mt-4">
          <label className={fieldLabelClass}>Today&apos;s timetable classes</label>
          <div className={selectWrapClass}>
            <select
              value={selectedBatchAttendanceEntryId}
              disabled={batchAttendanceOptionsLoading || !batchAttendanceOptions.length}
              onChange={async (e) => {
                const nextValue = e.target.value;
                setSelectedBatchAttendanceEntryId(nextValue);
                const nextContext = batchAttendanceOptions.find(
                  (item) => getAttendanceContextOptionValue(item) === nextValue
                ) || null;
                setBatchAttendanceContext(nextContext);
                setFilters((current) => ({
                  ...current,
                  subject_id: pickPreferredSubjectId(nextContext?.subject_id, current.subject_id),
                }));
                await loadStudentMarking({
                  subjectId: String(nextContext?.subject_id || ''),
                  subjectName: nextContext?.subject || '',
                });
              }}
              className={selectClass}
              style={{ backgroundImage: 'none' }}
            >
              <option value="">
                {batchAttendanceOptionsLoading
                  ? 'Loading the day’s classes...'
                  : batchAttendanceOptions.length
                    ? 'Select teacher / subject'
                    : 'No timetable class on this day'}
              </option>
              {batchAttendanceOptions.map((item) => {
                const optionValue = getAttendanceContextOptionValue(item);
                return (
                  <option key={optionValue} value={optionValue}>
                    {formatAttendanceContextOptionLabel(item)}
                  </option>
                );
              })}
            </select>
            <div className={chevronClass}>{chevron}</div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-semibold text-indigo-700">
          {filters.attendance_scope === 'class' ? 'Class' : 'Batch'} strength: {selectedBatchStudentCount}
        </span>
        {shouldDisplayAttendanceTeacher(visibleAttendanceContext?.teacher_name) ? (
          <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 font-semibold text-sky-700">
            Teacher: {visibleAttendanceContext?.teacher_name}
          </span>
        ) : null}
        {shouldDisplayAttendanceSubject(visibleAttendanceContext?.subject || studentMarking?.subject_name) ? (
          <span className="rounded-full border border-violet-200 bg-violet-50 px-3 py-1 font-semibold text-violet-700">
            Subject: {visibleAttendanceContext?.subject || studentMarking?.subject_name}
          </span>
        ) : null}
        {studentMarking?.students?.length ? (
          <>
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">
              Present: {markingCounts.present}
            </span>
            <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 font-semibold text-rose-700">
              Absent: {markingCounts.absent}
            </span>
          </>
        ) : null}
      </div>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={filters.search}
            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadStudentMarking();
            }}
            className={`${inputClass} pl-11`}
            placeholder="Search student by name or roll no."
          />
        </div>
        <button type="button" onClick={() => loadStudentMarking()} className={secondaryButtonClass}>
          {markingLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Load Students
        </button>
      </div>

      <div className="mt-5 max-h-[28rem] overflow-auto rounded-2xl border border-slate-200">
        <div className={`sticky top-0 z-10 grid min-w-[40rem] grid-cols-[0.6fr_1.4fr_1.7fr] gap-4 px-4 py-3 ${tableHeadClass}`}>
          <span>Roll No</span>
          <span>Student</span>
          <span>Status / Remark</span>
        </div>
        <div className="divide-y divide-slate-100">
          {markingLoading ? (
            Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="grid min-w-[40rem] grid-cols-[0.6fr_1.4fr_1.7fr] gap-4 px-4 py-4">
                <span className="h-4 w-12 animate-pulse rounded bg-slate-100" />
                <span className="h-4 w-40 animate-pulse rounded bg-slate-100" />
                <span className="h-6 w-36 animate-pulse rounded-full bg-slate-100" />
              </div>
            ))
          ) : studentMarking?.students?.length ? studentMarking.students.map((student) => (
            <div
              key={student.student_id}
              className={`grid min-w-[40rem] grid-cols-[0.6fr_1.4fr_1.7fr] items-start gap-4 px-4 py-3 text-sm text-slate-700 ${student.status === 'absent' ? 'bg-rose-50/50' : ''}`}
            >
              <span className="pt-1 font-mono text-xs text-slate-500">{student.roll_no || '—'}</span>
              <span className="pt-1 font-medium text-slate-900">{student.student_name}</span>
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {(['present', 'absent'] as StudentAttendanceStatus[]).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() =>
                        updateStudentMarking((current) => ({
                          ...current,
                          students: current.students.map((row) =>
                            row.student_id === student.student_id
                              ? {
                                  ...row,
                                  status,
                                  absence_reason: status === 'absent' ? row.absence_reason || '' : undefined,
                                }
                              : row
                          ),
                        }))
                      }
                      className={`${statusButtonBase} ${
                        student.status === status
                          ? `${studentStatusClass(status)} ring-1 ring-inset ${status === 'absent' ? 'ring-rose-300' : 'ring-emerald-300'}`
                          : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                      }`}
                    >
                      {statusLabel(status)}
                    </button>
                  ))}
                </div>
                {student.status === 'absent' ? (
                  <input
                    value={student.absence_reason || ''}
                    onChange={(e) =>
                      updateStudentMarking((current) => ({
                        ...current,
                        students: current.students.map((row) =>
                          row.student_id === student.student_id
                            ? { ...row, absence_reason: e.target.value }
                            : row
                        ),
                      }))
                    }
                    className="w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-rose-300 focus:ring-4 focus:ring-rose-100"
                    placeholder="Reason for absence (optional)"
                  />
                ) : null}
              </div>
            </div>
          )) : (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <ClipboardList className="h-8 w-8 text-indigo-300" />
              <p className="text-sm font-semibold text-slate-700">
                {!filters.batch_name
                  ? 'No batch selected'
                  : needsSubject
                    ? 'Choose a subject'
                    : 'No students to show'}
              </p>
              <p className="max-w-sm text-xs text-slate-500">
                {!filters.batch_name
                  ? 'Select a class or batch above to load its students.'
                  : needsSubject
                    ? 'Attendance is saved per subject. Pick a subject or one of the day’s timetable classes to load the students.'
                    : 'No active students were found for this selection. Check the batch or clear the search.'}
              </p>
            </div>
          )}
        </div>
      </div>

      {studentMarking?.already_saved && studentMarking.students?.length ? (
        <div
          role="status"
          className="mt-5 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800"
        >
          <Pencil className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Attendance already saved for this date — you are editing it.</span>
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {studentMarking?.students?.length
            ? `${markingCounts.total} students loaded for ${studentMarking.subject_name || 'the selected subject'}.`
            : 'Nothing to save yet.'}
        </p>
        <button
          type="button"
          onClick={handleSaveStudentAttendance}
          disabled={saving || !studentMarking?.students?.length}
          className={primaryButtonClass}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving
            ? (studentMarking?.already_saved ? 'Updating...' : 'Saving...')
            : (studentMarking?.already_saved ? 'Update Attendance' : 'Save Attendance')}
        </button>
      </div>
    </div>
  );
}
