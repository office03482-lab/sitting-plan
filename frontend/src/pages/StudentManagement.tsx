import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Upload, Download, RefreshCw, CheckCircle, AlertTriangle, Edit2, Trash2, Plus, Camera, ExternalLink, FileText, X, Eye, CalendarDays, UserRound, GraduationCap, Bus, School, Users, HeartHandshake, ShieldCheck, Link2, PhoneCall, MessageCircle, MapPin, BookUser, Info, type LucideIcon } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '@store/app';
import { useAuthStore } from '@store/auth';
import { apiService } from '@services/api';
import { useRefDataStore } from '@store/referenceData';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type {
  Student,
  StudentImportResponse,
  StudentSavedDocument,
  Batch,
  Hostel,
  ParentGuardianLink,
  ParentLinkImportResult,
  PortalAccessStatus,
  BulkPortalCredentialRow,
} from '@types';
import { looksLikeAcademicBatchName } from '@utils/academicBatches';
import { formToStudentDetails, studentDetailsToForm } from '@utils/studentDetails';
import {
  readEduPayAdmissionRequests,
  upsertEduPayAdmissionRequest,
  type EduPayAdmissionSnapshot,
} from '@utils/eduPayAdmissions';

type StudentDocument = {
  id: string;
  file: File;
  previewUrl: string;
};

type StudentCourse = '' | 'neet' | 'jee_main' | 'advance' | 'ssb';
type StudentProgram = '' | 'medical' | 'non_medical';

type StudentFormState = {
  admissionId: string;
  academicYear: string;
  program: StudentProgram;
  course: StudentCourse;
  managedBatch: string;
  firstName: string;
  middleName: string;
  lastName: string;
  localName: string;
  ageAsOfToday: string;
  dob: string;
  email: string;
  gender: string;
  phone: string;
  admissionDate: string;
  className: string;
  section: string;
  rollNumber: string;
  feeSchedule: string;
  tcNumber: string;
  pickupEnabled: boolean;
  dropEnabled: boolean;
  transportMonth: string;
  transportRoute: string;
  transportStop: string;
  previousSchool: string;
  previousExam: string;
  previousBoard: string;
  previousPercentage: string;
  previousTotalMarks: string;
  previousAverage: string;
  fatherName: string;
  fatherMobile: string;
  fatherOccupation: string;
  motherName: string;
  motherMobile: string;
  motherOccupation: string;
  category: string;
  subCategory: string;
  siblingName: string;
  siblingSchool: string;
  guardianName: string;
  guardianRelation: string;
  guardianMobile: string;
  guardianAddress: string;
  emergencyName: string;
  emergencyMobile: string;
  priorityContact: 'father' | 'mother' | 'guardian';
  address1: string;
  address2: string;
  city: string;
  state: string;
  country: string;
  pincode: string;
  region: string;
  referenceName: string;
  referenceNumber: string;
  referenceRemark: string;
  admissionType: 'old' | 'new';
  boardingType: string;
  specialNeeds: string;
  availingMessFacility: 'yes' | 'no';
  hostelRequired: boolean;
  preferredHostelId: string;
  hostelRequestNote: string;
  sendToEduPayRequest: boolean;
};

const studentInitialForm: StudentFormState = {
  admissionId: '',
  academicYear: 'Apr 2026 - Mar 2027',
  program: '',
  course: '',
  managedBatch: '',
  firstName: '',
  middleName: '',
  lastName: '',
  localName: '',
  ageAsOfToday: '',
  dob: '',
  email: '',
  gender: '',
  phone: '',
  admissionDate: new Date().toISOString().slice(0, 10),
  className: '',
  section: '',
  rollNumber: '',
  feeSchedule: '',
  tcNumber: '',
  pickupEnabled: false,
  dropEnabled: false,
  transportMonth: 'Apr-2026',
  transportRoute: '',
  transportStop: '',
  previousSchool: '',
  previousExam: '',
  previousBoard: '',
  previousPercentage: '',
  previousTotalMarks: '',
  previousAverage: '',
  fatherName: '',
  fatherMobile: '',
  fatherOccupation: '',
  motherName: '',
  motherMobile: '',
  motherOccupation: '',
  category: '',
  subCategory: '',
  siblingName: '',
  siblingSchool: '',
  guardianName: '',
  guardianRelation: '',
  guardianMobile: '',
  guardianAddress: '',
  emergencyName: '',
  emergencyMobile: '',
  priorityContact: 'father',
  address1: '',
  address2: '',
  city: '',
  state: '',
  country: 'India',
  pincode: '',
  region: '',
  referenceName: '',
  referenceNumber: '',
  referenceRemark: '',
  admissionType: 'new',
  boardingType: '',
  specialNeeds: '',
  availingMessFacility: 'no',
  hostelRequired: false,
  preferredHostelId: '',
  hostelRequestNote: '',
  sendToEduPayRequest: true,
};

const studentInputClass =
  'w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-400 focus:bg-white focus:ring-4 focus:ring-indigo-100';
const studentLabelClass = 'mb-1.5 block text-[12px] font-semibold text-slate-600';
const DEFAULT_SESSION_OPTIONS = ['Apr 2026 - Mar 2027', 'Apr 2027 - Mar 2028'];

const normalizeBatchText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const detectStudentProgramFromBatch = (batch: Pick<Batch, 'name' | 'syllabus'> | string): StudentProgram => {
  const rawValue = typeof batch === 'string' ? batch : `${batch.name} ${batch.syllabus || ''}`;
  const normalized = normalizeBatchText(rawValue);

  if (
    normalized.includes('non medical') ||
    normalized.includes('non med') ||
    normalized.includes('jee') ||
    normalized.includes('advance') ||
    normalized.includes('adv') ||
    normalized.includes('pcm')
  ) {
    return 'non_medical';
  }

  if (
    normalized.includes('medical') ||
    normalized.includes('neet') ||
    normalized.includes('aiims') ||
    normalized.includes('pcb') ||
    normalized.includes('bio')
  ) {
    return 'medical';
  }

  return '';
};

const inferStudentCourseFromBatch = (batch: Pick<Batch, 'name' | 'syllabus'> | string): StudentCourse => {
  const rawValue = typeof batch === 'string' ? batch : `${batch.name} ${batch.syllabus || ''}`;
  const normalized = normalizeBatchText(rawValue);

  if (normalized.includes('ssb') || normalized.includes('sure selection')) return 'ssb';
  if (normalized.includes('advance') || normalized.includes('adv')) return 'advance';
  if (normalized.includes('jee')) return 'jee_main';
  if (normalized.includes('neet') || (normalized.includes('medical') && normalized.includes('dropper'))) return 'neet';

  return '';
};

const deriveProgramFromCourse = (course: StudentCourse): StudentProgram => {
  if (course === 'neet') return 'medical';
  if (course === 'jee_main' || course === 'advance') return 'non_medical';
  return '';
};

const sortBatchNames = (items: string[]) => items.sort((a, b) => a.localeCompare(b));
const toNullableString = (value: string) => {
  const trimmed = value.trim();
  return trimmed || null;
};
const getStudentFullName = (student: Pick<Student, 'full_name' | 'name'>) =>
  String(student.full_name || student.name || '').trim();
const getStudentBatchLabel = (student: Pick<Student, 'batch_name' | 'batch'>) =>
  String(student.batch_name || student.batch || '').trim();
const normalizeStudent = (student: any): Student => {
  const fullName = String(student?.full_name ?? student?.name ?? '').trim();
  const batchName = String(student?.batch_name ?? student?.batch ?? '').trim();
  return {
    ...student,
    id: student?.id ?? '',
    roll_number: String(student?.roll_number ?? student?.rollNo ?? student?.roll_no ?? '').trim(),
    full_name: fullName,
    name: fullName,
    photoDataUrl: String(student?.photoDataUrl ?? student?.photo_data_url ?? '').trim() || undefined,
    father_name: String(student?.father_name ?? student?.fatherName ?? '').trim() || undefined,
    batch_id: student?.batch_id != null ? String(student.batch_id).trim() || undefined : undefined,
    batch_name: batchName || undefined,
    batch: batchName,
    class_name: String(student?.class_name ?? student?.className ?? '').trim() || undefined,
    section: String(student?.section ?? '').trim() || undefined,
    academic_session: String(student?.academic_session ?? student?.academicSession ?? '').trim() || undefined,
    email: String(student?.email ?? '').trim() || undefined,
    phone: String(student?.phone ?? '').trim() || undefined,
    special_needs: String(student?.special_needs ?? student?.specialNeeds ?? '').trim() || undefined,
    boarding_type: String(student?.boarding_type ?? student?.boardingType ?? '').trim() || undefined,
    preferred_hostel_id: student?.preferred_hostel_id != null ? String(student.preferred_hostel_id).trim() || undefined : undefined,
    hostel_request_status: String(student?.hostel_request_status ?? '').trim() || undefined,
    assigned_hostel_id: student?.assigned_hostel_id != null ? String(student.assigned_hostel_id).trim() || undefined : undefined,
    assigned_hostel_name: String(student?.assigned_hostel_name ?? '').trim() || undefined,
    assigned_room_id: student?.assigned_room_id != null ? String(student.assigned_room_id).trim() || undefined : undefined,
    assigned_room_number: String(student?.assigned_room_number ?? '').trim() || undefined,
    assigned_bed_label: String(student?.assigned_bed_label ?? '').trim() || undefined,
    hostel_notes: String(student?.hostel_notes ?? '').trim() || undefined,
    reference_name: String(student?.reference_name ?? '').trim() || undefined,
    reference_number: String(student?.reference_number ?? '').trim() || undefined,
    reference_remark: String(student?.reference_remark ?? '').trim() || undefined,
    requires_near_exit: Boolean(student?.requires_near_exit),
    requires_extra_time: Boolean(student?.requires_extra_time),
    hostel_required: Boolean(student?.hostel_required),
    is_active: Boolean(student?.is_active ?? student?.isActive ?? true),
  };
};
const OPERATION_STATUS_AUTO_HIDE_MS = 4000;

const calculateAgeAsOfToday = (dob: string) => {
  if (!dob) return '';

  const birthDate = new Date(dob);
  if (Number.isNaN(birthDate.getTime())) return '';

  const today = new Date();
  let years = today.getFullYear() - birthDate.getFullYear();
  let months = today.getMonth() - birthDate.getMonth();
  let days = today.getDate() - birthDate.getDate();

  if (days < 0) {
    months -= 1;
    const previousMonth = new Date(today.getFullYear(), today.getMonth(), 0);
    days += previousMonth.getDate();
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  if (years < 0) return '';

  if (years === 0 && months === 0) {
    return `${Math.max(days, 0)} day${days === 1 ? '' : 's'}`;
  }

  if (years === 0) {
    return `${months} month${months === 1 ? '' : 's'}`;
  }

  return `${years} year${years === 1 ? '' : 's'}${months > 0 ? ` ${months} month${months === 1 ? '' : 's'}` : ''}`;
};

const STUDENT_SECTION_STYLES: Record<string, { icon: LucideIcon; tone: string; hint?: string }> = {
  'Academic Year': { icon: CalendarDays, tone: 'indigo', hint: 'Session the student is joining' },
  'Personal Details': { icon: UserRound, tone: 'sky', hint: 'Name, date of birth, contact and photo' },
  'Academic & Fee Schedule Details': { icon: GraduationCap, tone: 'amber', hint: 'Course, batch, class and roll number' },
  'Transport Details': { icon: Bus, tone: 'teal' },
  'Previous School / College Details': { icon: School, tone: 'violet' },
  'Family Details': { icon: Users, tone: 'rose', hint: 'Father and mother' },
  'Sibling Details': { icon: HeartHandshake, tone: 'pink' },
  'Guardian Details': { icon: ShieldCheck, tone: 'orange' },
  'Parent Account & Student Linking': { icon: Link2, tone: 'emerald', hint: 'Portal logins for the student and parents' },
  'Emergency Contact Details': { icon: PhoneCall, tone: 'red' },
  'Communication With School': { icon: MessageCircle, tone: 'cyan' },
  'Address Details': { icon: MapPin, tone: 'lime' },
  'Reference Details': { icon: BookUser, tone: 'fuchsia' },
  'Other Info': { icon: Info, tone: 'blue', hint: 'Admission type, boarding, mess and hostel' },
  'Add Document': { icon: FileText, tone: 'purple' },
};

// Full class names are written out so Tailwind keeps them.
const STUDENT_SECTION_TONES: Record<string, { bar: string; head: string; chip: string; title: string }> = {
  indigo: { bar: 'bg-indigo-500', head: 'from-indigo-50', chip: 'bg-indigo-100 text-indigo-700', title: 'text-indigo-900' },
  sky: { bar: 'bg-sky-500', head: 'from-sky-50', chip: 'bg-sky-100 text-sky-700', title: 'text-sky-900' },
  amber: { bar: 'bg-amber-500', head: 'from-amber-50', chip: 'bg-amber-100 text-amber-700', title: 'text-amber-900' },
  teal: { bar: 'bg-teal-500', head: 'from-teal-50', chip: 'bg-teal-100 text-teal-700', title: 'text-teal-900' },
  violet: { bar: 'bg-violet-500', head: 'from-violet-50', chip: 'bg-violet-100 text-violet-700', title: 'text-violet-900' },
  rose: { bar: 'bg-rose-500', head: 'from-rose-50', chip: 'bg-rose-100 text-rose-700', title: 'text-rose-900' },
  pink: { bar: 'bg-pink-500', head: 'from-pink-50', chip: 'bg-pink-100 text-pink-700', title: 'text-pink-900' },
  orange: { bar: 'bg-orange-500', head: 'from-orange-50', chip: 'bg-orange-100 text-orange-700', title: 'text-orange-900' },
  emerald: { bar: 'bg-emerald-500', head: 'from-emerald-50', chip: 'bg-emerald-100 text-emerald-700', title: 'text-emerald-900' },
  red: { bar: 'bg-red-500', head: 'from-red-50', chip: 'bg-red-100 text-red-700', title: 'text-red-900' },
  cyan: { bar: 'bg-cyan-500', head: 'from-cyan-50', chip: 'bg-cyan-100 text-cyan-700', title: 'text-cyan-900' },
  lime: { bar: 'bg-lime-500', head: 'from-lime-50', chip: 'bg-lime-100 text-lime-700', title: 'text-lime-900' },
  fuchsia: { bar: 'bg-fuchsia-500', head: 'from-fuchsia-50', chip: 'bg-fuchsia-100 text-fuchsia-700', title: 'text-fuchsia-900' },
  blue: { bar: 'bg-blue-500', head: 'from-blue-50', chip: 'bg-blue-100 text-blue-700', title: 'text-blue-900' },
  purple: { bar: 'bg-purple-500', head: 'from-purple-50', chip: 'bg-purple-100 text-purple-700', title: 'text-purple-900' },
  slate: { bar: 'bg-slate-400', head: 'from-slate-50', chip: 'bg-slate-100 text-slate-700', title: 'text-slate-900' },
};

function StudentSection({ title, children }: { title: string; children: ReactNode }) {
  const style = STUDENT_SECTION_STYLES[title];
  const tone = STUDENT_SECTION_TONES[style?.tone || 'slate'];
  const Icon = style?.icon || Info;
  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
      <span className={`absolute inset-y-0 left-0 w-1.5 ${tone.bar}`} aria-hidden />
      <div className={`flex items-center gap-3 border-b border-slate-100 bg-gradient-to-r ${tone.head} to-white py-3 pl-6 pr-4`}>
        <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tone.chip}`}>
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <div>
          <h2 className={`text-[15px] font-bold ${tone.title}`}>{title}</h2>
          {style?.hint ? <p className="text-xs text-slate-500">{style.hint}</p> : null}
        </div>
      </div>
      <div className="p-4 pl-6 md:p-5 md:pl-7">{children}</div>
    </section>
  );
}

function StudentField({ label, children }: { label: string; children: ReactNode }) {
  const required = label.trim().endsWith('*');
  const text = required ? label.trim().slice(0, -1).trim() : label;
  return (
    <div>
      <label className={studentLabelClass}>
        {text}
        {required ? <span className="ml-0.5 text-rose-500">*</span> : null}
      </label>
      {children}
    </div>
  );
}

type StudentOperationProgress = {
  kind: 'import' | 'delete-all' | 'bulk-delete';
  status: 'running' | 'success' | 'error';
  title: string;
  phase: string;
  total: number;
  processed: number;
  successCount: number;
  failureCount: number;
  percent: number;
  unit: 'rows' | 'students' | 'bytes';
  detail: string;
};

const formatProgressMetric = (value: number, unit: StudentOperationProgress['unit']) => {
  if (unit !== 'bytes') return `${value}`;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
};

const formatPortalDate = (value?: string | null) => {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
};

function StudentOperationStatusCard({ progress }: { progress: StudentOperationProgress | null }) {
  if (!progress) return null;

  const remaining = Math.max(progress.total - progress.processed, 0);
  const toneClass =
    progress.status === 'success'
      ? 'border-emerald-200 bg-emerald-50'
      : progress.status === 'error'
        ? 'border-amber-200 bg-amber-50'
        : 'border-blue-200 bg-blue-50';
  const textClass =
    progress.status === 'success'
      ? 'text-emerald-700'
      : progress.status === 'error'
        ? 'text-amber-700'
        : 'text-blue-700';

  return (
    <div className={`mb-6 rounded-2xl border p-5 shadow-sm ${toneClass}`}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${progress.status === 'running' ? 'animate-spin' : ''} ${textClass}`} />
            <h3 className="text-base font-semibold text-slate-900">{progress.title}</h3>
          </div>
          <p className="mt-1 text-sm text-slate-600">{progress.phase}</p>
          <p className="mt-1 text-sm text-slate-500">{progress.detail}</p>
        </div>
        <div className="min-w-[220px] rounded-xl bg-white/80 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            <span>Progress</span>
            <span>{Math.round(progress.percent)}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                progress.status === 'success' ? 'bg-emerald-500' : progress.status === 'error' ? 'bg-amber-500' : 'bg-blue-600'
              }`}
              style={{ width: `${Math.max(6, Math.min(progress.percent, 100))}%` }}
            />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 text-sm text-slate-600">
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Total</p>
              <p className="font-semibold text-slate-900">{formatProgressMetric(progress.total, progress.unit)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Processed</p>
              <p className="font-semibold text-slate-900">{formatProgressMetric(progress.processed, progress.unit)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Remaining</p>
              <p className="font-semibold text-slate-900">{formatProgressMetric(remaining, progress.unit)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-slate-400">Success / Failed</p>
              <p className="font-semibold text-slate-900">
                {progress.successCount} / {progress.failureCount}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function StudentManagement() {
  const navigate = useNavigate();
  const location = useLocation();
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const user = useAuthStore((state) => state.user);
  const effectiveSchoolId = useEffectiveSchoolId();
  const isPlatformSuperAdmin = user?.role_key === 'platform_admin';
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const { students, setStudents, bumpStudentRefreshToken } = useAppStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBatch, setSelectedBatch] = useState('');
  const [batches, setBatches] = useState<Batch[]>([]);
  const [hostels, setHostels] = useState<Hostel[]>([]);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [importResult, setImportResult] = useState<StudentImportResponse | null>(null);
  const [deleteAllConfirm, setDeleteAllConfirm] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [message, setMessage] = useState('');
  const [operationProgress, setOperationProgress] = useState<StudentOperationProgress | null>(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Array<string | number>>([]);
  const [transferTargetBatch, setTransferTargetBatch] = useState('');
  const [transferringSelected, setTransferringSelected] = useState(false);
  const [transferringBatch, setTransferringBatch] = useState(false);
  const [sendHostelRequestOnSubmit, setSendHostelRequestOnSubmit] = useState(false);
  const [sendToEduPayOnSubmit, setSendToEduPayOnSubmit] = useState(false);
  const [studentParents, setStudentParents] = useState<ParentGuardianLink[]>([]);
  const [availableParents, setAvailableParents] = useState<ParentGuardianLink[]>([]);
  const [parentDirectoryLoading, setParentDirectoryLoading] = useState(false);
  const [selectedParentId, setSelectedParentId] = useState('');
  const [parentForm, setParentForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    relation_type: 'parent',
    address: '',
    is_primary: true,
    create_login: true,
  });
  const [parentActionLoading, setParentActionLoading] = useState(false);
  const [latestParentCredential, setLatestParentCredential] = useState<{ email: string; temporary_password: string } | null>(null);
  const [parentImportFile, setParentImportFile] = useState<File | null>(null);
  const [parentImporting, setParentImporting] = useState(false);
  const [parentImportResult, setParentImportResult] = useState<ParentLinkImportResult | null>(null);
  const [studentPortalAccess, setStudentPortalAccess] = useState<PortalAccessStatus | null>(null);
  const [studentPortalLoading, setStudentPortalLoading] = useState(false);
  const [studentPortalActionLoading, setStudentPortalActionLoading] = useState(false);
  const [studentPortalCredentials, setStudentPortalCredentials] = useState<BulkPortalCredentialRow[]>([]);
  const [parentPortalMap, setParentPortalMap] = useState<Record<string, PortalAccessStatus>>({});
  const [parentPortalLoadingMap, setParentPortalLoadingMap] = useState<Record<string, boolean>>({});

  // Modal states
  const [showModal, setShowModal] = useState(() => location.hash === '#add');
  const [editStudent, setEditStudent] = useState<Student | null>(null);
  const [studentForm, setStudentForm] = useState<StudentFormState>(studentInitialForm);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [studentPhotoPreviewUrl, setStudentPhotoPreviewUrl] = useState('');
  const [studentPhotoDataUrl, setStudentPhotoDataUrl] = useState('');
  const [studentDocuments, setStudentDocuments] = useState<StudentDocument[]>([]);
  // A new photo to upload on save, or the saved photo to remove on save.
  const [studentPhotoFile, setStudentPhotoFile] = useState<File | null>(null);
  const [studentPhotoRemoved, setStudentPhotoRemoved] = useState(false);
  const [savedStudentDocuments, setSavedStudentDocuments] = useState<StudentSavedDocument[]>([]);
  const [removingDocumentId, setRemovingDocumentId] = useState<string | null>(null);
  const [studentCameraOpen, setStudentCameraOpen] = useState(false);
  const [studentCameraError, setStudentCameraError] = useState('');
  const [sessionOptions, setSessionOptions] = useState<string[]>(DEFAULT_SESSION_OPTIONS);
  const [newSessionValue, setNewSessionValue] = useState('');
  const studentPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const studentDocumentInputRef = useRef<HTMLInputElement | null>(null);
  const studentVideoRef = useRef<HTMLVideoElement | null>(null);
  const studentCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const studentMediaStreamRef = useRef<MediaStream | null>(null);
  const importSectionRef = useRef<HTMLDivElement | null>(null);
  const directorySectionRef = useRef<HTMLDivElement | null>(null);
  const studentImportInputRef = useRef<HTMLInputElement | null>(null);
  const parentImportInputRef = useRef<HTMLInputElement | null>(null);
  const skipNextAddAutoOpenRef = useRef(false);
  const operationProgressTimerRef = useRef<number | null>(null);
  const isDedicatedAddView = location.hash === '#add';

  const clearOperationProgressTimer = () => {
    if (operationProgressTimerRef.current !== null) {
      window.clearTimeout(operationProgressTimerRef.current);
      operationProgressTimerRef.current = null;
    }
  };

  const scheduleOperationProgressReset = () => {
    clearOperationProgressTimer();
    operationProgressTimerRef.current = window.setTimeout(() => {
      setOperationProgress(null);
      operationProgressTimerRef.current = null;
    }, OPERATION_STATUS_AUTO_HIDE_MS);
  };

  const isAxiosTimeoutError = (error: any) =>
    error?.code === 'ECONNABORTED' || String(error?.message || '').toLowerCase().includes('timeout');

  useEffect(() => {
    if (!canRunRequests) return;
    loadStudents(false);
    loadBatches();
    loadHostels();
  }, [canRunRequests, effectiveSchoolId]);

  useEffect(() => {
    const state = location.state as
      | {
          directoryEditStudent?: Student;
          directoryEditDetails?: Partial<EduPayAdmissionSnapshot>;
        }
      | undefined;

    if (location.hash === '#add') {
      if (skipNextAddAutoOpenRef.current) {
        skipNextAddAutoOpenRef.current = false;
        return;
      }
      if (state?.directoryEditStudent) return;
      openAddModal();
      return;
    }

    if (location.hash === '#bulk-upload') {
      setShowModal(false);
      setEditStudent(null);
      resetStudentForm();
      setTimeout(() => importSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
      return;
    }

    if (location.hash === '#directory') {
      setShowModal(false);
      setEditStudent(null);
      resetStudentForm();
      setTimeout(() => directorySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    }
  }, [location.hash, location.state]);

  useEffect(() => {
    return () => {
      if (studentPhotoPreviewUrl) {
        URL.revokeObjectURL(studentPhotoPreviewUrl);
      }
      studentDocuments.forEach((document) => URL.revokeObjectURL(document.previewUrl));
      if (studentMediaStreamRef.current) {
        studentMediaStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      clearOperationProgressTimer();
    };
  }, [studentPhotoPreviewUrl, studentDocuments]);

  useEffect(() => {
    const hasBlockingOperation = uploading || deletingAll || transferringSelected || transferringBatch || isSubmitting;
    if (!hasBlockingOperation) return undefined;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [uploading, deletingAll, transferringSelected, transferringBatch, isSubmitting]);

  useEffect(() => {
    if (!studentForm.dob) {
      if (studentForm.ageAsOfToday) {
        setStudentForm((current) => ({ ...current, ageAsOfToday: '' }));
      }
      return;
    }

    const nextAge = calculateAgeAsOfToday(studentForm.dob);
    if (nextAge !== studentForm.ageAsOfToday) {
      setStudentForm((current) => ({ ...current, ageAsOfToday: nextAge }));
    }
  }, [studentForm.dob, studentForm.ageAsOfToday]);

  // force: read again from the server (after a change the 5-minute list cache is out of date).
  const loadStudents = async (force = true) => {
    setStudentsLoading(true);
    try {
      const rawStudents = await useRefDataStore.getState().getStudents(effectiveSchoolId, force);
      const normalizedStudents = Array.isArray(rawStudents) ? rawStudents.map(normalizeStudent) : [];
      setStudents(normalizedStudents);
      const sessions = normalizedStudents
        .map((student) => (typeof student?.academic_session === 'string' ? student.academic_session.trim() : ''))
        .filter(Boolean);
      setSessionOptions(Array.from(new Set([...DEFAULT_SESSION_OPTIONS, ...sessions])).sort((a, b) => a.localeCompare(b)));
      return normalizedStudents;
    } catch (error) {
      console.error('Failed to load students:', error);
      return [];
    } finally {
      setStudentsLoading(false);
    }
  };

  const loadHostels = async () => {
    try {
      const response = await apiService.listHostels(effectiveSchoolId);
      setHostels(response.data);
    } catch (error) {
      console.error('Failed to load hostels:', error);
      setHostels([]);
    }
  };

  const loadBatches = async () => {
    try {
      const batches = await useRefDataStore.getState().getBatches(effectiveSchoolId);
      setBatches(batches);
    } catch (error) {
      console.error('Failed to load batches:', error);
    }
  };

  const loadParentDirectory = async (search?: string) => {
    try {
      setParentDirectoryLoading(true);
      const response = await apiService.listParentDirectory({ search, limit: 200 });
      setAvailableParents(response.data || []);
    } catch (error) {
      console.error('Failed to load parent directory:', error);
      setAvailableParents([]);
    } finally {
      setParentDirectoryLoading(false);
    }
  };

  const loadStudentParents = async (studentId: string | number) => {
    try {
      const response = await apiService.listStudentParents(studentId);
      const links = response.data || [];
      setStudentParents(links);
      if (links.length) {
        void loadParentPortalAccessForLinks(links);
      } else {
        setParentPortalMap({});
      }
    } catch (error) {
      console.error('Failed to load linked parents:', error);
      setStudentParents([]);
      setParentPortalMap({});
    }
  };

  const loadStudentPortalAccess = async (studentId: string | number) => {
    try {
      setStudentPortalLoading(true);
      const response = await apiService.getStudentPortalAccess(studentId);
      setStudentPortalAccess(response.data);
    } catch (error) {
      console.error('Failed to load student portal access:', error);
      setStudentPortalAccess(null);
    } finally {
      setStudentPortalLoading(false);
    }
  };

  const loadParentPortalAccessForLinks = async (links: ParentGuardianLink[]) => {
    const guardianIds = links
      .map((parent) => String(parent.guardian_id || parent.id || '').trim())
      .filter(Boolean);
    if (!guardianIds.length) {
      setParentPortalMap({});
      return;
    }
    setParentPortalLoadingMap(
      guardianIds.reduce<Record<string, boolean>>((accumulator, guardianId) => {
        accumulator[guardianId] = true;
        return accumulator;
      }, {}),
    );
    try {
      const entries = await Promise.all(
        guardianIds.map(async (guardianId) => {
          try {
            const response = await apiService.getParentPortalAccess(guardianId);
            return [guardianId, response.data] as const;
          } catch (error) {
            console.error('Failed to load parent portal access:', guardianId, error);
            return [guardianId, null] as const;
          }
        }),
      );
      setParentPortalMap(
        entries.reduce<Record<string, PortalAccessStatus>>((accumulator, [guardianId, access]) => {
          if (access) {
            accumulator[guardianId] = access;
          }
          return accumulator;
        }, {}),
      );
    } finally {
      setParentPortalLoadingMap({});
    }
  };

  const downloadPortalCredentialsWorkbook = async (rows: BulkPortalCredentialRow[]) => {
    if (!rows.length) {
      setMessage('No credentials available to export.');
      return;
    }
    const response = await apiService.exportPortalCredentials(rows as unknown as Array<Record<string, unknown>>);
    const blob = response.data instanceof Blob ? response.data : new Blob([response.data]);
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'portal-credentials.xlsx';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.URL.revokeObjectURL(url);
  };

  const handleStudentPortalAction = async (
    action: 'create' | 'reset' | 'enable' | 'disable' | 'force_logout',
  ) => {
    if (!editStudent) return;
    try {
      setStudentPortalActionLoading(true);
      if (action === 'create') {
        const response = await apiService.createStudentPortalLogin(editStudent.id);
        setStudentPortalAccess(response.data);
        const temporaryPassword = String(response.data.temporary_password || '').trim();
        setStudentPortalCredentials(
          temporaryPassword
            ? [
                {
                  student_name: getStudentFullName(editStudent),
                  roll_number: String(editStudent.roll_number || ''),
                  username: response.data.username || String(editStudent.roll_number || ''),
                  login_email: response.data.login_email,
                  temporary_password: temporaryPassword,
                },
              ]
            : [],
        );
        setMessage('Student portal login created successfully.');
      } else if (action === 'reset') {
        const response = await apiService.resetStudentPortalPassword(editStudent.id);
        setStudentPortalAccess(response.data);
        const temporaryPassword = String(response.data.temporary_password || '').trim();
        setStudentPortalCredentials(
          temporaryPassword
            ? [
                {
                  student_name: getStudentFullName(editStudent),
                  roll_number: String(editStudent.roll_number || ''),
                  username: response.data.username || String(editStudent.roll_number || ''),
                  login_email: response.data.login_email,
                  temporary_password: temporaryPassword,
                },
              ]
            : [],
        );
        setMessage('Student password reset completed.');
      } else if (action === 'enable') {
        await apiService.enableStudentPortalLogin(editStudent.id);
        await loadStudentPortalAccess(editStudent.id);
        setMessage('Student portal login enabled.');
      } else if (action === 'disable') {
        await apiService.disableStudentPortalLogin(editStudent.id);
        await loadStudentPortalAccess(editStudent.id);
        setMessage('Student portal login disabled.');
      } else if (action === 'force_logout') {
        await apiService.forceLogoutStudentPortal(editStudent.id);
        await loadStudentPortalAccess(editStudent.id);
        setMessage('Student was logged out from all active devices.');
      }
    } catch (error: any) {
      console.error('Failed to process student portal action:', error);
      setMessage(error?.response?.data?.detail || 'Student portal action failed.');
    } finally {
      setStudentPortalActionLoading(false);
    }
  };

  const handleParentPortalAction = async (
    guardianId: string,
    action: 'create' | 'reset' | 'enable' | 'disable' | 'force_logout',
  ) => {
    try {
      setParentActionLoading(true);
      if (action === 'create') {
        const response = await apiService.createParentPortalLogin(guardianId);
        setParentPortalMap((current) => ({ ...current, [guardianId]: response.data }));
        setLatestParentCredential(
          response.data.temporary_password
            ? {
                email: response.data.login_email || response.data.username || '',
                temporary_password: response.data.temporary_password,
              }
            : null,
        );
        setMessage('Parent portal login created.');
      } else if (action === 'reset') {
        const response = await apiService.resetParentPortalPassword(guardianId);
        setParentPortalMap((current) => ({ ...current, [guardianId]: response.data }));
        setLatestParentCredential(
          response.data.temporary_password
            ? {
                email: response.data.login_email || response.data.username || '',
                temporary_password: response.data.temporary_password,
              }
            : null,
        );
        setMessage('Parent password reset completed.');
      } else if (action === 'enable') {
        await apiService.enableParentPortalLogin(guardianId);
        await loadParentPortalAccessForLinks(studentParents);
        setMessage('Parent portal login enabled.');
      } else if (action === 'disable') {
        await apiService.disableParentPortalLogin(guardianId);
        await loadParentPortalAccessForLinks(studentParents);
        setMessage('Parent portal login disabled.');
      } else if (action === 'force_logout') {
        await apiService.forceLogoutParentPortal(guardianId);
        await loadParentPortalAccessForLinks(studentParents);
        setMessage('Parent was logged out from all devices.');
      }
    } catch (error: any) {
      console.error('Failed to process parent portal action:', error);
      setMessage(error?.response?.data?.detail || 'Parent portal action failed.');
    } finally {
      setParentActionLoading(false);
    }
  };

  const handleBulkGeneratePortalAccounts = async (scope: 'selected' | 'batch' | 'school') => {
    try {
      const payload: { student_ids?: Array<string | number>; batch_id?: string | number } = {};
      if (scope === 'selected') {
        if (!selectedStudentIds.length) {
          setMessage('Select at least one student first.');
          return;
        }
        payload.student_ids = selectedStudentIds;
      }
      if (scope === 'batch') {
        if (!selectedBatch) {
          setMessage('Choose a source batch first.');
          return;
        }
        const matchedBatch = batches.find((batch) => batch.name === selectedBatch);
        if (!matchedBatch?.id) {
          setMessage('Selected batch could not be resolved to a managed batch record.');
          return;
        }
        payload.batch_id = matchedBatch.id;
      }
      setStudentPortalActionLoading(true);
      const response = await apiService.bulkGenerateStudentPortalAccounts(payload);
      setStudentPortalCredentials(response.data.credentials || []);
      setMessage(`Generated ${response.data.count} student portal account(s).`);
    } catch (error: any) {
      console.error('Failed to bulk generate student portal accounts:', error);
      setMessage(error?.response?.data?.detail || 'Bulk portal generation failed.');
    } finally {
      setStudentPortalActionLoading(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const response = await apiService.downloadStudentTemplate();
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data]);
      if (!blob.size) {
        throw new Error('Template response is empty.');
      }
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'student_data_template.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Failed to download template:', error);
      alert('The template could not be downloaded. Please try again.');
    }
  };

  const handleFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.name.toLowerCase().endsWith('.xlsx')) {
        setMessage('Please choose an Excel file saved as .xlsx.');
        setUploadedFile(null);
        e.target.value = '';
        return;
      }
      setUploadedFile(file);
      setImportResult(null);
      setMessage('');
    }
  };

  const handleChooseImportFile = () => {
    studentImportInputRef.current?.click();
  };

  const handleImportDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setMessage('Please drop an Excel file saved as .xlsx.');
      setUploadedFile(null);
      return;
    }

    setUploadedFile(file);
    setImportResult(null);
    setMessage('');
  };

  const handleImportStudents = async () => {
    if (!uploadedFile) return;

    clearOperationProgressTimer();
    setUploading(true);
    setOperationProgress({
      kind: 'import',
      status: 'running',
      title: 'Student import in progress',
      phase: 'Uploading Excel file',
      total: uploadedFile.size || 0,
      processed: 0,
      successCount: 0,
      failureCount: 0,
      percent: 0,
      unit: 'bytes',
      detail: 'Sending the file. The student list refreshes as soon as it is done.',
    });
    try {
      const formData = new FormData();
      formData.append('file', uploadedFile);
      const response = await apiService.importStudents(formData, undefined, (progressEvent) => {
        const total = progressEvent.total || uploadedFile.size || 0;
        const loaded = progressEvent.loaded || 0;
        const percent = total > 0 ? Math.round((loaded / total) * 100) : 0;
        setOperationProgress((current) =>
          current
            ? {
                ...current,
                total,
                processed: loaded,
                percent,
                phase: total > 0 && loaded >= total ? 'Processing large Excel file on server' : current.phase,
                detail:
                  total > 0 && loaded >= total
                    ? 'File sent. The server is now saving the students; a large file can take a minute.'
                    : current.detail,
              }
            : current,
        );
      });
      setImportResult(response.data);
      // Every skipped row also has an entry in errors, so errors alone covers all rows not imported.
      const totalRows = response.data.imported_count + response.data.errors.length;
      setOperationProgress({
        kind: 'import',
        status: response.data.errors.length > 0 ? 'error' : 'running',
        title: 'Student import in progress',
        phase: 'Refreshing student table',
        total: totalRows,
        processed: totalRows,
        successCount: response.data.imported_count,
        failureCount: response.data.errors.length,
        percent: 92,
        unit: 'rows',
        detail: 'Import finished. Refreshing the student list.',
      });
      setSearchTerm('');
      setSelectedBatch('');
      await loadStudents();
      bumpStudentRefreshToken();
      if (response.data.imported_count > 0) {
        setUploadedFile(null);
      }
      setMessage(
        response.data.errors.length > 0
          ? `Imported ${response.data.imported_count} students. ${response.data.errors.length} rows were not imported — see the list below.`
          : `Imported ${response.data.imported_count} students.`
      );
      setOperationProgress({
        kind: 'import',
        status: response.data.errors.length > 0 ? 'error' : 'success',
        title: 'Student import completed',
        phase: response.data.errors.length > 0 ? 'Completed with warnings' : 'Completed successfully',
        total: totalRows,
        processed: totalRows,
        successCount: response.data.imported_count,
        failureCount: response.data.errors.length,
        percent: 100,
        unit: 'rows',
        detail: `${response.data.imported_count} imported, ${response.data.errors.length} not imported.`,
      });
      scheduleOperationProgressReset();
    } catch (error: any) {
      console.error('Import failed:', error);
      const isTimeout = isAxiosTimeoutError(error);
      setImportResult({
        imported_count: 0,
        skipped_count: 0,
        errors: [{
          error: isTimeout
            ? 'The browser stopped waiting, but the server may still have finished. The student list has been refreshed.'
            : error.response?.data?.detail || 'Import failed',
        }],
        message: 'Import error'
      });
      if (isTimeout) {
        await loadStudents();
        bumpStudentRefreshToken();
      }
      setMessage(
        isTimeout
          ? 'The import took too long for the browser. The server may still have finished; the student list has been refreshed.'
          : error.response?.data?.detail || 'Import failed'
      );
      setOperationProgress({
        kind: 'import',
        status: 'error',
        title: isTimeout ? 'Student import taking longer than expected' : 'Student import failed',
        phase: isTimeout ? 'Browser timeout reached' : 'Import stopped',
        total: uploadedFile.size || 0,
        processed: uploadedFile.size || 0,
        successCount: 0,
        failureCount: 1,
        percent: 100,
        unit: 'bytes',
        detail: isTimeout
          ? 'The server took longer than expected. Check the student list before uploading the same file again.'
          : error.response?.data?.detail || 'The import did not finish.',
      });
      scheduleOperationProgressReset();
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteAllStudents = async () => {
    if (!deleteAllConfirm) return;

    clearOperationProgressTimer();
    setDeletingAll(true);
    const totalStudents = students.length;
    setOperationProgress({
      kind: 'delete-all',
      status: 'running',
      title: 'Delete all students in progress',
      phase: 'Deleting records on server',
      total: totalStudents,
      processed: 0,
      successCount: 0,
      failureCount: 0,
      percent: 15,
      unit: 'students',
      detail: 'Bulk delete request chal rahi hai. Complete hote hi table refresh hoga.',
    });
    try {
      const response = await apiService.deleteAllStudents(true); // is_admin=true
      if (response.data?.mode === 'approval_required') {
        setDeleteAllConfirm(false);
        setMessage(response.data?.message || 'Delete all students request bhej di gayi hai.');
        setOperationProgress({
          kind: 'delete-all',
          status: 'success',
          title: 'Delete all students request created',
          phase: 'Awaiting Super Admin approval',
          total: totalStudents,
          processed: 0,
          successCount: 0,
          failureCount: 0,
          percent: 100,
          unit: 'students',
          detail: response.data?.message || 'Bulk delete request create ho gayi hai.',
        });
        scheduleOperationProgressReset();
        return;
      }
      setStudents([]);
      setSearchTerm('');
      setSelectedBatch('');
      setSelectedStudentIds([]);
      setOperationProgress({
        kind: 'delete-all',
        status: 'running',
        title: 'Delete all students in progress',
        phase: 'Refreshing empty table',
        total: totalStudents,
        processed: totalStudents,
        successCount: totalStudents,
        failureCount: 0,
        percent: 100,
        unit: 'students',
        detail: 'Delete successful. Local table immediately clear kar diya gaya hai.',
      });
      bumpStudentRefreshToken();
      setDeleteAllConfirm(false);
      setMessage('All students deleted successfully');
      setOperationProgress({
        kind: 'delete-all',
        status: 'success',
        title: 'Delete all students completed',
        phase: 'Completed successfully',
        total: totalStudents,
        processed: totalStudents,
        successCount: totalStudents,
        failureCount: 0,
        percent: 100,
        unit: 'students',
        detail: `${totalStudents} student records removed and table refreshed.`,
      });
      scheduleOperationProgressReset();
    } catch (error: any) {
      console.error('Failed to delete all students:', error);
      setMessage(error?.response?.data?.detail || 'Failed to delete all students');
      setOperationProgress({
        kind: 'delete-all',
        status: 'error',
        title: 'Delete all students failed',
        phase: 'Delete stopped',
        total: totalStudents,
        processed: 0,
        successCount: 0,
        failureCount: totalStudents || 1,
        percent: 100,
        unit: 'students',
        detail: error?.response?.data?.detail || 'Bulk delete request complete nahi ho paayi.',
      });
      scheduleOperationProgressReset();
    } finally {
      setDeletingAll(false);
    }
  };

  const updateStudentField = <K extends keyof StudentFormState>(key: K, value: StudentFormState[K]) => {
    setStudentForm((current) => {
      const next = { ...current, [key]: value };
      if (key === 'dob') {
        next.ageAsOfToday = calculateAgeAsOfToday(String(value));
      }
      return next;
    });
  };

  const stopStudentCamera = () => {
    if (studentMediaStreamRef.current) {
      studentMediaStreamRef.current.getTracks().forEach((track) => track.stop());
      studentMediaStreamRef.current = null;
    }
    setStudentCameraOpen(false);
  };

  const resetStudentForm = () => {
    stopStudentCamera();
    setStudentForm(studentInitialForm);
    setSessionOptions(DEFAULT_SESSION_OPTIONS);
    setNewSessionValue('');
    if (studentPhotoPreviewUrl) {
      URL.revokeObjectURL(studentPhotoPreviewUrl);
    }
    setStudentPhotoPreviewUrl('');
    setStudentPhotoDataUrl('');
    studentDocuments.forEach((document) => URL.revokeObjectURL(document.previewUrl));
    setStudentDocuments([]);
    setStudentPhotoFile(null);
    setStudentPhotoRemoved(false);
    setSavedStudentDocuments([]);
    setStudentCameraError('');
  };

  const handleStudentPhotoSelected = (file: File | null) => {
    if (!file) return;
    if (studentPhotoPreviewUrl) {
      URL.revokeObjectURL(studentPhotoPreviewUrl);
    }
    const nextPreviewUrl = URL.createObjectURL(file);
    setStudentPhotoPreviewUrl(nextPreviewUrl);
    setStudentPhotoFile(file);
    setStudentPhotoRemoved(false);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setStudentPhotoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
    setStudentCameraError('');
  };

  const handleStudentPhotoInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] || null;
    handleStudentPhotoSelected(file);
    event.target.value = '';
  };

  const handleStudentCourseChange = (value: StudentCourse) => {
    let nextProgram: StudentProgram = '';

    if (value === 'neet') nextProgram = 'medical';
    if (value === 'jee_main' || value === 'advance') nextProgram = 'non_medical';

    setStudentForm((current) => ({
      ...current,
      course: value,
      program: nextProgram || (value === 'ssb' ? current.program : ''),
      managedBatch: '',
      className: '',
      section: '',
    }));
  };

  const handleAddSessionOption = () => {
    const cleanedSession = newSessionValue.trim();
    if (!cleanedSession) return;
    setSessionOptions((current) => Array.from(new Set([...current, cleanedSession])).sort((a, b) => a.localeCompare(b)));
    updateStudentField('academicYear', cleanedSession);
    setNewSessionValue('');
  };

  const handleStudentProgramChange = (value: StudentProgram) => {
    setStudentForm((current) => ({
      ...current,
      program: value,
      managedBatch: '',
      className: '',
      section: '',
    }));
  };

  const handleManagedBatchChange = (value: string) => {
    setStudentForm((current) => ({
      ...current,
      managedBatch: value,
    }));
  };

  const handleStudentDocumentInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    const nextDocuments = files.map((file, index) => ({
      id: `${file.name}-${file.size}-${Date.now()}-${index}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setStudentDocuments((current) => [...current, ...nextDocuments]);
    event.target.value = '';
  };

  const handleRemoveStudentDocument = (documentId: string) => {
    setStudentDocuments((current) => {
      const target = current.find((item) => item.id === documentId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return current.filter((item) => item.id !== documentId);
    });
  };

  const handlePreviewStudentDocument = (document: StudentDocument) => {
    window.open(document.previewUrl, '_blank', 'noopener,noreferrer');
  };

  const handleOpenStudentCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setStudentCameraError('This browser cannot use the camera.');
      return;
    }

    try {
      setStudentCameraError('');
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      studentMediaStreamRef.current = stream;
      setStudentCameraOpen(true);

      setTimeout(() => {
        if (studentVideoRef.current) {
          studentVideoRef.current.srcObject = stream;
          void studentVideoRef.current.play();
        }
      }, 0);
    } catch {
      setStudentCameraError('The camera could not be opened. Allow camera access and try again.');
    }
  };

  const handleCaptureStudentPhoto = () => {
    const video = studentVideoRef.current;
    const canvas = studentCanvasRef.current;
    if (!video || !canvas) return;

    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const capturedFile = new File([blob], `student-photo-${Date.now()}.png`, { type: 'image/png' });
      handleStudentPhotoSelected(capturedFile);
      stopStudentCamera();
    }, 'image/png');
  };

  const openAddModal = () => {
    void loadBatches();
    void loadParentDirectory();
    setEditStudent(null);
    setSendHostelRequestOnSubmit(false);
    setSendToEduPayOnSubmit(false);
    setStudentParents([]);
    setStudentPortalAccess(null);
    setParentPortalMap({});
    setStudentPortalCredentials([]);
    setSelectedParentId('');
    setLatestParentCredential(null);
    resetStudentForm();
    setShowModal(true);
  };

  const closeStudentForm = () => {
    setShowModal(false);
    setSendHostelRequestOnSubmit(false);
    setSendToEduPayOnSubmit(false);
    setStudentParents([]);
    setStudentPortalAccess(null);
    setParentPortalMap({});
    setStudentPortalCredentials([]);
    setSelectedParentId('');
    setLatestParentCredential(null);
    resetStudentForm();
    if (isDedicatedAddView) {
      navigate('/students/directory');
    }
  };

  const openEditModal = (student: Student) => {
    openEditModalWithDetails(student);
  };

  const openEditModalWithDetails = (student: Student, details?: Partial<EduPayAdmissionSnapshot>) => {
    void loadBatches();
    void loadParentDirectory();
    void loadStudentParents(student.id);
    void loadStudentPortalAccess(student.id);
    setEditStudent(student);
    const currentBatchLabel = getStudentBatchLabel(student);
    const [parsedClassName = '', parsedSection = ''] = currentBatchLabel.split('|').map((item) => item.trim());
    const nameParts = getStudentFullName(student).split(/\s+/);
    const currentBatchName = details?.managedBatch || currentBatchLabel || '';
    const matchedBatchRecord = batches.find(
      (batch) => batch.category !== 'class' && batch.name.trim().toLowerCase() === currentBatchName.trim().toLowerCase(),
    );
    const inferredCourse = inferStudentCourseFromBatch(matchedBatchRecord || currentBatchName);
    const inferredProgram =
      detectStudentProgramFromBatch(matchedBatchRecord || currentBatchName) || deriveProgramFromCourse(inferredCourse);
    const savedPhoto = (student.photoDataUrl as string) || '';
    const savedSession = student.academic_session || '';
    setStudentForm({
      ...studentInitialForm,
      admissionId: details?.admissionId || '',
      academicYear: details?.academicYear || savedSession || studentInitialForm.academicYear,
      course: details?.course || inferredCourse,
      program: details?.program || inferredProgram,
      managedBatch: currentBatchName,
      firstName: details?.firstName || nameParts[0] || '',
      middleName: details?.middleName || (nameParts.length > 2 ? nameParts.slice(1, -1).join(' ') : ''),
      lastName: details?.lastName || (nameParts.length > 1 ? nameParts[nameParts.length - 1] : ''),
      localName: details?.localName || details?.identifier || '',
      ageAsOfToday: details?.ageAsOfToday || calculateAgeAsOfToday(details?.dob || ''),
      dob: details?.dob || '',
      rollNumber: details?.rollNumber || student.roll_number,
      fatherName: details?.fatherName || student.father_name || '',
      fatherMobile: details?.fatherMobile || '',
      fatherOccupation: details?.fatherOccupation || '',
      motherName: details?.motherName || '',
      motherMobile: details?.motherMobile || '',
      motherOccupation: details?.motherOccupation || '',
      className: details?.className || (student.class_name as string) || parsedClassName,
      section: details?.section || (student.section as string) || parsedSection,
      email: details?.email || student.email || '',
      phone: details?.phone || student.phone || '',
      gender: details?.gender || '',
      admissionDate: details?.admissionDate || studentInitialForm.admissionDate,
      feeSchedule: details?.feeSchedule || '',
      tcNumber: details?.tcNumber || '',
      previousSchool: details?.previousSchool || '',
      previousExam: details?.previousExam || '',
      previousBoard: details?.previousBoard || '',
      previousPercentage: details?.previousPercentage || '',
      previousTotalMarks: details?.previousTotalMarks || '',
      previousAverage: details?.previousAverage || '',
      category: details?.category || '',
      subCategory: details?.subCategory || '',
      siblingName: details?.siblingName || '',
      siblingSchool: details?.siblingSchool || '',
      guardianName: details?.guardianName || '',
      guardianRelation: details?.guardianRelation || '',
      guardianMobile: details?.guardianMobile || '',
      guardianAddress: details?.guardianAddress || '',
      emergencyName: details?.emergencyName || '',
      emergencyMobile: details?.emergencyMobile || '',
      priorityContact: details?.priorityContact || studentInitialForm.priorityContact,
      address1: details?.address1 || '',
      address2: details?.address2 || '',
      city: details?.city || '',
      state: details?.state || '',
      country: details?.country || studentInitialForm.country,
      pincode: details?.pincode || '',
      region: details?.region || '',
      referenceName: (student.reference_name as string) || '',
      referenceNumber: (student.reference_number as string) || '',
      referenceRemark: (student.reference_remark as string) || '',
      admissionType: details?.admissionType || studentInitialForm.admissionType,
      specialNeeds: details?.specialNeeds || student.special_needs || '',
      boardingType: details?.boardingType || (student.boarding_type as string) || '',
      pickupEnabled: Boolean(details?.pickupEnabled),
      dropEnabled: Boolean(details?.dropEnabled),
      transportMonth: details?.transportMonth || studentInitialForm.transportMonth,
      transportRoute: details?.transportRoute || '',
      transportStop: details?.transportStop || '',
      availingMessFacility: details?.availingMessFacility || studentInitialForm.availingMessFacility,
      hostelRequired: Boolean(student.hostel_required),
      preferredHostelId: student.preferred_hostel_id ? String(student.preferred_hostel_id) : '',
      hostelRequestNote: (student.hostel_notes as string) || '',
      ...(studentDetailsToForm(student.details) as Partial<StudentFormState>),
    });
    if (savedSession) {
      setSessionOptions((current) => Array.from(new Set([...current, savedSession])).sort((a, b) => a.localeCompare(b)));
    }
    setStudentPhotoPreviewUrl(savedPhoto);
    setStudentPhotoDataUrl(savedPhoto);
    setStudentDocuments([]);
    setStudentPhotoFile(null);
    setStudentPhotoRemoved(false);
    setSavedStudentDocuments([]);
    apiService
      .getStudentFiles(student.id, effectiveSchoolId)
      .then((response) => {
        if (response.data.photo_url) setStudentPhotoPreviewUrl(response.data.photo_url);
        setSavedStudentDocuments(response.data.documents || []);
      })
      .catch(() => undefined);
    setSelectedParentId('');
    setLatestParentCredential(null);
    setShowModal(true);
  };

  useEffect(() => {
    const state = location.state as
      | {
          directoryEditStudent?: Student;
          directoryEditDetails?: Partial<EduPayAdmissionSnapshot>;
        }
      | undefined;

    if (!state?.directoryEditStudent) return;

    openEditModalWithDetails(state.directoryEditStudent, state.directoryEditDetails);
    skipNextAddAutoOpenRef.current = true;
    navigate({ pathname: location.pathname, hash: location.hash }, { replace: true, state: null });
  }, [location.state, location.pathname, location.hash, navigate]);

  const handleDeleteStudent = async (id: string | number) => {
    if (!confirm('Are you sure you want to delete this student?')) return;
    try {
      await apiService.deleteStudent(id);
      setStudents(students.filter((student) => String(student.id) !== String(id)));
      setSelectedStudentIds((current) => current.filter((studentId) => String(studentId) !== String(id)));
      setMessage('Student deleted successfully');
      bumpStudentRefreshToken();
    } catch (error: any) {
      console.error('Failed to delete student:', error);
      setMessage(error?.response?.data?.detail || 'Failed to delete student');
    }
  };

  const handleParentImportFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setMessage('Please select a valid parent import Excel file (.xlsx)');
      setParentImportFile(null);
      event.target.value = '';
      return;
    }
    setParentImportFile(file);
    setParentImportResult(null);
  };

  const handleImportParents = async () => {
    if (!parentImportFile) return;
    try {
      setParentImporting(true);
      const response = await apiService.importParentLinks(parentImportFile);
      setParentImportResult(response.data);
      setMessage(
        `Parent import completed. Created ${response.data.created_count} accounts, linked ${response.data.linked_count}, skipped ${response.data.skipped_count}.`
      );
      await loadParentDirectory();
    } catch (error: any) {
      console.error('Failed to import parent links:', error);
      setMessage(error?.response?.data?.detail || 'Failed to import parent links');
    } finally {
      setParentImporting(false);
    }
  };

  const handleLinkExistingParent = async () => {
    if (!editStudent || !selectedParentId) {
      setMessage('Select a parent to link first.');
      return;
    }
    try {
      setParentActionLoading(true);
      const response = await apiService.createOrLinkStudentParent(editStudent.id, {
        guardian_id: selectedParentId,
        is_primary: parentForm.is_primary,
        can_receive_notifications: true,
        create_login: true,
      });
      setLatestParentCredential(
        response.data.temporary_password
          ? {
              email: response.data.email || '',
              temporary_password: response.data.temporary_password,
            }
          : null,
      );
      await loadStudentParents(editStudent.id);
      await loadParentDirectory();
      setSelectedParentId('');
      setMessage('Existing parent linked successfully.');
    } catch (error: any) {
      console.error('Failed to link existing parent:', error);
      setMessage(error?.response?.data?.detail || 'Failed to link existing parent');
    } finally {
      setParentActionLoading(false);
    }
  };

  const handleCreateAndLinkParent = async () => {
    if (!editStudent) {
      setMessage('Save the student first, then create and link a parent.');
      return;
    }
    if (!parentForm.full_name.trim()) {
      setMessage('Parent name is required.');
      return;
    }
    try {
      setParentActionLoading(true);
      const response = await apiService.createOrLinkStudentParent(editStudent.id, {
        full_name: parentForm.full_name.trim(),
        email: parentForm.email.trim() || undefined,
        phone: parentForm.phone.trim() || undefined,
        relation_type: parentForm.relation_type,
        address: parentForm.address.trim() || undefined,
        is_primary: parentForm.is_primary,
        can_receive_notifications: true,
        create_login: parentForm.create_login,
      });
      setLatestParentCredential(
        response.data.temporary_password
          ? {
              email: response.data.email || '',
              temporary_password: response.data.temporary_password,
            }
          : null,
      );
      await loadStudentParents(editStudent.id);
      await loadParentDirectory();
      setParentForm({
        full_name: '',
        email: '',
        phone: '',
        relation_type: 'parent',
        address: '',
        is_primary: false,
        create_login: true,
      });
      setMessage('Parent account created and linked successfully.');
    } catch (error: any) {
      console.error('Failed to create and link parent:', error);
      setMessage(error?.response?.data?.detail || 'Failed to create and link parent');
    } finally {
      setParentActionLoading(false);
    }
  };

  const handleUnlinkParent = async (guardianId: string) => {
    if (!editStudent) return;
    if (!confirm('Unlink this parent from the student?')) return;
    try {
      setParentActionLoading(true);
      await apiService.unlinkStudentParent(editStudent.id, guardianId);
      await loadStudentParents(editStudent.id);
      await loadParentDirectory();
      setLatestParentCredential(null);
      setMessage('Parent unlinked successfully.');
    } catch (error: any) {
      console.error('Failed to unlink parent:', error);
      setMessage(error?.response?.data?.detail || 'Failed to unlink parent');
    } finally {
      setParentActionLoading(false);
    }
  };

  const toggleStudentSelection = (studentId: string | number) => {
    setSelectedStudentIds((current) =>
      current.includes(studentId)
        ? current.filter((id) => id !== studentId)
        : [...current, studentId]
    );
  };

  const handleSelectAllFiltered = () => {
    const filteredIds = filteredStudents.map((student) => student.id);
    const areAllFilteredSelected = filteredIds.length > 0 && filteredIds.every((id) => selectedStudentIds.includes(id));

    setSelectedStudentIds((current) => {
      if (areAllFilteredSelected) {
        return current.filter((id) => !filteredIds.includes(id));
      }

      return Array.from(new Set([...current, ...filteredIds]));
    });
  };

  const handleTransferSelectedStudents = async () => {
    if (!transferTargetBatch) {
      setMessage('Please select target batch');
      return;
    }
    if (selectedStudentIds.length === 0) {
      setMessage('Please select at least one student');
      return;
    }

    setTransferringSelected(true);
    try {
      const response = await apiService.transferStudentsToBatch({
        target_batch: transferTargetBatch,
        student_ids: selectedStudentIds,
      });
      setMessage(response.data.message);
      setSelectedStudentIds([]);
      setTransferTargetBatch('');
      await loadStudents();
      await loadBatches();
      bumpStudentRefreshToken();
    } catch (error: any) {
      console.error('Failed to transfer selected students:', error);
      setMessage(error?.response?.data?.detail || 'Failed to transfer selected students');
    } finally {
      setTransferringSelected(false);
    }
  };

  const handleTransferBatchStudents = async () => {
    if (!selectedBatch) {
      setMessage('Please select source batch first');
      return;
    }
    if (!transferTargetBatch) {
      setMessage('Please select target batch');
      return;
    }

    setTransferringBatch(true);
    try {
      const response = await apiService.transferStudentsToBatch({
        target_batch: transferTargetBatch,
        source_batch: selectedBatch,
        transfer_all_from_batch: true,
      });
      setMessage(response.data.message);
      setSelectedStudentIds([]);
      setTransferTargetBatch('');
      await loadStudents();
      await loadBatches();
      bumpStudentRefreshToken();
    } catch (error: any) {
      console.error('Failed to transfer batch students:', error);
      setMessage(error?.response?.data?.detail || 'Failed to transfer batch students');
    } finally {
      setTransferringBatch(false);
    }
  };

  /** Upload the new photo and documents after the student is saved. Returns what could not be saved. */
  const saveStudentFiles = async (studentId: string | number): Promise<string[]> => {
    const problems: string[] = [];
    if (studentPhotoFile) {
      try {
        await apiService.uploadStudentFile(studentId, 'photo', studentPhotoFile, effectiveSchoolId);
      } catch (error: any) {
        problems.push(`Photo: ${error?.response?.data?.detail || 'could not be uploaded'}`);
      }
    } else if (studentPhotoRemoved) {
      try {
        await apiService.deleteStudentFile(studentId, 'photo', effectiveSchoolId);
      } catch {
        problems.push('Photo: could not be removed');
      }
    }
    for (const document of studentDocuments) {
      try {
        await apiService.uploadStudentFile(studentId, 'document', document.file, effectiveSchoolId);
      } catch (error: any) {
        problems.push(`${document.file.name}: ${error?.response?.data?.detail || 'could not be uploaded'}`);
      }
    }
    return problems;
  };

  const handleRemoveSavedDocument = async (document: StudentSavedDocument) => {
    if (!editStudent) return;
    if (!confirm(`Remove "${document.name}" from this student? This cannot be undone.`)) return;
    setRemovingDocumentId(document.id);
    try {
      await apiService.deleteStudentFile(editStudent.id, document.id, effectiveSchoolId);
      setSavedStudentDocuments((current) => current.filter((item) => item.id !== document.id));
    } catch (error: any) {
      alert(error?.response?.data?.detail || 'The document could not be removed.');
    } finally {
      setRemovingDocumentId(null);
    }
  };

  const handleSubmitStudent = async (e: FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const fullName = [studentForm.firstName, studentForm.middleName, studentForm.lastName].filter(Boolean).join(' ').trim();
      const batchName = studentForm.managedBatch.trim() || [studentForm.className, studentForm.section].filter(Boolean).join(' | ').trim() || studentForm.className.trim();
      const matchedBatchRecord = batches.find(
        (batch) => batch.category !== 'class' && batch.name.trim().toLowerCase() === batchName.trim().toLowerCase(),
      );
      const buildAdmissionSnapshot = (): EduPayAdmissionSnapshot => ({
        admissionId: studentForm.admissionId.trim(),
        academicYear: studentForm.academicYear,
        course: studentForm.course,
        program: studentForm.program,
        managedBatch: studentForm.managedBatch.trim() || batchName,
        className: studentForm.className.trim(),
        section: studentForm.section.trim(),
        rollNumber: studentForm.rollNumber.trim(),
        firstName: studentForm.firstName.trim(),
        middleName: studentForm.middleName.trim() || undefined,
        lastName: studentForm.lastName.trim() || undefined,
        fullName,
        localName: studentForm.localName.trim() || undefined,
        ageAsOfToday: studentForm.ageAsOfToday.trim() || undefined,
        dob: studentForm.dob,
        gender: studentForm.gender,
        email: studentForm.email.trim(),
        phone: studentForm.phone.trim(),
        admissionDate: studentForm.admissionDate,
        fatherName: studentForm.fatherName.trim(),
        fatherMobile: studentForm.fatherMobile.trim(),
        fatherOccupation: studentForm.fatherOccupation.trim(),
        motherName: studentForm.motherName.trim(),
        motherMobile: studentForm.motherMobile.trim(),
        motherOccupation: studentForm.motherOccupation.trim(),
        guardianName: studentForm.guardianName.trim(),
        guardianRelation: studentForm.guardianRelation.trim(),
        guardianMobile: studentForm.guardianMobile.trim(),
        guardianAddress: studentForm.guardianAddress.trim(),
        address1: studentForm.address1.trim(),
        address2: studentForm.address2.trim(),
        city: studentForm.city.trim(),
        state: studentForm.state.trim(),
        country: studentForm.country.trim(),
        pincode: studentForm.pincode.trim(),
        region: studentForm.region.trim(),
        category: studentForm.category.trim(),
        subCategory: studentForm.subCategory.trim(),
        previousSchool: studentForm.previousSchool.trim(),
        previousBoard: studentForm.previousBoard.trim(),
        previousExam: studentForm.previousExam.trim(),
        previousPercentage: studentForm.previousPercentage.trim(),
        previousTotalMarks: studentForm.previousTotalMarks.trim(),
        previousAverage: studentForm.previousAverage.trim(),
        siblingName: studentForm.siblingName.trim(),
        siblingSchool: studentForm.siblingSchool.trim(),
        emergencyName: studentForm.emergencyName.trim(),
        emergencyMobile: studentForm.emergencyMobile.trim(),
        pickupEnabled: studentForm.pickupEnabled,
        dropEnabled: studentForm.dropEnabled,
        transportMonth: studentForm.transportMonth.trim(),
        transportRoute: studentForm.transportRoute.trim(),
        transportStop: studentForm.transportStop.trim(),
        specialNeeds: studentForm.specialNeeds.trim(),
        admissionType: studentForm.admissionType,
        boardingType: studentForm.boardingType.trim(),
        availingMessFacility: studentForm.availingMessFacility,
        feeSchedule: studentForm.feeSchedule.trim(),
        tcNumber: studentForm.tcNumber.trim(),
        priorityContact: studentForm.priorityContact,
        photoDataUrl: studentPhotoDataUrl || undefined,
      });
      const syncAdmissionSnapshot = (studentId: string | number, rollNumber: string, queueForEduPay: boolean) => {
        if (!queueForEduPay) {
          return;
        }
        const existingRequest = readEduPayAdmissionRequests().find(
          (item) => String(item.linkedStudentId ?? '') === String(studentId) || item.linkedStudentRollNumber === rollNumber,
        );
        upsertEduPayAdmissionRequest({
          source: 'admin_request',
          status: queueForEduPay ? 'pending' : existingRequest?.status || 'processed',
          linkedStudentId: studentId,
          linkedStudentRollNumber: rollNumber,
          details: buildAdmissionSnapshot(),
        });
      };
      const payload: Partial<Student> = {
        full_name: fullName,
        roll_number: studentForm.rollNumber.trim(),
        father_name: toNullableString(studentForm.fatherName) as unknown as string | undefined,
        batch_id: matchedBatchRecord?.id ? String(matchedBatchRecord.id) : undefined,
        batch_name: batchName,
        class_name: toNullableString(studentForm.className) as unknown as string | undefined,
        section: toNullableString(studentForm.section) as unknown as string | undefined,
        academic_session: toNullableString(studentForm.academicYear) as unknown as string | undefined,
        email: toNullableString(studentForm.email) as unknown as string | undefined,
        phone: toNullableString(studentForm.phone) as unknown as string | undefined,
        reference_name: toNullableString(studentForm.referenceName) as unknown as string | undefined,
        reference_number: toNullableString(studentForm.referenceNumber) as unknown as string | undefined,
        reference_remark: toNullableString(studentForm.referenceRemark) as unknown as string | undefined,
        special_needs: toNullableString(studentForm.specialNeeds) as unknown as string | undefined,
        boarding_type: toNullableString(studentForm.boardingType) as unknown as string | undefined,
        hostel_required: studentForm.hostelRequired,
        preferred_hostel_id: studentForm.hostelRequired && studentForm.preferredHostelId ? studentForm.preferredHostelId : undefined,
        hostel_notes: studentForm.hostelRequired
          ? (toNullableString(studentForm.hostelRequestNote) as unknown as string | undefined)
          : (null as unknown as string | undefined),
        photoDataUrl: studentPhotoDataUrl || '',
        details: formToStudentDetails(studentForm),
      };

      if (studentForm.course === 'ssb' && !studentForm.program) {
        alert('For an S.S.B batch, please choose the program: Medical or Non Medical.');
        return;
      }

      if (!payload.full_name || !payload.roll_number || !payload.batch_id) {
        alert('Please fill in the first name and roll number, and choose a batch.');
        return;
      }

      if (studentForm.hostelRequired && !studentForm.preferredHostelId) {
        alert('Hostel is needed: please choose the preferred hostel.');
        return;
      }

      let fileProblems: string[] = [];
      if (editStudent) {
        const response = await apiService.updateStudent(editStudent.id, payload, effectiveSchoolId);
        syncAdmissionSnapshot(response.data.id, payload.roll_number, sendToEduPayOnSubmit);
        fileProblems = await saveStudentFiles(response.data.id);
        setMessage(
          sendHostelRequestOnSubmit && studentForm.hostelRequired
            ? 'Student updated and hostel request sent for approval.'
            : sendToEduPayOnSubmit
              ? 'Student updated and sent to BRAIN OF HIMACHAL snapshot.'
              : 'Student updated successfully'
        );
      } else {
        const response = await apiService.createStudent(payload, effectiveSchoolId);
        syncAdmissionSnapshot(response.data.id, payload.roll_number, sendToEduPayOnSubmit);
        fileProblems = await saveStudentFiles(response.data.id);
        setMessage(
          sendHostelRequestOnSubmit && studentForm.hostelRequired
            ? 'Student saved and hostel request sent for approval.'
            : sendToEduPayOnSubmit
              ? 'Student saved successfully and sent to BRAIN OF HIMACHAL snapshot.'
              : 'Student saved successfully.'
        );
      }
      if (fileProblems.length) {
        alert(`The student was saved, but some files were not:\n${fileProblems.join('\n')}`);
      }
      setShowModal(false);
      setSendHostelRequestOnSubmit(false);
      setSendToEduPayOnSubmit(false);
      resetStudentForm();
      await loadStudents();
      await loadHostels();
      bumpStudentRefreshToken();
      if (isDedicatedAddView) {
        if (!editStudent && sendToEduPayOnSubmit) {
          navigate('/edupay');
        } else {
          navigate('/students/directory');
        }
      }
    } catch (error: any) {
      console.error('Failed to save student:', error);
      alert(error?.response?.data?.detail || 'Failed to save student');
    } finally {
      setSendHostelRequestOnSubmit(false);
      setSendToEduPayOnSubmit(false);
      setIsSubmitting(false);
    }
  };

  const filteredStudents = students.filter((student) => {
    const matchesSearch = getStudentFullName(student).toLowerCase().includes(searchTerm.toLowerCase()) ||
                          student.roll_number.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesBatch = !selectedBatch || getStudentBatchLabel(student) === selectedBatch;
    return matchesSearch && matchesBatch;
  });
  const displayedStudents = filteredStudents;

  const existingBatches = Array.from(new Set(students.map((s) => getStudentBatchLabel(s)).filter(Boolean)));
  const allBatchNames = sortBatchNames(
    Array.from(new Set([...batches.filter((batch) => batch.category !== 'class').map((b) => b.name), ...existingBatches]))
  );
  const regularBatchNamesLower = new Set(
    batches
      .filter((batch) => batch.category !== 'class')
      .map((batch) => batch.name.trim().toLowerCase())
  );
  const classMasterOptions = sortBatchNames(
    Array.from(
      new Set(
        batches
          .filter((batch) => batch.category === 'class')
          .map((batch) => batch.name)
          .filter(
            (name) =>
              !regularBatchNamesLower.has(name.trim().toLowerCase()) &&
              !looksLikeAcademicBatchName(name)
          )
      )
    )
  );
  const selectedStudents = students.filter((student) => selectedStudentIds.includes(student.id));
  const filteredStudentIds = filteredStudents.map((student) => student.id);
  const isAllFilteredSelected = filteredStudentIds.length > 0 && filteredStudentIds.every((id) => selectedStudentIds.includes(id));
  const batchTransferOptions = allBatchNames.filter((batchName) => batchName !== selectedBatch);
  const admissionBatchOptions = sortBatchNames(
    Array.from(
      new Set(
        batches
          .filter((batch) => batch.category !== 'class')
          .filter((batch) => {
            if (studentForm.managedBatch && batch.name === studentForm.managedBatch) {
              return true;
            }

            const normalizedName = normalizeBatchText(batch.name);
            const stream = detectStudentProgramFromBatch(batch);
            const isDropper = normalizedName.includes('dropper');
            const isEleventhOrTwelfth = normalizedName.includes('11') || normalizedName.includes('11th') || normalizedName.includes('12') || normalizedName.includes('12th');

            if (!studentForm.course) return true;

            if (studentForm.course === 'neet') {
              return stream === 'medical' && isDropper;
            }

            if (studentForm.course === 'jee_main') {
              return stream === 'non_medical' && isDropper;
            }

            if (studentForm.course === 'ssb') {
              if (!studentForm.program) return false;
              return stream === studentForm.program && isEleventhOrTwelfth && !isDropper;
            }

            if (studentForm.course === 'advance') {
              return stream === 'non_medical' && (isDropper || isEleventhOrTwelfth);
            }

            return true;
          })
          .map((batch) => batch.name)
      )
    )
  );

  return (
    <div className={`min-h-screen ${isDedicatedAddView && showModal ? 'bg-[#eef3f8]' : 'bg-gray-50'} p-6`}>
      <div className="max-w-7xl mx-auto">
        {!isDedicatedAddView || !showModal ? (
          <>
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 mb-2">Student Management</h1>
          <p className="text-gray-600">Manage student data and import from Excel templates</p>
        </div>
        {message && (
          <div
            className={`mb-6 rounded-xl border p-4 text-sm ${
              /(fail|error|invalid|please|could not|not imported|did not|took too long)/i.test(message)
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {message}
          </div>
        )}
        <StudentOperationStatusCard progress={operationProgress} />
          <section ref={importSectionRef} className="mb-8 scroll-mt-16 overflow-hidden rounded-3xl border border-sky-100 bg-white shadow-sm">
            <div className="flex flex-col gap-4 bg-gradient-to-r from-sky-600 via-indigo-600 to-violet-600 px-6 py-5 text-white md:flex-row md:items-center md:justify-between">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25">
                  <Upload className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-xl font-bold">Bulk Upload Students</h2>
                  <p className="text-sm text-sky-100">Add many students at once from an Excel (.xlsx) file.</p>
                </div>
              </div>
              <button
                onClick={handleDownloadTemplate}
                disabled={uploading}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-indigo-700 shadow-sm hover:bg-indigo-50 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                Download Template
              </button>
            </div>

            <div className="grid gap-5 p-6 lg:grid-cols-[1.4fr_1fr]">
              <div
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition ${
                  uploadedFile ? 'border-emerald-300 bg-emerald-50/60' : 'border-sky-200 bg-sky-50/50 hover:border-sky-300'
                }`}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleImportDrop}
              >
                <span className={`flex h-14 w-14 items-center justify-center rounded-2xl ${uploadedFile ? 'bg-emerald-100 text-emerald-600' : 'bg-sky-100 text-sky-600'}`}>
                  {uploadedFile ? <CheckCircle className="h-7 w-7" /> : <Upload className="h-7 w-7" />}
                </span>
                {uploadedFile ? (
                  <>
                    <p className="mt-4 font-semibold text-slate-900">{uploadedFile.name}</p>
                    <p className="text-sm text-slate-500">{(uploadedFile.size / 1024).toFixed(1)} KB · ready to import</p>
                    <div className="mt-5 flex flex-wrap justify-center gap-3">
                      <button
                        onClick={handleImportStudents}
                        disabled={uploading}
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-60"
                      >
                        <Upload className="h-4 w-4" />
                        {uploading ? 'Importing…' : 'Import Students'}
                      </button>
                      <button
                        type="button"
                        onClick={handleChooseImportFile}
                        disabled={uploading}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        Choose another file
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="mt-4 font-semibold text-slate-900">Drop the Excel file here</p>
                    <p className="text-sm text-slate-500">or</p>
                    <button
                      type="button"
                      onClick={handleChooseImportFile}
                      disabled={uploading}
                      className="mt-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-sky-500 disabled:opacity-60"
                    >
                      Choose Excel File
                    </button>
                  </>
                )}
                <input id="file-upload" type="file" accept=".xlsx" onChange={handleFileSelect} className="hidden" ref={studentImportInputRef} />
              </div>

              <div className="rounded-2xl border border-amber-100 bg-amber-50/60 p-5">
                <p className="text-sm font-bold text-amber-900">How it works</p>
                <ol className="mt-3 space-y-2 text-sm text-amber-900/90">
                  <li><span className="font-semibold">1.</span> Download the template and fill the <span className="font-semibold">Student Upload</span> sheet. The <span className="font-semibold">Example</span> sheet shows two sample rows.</li>
                  <li><span className="font-semibold">2.</span> Required for every student: <span className="font-semibold">Admission ID, First Name, Class</span>. A blank Roll No uses the Admission ID.</li>
                  <li><span className="font-semibold">3.</span> Students whose Roll No or Admission ID is already in the app are skipped, never overwritten.</li>
                  <li><span className="font-semibold">4.</span> A batch that does not exist yet is created. A blank session uses the current one.</li>
                </ol>
              </div>
            </div>
          </section>

        {importResult && (
          <section className="mb-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              {importResult.errors.length === 0 ? <CheckCircle className="h-5 w-5 text-emerald-500" /> : <AlertTriangle className="h-5 w-5 text-amber-500" />}
              Import Result
            </h3>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <div className="rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 p-4 text-white">
                <div className="text-3xl font-bold">{importResult.imported_count}</div>
                <div className="text-sm text-white/85">Imported</div>
              </div>
              <div className="rounded-2xl bg-gradient-to-br from-amber-500 to-orange-500 p-4 text-white">
                <div className="text-3xl font-bold">{importResult.skipped_count}</div>
                <div className="text-sm text-white/85">Already in the app or could not be saved</div>
              </div>
              <div className="rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 p-4 text-white">
                <div className="text-3xl font-bold">{Math.max(importResult.errors.length - importResult.skipped_count, 0)}</div>
                <div className="text-sm text-white/85">Rows with a problem in the file</div>
              </div>
            </div>

            {importResult.errors.length > 0 && (
              <div className="mt-5">
                <p className="mb-2 text-sm font-semibold text-slate-800">Rows not imported ({importResult.errors.length})</p>
                <div className="max-h-64 overflow-y-auto rounded-2xl border border-rose-100">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-rose-50 text-xs font-bold uppercase tracking-wide text-rose-800">
                      <tr>
                        <th className="px-3 py-2">Excel row</th>
                        <th className="px-3 py-2">Student</th>
                        <th className="px-3 py-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-50">
                      {importResult.errors.map((error: any, index: number) => (
                        <tr key={index} className="align-top">
                          <td className="px-3 py-2 text-slate-600">{error.row || '-'}</td>
                          <td className="px-3 py-2 text-slate-800">
                            {[error.student_name, error.roll_no && `Roll ${error.roll_no}`, (error.admission_no || error.admission_id) && `Adm. ${error.admission_no || error.admission_id}`, error.batch && !error.roll_no ? `Batch ${error.batch}` : '']
                              .filter(Boolean)
                              .join(' · ') || '-'}
                          </td>
                          <td className="px-3 py-2 text-rose-700">{error.error}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        <div className="mb-8 rounded-lg border border-violet-200 bg-violet-50 p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="text-lg font-semibold text-violet-900">Bulk Parent Import</h3>
              <p className="mt-1 text-sm text-violet-700">
                Excel columns: Student Name, Student Roll No, Parent Name, Parent Email, Parent Phone. The parent's login account is created and linked to the student.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={parentImportInputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={handleParentImportFileSelect}
              />
              <button
                type="button"
                onClick={() => parentImportInputRef.current?.click()}
                className="rounded-lg border border-violet-300 bg-white px-4 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-100"
              >
                Choose Parent Excel
              </button>
              <button
                type="button"
                onClick={handleImportParents}
                disabled={!parentImportFile || parentImporting}
                className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-60"
              >
                {parentImporting ? 'Importing...' : 'Import Parent Links'}
              </button>
            </div>
          </div>
          {parentImportFile ? (
            <p className="mt-3 text-sm text-violet-700">Selected file: {parentImportFile.name}</p>
          ) : null}
          {parentImportResult ? (
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div className="rounded-lg bg-white p-4">
                <div className="text-2xl font-bold text-violet-700">{parentImportResult.created_count}</div>
                <div className="text-sm text-slate-600">Accounts Created</div>
              </div>
              <div className="rounded-lg bg-white p-4">
                <div className="text-2xl font-bold text-violet-700">{parentImportResult.linked_count}</div>
                <div className="text-sm text-slate-600">Links Created</div>
              </div>
              <div className="rounded-lg bg-white p-4">
                <div className="text-2xl font-bold text-violet-700">{parentImportResult.skipped_count}</div>
                <div className="text-sm text-slate-600">Skipped</div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="mb-8 rounded-lg border border-emerald-200 bg-emerald-50 p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h3 className="text-lg font-semibold text-emerald-900">Student Portal Access</h3>
              <p className="mt-1 max-w-3xl text-sm text-emerald-700">
                Generate secure logins using roll numbers as usernames, export temporary passwords for distribution, and manage entire batches or the full school in one pass.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void handleBulkGeneratePortalAccounts('selected')}
                disabled={!selectedStudentIds.length || studentPortalActionLoading}
                className="rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
              >
                Generate For Selected ({selectedStudentIds.length})
              </button>
              <button
                type="button"
                onClick={() => void handleBulkGeneratePortalAccounts('batch')}
                disabled={!selectedBatch || studentPortalActionLoading}
                className="rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
              >
                Generate For Batch
              </button>
              <button
                type="button"
                onClick={() => void handleBulkGeneratePortalAccounts('school')}
                disabled={studentPortalActionLoading}
                className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                Generate For School
              </button>
              <button
                type="button"
                onClick={() => void downloadPortalCredentialsWorkbook(studentPortalCredentials)}
                disabled={!studentPortalCredentials.length}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
              >
                <Download className="mr-2 inline h-4 w-4" />
                Export Credentials
              </button>
            </div>
          </div>
          {studentPortalCredentials.length ? (
            <div className="mt-4 overflow-x-auto rounded-lg border border-emerald-100 bg-white">
              <table className="min-w-full divide-y divide-emerald-100 text-sm">
                <thead className="bg-emerald-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-emerald-900">Student</th>
                    <th className="px-4 py-3 text-left font-semibold text-emerald-900">Roll Number</th>
                    <th className="px-4 py-3 text-left font-semibold text-emerald-900">Username</th>
                    <th className="px-4 py-3 text-left font-semibold text-emerald-900">Temporary Password</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-50">
                  {studentPortalCredentials.slice(0, 10).map((row) => (
                    <tr key={`${row.roll_number}-${row.username}`}>
                      <td className="px-4 py-3 text-slate-700">{row.student_name}</td>
                      <td className="px-4 py-3 text-slate-700">{row.roll_number}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{row.username}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{row.temporary_password}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>

        {/* Student List */}
        <div ref={directorySectionRef} className="rounded-lg bg-white p-4 shadow-md sm:p-6">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold text-gray-800">Student List ({filteredStudents.length})</h2>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={openAddModal}
                disabled={uploading || deletingAll || studentsLoading}
                className="flex items-center px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition disabled:opacity-60"
              >
                <Plus className="w-4 h-4 mr-2" />
                Add Student
              </button>
              <button
                onClick={() => setDeleteAllConfirm(true)}
                disabled={uploading || deletingAll || studentsLoading}
                className="flex items-center px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition disabled:opacity-60"
              >
                <AlertTriangle className="w-4 h-4 mr-2" />
                {isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
              </button>
              <button
                onClick={() => void loadStudents()}
                disabled={studentsLoading}
                className="flex items-center px-4 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700 disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 mr-2 ${studentsLoading ? 'animate-spin' : ''}`} />
                {studentsLoading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </div>

          {/* Filters */}
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:gap-4">
            <div className="min-w-0 flex-1">
              <input
                type="text"
                placeholder="Search by name or roll number..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            <div className="w-full sm:w-48">
              <select
                value={selectedBatch}
                onChange={(e) => {
                  setSelectedBatch(e.target.value);
                  setSelectedStudentIds([]);
                }}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              >
                <option value="">All Batches</option>
                {allBatchNames.map((batch) => (
                  <option key={batch} value={batch}>
                    {batch}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mb-6 rounded-lg border border-blue-100 bg-blue-50 p-4">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="flex-1">
                <h3 className="text-sm font-semibold text-blue-900">Transfer Students To Another Batch</h3>
                <p className="mt-1 text-sm text-blue-700">
                  Selected students: {selectedStudents.length}
                  {selectedStudents.length > 0 ? ` (${selectedStudents.map((student) => getStudentFullName(student)).join(', ')})` : ''}
                </p>
                <p className="mt-1 text-sm text-blue-700">
                  {selectedBatch
                    ? `Current batch "${selectedBatch}" has ${students.filter((student) => getStudentBatchLabel(student) === selectedBatch).length} student(s).`
                    : 'Batch-wise transfer ke liye pehle source batch filter select karo.'}
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div>
                  <label className="mb-1 block text-sm font-medium text-blue-900">Target Batch</label>
                  <select
                    value={transferTargetBatch}
                    onChange={(e) => setTransferTargetBatch(e.target.value)}
                    className="w-full rounded-lg border border-blue-200 bg-white px-4 py-2 focus:border-blue-500 focus:outline-none sm:w-auto sm:min-w-56"
                  >
                    <option value="">Select target batch</option>
                    {batchTransferOptions.map((batch) => (
                      <option key={batch} value={batch}>
                        {batch}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  onClick={handleTransferSelectedStudents}
                  disabled={transferringSelected || uploading || deletingAll || selectedStudents.length === 0 || !transferTargetBatch}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {transferringSelected ? 'Transferring...' : `Transfer Selected (${selectedStudents.length})`}
                </button>
                <button
                  onClick={handleTransferBatchStudents}
                  disabled={transferringBatch || uploading || deletingAll || !selectedBatch || !transferTargetBatch}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {transferringBatch ? 'Transferring Batch...' : selectedBatch ? `Transfer All From ${selectedBatch}` : 'Transfer Whole Batch'}
                </button>
              </div>
            </div>
          </div>

          {/* Student Table */}
          <div className="bg-white rounded-lg shadow overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      <input
                        type="checkbox"
                        checked={isAllFilteredSelected}
                        onChange={handleSelectAllFiltered}
                        aria-label="Select all filtered students"
                      />
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      SR.NO
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      ROLL NUMBER
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      STUDENT NAME
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      FATHER NAME
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      BATCH
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      CLASS / SECTION
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      HOSTEL
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      ACTIONS
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {displayedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-6 py-4 text-center text-gray-500">
                        {searchTerm
                          ? 'No students found matching your search.'
                          : 'No students added yet.'}
                      </td>
                    </tr>
                  ) : (
                    displayedStudents.map((student, index) => (
                      <tr key={student.id} className="hover:bg-gray-50">
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          <input
                            type="checkbox"
                            checked={selectedStudentIds.includes(student.id)}
                            onChange={() => toggleStudentSelection(student.id)}
                            aria-label={`Select ${getStudentFullName(student)}`}
                          />
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          {index + 1}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                          {student.roll_number}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">{getStudentFullName(student)}</div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          {student.father_name || '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-blue-100 text-blue-800">
                            {getStudentBatchLabel(student)}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          {[String(student.class_name || '').trim(), String(student.section || '').trim()].filter(Boolean).join(' | ') || '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          {student.assigned_hostel_name ? (
                            <div>
                              <div className="font-medium text-emerald-700">{String(student.assigned_hostel_name)}</div>
                              <div className="text-xs text-gray-500">
                                {String(student.assigned_room_number || '-')} / {String(student.assigned_bed_label || '-')}
                              </div>
                            </div>
                          ) : student.hostel_required ? (
                            <span className={`rounded-full px-2 py-1 text-xs font-semibold ${
                              student.hostel_request_status === 'pending'
                                ? 'bg-amber-100 text-amber-800'
                                : student.hostel_request_status === 'rejected'
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}>
                              {String(student.hostel_request_status || 'requested')}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                          <button
                            onClick={() => openEditModal(student)}
                            disabled={uploading || deletingAll}
                            className="text-blue-600 hover:text-blue-900 mr-4"
                            title="Edit"
                          >
                            <Edit2 size={18} />
                          </button>
                          <button
                            onClick={() => navigate(`/student/dashboard?preview=${encodeURIComponent(String(student.id))}`)}
                            disabled={uploading || deletingAll}
                            className="text-indigo-600 hover:text-indigo-900 mr-4"
                            title="View Student Portal (preview)"
                          >
                            <Eye size={18} />
                          </button>
                          <button
                            onClick={() => handleDeleteStudent(student.id)}
                            disabled={uploading || deletingAll}
                            className="text-red-600 hover:text-red-900"
                            title="Delete"
                          >
                            <Trash2 size={18} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
          </>
        ) : null}

        {/* Modals */}
        {showModal && (
          <div
            className={
              isDedicatedAddView
                ? 'mx-auto max-w-7xl'
                : 'fixed inset-0 z-50 overflow-y-auto bg-slate-950/55 p-4 md:p-6'
            }
          >
            <div
              className={`mx-auto max-w-7xl rounded-3xl bg-gradient-to-b from-indigo-50/70 via-slate-50 to-sky-50/60 p-4 md:p-6 ${
                isDedicatedAddView ? '' : 'shadow-2xl'
              }`}
            >
              <div className="sticky top-0 z-20 mb-5 overflow-hidden rounded-2xl bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 px-5 py-5 text-white shadow-lg">
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div className="flex items-center gap-4">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25">
                      <UserRound className="h-6 w-6" />
                    </span>
                    <div>
                      <h3 className="text-2xl font-bold">{editStudent ? 'Edit Student' : 'Add Student'}</h3>
                      <p className="mt-0.5 text-sm text-sky-100">
                        {editStudent
                          ? `Update the details of ${getStudentFullName(editStudent) || 'this student'}. Fields marked * are required.`
                          : 'Fill in the admission details. Fields marked * are required: first name, course, batch and roll number.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={closeStudentForm}
                      className="rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/20"
                    >
                      Cancel
                    </button>
                    {editStudent ? (
                      <button
                        type="submit"
                        form="student-structured-form"
                        onClick={() => {
                          setSendHostelRequestOnSubmit(false);
                          setSendToEduPayOnSubmit(false);
                        }}
                        disabled={isSubmitting}
                        className="rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-indigo-700 shadow-sm hover:bg-indigo-50 disabled:opacity-70"
                      >
                        {isSubmitting ? 'Updating...' : 'Update Student'}
                      </button>
                    ) : null}
                    <button
                      type="submit"
                      form="student-structured-form"
                      onClick={() => {
                        setSendHostelRequestOnSubmit(false);
                        setSendToEduPayOnSubmit(true);
                      }}
                      disabled={isSubmitting}
                      className="rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-bold text-amber-950 shadow-sm hover:bg-amber-300 disabled:opacity-70"
                    >
                      {isSubmitting ? 'Sending...' : editStudent ? 'Send To BRAIN OF HIMACHAL' : 'Send To BRAIN OF HIMACHAL For Fee'}
                    </button>
                    {studentForm.hostelRequired ? (
                      <button
                        type="submit"
                        form="student-structured-form"
                        onClick={() => {
                          setSendHostelRequestOnSubmit(true);
                          setSendToEduPayOnSubmit(false);
                        }}
                        disabled={isSubmitting || !studentForm.preferredHostelId}
                        className="rounded-xl bg-emerald-400 px-5 py-2.5 text-sm font-bold text-emerald-950 shadow-sm hover:bg-emerald-300 disabled:opacity-70"
                      >
                        {isSubmitting ? 'Sending...' : 'Save + Send Hostel Request'}
                      </button>
                    ) : null}
                    {!isDedicatedAddView ? (
                      <button
                        type="button"
                        onClick={closeStudentForm}
                        className="rounded-full p-2 text-white/80 hover:bg-white/15"
                        aria-label="Close"
                      >
                        <X className="h-5 w-5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              <form id="student-structured-form" onSubmit={handleSubmitStudent} className="space-y-5">
                <StudentSection title="Academic Year">
                  <div className="grid gap-4 md:grid-cols-[1.2fr_1fr_auto]">
                    <StudentField label="Session">
                      <select value={studentForm.academicYear} onChange={(e) => updateStudentField('academicYear', e.target.value)} className={studentInputClass}>
                        {sessionOptions.map((session) => (
                          <option key={session} value={session}>
                            {session}
                          </option>
                        ))}
                      </select>
                    </StudentField>
                    <StudentField label="Add New Session">
                      <input
                        value={newSessionValue}
                        onChange={(e) => setNewSessionValue(e.target.value)}
                        className={studentInputClass}
                        placeholder="e.g. Apr 2028 - Mar 2029"
                      />
                    </StudentField>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={handleAddSessionOption}
                        className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
                      >
                        Add Session
                      </button>
                    </div>
                  </div>
                </StudentSection>

                <StudentSection title="Personal Details">
                  <div className="grid gap-4 xl:grid-cols-[1fr_260px]">
                    <div className="grid gap-4 md:grid-cols-2">
                      <StudentField label="Admission ID">
                        <input value={studentForm.admissionId} onChange={(e) => updateStudentField('admissionId', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Date of Birth">
                        <input type="date" value={studentForm.dob} onChange={(e) => updateStudentField('dob', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="First Name *">
                        <input value={studentForm.firstName} onChange={(e) => updateStudentField('firstName', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Last Name (Optional)">
                        <input value={studentForm.lastName} onChange={(e) => updateStudentField('lastName', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Middle Name">
                        <input value={studentForm.middleName} onChange={(e) => updateStudentField('middleName', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Local Name">
                        <input value={studentForm.localName} onChange={(e) => updateStudentField('localName', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Age As Of Today">
                        <input value={studentForm.ageAsOfToday} onChange={(e) => updateStudentField('ageAsOfToday', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Email">
                        <input type="email" value={studentForm.email} onChange={(e) => updateStudentField('email', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Student Phone Number">
                        <input value={studentForm.phone} onChange={(e) => updateStudentField('phone', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Gender">
                        <select value={studentForm.gender} onChange={(e) => updateStudentField('gender', e.target.value)} className={studentInputClass}>
                          <option value="">Select gender</option>
                          <option value="male">Male</option>
                          <option value="female">Female</option>
                        </select>
                      </StudentField>
                    </div>

                    <div className="rounded-2xl border border-dashed border-sky-300 bg-sky-50/70 p-4">
                      <p className="text-sm font-semibold text-sky-900">Student Photo</p>
                      <input ref={studentPhotoInputRef} type="file" accept=".jpg,.jpeg,.png,.webp" className="hidden" onChange={handleStudentPhotoInputChange} />
                      <div className="mt-4 flex h-44 items-center justify-center overflow-hidden rounded-xl bg-white p-2 text-xs text-slate-400 ring-1 ring-sky-100">
                        {studentPhotoPreviewUrl ? (
                          <img src={studentPhotoPreviewUrl} alt="Student preview" className="h-full w-full rounded-md object-contain" />
                        ) : (
                          'Image Preview'
                        )}
                      </div>
                      {studentPhotoDataUrl ? <p className="mt-2 text-[11px] font-medium text-emerald-700">Photo selected and ready.</p> : null}
                      <div className="mt-4 space-y-2">
                        <button type="button" onClick={() => studentPhotoInputRef.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500">
                          <Upload className="h-3.5 w-3.5" />
                          Upload From System
                        </button>
                        <button type="button" onClick={handleOpenStudentCamera} className="flex w-full items-center justify-center gap-2 rounded-xl border border-sky-300 bg-white px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-50">
                          <Camera className="h-3.5 w-3.5" />
                          Open Camera
                        </button>
                        {studentPhotoPreviewUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (studentPhotoPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(studentPhotoPreviewUrl);
                              setStudentPhotoPreviewUrl('');
                              setStudentPhotoDataUrl('');
                              setStudentPhotoFile(null);
                              setStudentPhotoRemoved(true);
                            }}
                            className="flex w-full items-center justify-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove Photo
                          </button>
                        ) : null}
                        {studentCameraError ? <p className="text-xs text-rose-600">{studentCameraError}</p> : null}
                      </div>
                    </div>
                  </div>
                </StudentSection>

                <StudentSection title="Academic & Fee Schedule Details">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Date of Admission">
                      <input type="date" value={studentForm.admissionDate} onChange={(e) => updateStudentField('admissionDate', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Course *">
                      <select value={studentForm.course} onChange={(e) => handleStudentCourseChange(e.target.value as StudentCourse)} className={studentInputClass}>
                        <option value="">Select course</option>
                        <option value="neet">NEET</option>
                        <option value="jee_main">JEE-MAIN</option>
                        <option value="advance">ADVANCE</option>
                        <option value="ssb">SURE SELECTION BATCH (S.S.B)</option>
                      </select>
                    </StudentField>
                    <StudentField label="Program">
                      <select
                        value={studentForm.program}
                        onChange={(e) => handleStudentProgramChange(e.target.value as StudentProgram)}
                        className={studentInputClass}
                        disabled={studentForm.course === 'neet' || studentForm.course === 'jee_main' || studentForm.course === 'advance'}
                      >
                        <option value="">Select program</option>
                        <option value="medical">Medical</option>
                        <option value="non_medical">Non Medical</option>
                      </select>
                    </StudentField>
                    <StudentField label="Batch From Batch Management *">
                      <select value={studentForm.managedBatch} onChange={(e) => handleManagedBatchChange(e.target.value)} className={studentInputClass} disabled={!studentForm.course || (studentForm.course === 'ssb' && !studentForm.program)}>
                        <option value="">
                          {!studentForm.course
                            ? 'Select course first'
                            : studentForm.course === 'ssb' && !studentForm.program
                              ? 'Select program first'
                              : 'Select matching batch'}
                        </option>
                        {admissionBatchOptions.map((batchName) => (
                          <option key={batchName} value={batchName}>
                            {batchName}
                          </option>
                        ))}
                      </select>
                    </StudentField>
                    <StudentField label="Class">
                      <div className="space-y-2">
                        <select
                          value={classMasterOptions.includes(studentForm.className) ? studentForm.className : ''}
                          onChange={(e) => updateStudentField('className', e.target.value)}
                          className={studentInputClass}
                        >
                          <option value="">Select class from class management</option>
                          {classMasterOptions.map((className) => (
                            <option key={className} value={className}>
                              {className}
                            </option>
                          ))}
                        </select>
                        <input
                          value={studentForm.className}
                          onChange={(e) => updateStudentField('className', e.target.value)}
                          className={studentInputClass}
                          placeholder="6th, 7th, 8th, 9th, 10th..."
                        />
                      </div>
                    </StudentField>
                    <StudentField label="Section">
                      <input
                        value={studentForm.section}
                        onChange={(e) => updateStudentField('section', e.target.value)}
                        className={studentInputClass}
                        placeholder="A, B, C..."
                      />
                    </StudentField>
                    <StudentField label="Roll Number *">
                      <input value={studentForm.rollNumber} onChange={(e) => updateStudentField('rollNumber', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Fee Schedule">
                      <input value={studentForm.feeSchedule} onChange={(e) => updateStudentField('feeSchedule', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="TC Number">
                      <input value={studentForm.tcNumber} onChange={(e) => updateStudentField('tcNumber', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <div className="lg:col-span-3">
                      <StudentField label="Selected Admission Batch">
                        <input value={studentForm.managedBatch || [studentForm.className, studentForm.section].filter(Boolean).join(' | ')} readOnly className={`${studentInputClass} bg-slate-50`} placeholder="Filled in from the batch or class you pick" />
                      </StudentField>
                    </div>
                  </div>
                  {studentForm.course ? (
                    <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                      {studentForm.course === 'neet' && 'For NEET, only Medical Dropper batches are shown.'}
                      {studentForm.course === 'jee_main' && 'For JEE-MAIN, only Non Medical Dropper batches are shown.'}
                      {studentForm.course === 'ssb' && 'For S.S.B, 11th and 12th Medical or Non Medical batches are shown.'}
                      {studentForm.course === 'advance' && 'For ADVANCE, 11th, 12th and Dropper Non Medical batches are shown.'}
                    </div>
                  ) : null}
                </StudentSection>

                <StudentSection title="Transport Details">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Select Month">
                      <input value={studentForm.transportMonth} onChange={(e) => updateStudentField('transportMonth', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Select Route">
                      <input value={studentForm.transportRoute} onChange={(e) => updateStudentField('transportRoute', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Select Stop">
                      <input value={studentForm.transportStop} onChange={(e) => updateStudentField('transportStop', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Pick Up">
                      <label className="flex h-[42px] items-center gap-2 rounded-lg border border-[#d8e2ec] bg-white px-3 text-sm text-slate-700">
                        <input type="checkbox" checked={studentForm.pickupEnabled} onChange={(e) => updateStudentField('pickupEnabled', e.target.checked)} />
                        Pick Up Enabled
                      </label>
                    </StudentField>
                    <StudentField label="Drop">
                      <label className="flex h-[42px] items-center gap-2 rounded-lg border border-[#d8e2ec] bg-white px-3 text-sm text-slate-700">
                        <input type="checkbox" checked={studentForm.dropEnabled} onChange={(e) => updateStudentField('dropEnabled', e.target.checked)} />
                        Drop Enabled
                      </label>
                    </StudentField>
                  </div>
                </StudentSection>

                <StudentSection title="Previous School / College Details">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Previous School">
                      <input value={studentForm.previousSchool} onChange={(e) => updateStudentField('previousSchool', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Previous Exam">
                      <input value={studentForm.previousExam} onChange={(e) => updateStudentField('previousExam', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Board">
                      <input value={studentForm.previousBoard} onChange={(e) => updateStudentField('previousBoard', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="PCM %">
                      <input value={studentForm.previousPercentage} onChange={(e) => updateStudentField('previousPercentage', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Total Marks">
                      <input value={studentForm.previousTotalMarks} onChange={(e) => updateStudentField('previousTotalMarks', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Average">
                      <input value={studentForm.previousAverage} onChange={(e) => updateStudentField('previousAverage', e.target.value)} className={studentInputClass} />
                    </StudentField>
                  </div>
                </StudentSection>

                <StudentSection title="Family Details">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Father Name">
                      <input value={studentForm.fatherName} onChange={(e) => updateStudentField('fatherName', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Father Mobile Number">
                      <input value={studentForm.fatherMobile} onChange={(e) => updateStudentField('fatherMobile', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Father Occupation">
                      <input value={studentForm.fatherOccupation} onChange={(e) => updateStudentField('fatherOccupation', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Mother Name">
                      <input value={studentForm.motherName} onChange={(e) => updateStudentField('motherName', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Mother Mobile Number">
                      <input value={studentForm.motherMobile} onChange={(e) => updateStudentField('motherMobile', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Mother Occupation">
                      <input value={studentForm.motherOccupation} onChange={(e) => updateStudentField('motherOccupation', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Category">
                      <input value={studentForm.category} onChange={(e) => updateStudentField('category', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Sub Category">
                      <input value={studentForm.subCategory} onChange={(e) => updateStudentField('subCategory', e.target.value)} className={studentInputClass} />
                    </StudentField>
                  </div>
                </StudentSection>

                <StudentSection title="Sibling Details">
                  <div className="grid gap-4 md:grid-cols-2">
                    <StudentField label="Sibling Name">
                      <input value={studentForm.siblingName} onChange={(e) => updateStudentField('siblingName', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Sibling School / Working">
                      <input value={studentForm.siblingSchool} onChange={(e) => updateStudentField('siblingSchool', e.target.value)} className={studentInputClass} />
                    </StudentField>
                  </div>
                </StudentSection>

                <StudentSection title="Guardian Details">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Guardian Name">
                      <input value={studentForm.guardianName} onChange={(e) => updateStudentField('guardianName', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Guardian Relationship">
                      <input value={studentForm.guardianRelation} onChange={(e) => updateStudentField('guardianRelation', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Guardian Mobile Number">
                      <input value={studentForm.guardianMobile} onChange={(e) => updateStudentField('guardianMobile', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <div className="md:col-span-2">
                      <StudentField label="Guardian Address">
                        <input value={studentForm.guardianAddress} onChange={(e) => updateStudentField('guardianAddress', e.target.value)} className={studentInputClass} />
                      </StudentField>
                    </div>
                  </div>
                </StudentSection>

                <StudentSection title="Parent Account & Student Linking">
                  {editStudent ? (
                    <div className="mb-5 rounded-xl border border-blue-200 bg-blue-50 p-4">
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                        <div>
                          <p className="text-sm font-semibold text-blue-950">Student Portal Access</p>
                          <p className="mt-1 text-xs text-blue-700">
                            Username, password reset, force logout, and first-login password policy are controlled here.
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleStudentPortalAction(studentPortalAccess?.profile_linked ? 'reset' : 'create')}
                            disabled={studentPortalActionLoading || studentPortalLoading}
                            className="rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                          >
                            {studentPortalAccess?.profile_linked ? 'Reset Password' : 'Create Login'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStudentPortalAction(studentPortalAccess?.is_enabled ? 'disable' : 'enable')}
                            disabled={studentPortalActionLoading || studentPortalLoading || !studentPortalAccess?.profile_linked}
                            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                          >
                            {studentPortalAccess?.is_enabled ? 'Disable Account' : 'Enable Account'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStudentPortalAction('force_logout')}
                            disabled={studentPortalActionLoading || studentPortalLoading || !studentPortalAccess?.profile_linked}
                            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-60"
                          >
                            Force Logout
                          </button>
                          <button
                            type="button"
                            onClick={() => void loadStudentPortalAccess(editStudent.id)}
                            disabled={studentPortalLoading}
                            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                          >
                            Refresh
                          </button>
                        </div>
                      </div>
                      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <div className="rounded-lg bg-white p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Portal Status</p>
                          <p className="mt-1 text-sm font-semibold text-slate-900">
                            {studentPortalLoading ? 'Loading...' : studentPortalAccess?.portal_status || 'Not created'}
                          </p>
                        </div>
                        <div className="rounded-lg bg-white p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Username</p>
                          <p className="mt-1 text-sm font-semibold text-slate-900">{studentPortalAccess?.username || studentForm.rollNumber || 'Pending roll number'}</p>
                        </div>
                        <div className="rounded-lg bg-white p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Last Login</p>
                          <p className="mt-1 text-sm font-semibold text-slate-900">{formatPortalDate(studentPortalAccess?.last_login)}</p>
                        </div>
                        <div className="rounded-lg bg-white p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Active Sessions</p>
                          <p className="mt-1 text-sm font-semibold text-slate-900">{studentPortalAccess?.active_sessions ?? 0}</p>
                        </div>
                      </div>
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        <div className="rounded-lg bg-white p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Account Created</p>
                          <p className="mt-1 text-sm font-semibold text-slate-900">{formatPortalDate(studentPortalAccess?.account_created_date)}</p>
                        </div>
                        <div className="rounded-lg bg-white p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Password Change Required</p>
                          <p className="mt-1 text-sm font-semibold text-slate-900">{studentPortalAccess?.must_change_password ? 'Yes' : 'No'}</p>
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {editStudent ? (
                    <div className="space-y-5">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">Linked Parents</p>
                            <p className="mt-1 text-xs text-slate-500">These parent accounts can open the parent dashboard, attendance, progress, assignments, tests and fees.</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void loadStudentParents(editStudent.id)}
                            disabled={parentActionLoading}
                            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            Refresh Links
                          </button>
                        </div>
                        <div className="mt-4 space-y-3">
                          {studentParents.length ? studentParents.map((parent) => (
                            <div key={parent.guardian_id || parent.id} className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                                <div>
                                  <p className="text-sm font-semibold text-slate-900">{parent.full_name}</p>
                                  <p className="mt-1 text-xs text-slate-500">
                                    {parent.relation_type} | {parent.email || 'No email'} | {parent.phone || 'No phone'}
                                    {parent.is_primary ? ' | Primary' : ''}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleUnlinkParent(String(parent.guardian_id || parent.id))}
                                  disabled={parentActionLoading}
                                  className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                                >
                                  Unlink
                                </button>
                              </div>
                              <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_auto]">
                                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                                  <div className="rounded-lg bg-slate-50 p-3">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Portal Status</p>
                                    <p className="mt-1 text-sm font-semibold text-slate-900">
                                      {parentPortalLoadingMap[String(parent.guardian_id || parent.id)]
                                        ? 'Loading...'
                                        : parentPortalMap[String(parent.guardian_id || parent.id)]?.portal_status || 'Not created'}
                                    </p>
                                  </div>
                                  <div className="rounded-lg bg-slate-50 p-3">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Username</p>
                                    <p className="mt-1 text-sm font-semibold text-slate-900">
                                      {parentPortalMap[String(parent.guardian_id || parent.id)]?.username || 'Pending'}
                                    </p>
                                  </div>
                                  <div className="rounded-lg bg-slate-50 p-3">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Last Login</p>
                                    <p className="mt-1 text-sm font-semibold text-slate-900">
                                      {formatPortalDate(parentPortalMap[String(parent.guardian_id || parent.id)]?.last_login)}
                                    </p>
                                  </div>
                                  <div className="rounded-lg bg-slate-50 p-3">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">Active Sessions</p>
                                    <p className="mt-1 text-sm font-semibold text-slate-900">
                                      {parentPortalMap[String(parent.guardian_id || parent.id)]?.active_sessions ?? 0}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleParentPortalAction(String(parent.guardian_id || parent.id), parentPortalMap[String(parent.guardian_id || parent.id)]?.profile_linked ? 'reset' : 'create')}
                                    disabled={parentActionLoading}
                                    className="rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                                  >
                                    {parentPortalMap[String(parent.guardian_id || parent.id)]?.profile_linked ? 'Reset Password' : 'Create Login'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleParentPortalAction(String(parent.guardian_id || parent.id), parentPortalMap[String(parent.guardian_id || parent.id)]?.is_enabled ? 'disable' : 'enable')}
                                    disabled={parentActionLoading || !parentPortalMap[String(parent.guardian_id || parent.id)]?.profile_linked}
                                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                                  >
                                    {parentPortalMap[String(parent.guardian_id || parent.id)]?.is_enabled ? 'Disable Login' : 'Enable Login'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleParentPortalAction(String(parent.guardian_id || parent.id), 'force_logout')}
                                    disabled={parentActionLoading || !parentPortalMap[String(parent.guardian_id || parent.id)]?.profile_linked}
                                    className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-60"
                                  >
                                    Force Logout
                                  </button>
                                </div>
                              </div>
                            </div>
                          )) : (
                            <p className="text-sm text-slate-500">No linked parents yet.</p>
                          )}
                        </div>
                      </div>

                      {latestParentCredential ? (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
                          Parent login created. Email: <span className="font-semibold">{latestParentCredential.email || 'parent.local account'}</span> | Temporary password: <span className="font-semibold">{latestParentCredential.temporary_password}</span>
                        </div>
                      ) : null}

                      <div className="grid gap-4 lg:grid-cols-2">
                        <div className="rounded-lg border border-slate-200 bg-white p-4">
                          <p className="text-sm font-semibold text-slate-900">Link Existing Parent</p>
                          <div className="mt-3 space-y-3">
                            <select
                              value={selectedParentId}
                              onChange={(e) => setSelectedParentId(e.target.value)}
                              className={studentInputClass}
                              disabled={parentDirectoryLoading}
                            >
                              <option value="">{parentDirectoryLoading ? 'Loading parents...' : 'Select existing parent'}</option>
                              {availableParents.map((parent) => (
                                <option key={parent.id} value={parent.id}>
                                  {parent.full_name} | {parent.email || parent.phone || 'No contact'}
                                </option>
                              ))}
                            </select>
                            <label className="flex items-center gap-2 text-sm text-slate-700">
                              <input
                                type="checkbox"
                                checked={parentForm.is_primary}
                                onChange={(e) => setParentForm((current) => ({ ...current, is_primary: e.target.checked }))}
                              />
                              Mark as primary parent
                            </label>
                            <button
                              type="button"
                              onClick={() => void handleLinkExistingParent()}
                              disabled={!selectedParentId || parentActionLoading}
                              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                            >
                              Link Selected Parent
                            </button>
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-200 bg-white p-4">
                          <p className="text-sm font-semibold text-slate-900">Create Parent & Link Student</p>
                          <div className="mt-3 grid gap-3">
                            <input
                              value={parentForm.full_name}
                              onChange={(e) => setParentForm((current) => ({ ...current, full_name: e.target.value }))}
                              className={studentInputClass}
                              placeholder="Parent full name"
                            />
                            <input
                              value={parentForm.email}
                              onChange={(e) => setParentForm((current) => ({ ...current, email: e.target.value }))}
                              className={studentInputClass}
                              placeholder="Parent email"
                            />
                            <input
                              value={parentForm.phone}
                              onChange={(e) => setParentForm((current) => ({ ...current, phone: e.target.value }))}
                              className={studentInputClass}
                              placeholder="Parent phone"
                            />
                            <input
                              value={parentForm.address}
                              onChange={(e) => setParentForm((current) => ({ ...current, address: e.target.value }))}
                              className={studentInputClass}
                              placeholder="Parent address"
                            />
                            <select
                              value={parentForm.relation_type}
                              onChange={(e) => setParentForm((current) => ({ ...current, relation_type: e.target.value }))}
                              className={studentInputClass}
                            >
                              <option value="parent">Parent</option>
                              <option value="father">Father</option>
                              <option value="mother">Mother</option>
                              <option value="guardian">Guardian</option>
                              <option value="sponsor">Sponsor</option>
                            </select>
                            <label className="flex items-center gap-2 text-sm text-slate-700">
                              <input
                                type="checkbox"
                                checked={parentForm.create_login}
                                onChange={(e) => setParentForm((current) => ({ ...current, create_login: e.target.checked }))}
                              />
                              Create login account now
                            </label>
                            <button
                              type="button"
                              onClick={() => void handleCreateAndLinkParent()}
                              disabled={parentActionLoading || !parentForm.full_name.trim()}
                              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                            >
                              Create Parent & Link
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">Save the student first. Then you can create or link a parent account here.</p>
                  )}
                </StudentSection>

                <StudentSection title="Emergency Contact Details">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Emergency Contact Name">
                      <input value={studentForm.emergencyName} onChange={(e) => updateStudentField('emergencyName', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Emergency Contact Mobile Number">
                      <input value={studentForm.emergencyMobile} onChange={(e) => updateStudentField('emergencyMobile', e.target.value)} className={studentInputClass} />
                    </StudentField>
                  </div>
                </StudentSection>

                <StudentSection title="Communication With School">
                  <div className="grid gap-4 md:grid-cols-3">
                    <StudentField label="Priority To Contact For School Matters">
                      <select value={studentForm.priorityContact} onChange={(e) => updateStudentField('priorityContact', e.target.value as StudentFormState['priorityContact'])} className={studentInputClass}>
                        <option value="father">Father</option>
                        <option value="mother">Mother</option>
                        <option value="guardian">Guardian</option>
                      </select>
                    </StudentField>
                  </div>
                </StudentSection>

                <StudentSection title="Address Details">
                  <div className="grid gap-4">
                    <StudentField label="Address Line 1">
                      <input value={studentForm.address1} onChange={(e) => updateStudentField('address1', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Address Line 2">
                      <input value={studentForm.address2} onChange={(e) => updateStudentField('address2', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                      <StudentField label="City">
                        <input value={studentForm.city} onChange={(e) => updateStudentField('city', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="State">
                        <input value={studentForm.state} onChange={(e) => updateStudentField('state', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Country">
                        <input value={studentForm.country} onChange={(e) => updateStudentField('country', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Pincode">
                        <input value={studentForm.pincode} onChange={(e) => updateStudentField('pincode', e.target.value)} className={studentInputClass} />
                      </StudentField>
                      <StudentField label="Region">
                        <input value={studentForm.region} onChange={(e) => updateStudentField('region', e.target.value)} className={studentInputClass} />
                      </StudentField>
                    </div>
                  </div>
                </StudentSection>

                <StudentSection title="Reference Details">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Reference Name">
                      <input value={studentForm.referenceName} onChange={(e) => updateStudentField('referenceName', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Reference Number">
                      <input value={studentForm.referenceNumber} onChange={(e) => updateStudentField('referenceNumber', e.target.value)} className={studentInputClass} />
                    </StudentField>
                    <StudentField label="Reference Remark">
                      <input value={studentForm.referenceRemark} onChange={(e) => updateStudentField('referenceRemark', e.target.value)} className={studentInputClass} />
                    </StudentField>
                  </div>
                </StudentSection>

                <StudentSection title="Other Info">
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    <StudentField label="Admission Type">
                      <select value={studentForm.admissionType} onChange={(e) => updateStudentField('admissionType', e.target.value as StudentFormState['admissionType'])} className={studentInputClass}>
                        <option value="old">Old</option>
                        <option value="new">New</option>
                      </select>
                    </StudentField>
                    <StudentField label="Boarding Type">
                      <input value={studentForm.boardingType} onChange={(e) => updateStudentField('boardingType', e.target.value)} className={studentInputClass} placeholder="Day boarding / Hostel / Learning center" />
                    </StudentField>
                    <StudentField label="Special Needs / Other Info">
                      <textarea value={studentForm.specialNeeds} onChange={(e) => updateStudentField('specialNeeds', e.target.value)} className={`${studentInputClass} min-h-[42px]`} />
                    </StudentField>
                    <StudentField label="Availing Mess Facility">
                      <select value={studentForm.availingMessFacility} onChange={(e) => updateStudentField('availingMessFacility', e.target.value as StudentFormState['availingMessFacility'])} className={studentInputClass}>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </StudentField>
                    <StudentField label="Hostel Details">
                      <label className="flex h-[42px] items-center gap-2 rounded-lg border border-[#d8e2ec] bg-white px-3 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          checked={studentForm.hostelRequired}
                          onChange={(e) => {
                            updateStudentField('hostelRequired', e.target.checked);
                            if (!e.target.checked) {
                              updateStudentField('preferredHostelId', '');
                              updateStudentField('hostelRequestNote', '');
                            }
                          }}
                        />
                        Hostel Required
                      </label>
                    </StudentField>
                    {studentForm.hostelRequired && (
                      <>
                        <StudentField label="Preferred Hostel">
                          <select value={studentForm.preferredHostelId} onChange={(e) => updateStudentField('preferredHostelId', e.target.value)} className={studentInputClass}>
                            <option value="">Select hostel</option>
                            {hostels.filter((hostel) => hostel.is_active).map((hostel) => (
                              <option key={hostel.id} value={hostel.id}>
                                {hostel.name} | Available {hostel.available_beds}/{hostel.total_capacity}
                              </option>
                            ))}
                          </select>
                        </StudentField>
                        <StudentField label="Hostel Request Note">
                          <textarea
                            value={studentForm.hostelRequestNote}
                            onChange={(e) => updateStudentField('hostelRequestNote', e.target.value)}
                            className={`${studentInputClass} min-h-[42px]`}
                            placeholder="Room preference, medical note, mess note, guardian instructions..."
                          />
                        </StudentField>
                        <div className="md:col-span-2">
                          <button
                            type="submit"
                            form="student-structured-form"
                            onClick={() => {
                              setSendHostelRequestOnSubmit(true);
                              setSendToEduPayOnSubmit(false);
                            }}
                            disabled={isSubmitting || !studentForm.preferredHostelId}
                            className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-70"
                          >
                            {isSubmitting ? 'Sending...' : 'Send Hostel Request'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </StudentSection>

                <StudentSection title="Add Document">
                  <input ref={studentDocumentInputRef} type="file" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp" className="hidden" onChange={handleStudentDocumentInputChange} />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-slate-500">Optional. PDF, Word or image files, up to 10 MB each. They are saved when you save the student.</p>
                    <button type="button" onClick={() => studentDocumentInputRef.current?.click()} className="inline-flex items-center gap-2 rounded-xl border border-purple-300 bg-white px-4 py-2 text-sm font-semibold text-purple-700 hover:bg-purple-50">
                      <Plus className="h-4 w-4" />
                      Add Document
                    </button>
                  </div>
                  {savedStudentDocuments.length ? (
                    <div className="mt-4 space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-purple-700">Saved documents</p>
                      {savedStudentDocuments.map((document) => (
                        <div key={document.id} className="flex flex-col gap-3 rounded-xl border border-purple-100 bg-purple-50/50 px-4 py-3 md:flex-row md:items-center md:justify-between">
                          <div className="flex items-center gap-3">
                            <div className="rounded-lg bg-white p-2 text-purple-600 shadow-sm">
                              <FileText className="h-4 w-4" />
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-slate-800">{document.name}</p>
                              <p className="text-xs text-slate-500">
                                {document.size ? `${(document.size / 1024).toFixed(1)} KB` : ''}
                                {document.uploaded_at ? ` · added ${new Date(document.uploaded_at).toLocaleDateString('en-IN')}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            {document.url ? (
                              <a href={document.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                                <ExternalLink className="h-3.5 w-3.5" />
                                Open
                              </a>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => void handleRemoveSavedDocument(document)}
                              disabled={removingDocumentId === document.id}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {removingDocumentId === document.id ? 'Removing...' : 'Remove'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {studentDocuments.length ? (
                    <div className="mt-4 space-y-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">New (saved with the student)</p>
                      {studentDocuments.map((document) => (
                        <div key={document.id} className="flex flex-col gap-3 rounded-lg border border-[#e6ebf0] bg-[#fafbfc] px-4 py-3 md:flex-row md:items-center md:justify-between">
                          <div className="flex items-center gap-3">
                            <div className="rounded-lg bg-white p-2 text-[#a9680d] shadow-sm">
                              <FileText className="h-4 w-4" />
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-slate-800">{document.file.name}</p>
                              <p className="text-xs text-slate-500">{(document.file.size / 1024).toFixed(1)} KB</p>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button type="button" onClick={() => handlePreviewStudentDocument(document)} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700">
                              <ExternalLink className="h-3.5 w-3.5" />
                              Preview
                            </button>
                            <button type="button" onClick={() => handleRemoveStudentDocument(document.id)} className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </StudentSection>
              </form>
            </div>
          </div>
        )}

        {studentCameraOpen && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-4">
            <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Capture Student Photo</h3>
                  <p className="text-sm text-slate-500">Take the student's photo with the camera.</p>
                </div>
                <button type="button" onClick={stopStudentCamera} className="rounded-full p-2 text-slate-500 hover:bg-slate-100">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="overflow-hidden rounded-2xl bg-slate-950">
                <video ref={studentVideoRef} autoPlay playsInline muted className="h-[420px] w-full object-cover" />
              </div>
              <canvas ref={studentCanvasRef} className="hidden" />
              <div className="mt-4 flex flex-wrap justify-end gap-3">
                <button type="button" onClick={stopStudentCamera} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">
                  Cancel
                </button>
                <button type="button" onClick={handleCaptureStudentPhoto} className="inline-flex items-center gap-2 rounded-lg bg-[#c07a10] px-4 py-2 text-sm font-semibold text-white">
                  <Camera className="h-4 w-4" />
                  Capture Photo
                </button>
              </div>
            </div>
          </div>
        )}

        {deleteAllConfirm && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg shadow-lg p-6 max-w-sm w-full">
              <h3 className="text-lg font-semibold mb-3">
                {isPlatformSuperAdmin ? 'Confirm delete all students' : 'Confirm delete all students request'}
              </h3>
              <p className="text-sm text-gray-600 mb-6">
                {isPlatformSuperAdmin
                  ? 'This action cannot be undone. Are you sure you want to permanently delete all student records?'
                  : 'This will create a bulk delete approval request for Super Admin review. The records will not be deleted immediately.'}
              </p>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setDeleteAllConfirm(false)}
                  className="px-4 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDeleteAllStudents}
                  disabled={deletingAll}
                  className="px-4 py-2 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deletingAll ? 'Deleting...' : isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
