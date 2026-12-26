import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, GraduationCap, Search, Trash2, X } from 'lucide-react';
import { apiService } from '@services/api';
import { useAppStore } from '@store/app';
import { useRefDataStore } from '@store/referenceData';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type { Batch, Student } from '@types';
import {
  readEduPayAdmissionRequests,
  readEduPayStudentProfiles,
} from '@utils/eduPayAdmissions';

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-4 focus:ring-slate-200/70';
const detailLabelClass = 'text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400';
const DEFAULT_SESSION_OPTIONS = ['Apr 2026 - Mar 2027', 'Apr 2027 - Mar 2028'];
const BULK_DELETE_STATUS_AUTO_HIDE_MS = 4000;

const safeText = (value: unknown) => (value == null ? '' : String(value).trim());
const sameText = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();
const getStudentFullName = (student: Pick<Student, 'full_name' | 'name'>) => safeText(student.full_name || student.name);
const getStudentBatchLabel = (student: Pick<Student, 'batch_name' | 'batch'>) => safeText(student.batch_name || student.batch);
const getDirectoryStudentClassName = (student: Pick<Student, 'class_name' | 'batch_name' | 'batch'>) => {
  const className = safeText(student.class_name);
  if (className) return className;
  return '';
};
const getStudentClassLabel = (student: Pick<Student, 'class_name' | 'section' | 'batch_name' | 'batch'>) =>
  [getDirectoryStudentClassName(student), safeText(student.section)].filter(Boolean).join(' | ');

type StudentDetailsState = {
  student: Student;
  localDetails?: Record<string, unknown>;
};

type BulkDeleteProgress = {
  status: 'running' | 'success' | 'error';
  total: number;
  processed: number;
  successCount: number;
  failureCount: number;
  phase: string;
  detail: string;
};

const normalizeStudent = (student: any): Student => ({
  ...student,
  id: student?.id ?? '',
  full_name: getStudentFullName(student),
  name: getStudentFullName(student),
  roll_number: safeText(student?.roll_number || student?.rollNo || student?.roll_no),
  photoDataUrl: safeText(student?.photoDataUrl || student?.photo_data_url) || undefined,
  father_name: safeText(student?.father_name || student?.fatherName) || undefined,
  batch_id: safeText(student?.batch_id) || undefined,
  batch_name: getStudentBatchLabel(student) || undefined,
  batch: getStudentBatchLabel(student),
  class_name: safeText(student?.class_name || student?.className) || undefined,
  section: safeText(student?.section) || undefined,
  academic_session: safeText(student?.academic_session || student?.academicSession) || undefined,
  email: safeText(student?.email) || undefined,
  phone: safeText(student?.phone) || undefined,
  special_needs: safeText(student?.special_needs || student?.specialNeeds) || undefined,
  is_active: Boolean(student?.is_active ?? student?.isActive ?? true),
});

function StudentAvatar({ student, className = 'h-14 w-14' }: { student: Student; className?: string }) {
  const photo = student.photoDataUrl;
  if (photo) {
    return <img src={photo} alt={getStudentFullName(student)} className={`${className} rounded-full object-cover`} />;
  }
  return (
    <div className={`${className} flex items-center justify-center rounded-full bg-slate-200 text-base font-bold text-slate-600`}>
      {(getStudentFullName(student)[0] || 'S').toUpperCase()}
    </div>
  );
}

export default function StudentDirectory() {
  const navigate = useNavigate();
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const effectiveSchoolId = useEffectiveSchoolId();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const { students, setStudents, removeStudent, studentRefreshToken } = useAppStore();
  const [classBatches, setClassBatches] = useState<Batch[]>([]);
  const [search, setSearch] = useState('');
  const [batchFilter, setBatchFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('all');
  const [sessionFilter, setSessionFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'card' | 'row'>('card');
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'success' | 'error'>('success');
  const [viewingDetails, setViewingDetails] = useState<StudentDetailsState | null>(null);
  const [saving, setSaving] = useState(false);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [bulkDeleteProgress, setBulkDeleteProgress] = useState<BulkDeleteProgress | null>(null);
  const bulkDeleteTimerRef = useRef<number | null>(null);

  const clearBulkDeleteTimer = () => {
    if (bulkDeleteTimerRef.current !== null) {
      window.clearTimeout(bulkDeleteTimerRef.current);
      bulkDeleteTimerRef.current = null;
    }
  };

  const scheduleBulkDeleteReset = () => {
    clearBulkDeleteTimer();
    bulkDeleteTimerRef.current = window.setTimeout(() => {
      setBulkDeleteProgress(null);
      bulkDeleteTimerRef.current = null;
    }, BULK_DELETE_STATUS_AUTO_HIDE_MS);
  };

  const loadStudents = async (force = false) => {
    setStudentsLoading(true);
    try {
      const rawStudents = await useRefDataStore.getState().getStudents(effectiveSchoolId, force);
      const nextStudents = Array.isArray(rawStudents)
        ? rawStudents.map(normalizeStudent).filter((student) => String(student.id || '').trim() && (student.full_name || student.roll_number))
        : [];
      setStudents(nextStudents);
      return nextStudents;
    } catch (error: any) {
      showMessage(error?.response?.data?.detail || 'Students load nahi ho paaye.', 'error');
      return [];
    } finally {
      setStudentsLoading(false);
    }
  };

  const loadClassBatches = async () => {
    try {
      const classBatchesData = await useRefDataStore.getState().getBatches(effectiveSchoolId, 'class');
      setClassBatches(Array.isArray(classBatchesData) ? classBatchesData : []);
    } catch {
      setClassBatches([]);
    }
  };

  useEffect(() => {
    if (!canRunRequests) return;
    void loadStudents();
    void loadClassBatches();
  }, [studentRefreshToken, canRunRequests, effectiveSchoolId]);

  useEffect(() => {
    return () => {
      clearBulkDeleteTimer();
    };
  }, []);

  useEffect(() => {
    if (!saving) return undefined;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saving]);

  const showMessage = (nextMessage: string, type: 'success' | 'error' = 'success') => {
    setMessage(nextMessage);
    setMessageType(type);
    window.setTimeout(() => setMessage(''), 3000);
  };

  const batchOptions = useMemo(
    () => Array.from(new Set(students.map((student) => getStudentBatchLabel(student)).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [students],
  );
  const classOptions = useMemo(
    () =>
      Array.from(new Set(classBatches.map((batch) => safeText(batch.name)).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [classBatches],
  );
  const sessionOptions = useMemo(() => {
    const mappedSessions = students
      .map((student) => safeText(student.academic_session))
      .filter(Boolean);
    return Array.from(new Set([...DEFAULT_SESSION_OPTIONS, ...mappedSessions])).sort((a, b) => a.localeCompare(b));
  }, [students]);

  const filteredStudents = useMemo(() => {
    const query = search.trim().toLowerCase();
    return students.filter((student) => {
      const batchLabel = getStudentBatchLabel(student);
      const name = getStudentFullName(student).toLowerCase();
      const rollNumber = safeText(student.roll_number).toLowerCase();
      const fatherName = safeText(student.father_name).toLowerCase();
      const email = safeText(student.email).toLowerCase();
      const phone = safeText(student.phone).toLowerCase();
      const matchesBatch = batchFilter === 'all' || batchLabel === batchFilter;
      const className = getDirectoryStudentClassName(student);
      const classLabel = getStudentClassLabel(student);
      const matchesClass = classFilter === 'all' || sameText(className, classFilter);
      const studentSession = safeText(student.academic_session);
      const matchesSession = sessionFilter === 'all' || studentSession === sessionFilter;
      const matchesSearch =
        !query ||
        name.includes(query) ||
        rollNumber.includes(query) ||
        fatherName.includes(query) ||
        email.includes(query) ||
        phone.includes(query) ||
        classLabel.toLowerCase().includes(query);
      return matchesBatch && matchesClass && matchesSession && matchesSearch;
    });
  }, [students, search, batchFilter, classFilter, sessionFilter]);
  const openDetails = async (student: Student) => {
    const requests = readEduPayAdmissionRequests();
    const profiles = readEduPayStudentProfiles();
    const localRequestMatch = requests.find(
      (item) => item.linkedStudentId === student.id || item.linkedStudentRollNumber === student.roll_number,
    );
    const localProfileMatch = profiles.find(
      (item) =>
        item.edupayStudentId === student.id ||
        item.admissionNo === student.roll_number ||
        item.details.rollNumber === student.roll_number,
    );
    const localDetails =
      (localRequestMatch?.details as Record<string, unknown> | undefined) ||
      (localProfileMatch?.details as Record<string, unknown> | undefined);

    try {
      const response = await apiService.getStudent(student.id);
      setViewingDetails({
        student: normalizeStudent(response.data),
        localDetails,
      });
    } catch {
      setViewingDetails({
        student,
        localDetails,
      });
      showMessage('Full details local record se dikhaye gaye hain.', 'success');
    }
  };

  const handleDeleteStudent = async (student: Student) => {
    if (!window.confirm(`${getStudentFullName(student)} ko delete karna hai?`)) return;
    try {
      await apiService.deleteStudent(student.id);
      removeStudent(student.id);
      useRefDataStore.getState().invalidateStudents(effectiveSchoolId);
      showMessage('Student deleted successfully.');
    } catch (error: any) {
      showMessage(error?.response?.data?.detail || 'Student delete failed.', 'error');
    }
  };

  const handleDeleteAll = async () => {
    if (!filteredStudents.length) return;
    if (!window.confirm('Current filtered students delete karne hain?')) return;

    try {
      clearBulkDeleteTimer();
      setSaving(true);
      const total = filteredStudents.length;
      const targetStudentIds = filteredStudents.map((student) => student.id);

      setBulkDeleteProgress({
        status: 'running',
        total,
        processed: 0,
        successCount: 0,
        failureCount: 0,
        phase: 'Deleting filtered students',
        detail: 'Selected students ko single bulk request mein delete kiya ja raha hai.',
      });

      const response = await apiService.deleteSelectedStudents(targetStudentIds);
      if (response.data?.mode === 'approval_required') {
        // Deleting every student needs Super Admin approval (same as "Delete All" on Student Management).
        setBulkDeleteProgress(null);
        showMessage(response.data?.message || 'Request sent for Super Admin approval.', 'success');
        return;
      }
      useRefDataStore.getState().invalidateStudents(effectiveSchoolId);
      const deletedCount = Number(response.data?.deleted || 0);
      const matchedCount = Number(response.data?.matched || 0);
      const remainingCount = Number(response.data?.remaining || 0);
      const successCount = deletedCount;
      const failureCount = Math.max(total - deletedCount, remainingCount, matchedCount - deletedCount, 0);

      setStudents(students.filter((student) => !targetStudentIds.some((id) => String(id) === String(student.id))));
      setBulkDeleteProgress({
        status: failureCount > 0 ? 'error' : 'success',
        total,
        processed: total,
        successCount,
        failureCount,
        phase: failureCount > 0 ? 'Completed with warnings' : 'Completed successfully',
        detail: `${successCount} deleted, ${failureCount} failed.`,
      });
      scheduleBulkDeleteReset();
      showMessage(
        failureCount > 0
          ? `Bulk delete completed with warnings. Deleted ${successCount}, failed ${failureCount}.`
          : 'Selected students deleted successfully.',
        failureCount > 0 ? 'error' : 'success',
      );
    } catch (error: any) {
      setBulkDeleteProgress({
        status: 'error',
        total: filteredStudents.length,
        processed: 0,
        successCount: 0,
        failureCount: filteredStudents.length || 1,
        phase: 'Bulk delete failed',
        detail: error?.response?.data?.detail || 'Delete request complete nahi ho paayi.',
      });
      scheduleBulkDeleteReset();
      showMessage(error?.response?.data?.detail || 'Delete all failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const activeCount = filteredStudents.filter((student) => student.is_active).length;

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex flex-col gap-4 rounded-[1.75rem] bg-white p-6 shadow-sm lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.28em] text-slate-400">Student Directory</p>
            <h1 className="mt-2 text-3xl font-bold text-slate-900">Student records ek jagah</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-500">Yahan add student aur bulk upload se aaye hue students ko edit, delete aur filter kar sakte ho.</p>
          </div>
          <div />
        </div>

        {message ? (
          <div
            className={`mb-4 rounded-2xl border px-4 py-3 text-sm ${
              messageType === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {message}
          </div>
        ) : null}

        {bulkDeleteProgress ? (
          <div
            className={`mb-4 rounded-2xl border p-4 ${
              bulkDeleteProgress.status === 'success'
                ? 'border-emerald-200 bg-emerald-50'
                : bulkDeleteProgress.status === 'error'
                  ? 'border-amber-200 bg-amber-50'
                  : 'border-blue-200 bg-blue-50'
            }`}
          >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">Bulk delete status</p>
                <p className="mt-1 text-sm text-slate-600">{bulkDeleteProgress.phase}</p>
                <p className="mt-1 text-sm text-slate-500">{bulkDeleteProgress.detail}</p>
              </div>
              <div className="min-w-[220px] rounded-xl bg-white/80 p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                  <span>Progress</span>
                  <span>{Math.round((bulkDeleteProgress.processed / Math.max(bulkDeleteProgress.total, 1)) * 100)}%</span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      bulkDeleteProgress.status === 'success'
                        ? 'bg-emerald-500'
                        : bulkDeleteProgress.status === 'error'
                          ? 'bg-amber-500'
                          : 'bg-blue-600'
                    }`}
                    style={{ width: `${Math.max(6, Math.min((bulkDeleteProgress.processed / Math.max(bulkDeleteProgress.total, 1)) * 100, 100))}%` }}
                  />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 text-sm text-slate-600">
                  <div>
                    <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Total</p>
                    <p className="font-semibold text-slate-900">{bulkDeleteProgress.total}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Processed</p>
                    <p className="font-semibold text-slate-900">{bulkDeleteProgress.processed}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Remaining</p>
                    <p className="font-semibold text-slate-900">{Math.max(bulkDeleteProgress.total - bulkDeleteProgress.processed, 0)}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Success / Failed</p>
                    <p className="font-semibold text-slate-900">
                      {bulkDeleteProgress.successCount} / {bulkDeleteProgress.failureCount}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

          <div className="mb-4 grid gap-4 md:grid-cols-4">
            <div className="rounded-2xl bg-white p-5 shadow-sm">
              <p className="text-sm text-slate-500">Total Students</p>
              <p className="mt-2 text-3xl font-bold text-slate-900">{filteredStudents.length}</p>
            </div>
          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Active Students</p>
            <p className="mt-2 text-3xl font-bold text-slate-900">{activeCount}</p>
          </div>
            <div className="rounded-2xl bg-white p-5 shadow-sm">
              <p className="text-sm text-slate-500">Sessions</p>
              <p className="mt-2 text-3xl font-bold text-slate-900">{sessionOptions.length}</p>
            </div>
            <div className="rounded-2xl bg-white p-5 shadow-sm">
              <p className="text-sm text-slate-500">Classes</p>
              <p className="mt-2 text-3xl font-bold text-slate-900">{classOptions.length}</p>
            </div>
          </div>

        <div className="rounded-[1.75rem] bg-white p-5 shadow-sm">
          <div className="mb-5 flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div className="grid flex-1 gap-3 md:grid-cols-[1.3fr_0.9fr_0.9fr_0.9fr_0.8fr]">
              <label className="relative block">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by name, roll number, father name, email..."
                  className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-4 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-4 focus:ring-slate-200/70"
                />
              </label>
              <select
                value={batchFilter}
                onChange={(event) => {
                  const nextBatch = event.target.value;
                  setBatchFilter(nextBatch);
                  if (nextBatch !== 'all') {
                    setClassFilter('all');
                  }
                }}
                className={inputClass}
              >
                <option value="all">All Batches</option>
                {batchOptions.map((batch) => (
                  <option key={batch} value={batch}>
                    {batch}
                  </option>
                ))}
              </select>
              <select
                value={classFilter}
                onChange={(event) => {
                  const nextClass = event.target.value;
                  setClassFilter(nextClass);
                  if (nextClass !== 'all') {
                    setBatchFilter('all');
                  }
                }}

                className={inputClass}
              >
                <option value="all">All Classes</option>
                {classOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
              <select
                value={sessionFilter}
                onChange={(event) => setSessionFilter(event.target.value)}
                className={inputClass}
              >
                <option value="all">All Sessions</option>
                {sessionOptions.map((session) => (
                  <option key={session} value={session}>
                    {session}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setViewMode('card')}
                  className={`rounded-xl px-4 py-3 text-sm font-semibold ${viewMode === 'card' ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}
                >
                  Card View
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('row')}
                  className={`rounded-xl px-4 py-3 text-sm font-semibold ${viewMode === 'row' ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}
                >
                  Row View
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDeleteAll}
              disabled={!filteredStudents.length || saving || studentsLoading}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Trash2 className="h-4 w-4" />
              {saving ? 'Deleting...' : 'Delete All'}
            </button>
          </div>

          {viewMode === 'card' ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredStudents.map((student) => (
                <article key={student.id} className="rounded-[1.5rem] border border-slate-200 bg-slate-50 p-5">
                  {(() => {
                    const session = student.academic_session;
                    return (
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-3">
                      <StudentAvatar student={student} />
                      <div className="min-w-0">
                        <p className="truncate text-lg font-bold text-slate-900">{getStudentFullName(student)}</p>
                        <p className="mt-1 text-sm text-slate-500">Roll No: {student.roll_number}</p>
                        <p className="mt-1 text-sm text-slate-500">{getStudentBatchLabel(student)}</p>
                        <p className="mt-1 text-xs font-semibold text-slate-500">{getStudentClassLabel(student) || 'Class not set'}</p>
                        <p className="mt-1 text-xs font-medium text-slate-400">{session || 'No session set'}</p>
                      </div>
                    </div>
                    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${student.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                      {student.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                    );
                  })()}
                  <div className="mt-4 space-y-1 text-sm text-slate-600">
                    <p>Father: {student.father_name || '-'}</p>
                    <p>Email: {student.email || '-'}</p>
                    <p>Phone: {student.phone || '-'}</p>
                    <p>Special Needs: {student.special_needs || '-'}</p>
                  </div>
                  <div className="mt-5 flex gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/student/dashboard?preview=${encodeURIComponent(String(student.id))}`)}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
                      title="View Student Portal (preview)"
                    >
                      <GraduationCap className="h-4 w-4" />
                      Student Portal
                    </button>
                    <button
                      type="button"
                      onClick={() => openDetails(student)}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-700 hover:bg-amber-100"
                    >
                      <Eye className="h-4 w-4" />
                      Full Details
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStudent(student)}
                      disabled={saving}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className="min-w-[980px] overflow-hidden rounded-[1.5rem] border border-slate-200">
                <div className="grid grid-cols-[1.2fr_0.8fr_1fr_0.9fr_1fr_1fr_0.8fr_0.8fr] bg-slate-100 px-4 py-3 text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
                  <span>Student</span>
                  <span>Roll No</span>
                  <span>Batch</span>
                  <span>Class</span>
                  <span>Session</span>
                  <span>Father / Phone</span>
                  <span>Email / Needs</span>
                  <span>Action</span>
                </div>
                {filteredStudents.map((student) => (
                  <div key={student.id} className="grid grid-cols-[1.2fr_0.8fr_1fr_0.9fr_1fr_1fr_0.8fr_0.8fr] items-center gap-4 border-t border-slate-200 bg-white px-4 py-4 text-sm text-slate-700">
                    <div className="flex items-center gap-3">
                      <StudentAvatar student={student} className="h-11 w-11" />
                      <div>
                        <p className="font-semibold text-slate-900">{getStudentFullName(student)}</p>
                        <p className="mt-1 text-xs text-slate-500">{student.is_active ? 'Active' : 'Inactive'}</p>
                      </div>
                    </div>
                    <span>{student.roll_number}</span>
                    <span>{getStudentBatchLabel(student)}</span>
                    <span>{getStudentClassLabel(student) || '-'}</span>
                    <span>{student.academic_session || '-'}</span>
                    <div>
                      <p>{student.father_name || '-'}</p>
                      <p className="mt-1 text-xs text-slate-500">{student.phone || '-'}</p>
                    </div>
                    <div>
                      <p>{student.email || '-'}</p>
                      <p className="mt-1 text-xs text-slate-500">{student.special_needs || '-'}</p>
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => navigate(`/student/dashboard?preview=${encodeURIComponent(String(student.id))}`)} className="rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-indigo-700 hover:bg-indigo-100" title="View Student Portal (preview)">
                        <GraduationCap className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => openDetails(student)} className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-700 hover:bg-amber-100" title="Full details">
                        <Eye className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => handleDeleteStudent(student)} disabled={saving} className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60" title="Delete">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!filteredStudents.length ? (
            <div className="rounded-[1.5rem] border border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center text-sm text-slate-500">
              Abhi koi student record available nahi hai.
            </div>
          ) : null}
        </div>
      </div>

      {viewingDetails ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="w-full max-w-5xl rounded-[1.75rem] bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <StudentAvatar student={viewingDetails.student} className="h-16 w-16" />
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.28em] text-slate-400">Student Full Details</p>
                  <h2 className="mt-2 text-2xl font-bold text-slate-900">{getStudentFullName(viewingDetails.student)}</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Roll No: {viewingDetails.student.roll_number} | Batch: {getStudentBatchLabel(viewingDetails.student)} | Class: {getStudentClassLabel(viewingDetails.student) || '-'}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setViewingDetails(null)} className="rounded-full p-2 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-6 grid max-h-[70vh] gap-5 overflow-y-auto pr-1 md:grid-cols-2">
              <DetailCard title="Basic Details">
                <DetailItem label="Full Name" value={safeText(viewingDetails.localDetails?.fullName || getStudentFullName(viewingDetails.student))} />
                <DetailItem label="Admission ID" value={safeText(viewingDetails.localDetails?.admissionId)} />
                <DetailItem label="Roll Number" value={safeText(viewingDetails.localDetails?.rollNumber || viewingDetails.student.roll_number)} />
                <DetailItem label="Academic Year" value={safeText(viewingDetails.localDetails?.academicYear || viewingDetails.student.academic_session)} />
                <DetailItem label="Class / Batch" value={safeText(viewingDetails.localDetails?.managedBatch || getStudentBatchLabel(viewingDetails.student))} />
                <DetailItem label="Class Name" value={safeText(viewingDetails.localDetails?.className || viewingDetails.student.class_name)} />
                <DetailItem label="Section" value={safeText(viewingDetails.localDetails?.section || viewingDetails.student.section)} />
                <DetailItem label="Admission Date" value={safeText(viewingDetails.localDetails?.admissionDate)} />
                <DetailItem label="Admission Type" value={safeText(viewingDetails.localDetails?.admissionType)} />
              </DetailCard>

              <DetailCard title="Personal Details">
                <DetailItem label="First Name" value={safeText(viewingDetails.localDetails?.firstName)} />
                <DetailItem label="Middle Name" value={safeText(viewingDetails.localDetails?.middleName)} />
                <DetailItem label="Last Name" value={safeText(viewingDetails.localDetails?.lastName)} />
                <DetailItem label="Local Name" value={safeText(viewingDetails.localDetails?.localName || viewingDetails.localDetails?.identifier)} />
                <DetailItem label="Age As Of Today" value={safeText(viewingDetails.localDetails?.ageAsOfToday)} />
                <DetailItem label="Date Of Birth" value={safeText(viewingDetails.localDetails?.dob)} />
                <DetailItem label="Gender" value={safeText(viewingDetails.localDetails?.gender)} />
                <DetailItem label="Phone" value={safeText(viewingDetails.localDetails?.phone || viewingDetails.student.phone)} />
                <DetailItem label="Email" value={safeText(viewingDetails.localDetails?.email || viewingDetails.student.email)} />
              </DetailCard>

              <DetailCard title="Family Details">
                <DetailItem label="Father Name" value={safeText(viewingDetails.localDetails?.fatherName || viewingDetails.student.father_name)} />
                <DetailItem label="Father Mobile" value={safeText(viewingDetails.localDetails?.fatherMobile)} />
                <DetailItem label="Father Occupation" value={safeText(viewingDetails.localDetails?.fatherOccupation)} />
                <DetailItem label="Mother Name" value={safeText(viewingDetails.localDetails?.motherName)} />
                <DetailItem label="Mother Mobile" value={safeText(viewingDetails.localDetails?.motherMobile)} />
                <DetailItem label="Mother Occupation" value={safeText(viewingDetails.localDetails?.motherOccupation)} />
              </DetailCard>

              <DetailCard title="Guardian & Emergency">
                <DetailItem label="Guardian Name" value={safeText(viewingDetails.localDetails?.guardianName)} />
                <DetailItem label="Guardian Relation" value={safeText(viewingDetails.localDetails?.guardianRelation)} />
                <DetailItem label="Guardian Mobile" value={safeText(viewingDetails.localDetails?.guardianMobile)} />
                <DetailItem label="Guardian Address" value={safeText(viewingDetails.localDetails?.guardianAddress)} multiline />
                <DetailItem label="Emergency Name" value={safeText(viewingDetails.localDetails?.emergencyName)} />
                <DetailItem label="Emergency Mobile" value={safeText(viewingDetails.localDetails?.emergencyMobile)} />
                <DetailItem label="Priority Contact" value={safeText(viewingDetails.localDetails?.priorityContact)} />
              </DetailCard>

              <DetailCard title="Address">
                <DetailItem label="Address Line 1" value={safeText(viewingDetails.localDetails?.address1)} />
                <DetailItem label="Address Line 2" value={safeText(viewingDetails.localDetails?.address2)} />
                <DetailItem label="City" value={safeText(viewingDetails.localDetails?.city)} />
                <DetailItem label="State" value={safeText(viewingDetails.localDetails?.state)} />
                <DetailItem label="Country" value={safeText(viewingDetails.localDetails?.country)} />
                <DetailItem label="Pincode" value={safeText(viewingDetails.localDetails?.pincode)} />
                <DetailItem label="Region" value={safeText(viewingDetails.localDetails?.region)} />
              </DetailCard>

              <DetailCard title="Academic & Other">
                <DetailItem label="Course" value={safeText(viewingDetails.localDetails?.course)} />
                <DetailItem label="Program" value={safeText(viewingDetails.localDetails?.program)} />
                <DetailItem label="Fee Schedule" value={safeText(viewingDetails.localDetails?.feeSchedule)} />
                <DetailItem label="TC Number" value={safeText(viewingDetails.localDetails?.tcNumber)} />
                <DetailItem label="Previous School" value={safeText(viewingDetails.localDetails?.previousSchool)} />
                <DetailItem label="Previous Board" value={safeText(viewingDetails.localDetails?.previousBoard)} />
                <DetailItem label="Previous Exam" value={safeText(viewingDetails.localDetails?.previousExam)} />
                <DetailItem label="Previous Percentage" value={safeText(viewingDetails.localDetails?.previousPercentage)} />
                <DetailItem label="Previous Total Marks" value={safeText(viewingDetails.localDetails?.previousTotalMarks)} />
                <DetailItem label="Previous Average" value={safeText(viewingDetails.localDetails?.previousAverage)} />
                <DetailItem label="Category" value={safeText(viewingDetails.localDetails?.category)} />
                <DetailItem label="Sub Category" value={safeText(viewingDetails.localDetails?.subCategory)} />
                <DetailItem label="Special Needs" value={safeText(viewingDetails.localDetails?.specialNeeds || viewingDetails.student.special_needs)} multiline />
                <DetailItem label="Boarding Type" value={safeText(viewingDetails.localDetails?.boardingType || viewingDetails.student.boarding_type)} />
              </DetailCard>

              <DetailCard title="Sibling & Transport">
                <DetailItem label="Sibling Name" value={safeText(viewingDetails.localDetails?.siblingName)} />
                <DetailItem label="Sibling School / Working" value={safeText(viewingDetails.localDetails?.siblingSchool)} />
                <DetailItem label="Pickup Enabled" value={safeText(viewingDetails.localDetails?.pickupEnabled)} />
                <DetailItem label="Drop Enabled" value={safeText(viewingDetails.localDetails?.dropEnabled)} />
                <DetailItem label="Transport Month" value={safeText(viewingDetails.localDetails?.transportMonth)} />
                <DetailItem label="Transport Route" value={safeText(viewingDetails.localDetails?.transportRoute)} />
                <DetailItem label="Transport Stop" value={safeText(viewingDetails.localDetails?.transportStop)} />
              </DetailCard>

              <DetailCard title="Hostel & Misc">
                <DetailItem label="Hostel Required" value={safeText(viewingDetails.student.hostel_required)} />
                <DetailItem label="Hostel Request Status" value={safeText(viewingDetails.student.hostel_request_status)} />
                <DetailItem label="Assigned Hostel" value={safeText(viewingDetails.student.assigned_hostel_name)} />
                <DetailItem label="Assigned Room" value={safeText(viewingDetails.student.assigned_room_number)} />
                <DetailItem label="Assigned Bed" value={safeText(viewingDetails.student.assigned_bed_label)} />
                <DetailItem label="Availing Mess Facility" value={safeText(viewingDetails.localDetails?.availingMessFacility)} />
                <DetailItem label="Reference Name" value={safeText(viewingDetails.student.reference_name)} />
                <DetailItem label="Reference Number" value={safeText(viewingDetails.student.reference_number)} />
                <DetailItem label="Reference Remark" value={safeText(viewingDetails.student.reference_remark)} multiline />
                <DetailItem label="Hostel Notes" value={safeText(viewingDetails.student.hostel_notes)} multiline />
              </DetailCard>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() =>
                  navigate('/students#add', {
                    state: {
                      directoryEditStudent: viewingDetails.student,
                      directoryEditDetails: viewingDetails.localDetails,
                    },
                  })
                }
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Edit
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DetailCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <h3 className="mb-3 text-sm font-bold text-slate-900">{title}</h3>
      <div className="grid gap-3">{children}</div>
    </section>
  );
}

function DetailItem({
  label,
  value,
  multiline = false,
}: {
  label: string;
  value?: string;
  multiline?: boolean;
}) {
  return (
    <div>
      <p className={detailLabelClass}>{label}</p>
      <p className={`mt-1 text-sm text-slate-700 ${multiline ? 'whitespace-pre-wrap' : ''}`}>{value || '-'}</p>
    </div>
  );
}
