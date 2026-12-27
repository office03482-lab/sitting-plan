import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CalendarDays,
  Edit2,
  ExternalLink,
  Eye,
  FileText,
  GraduationCap,
  Home,
  LayoutGrid,
  List,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { apiService } from '@services/api';
import { useAppStore } from '@store/app';
import { useRefDataStore } from '@store/referenceData';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type { Batch, Student, StudentSavedDocument } from '@types';
import { readEduPayAdmissionRequests, readEduPayStudentProfiles } from '@utils/eduPayAdmissions';
import { studentDetailsForDisplay } from '@utils/studentDetails';
import { contactNumber } from '@utils/studentContact';

const PAGE_SIZE = 60;
const BULK_DELETE_STATUS_AUTO_HIDE_MS = 4000;
const FILTER_CLASS =
  'w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition hover:border-slate-300 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100';

const safeText = (value: unknown) => (value == null ? '' : String(value).trim());
const sameText = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();
const getStudentFullName = (student: Pick<Student, 'full_name' | 'name'>) => safeText(student.full_name || student.name);
const getStudentBatchLabel = (student: Pick<Student, 'batch_name' | 'batch'>) => safeText(student.batch_name || student.batch);
const getDirectoryStudentClassName = (student: Pick<Student, 'class_name'>) => safeText(student.class_name);
const getStudentClassLabel = (student: Pick<Student, 'class_name' | 'section'>) => {
  const className = getDirectoryStudentClassName(student);
  const section = safeText(student.section);
  // Imported class names often already end with the section ("DROPPER NEET | D2").
  const alreadyHasSection = section && className.toLowerCase().endsWith(`| ${section.toLowerCase()}`);
  return [className, alreadyHasSection ? '' : section].filter(Boolean).join(' | ');
};
const admissionNo = (student: Student) => safeText(student.details?.admission_no);
/** Admission ID worth showing on a card: hidden when it is the same as the roll number. */
const distinctAdmissionNo = (student: Student) => {
  const value = admissionNo(student);
  return value && !sameText(value, safeText(student.roll_number)) ? value : '';
};
/** Class tag only when it says something the batch name does not already say. */
const extraClassLabel = (student: Student) => {
  const label = getStudentClassLabel(student);
  return label && !sameText(label, getStudentBatchLabel(student)) ? label : '';
};
// Avatar colours, picked from the name so a student keeps the same colour.
const AVATAR_TONES = [
  'bg-indigo-100 text-indigo-700',
  'bg-sky-100 text-sky-700',
  'bg-emerald-100 text-emerald-700',
  'bg-amber-100 text-amber-800',
  'bg-rose-100 text-rose-700',
  'bg-violet-100 text-violet-700',
  'bg-teal-100 text-teal-700',
  'bg-orange-100 text-orange-700',
];
const avatarTone = (name: string) => AVATAR_TONES[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % AVATAR_TONES.length];

type StudentDetailsState = {
  student: Student;
  /** Older admission copy kept in this browser (before details were saved on the server). */
  localDetails?: Record<string, unknown>;
  photoUrl?: string | null;
  documents: StudentSavedDocument[];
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

function StudentAvatar({ student, photoUrl, className = 'h-14 w-14 text-lg' }: { student: Student; photoUrl?: string | null; className?: string }) {
  const name = getStudentFullName(student);
  if (photoUrl) {
    return <img src={photoUrl} alt={name} className={`${className} shrink-0 rounded-2xl object-cover ring-2 ring-white shadow-sm`} />;
  }
  return (
    <div className={`${className} flex shrink-0 items-center justify-center rounded-2xl font-bold ring-2 ring-white shadow-sm ${avatarTone(name)}`}>
      {(name[0] || 'S').toUpperCase()}
    </div>
  );
}

function StatCard({ label, value, hint, icon: Icon, tone }: { label: string; value: number; hint: string; icon: typeof Users; tone: string }) {
  return (
    <div className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${tone} p-5 text-white shadow-md`}>
      <Icon className="absolute -right-3 -top-3 h-20 w-20 opacity-15" />
      <p className="text-sm font-medium text-white/85">{label}</p>
      <p className="mt-2 text-3xl font-bold">{value}</p>
      <p className="mt-1 text-xs text-white/75">{hint}</p>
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
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [photoLinks, setPhotoLinks] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'success' | 'error'>('success');
  const [viewingDetails, setViewingDetails] = useState<StudentDetailsState | null>(null);
  const [detailsLoadingId, setDetailsLoadingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [bulkDeleteProgress, setBulkDeleteProgress] = useState<BulkDeleteProgress | null>(null);
  const bulkDeleteTimerRef = useRef<number | null>(null);
  const requestedPhotoIdsRef = useRef<Set<string>>(new Set());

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

  const showMessage = (nextMessage: string, type: 'success' | 'error' = 'success') => {
    setMessage(nextMessage);
    setMessageType(type);
    window.setTimeout(() => setMessage(''), 3500);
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
      showMessage(error?.response?.data?.detail || 'Students could not be loaded.', 'error');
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
    requestedPhotoIdsRef.current = new Set();
    setPhotoLinks({});
    void loadStudents();
    void loadClassBatches();
  }, [studentRefreshToken, canRunRequests, effectiveSchoolId]);

  useEffect(() => () => clearBulkDeleteTimer(), []);

  useEffect(() => {
    if (!saving) return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saving]);

  const batchOptions = useMemo(
    () => Array.from(new Set(students.map((student) => getStudentBatchLabel(student)).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [students],
  );
  const classOptions = useMemo(
    () => Array.from(new Set(classBatches.map((batch) => safeText(batch.name)).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [classBatches],
  );
  const sessionOptions = useMemo(
    () => Array.from(new Set(students.map((student) => safeText(student.academic_session)).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [students],
  );

  const filteredStudents = useMemo(() => {
    const query = search.trim().toLowerCase();
    return students.filter((student) => {
      const matchesBatch = batchFilter === 'all' || getStudentBatchLabel(student) === batchFilter;
      const matchesClass = classFilter === 'all' || sameText(getDirectoryStudentClassName(student), classFilter);
      const matchesSession = sessionFilter === 'all' || safeText(student.academic_session) === sessionFilter;
      const matchesSearch =
        !query ||
        [
          getStudentFullName(student),
          student.roll_number,
          student.father_name,
          student.email,
          student.phone,
          getStudentClassLabel(student),
          admissionNo(student),
        ].some((value) => safeText(value).toLowerCase().includes(query));
      return matchesBatch && matchesClass && matchesSession && matchesSearch;
    });
  }, [students, search, batchFilter, classFilter, sessionFilter]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search, batchFilter, classFilter, sessionFilter]);

  const visibleStudents = filteredStudents.slice(0, visibleCount);

  // Photo links only for the students on screen that have a photo.
  useEffect(() => {
    const needed = visibleStudents
      .filter((student) => student.has_photo && !requestedPhotoIdsRef.current.has(String(student.id)))
      .map((student) => String(student.id));
    if (!needed.length) return;
    needed.forEach((id) => requestedPhotoIdsRef.current.add(id));
    apiService
      .getStudentPhotoLinks(needed)
      .then((response) => setPhotoLinks((current) => ({ ...current, ...(response.data.links || {}) })))
      .catch(() => undefined);
  }, [visibleStudents]);

  const openDetails = async (student: Student) => {
    const requests = readEduPayAdmissionRequests();
    const profiles = readEduPayStudentProfiles();
    const localRequestMatch = requests.find(
      (item) => item.linkedStudentId === student.id || item.linkedStudentRollNumber === student.roll_number,
    );
    const localProfileMatch = profiles.find(
      (item) =>
        item.edupayStudentId === student.id || item.admissionNo === student.roll_number || item.details.rollNumber === student.roll_number,
    );
    const localDetails =
      (localRequestMatch?.details as Record<string, unknown> | undefined) ||
      (localProfileMatch?.details as Record<string, unknown> | undefined);

    setDetailsLoadingId(String(student.id));
    const [studentResult, filesResult] = await Promise.allSettled([
      apiService.getStudent(student.id),
      apiService.getStudentFiles(student.id),
    ]);
    setDetailsLoadingId(null);
    if (studentResult.status === 'rejected') {
      showMessage('Could not load the latest details. Showing what is already on this page.', 'error');
    }
    setViewingDetails({
      student: studentResult.status === 'fulfilled' ? normalizeStudent(studentResult.value.data) : student,
      localDetails,
      photoUrl: filesResult.status === 'fulfilled' ? filesResult.value.data.photo_url : photoLinks[String(student.id)],
      documents: filesResult.status === 'fulfilled' ? filesResult.value.data.documents || [] : [],
    });
  };

  const handleDeleteStudent = async (student: Student) => {
    if (!window.confirm(`Delete ${getStudentFullName(student)} (Roll No ${student.roll_number})? Their photo and documents are deleted too. This cannot be undone.`)) return;
    try {
      await apiService.deleteStudent(student.id);
      removeStudent(student.id);
      useRefDataStore.getState().invalidateStudents(effectiveSchoolId);
      showMessage('Student deleted.');
    } catch (error: any) {
      showMessage(error?.response?.data?.detail || 'The student could not be deleted.', 'error');
    }
  };

  const handleDeleteShown = async () => {
    if (!filteredStudents.length) return;
    const total = filteredStudents.length;
    const everyone = total === students.length;
    const prompt = everyone
      ? `Delete all ${total} students? This needs Super Admin approval.`
      : `Delete the ${total} students shown by the current search and filters? This cannot be undone.`;
    if (!window.confirm(prompt)) return;

    try {
      clearBulkDeleteTimer();
      setSaving(true);
      const targetStudentIds = filteredStudents.map((student) => student.id);
      setBulkDeleteProgress({
        status: 'running',
        total,
        processed: 0,
        successCount: 0,
        failureCount: 0,
        phase: 'Deleting the students shown',
        detail: 'Sending one delete request for all of them.',
      });

      const response = await apiService.deleteSelectedStudents(targetStudentIds);
      if (response.data?.mode === 'approval_required') {
        // Deleting every student needs Super Admin approval (same as on Student Management).
        setBulkDeleteProgress(null);
        showMessage(response.data?.message || 'Request sent for Super Admin approval.', 'success');
        return;
      }
      useRefDataStore.getState().invalidateStudents(effectiveSchoolId);
      const deletedCount = Number(response.data?.deleted || 0);
      const matchedCount = Number(response.data?.matched || 0);
      const remainingCount = Number(response.data?.remaining || 0);
      const failureCount = Math.max(total - deletedCount, remainingCount, matchedCount - deletedCount, 0);

      setStudents(students.filter((student) => !targetStudentIds.some((id) => String(id) === String(student.id))));
      setBulkDeleteProgress({
        status: failureCount > 0 ? 'error' : 'success',
        total,
        processed: total,
        successCount: deletedCount,
        failureCount,
        phase: failureCount > 0 ? 'Finished with problems' : 'Finished',
        detail: `${deletedCount} deleted, ${failureCount} not deleted.`,
      });
      scheduleBulkDeleteReset();
      showMessage(
        failureCount > 0 ? `Deleted ${deletedCount}; ${failureCount} could not be deleted.` : `${deletedCount} students deleted.`,
        failureCount > 0 ? 'error' : 'success',
      );
    } catch (error: any) {
      setBulkDeleteProgress({
        status: 'error',
        total,
        processed: 0,
        successCount: 0,
        failureCount: total || 1,
        phase: 'Delete failed',
        detail: error?.response?.data?.detail || 'The delete request did not finish.',
      });
      scheduleBulkDeleteReset();
      showMessage(error?.response?.data?.detail || 'Delete failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const activeCount = filteredStudents.filter((student) => student.is_active).length;
  const filtersOn = Boolean(search.trim()) || batchFilter !== 'all' || classFilter !== 'all' || sessionFilter !== 'all';
  const clearFilters = () => {
    setSearch('');
    setBatchFilter('all');
    setClassFilter('all');
    setSessionFilter('all');
  };
  const openPortalPreview = (student: Student) => navigate(`/student/dashboard?preview=${encodeURIComponent(String(student.id))}`);

  // Details for the modal: what is saved on the server first, then the older browser copy.
  const shown = useMemo(() => {
    if (!viewingDetails) return null;
    const server = studentDetailsForDisplay(viewingDetails.student.details);
    const local = viewingDetails.localDetails || {};
    return (key: string, fallback?: unknown) =>
      safeText((server as Record<string, unknown>)[key]) || safeText(local[key]) || safeText(fallback);
  }, [viewingDetails]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40 p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <section className="overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 p-6 text-white shadow-lg md:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.28em] text-sky-100/90">Student Directory</p>
              <h1 className="mt-2 text-3xl font-bold">All students in one place</h1>
              <p className="mt-2 max-w-2xl text-sm text-sky-50/90">
                Search, filter and open any student's full record — added by hand or from bulk upload.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/students#add')}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-indigo-700 shadow-sm hover:bg-indigo-50"
            >
              <UserPlus className="h-4 w-4" />
              Add Student
            </button>
          </div>
        </section>

        {message ? (
          <div
            className={`rounded-2xl border px-4 py-3 text-sm ${
              messageType === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {message}
          </div>
        ) : null}

        {bulkDeleteProgress ? (
          <div
            className={`rounded-2xl border p-4 ${
              bulkDeleteProgress.status === 'success'
                ? 'border-emerald-200 bg-emerald-50'
                : bulkDeleteProgress.status === 'error'
                  ? 'border-amber-200 bg-amber-50'
                  : 'border-blue-200 bg-blue-50'
            }`}
          >
            <p className="text-sm font-semibold text-slate-900">{bulkDeleteProgress.phase}</p>
            <p className="mt-1 text-sm text-slate-600">{bulkDeleteProgress.detail}</p>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-white/80">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  bulkDeleteProgress.status === 'success' ? 'bg-emerald-500' : bulkDeleteProgress.status === 'error' ? 'bg-amber-500' : 'bg-blue-600'
                }`}
                style={{ width: `${Math.max(6, Math.min((bulkDeleteProgress.processed / Math.max(bulkDeleteProgress.total, 1)) * 100, 100))}%` }}
              />
            </div>
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label={filtersOn ? 'Students shown' : 'Total students'}
            value={filteredStudents.length}
            hint={filtersOn ? `out of ${students.length}` : 'in this school'}
            icon={Users}
            tone="from-indigo-500 to-indigo-700"
          />
          <StatCard label="Active" value={activeCount} hint={`${filteredStudents.length - activeCount} inactive`} icon={ShieldCheck} tone="from-emerald-500 to-teal-600" />
          <StatCard label="Sessions" value={sessionOptions.length} hint="with students" icon={CalendarDays} tone="from-amber-500 to-orange-600" />
          <StatCard label="Classes" value={classOptions.length} hint="in class management" icon={BookOpen} tone="from-sky-500 to-cyan-600" />
        </div>

        <section className="rounded-[1.75rem] border border-slate-200/70 bg-white p-4 shadow-sm md:p-5">
          <div className="grid gap-3 lg:grid-cols-[1.5fr_1fr_1fr_1fr_auto]">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, roll no, admission ID, father, phone..."
                className={`${FILTER_CLASS} pl-11`}
              />
            </label>
            <select
              value={batchFilter}
              onChange={(event) => {
                setBatchFilter(event.target.value);
                if (event.target.value !== 'all') setClassFilter('all');
              }}
              className={FILTER_CLASS}
              aria-label="Batch"
            >
              <option value="all">All batches</option>
              {batchOptions.map((batch) => (
                <option key={batch} value={batch}>
                  {batch}
                </option>
              ))}
            </select>
            <select
              value={classFilter}
              onChange={(event) => {
                setClassFilter(event.target.value);
                if (event.target.value !== 'all') setBatchFilter('all');
              }}
              className={FILTER_CLASS}
              aria-label="Class"
            >
              <option value="all">All classes</option>
              {classOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <select value={sessionFilter} onChange={(event) => setSessionFilter(event.target.value)} className={FILTER_CLASS} aria-label="Session">
              <option value="all">All sessions</option>
              {sessionOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <div className="flex rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setViewMode('card')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${viewMode === 'card' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'}`}
              >
                <LayoutGrid className="h-4 w-4" />
                Cards
              </button>
              <button
                type="button"
                onClick={() => setViewMode('row')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${viewMode === 'row' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'}`}
              >
                <List className="h-4 w-4" />
                List
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
            <div className="flex items-center gap-3">
              <span>
                {studentsLoading && !students.length
                  ? 'Loading students…'
                  : `Showing ${Math.min(visibleCount, filteredStudents.length)} of ${filteredStudents.length}`}
              </span>
              {filtersOn ? (
                <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:text-indigo-900">
                  <X className="h-4 w-4" />
                  Clear filters
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={handleDeleteShown}
              disabled={!filteredStudents.length || saving || studentsLoading}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              {saving ? 'Deleting…' : filtersOn ? `Delete shown (${filteredStudents.length})` : `Delete all (${filteredStudents.length})`}
            </button>
          </div>

          <div className="mt-5">
            {studentsLoading && !students.length ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Loading">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="h-48 animate-pulse rounded-3xl bg-slate-100" />
                ))}
              </div>
            ) : viewMode === 'card' ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {visibleStudents.map((student) => (
                  <article
                    key={student.id}
                    className="group relative overflow-hidden rounded-3xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md"
                  >
                    <span className={`absolute inset-x-0 top-0 h-1.5 ${student.is_active ? 'bg-gradient-to-r from-indigo-500 to-sky-500' : 'bg-slate-300'}`} />
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <StudentAvatar student={student} photoUrl={photoLinks[String(student.id)]} />
                        <div className="min-w-0">
                          <p className="truncate text-lg font-bold text-slate-900">{getStudentFullName(student)}</p>
                          <p className="mt-0.5 text-sm font-medium text-indigo-700">Roll No {student.roll_number}</p>
                          {distinctAdmissionNo(student) ? <p className="text-xs text-slate-500">Admission ID {distinctAdmissionNo(student)}</p> : null}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                          student.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {student.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {getStudentBatchLabel(student) ? (
                        <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 ring-1 ring-sky-100">{getStudentBatchLabel(student)}</span>
                      ) : null}
                      {extraClassLabel(student) ? (
                        <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 ring-1 ring-violet-100">{extraClassLabel(student)}</span>
                      ) : null}
                      {student.academic_session ? (
                        <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-100">{student.academic_session}</span>
                      ) : null}
                    </div>

                    <dl className="mt-4 space-y-1.5 text-sm">
                      <div className="flex gap-2">
                        <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                        <dd className="truncate text-slate-700">{student.father_name ? `Father: ${student.father_name}` : 'Father not added'}</dd>
                      </div>
                      <div className="flex gap-2">
                        <Phone className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        <dd className="truncate text-slate-700">
                          {contactNumber(student) ? (
                            <>
                              {contactNumber(student)?.number}
                              <span className="ml-1.5 text-xs text-slate-400">({contactNumber(student)?.whose})</span>
                            </>
                          ) : (
                            <span className="text-slate-400">No contact number</span>
                          )}
                        </dd>
                      </div>
                      {student.special_needs ? (
                        <div className="flex gap-2">
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                          <dd className="truncate text-slate-700">{student.special_needs}</dd>
                        </div>
                      ) : null}
                    </dl>

                    <div className="mt-5 grid grid-cols-[1fr_1fr_auto] gap-2">
                      <button
                        type="button"
                        onClick={() => void openDetails(student)}
                        disabled={detailsLoadingId === String(student.id)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
                      >
                        <Eye className="h-4 w-4" />
                        {detailsLoadingId === String(student.id) ? 'Opening…' : 'Full Details'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openPortalPreview(student)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-sm font-semibold text-sky-700 hover:bg-sky-100"
                        title="See this student's portal"
                      >
                        <GraduationCap className="h-4 w-4" />
                        Portal
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteStudent(student)}
                        disabled={saving}
                        className="inline-flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-rose-600 hover:bg-rose-100 disabled:opacity-50"
                        title="Delete student"
                        aria-label={`Delete ${getStudentFullName(student)}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200">
                <table className="min-w-[960px] w-full text-left text-sm">
                  <thead className="bg-gradient-to-r from-indigo-50 to-sky-50 text-xs font-bold uppercase tracking-wider text-indigo-900/70">
                    <tr>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Roll No</th>
                      <th className="px-4 py-3">Batch / Class</th>
                      <th className="px-4 py-3">Session</th>
                      <th className="px-4 py-3">Father / Phone</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {visibleStudents.map((student, index) => (
                      <tr key={student.id} className={index % 2 ? 'bg-slate-50/50 hover:bg-indigo-50/40' : 'hover:bg-indigo-50/40'}>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <StudentAvatar student={student} photoUrl={photoLinks[String(student.id)]} className="h-10 w-10 text-sm" />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-slate-900">{getStudentFullName(student)}</p>
                              {distinctAdmissionNo(student) ? <p className="text-xs text-slate-500">Adm. {distinctAdmissionNo(student)}</p> : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-medium text-indigo-700">{student.roll_number}</td>
                        <td className="px-4 py-3">
                          <p className="text-slate-800">{getStudentBatchLabel(student) || '-'}</p>
                          <p className="text-xs text-slate-500">{extraClassLabel(student)}</p>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{student.academic_session || '-'}</td>
                        <td className="px-4 py-3">
                          <p className="text-slate-800">{student.father_name || '-'}</p>
                          <p className="text-xs text-slate-500">
                            {contactNumber(student) ? `${contactNumber(student)?.number} (${contactNumber(student)?.whose})` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${student.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                            {student.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => void openDetails(student)} className="rounded-lg bg-indigo-600 p-2 text-white hover:bg-indigo-500" title="Full details">
                              <Eye className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => openPortalPreview(student)} className="rounded-lg border border-sky-200 bg-sky-50 p-2 text-sky-700 hover:bg-sky-100" title="Student portal">
                              <GraduationCap className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteStudent(student)}
                              disabled={saving}
                              className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-600 hover:bg-rose-100 disabled:opacity-50"
                              title="Delete"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!studentsLoading && !filteredStudents.length ? (
              <div className="rounded-3xl border border-dashed border-indigo-200 bg-indigo-50/40 px-6 py-12 text-center">
                <Users className="mx-auto h-10 w-10 text-indigo-300" />
                <p className="mt-3 font-semibold text-slate-800">{students.length ? 'No student matches these filters.' : 'No students yet.'}</p>
                <p className="mt-1 text-sm text-slate-500">
                  {students.length ? 'Change the search or clear the filters.' : 'Add a student or use Bulk Upload to get started.'}
                </p>
              </div>
            ) : null}

            {filteredStudents.length > visibleCount ? (
              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                  className="rounded-xl border border-indigo-200 bg-white px-6 py-2.5 text-sm font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50"
                >
                  Show {Math.min(PAGE_SIZE, filteredStudents.length - visibleCount)} more
                </button>
              </div>
            ) : null}
          </div>
        </section>
      </div>

      {viewingDetails && shown ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4" onClick={() => setViewingDetails(null)}>
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-[1.75rem] bg-slate-50 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 p-6 text-white">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-4">
                  <StudentAvatar student={viewingDetails.student} photoUrl={viewingDetails.photoUrl} className="h-20 w-20 text-2xl" />
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.28em] text-sky-100/90">Student Details</p>
                    <h2 className="mt-1 text-2xl font-bold">{getStudentFullName(viewingDetails.student)}</h2>
                    <p className="mt-1 text-sm text-sky-50/90">
                      Roll No {viewingDetails.student.roll_number}
                      {shown('admissionId') ? ` · Admission ID ${shown('admissionId')}` : ''}
                      {getStudentBatchLabel(viewingDetails.student) ? ` · ${getStudentBatchLabel(viewingDetails.student)}` : ''}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={() => setViewingDetails(null)} className="rounded-full p-2 text-white/80 hover:bg-white/15" aria-label="Close">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="grid min-h-0 flex-1 auto-rows-max content-start items-start gap-4 overflow-y-auto p-5 md:grid-cols-2">
              <DetailCard title="Admission" icon={BookOpen} tone="indigo">
                <DetailItem label="Admission ID" value={shown('admissionId')} />
                <DetailItem label="Roll Number" value={shown('rollNumber', viewingDetails.student.roll_number)} />
                <DetailItem label="Session" value={shown('academicYear', viewingDetails.student.academic_session)} />
                <DetailItem label="Batch" value={shown('managedBatch', getStudentBatchLabel(viewingDetails.student))} />
                <DetailItem label="Class" value={shown('className', viewingDetails.student.class_name)} />
                <DetailItem label="Section" value={shown('section', viewingDetails.student.section)} />
                <DetailItem label="Admission Date" value={shown('admissionDate')} />
                <DetailItem label="Admission Type" value={shown('admissionType')} />
                <DetailItem label="Course" value={shown('course')} />
                <DetailItem label="Program" value={shown('program')} />
                <DetailItem label="Fee Schedule" value={shown('feeSchedule')} />
                <DetailItem label="TC Number" value={shown('tcNumber')} />
              </DetailCard>

              <DetailCard title="Personal" icon={UserRound} tone="sky">
                <DetailItem label="First Name" value={shown('firstName')} />
                <DetailItem label="Middle Name" value={shown('middleName')} />
                <DetailItem label="Last Name" value={shown('lastName')} />
                <DetailItem label="Local Name" value={shown('localName', viewingDetails.localDetails?.identifier)} />
                <DetailItem label="Date of Birth" value={shown('dob')} />
                <DetailItem label="Age" value={shown('ageAsOfToday')} />
                <DetailItem label="Gender" value={shown('gender')} />
                <DetailItem label="Phone" value={shown('phone', viewingDetails.student.phone)} />
                <DetailItem label="Email" value={shown('email', viewingDetails.student.email)} wide />
                <DetailItem label="Category" value={shown('category')} />
                <DetailItem label="Sub Category" value={shown('subCategory')} />
              </DetailCard>

              <DetailCard title="Family" icon={Users} tone="rose">
                <DetailItem label="Father Name" value={shown('fatherName', viewingDetails.student.father_name)} />
                <DetailItem label="Father Mobile" value={shown('fatherMobile')} />
                <DetailItem label="Father Occupation" value={shown('fatherOccupation')} />
                <DetailItem label="Mother Name" value={shown('motherName')} />
                <DetailItem label="Mother Mobile" value={shown('motherMobile')} />
                <DetailItem label="Mother Occupation" value={shown('motherOccupation')} />
                <DetailItem label="Sibling Name" value={shown('siblingName')} />
                <DetailItem label="Sibling School / Work" value={shown('siblingSchool')} />
              </DetailCard>

              <DetailCard title="Guardian & Emergency" icon={ShieldCheck} tone="orange">
                <DetailItem label="Guardian Name" value={shown('guardianName')} />
                <DetailItem label="Relation" value={shown('guardianRelation')} />
                <DetailItem label="Guardian Mobile" value={shown('guardianMobile')} />
                <DetailItem label="Contact First" value={shown('priorityContact')} />
                <DetailItem label="Guardian Address" value={shown('guardianAddress')} wide multiline />
                <DetailItem label="Emergency Contact" value={shown('emergencyName')} />
                <DetailItem label="Emergency Mobile" value={shown('emergencyMobile')} />
              </DetailCard>

              <DetailCard title="Address" icon={MapPin} tone="emerald">
                <DetailItem label="Address Line 1" value={shown('address1')} wide />
                <DetailItem label="Address Line 2" value={shown('address2')} wide />
                <DetailItem label="City" value={shown('city')} />
                <DetailItem label="State" value={shown('state')} />
                <DetailItem label="Country" value={shown('country')} />
                <DetailItem label="Pincode" value={shown('pincode')} />
                <DetailItem label="Region" value={shown('region')} />
              </DetailCard>

              <DetailCard title="Previous School" icon={BookOpen} tone="violet">
                <DetailItem label="School" value={shown('previousSchool')} wide />
                <DetailItem label="Board" value={shown('previousBoard')} />
                <DetailItem label="Exam" value={shown('previousExam')} />
                <DetailItem label="Percentage" value={shown('previousPercentage')} />
                <DetailItem label="Total Marks" value={shown('previousTotalMarks')} />
                <DetailItem label="Average" value={shown('previousAverage')} />
              </DetailCard>

              <DetailCard title="Hostel, Transport & Other" icon={Home} tone="teal">
                <DetailItem label="Hostel Required" value={viewingDetails.student.hostel_required ? 'Yes' : 'No'} />
                <DetailItem label="Hostel Request" value={safeText(viewingDetails.student.hostel_request_status).replace(/_/g, ' ')} />
                <DetailItem label="Hostel / Room / Bed" value={[viewingDetails.student.assigned_hostel_name, viewingDetails.student.assigned_room_number, viewingDetails.student.assigned_bed_label].filter(Boolean).join(' / ')} wide />
                <DetailItem label="Mess Facility" value={shown('availingMessFacility')} />
                <DetailItem label="Boarding Type" value={shown('boardingType', viewingDetails.student.boarding_type)} />
                <DetailItem label="Pick Up" value={shown('pickupEnabled')} />
                <DetailItem label="Drop" value={shown('dropEnabled')} />
                <DetailItem label="Transport Route" value={shown('transportRoute')} />
                <DetailItem label="Transport Stop" value={shown('transportStop')} />
                <DetailItem label="Special Needs" value={shown('specialNeeds', viewingDetails.student.special_needs)} wide multiline />
                <DetailItem label="Hostel Notes" value={safeText(viewingDetails.student.hostel_notes)} wide multiline />
              </DetailCard>

              <DetailCard title="Reference & Documents" icon={FileText} tone="purple">
                <DetailItem label="Reference Name" value={safeText(viewingDetails.student.reference_name)} />
                <DetailItem label="Reference Number" value={safeText(viewingDetails.student.reference_number)} />
                <DetailItem label="Reference Remark" value={safeText(viewingDetails.student.reference_remark)} wide multiline />
                <div className="col-span-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">Documents</p>
                  {viewingDetails.documents.length ? (
                    <ul className="mt-2 space-y-1.5">
                      {viewingDetails.documents.map((document) => (
                        <li key={document.id}>
                          <a
                            href={document.url || undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-purple-700 hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            {document.name}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-sm text-slate-400">No documents saved</p>
                  )}
                </div>
              </DetailCard>
            </div>

            <div className="flex justify-end gap-3 border-t border-slate-200 bg-white px-5 py-4">
              <button
                type="button"
                onClick={() => setViewingDetails(null)}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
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
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
              >
                <Edit2 className="h-4 w-4" />
                Edit Student
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const DETAIL_TONES: Record<string, { chip: string; title: string; bar: string }> = {
  indigo: { chip: 'bg-indigo-100 text-indigo-700', title: 'text-indigo-900', bar: 'bg-indigo-500' },
  sky: { chip: 'bg-sky-100 text-sky-700', title: 'text-sky-900', bar: 'bg-sky-500' },
  rose: { chip: 'bg-rose-100 text-rose-700', title: 'text-rose-900', bar: 'bg-rose-500' },
  orange: { chip: 'bg-orange-100 text-orange-700', title: 'text-orange-900', bar: 'bg-orange-500' },
  emerald: { chip: 'bg-emerald-100 text-emerald-700', title: 'text-emerald-900', bar: 'bg-emerald-500' },
  violet: { chip: 'bg-violet-100 text-violet-700', title: 'text-violet-900', bar: 'bg-violet-500' },
  teal: { chip: 'bg-teal-100 text-teal-700', title: 'text-teal-900', bar: 'bg-teal-500' },
  purple: { chip: 'bg-purple-100 text-purple-700', title: 'text-purple-900', bar: 'bg-purple-500' },
};

function DetailCard({ title, icon: Icon, tone, children }: { title: string; icon: typeof Users; tone: string; children: ReactNode }) {
  const colours = DETAIL_TONES[tone] || DETAIL_TONES.indigo;
  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <span className={`absolute inset-y-0 left-0 w-1 ${colours.bar}`} />
      <div className="mb-3 flex items-center gap-2 pl-1">
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${colours.chip}`}>
          <Icon className="h-4 w-4" />
        </span>
        <h3 className={`text-sm font-bold ${colours.title}`}>{title}</h3>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 pl-1">{children}</div>
    </section>
  );
}

function DetailItem({ label, value, multiline = false, wide = false }: { label: string; value?: string; multiline?: boolean; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">{label}</p>
      <p className={`mt-0.5 text-sm ${value ? 'font-medium text-slate-800' : 'text-slate-300'} ${multiline ? 'whitespace-pre-wrap' : ''}`}>{value || '—'}</p>
    </div>
  );
}
