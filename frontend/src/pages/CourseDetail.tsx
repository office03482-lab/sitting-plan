import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  EyeOff,
  Clock,
  FileText,
  Layers,
  Pencil,
  PlayCircle,
  Plus,
  Save,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';

import {
  ASSIGNMENT_STATUS,
  ConfirmDialog,
  EmptyState,
  Hero,
  Notice,
  PageShell,
  Pill,
  SkeletonCards,
  StatCard,
  UploadProgress,
  VISIBILITY_LABELS,
  cardClass,
  deleteButton,
  editButton,
  formatDateTime,
  heroButton,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from '@/components/lms/LmsUi';
import GradingPanel from '@/components/lms/GradingPanel';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService, getRequestErrorMessage } from '@services/api';
import { useRefDataStore } from '@store/referenceData';
import type { LmsAssignment, LmsCourse, LmsCourseModule, LmsLesson } from '@types';
import { assignmentDueState } from '@/utils/lms';
import {
  assignmentDeleteMessage,
  courseDeleteMessage,
  formatDuration,
  isoToLocalDateTimeInput,
  lessonDeleteMessage,
  localDateTimeToIso,
  moduleDeleteMessage,
  nextDisplayOrder,
} from '@/utils/lms';
import { safeUrl } from '@/utils/safeUrl';

type LessonResourceDraft = {
  title: string;
  resource_type: string;
  resource_url: string;
};

type AssignmentFileDraft = {
  title: string;
  url: string;
  file_type: string;
};

type Panel = 'module' | 'lesson' | 'assignment';

type DeleteTarget = { kind: 'course' | Panel; id: string; title: string; message: string };

const VIDEO_ACCEPT = 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v';
const ASSIGNMENT_ACCEPT = '.pdf,.docx,.zip,image/png,image/jpeg,image/webp';

const RESOURCE_TYPES: Record<string, { label: string; accept?: string; upload: boolean }> = {
  mp4: { label: 'Video (MP4)', accept: VIDEO_ACCEPT, upload: true },
  pdf: { label: 'PDF', accept: '.pdf,application/pdf', upload: true },
  docx: { label: 'Word notes (DOCX)', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', upload: true },
  zip: { label: 'ZIP resources', accept: '.zip,application/zip,application/x-zip-compressed', upload: true },
  link: { label: 'External link', upload: false },
  note: { label: 'Inline note (uses lesson notes)', upload: false },
};

const emptyLessonForm = (moduleId = '') => ({
  module_id: moduleId,
  title: '',
  description: '',
  lesson_type: 'video',
  video_url: '',
  content_text: '',
  duration_minutes: '',
  resources: [] as LessonResourceDraft[],
});

const emptyAssignmentForm = () => ({
  title: '',
  description: '',
  due_at: '',
  attachment_url: '',
  max_score: 100,
  batch_assignment_ids: [] as string[],
  status: 'published',
  reference_files: [] as AssignmentFileDraft[],
});

export default function CourseDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const canManage = user?.role === 'teacher' || user?.role === 'admin';
  const effectiveSchoolId = useEffectiveSchoolId();

  const [course, setCourse] = useState<LmsCourse | null>(null);
  const [assignments, setAssignments] = useState<LmsAssignment[]>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [panel, setPanel] = useState<Panel>('module');
  const [uploadingKey, setUploadingKey] = useState('');
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [moduleForm, setModuleForm] = useState({ title: '', description: '' });
  const [lessonForm, setLessonForm] = useState(emptyLessonForm());
  const [assignmentForm, setAssignmentForm] = useState(emptyAssignmentForm());
  // Which item the form is editing (null: the form adds a new one).
  const [editing, setEditing] = useState<{ kind: Panel; id: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [grading, setGrading] = useState<LmsAssignment | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const editingId = (kind: Panel) => (editing?.kind === kind ? editing.id : null);

  useEffect(() => {
    if (!canRunRequests || !id) return;
    void loadPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests, id]);

  useEffect(() => {
    if (!canRunRequests || !canManage || !effectiveSchoolId) return;
    useRefDataStore
      .getState()
      .getBatches(effectiveSchoolId, 'batch')
      .then((rows) => setBatches(rows.filter((row) => row?.id && row?.is_active !== false).map((row) => ({ id: String(row.id), name: String(row.name || '') }))))
      .catch(() => setBatches([]));
  }, [canRunRequests, canManage, effectiveSchoolId]);

  const moduleOptions = useMemo(() => course?.modules || [], [course?.modules]);
  const batchNames = useMemo(() => new Map(batches.map((batch) => [batch.id, batch.name])), [batches]);

  const loadPage = async () => {
    try {
      setLoading(true);
      setError('');
      const [courseResponse, assignmentResponse] = await Promise.all([
        apiService.getLmsCourse(id),
        apiService.listLmsAssignments({ course_id: id }),
      ]);
      setCourse(courseResponse.data);
      setAssignments(assignmentResponse.data || []);
      const firstModuleId = (courseResponse.data.modules || [])[0]?.id;
      if (firstModuleId) {
        setLessonForm((current) => ({
          ...current,
          module_id: current.module_id && courseResponse.data.modules.some((module) => module.id === current.module_id) ? current.module_id : firstModuleId,
        }));
      }
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load this course.'));
    } finally {
      setLoading(false);
    }
  };

  const notify = (message: string) => {
    setError('');
    setBanner(message);
  };

  const fail = (requestError: unknown, fallback: string) => {
    setBanner('');
    setError(getRequestErrorMessage(requestError, fallback));
  };

  const failMessage = (message: string) => {
    setBanner('');
    setError(message);
  };

  const handleTogglePublish = async () => {
    if (!course) return;
    try {
      setSaving(true);
      const response = await apiService.updateLmsCourse(course.id, { is_published: !course.is_published });
      setCourse(response.data);
      notify(response.data.is_published ? 'Course published. Students can now open it.' : 'Course moved back to draft. Students can no longer see it.');
    } catch (requestError) {
      fail(requestError, 'Could not change the course status.');
    } finally {
      setSaving(false);
    }
  };

  const showPanel = (key: Panel) => {
    window.setTimeout(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    setPanel(key);
  };

  const resetForms = () => {
    setModuleForm({ title: '', description: '' });
    setLessonForm(emptyLessonForm(lessonForm.module_id || moduleOptions[0]?.id || ''));
    setAssignmentForm(emptyAssignmentForm());
  };

  const cancelEdit = () => {
    setEditing(null);
    resetForms();
  };

  const startEditModule = (module: LmsCourseModule) => {
    setEditing({ kind: 'module', id: module.id });
    setModuleForm({ title: module.title || '', description: module.description || '' });
    showPanel('module');
  };

  const startEditLesson = (lesson: LmsLesson) => {
    setEditing({ kind: 'lesson', id: lesson.id });
    setLessonForm({
      module_id: lesson.module_id,
      title: lesson.title || '',
      description: lesson.description || '',
      lesson_type: lesson.lesson_type || 'video',
      video_url: lesson.video_url || '',
      content_text: lesson.content_text || '',
      duration_minutes: lesson.duration_seconds ? String(Math.round((lesson.duration_seconds / 60) * 100) / 100) : '',
      resources: (lesson.resources || []).map((resource) => ({
        title: resource.title || '',
        resource_type: resource.resource_type || 'pdf',
        resource_url: resource.resource_url || '',
      })),
    });
    showPanel('lesson');
  };

  const startEditAssignment = (assignment: LmsAssignment) => {
    setEditing({ kind: 'assignment', id: assignment.id });
    setAssignmentForm({
      title: assignment.title || '',
      description: assignment.description || '',
      due_at: isoToLocalDateTimeInput(assignment.due_at),
      attachment_url: assignment.attachment_url || '',
      max_score: Number(assignment.max_score) || 100,
      batch_assignment_ids: [...(assignment.batch_assignment_ids || [])],
      status: assignment.status || 'draft',
      reference_files: (assignment.reference_files || []).map((file) => ({
        title: String(file.title || ''),
        url: String(file.url || ''),
        file_type: String(file.file_type || 'pdf'),
      })),
    });
    showPanel('assignment');
  };

  const askDelete = (target: DeleteTarget) => {
    setDeleteError('');
    setDeleteTarget(target);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const { kind, id: targetId, title } = deleteTarget;
    try {
      setDeleting(true);
      setDeleteError('');
      if (kind === 'course') await apiService.deleteLmsCourse(targetId);
      else if (kind === 'module') await apiService.deleteLmsModule(targetId);
      else if (kind === 'lesson') await apiService.deleteLmsLesson(targetId);
      else await apiService.deleteLmsAssignment(targetId);
      setDeleteTarget(null);
      if (kind === 'course') {
        navigate('/courses');
        return;
      }
      if (editing?.id === targetId) cancelEdit();
      notify(`${kind === 'module' ? 'Module' : kind === 'lesson' ? 'Lesson' : 'Assignment'} "${title}" deleted.`);
      await loadPage();
    } catch (requestError) {
      setDeleteError(getRequestErrorMessage(requestError, 'Could not delete it.'));
    } finally {
      setDeleting(false);
    }
  };

  const handleCreateModule = async () => {
    if (!course) return;
    if (!moduleForm.title.trim()) {
      failMessage('Please enter a module title.');
      return;
    }
    const moduleId = editingId('module');
    if (moduleId) {
      try {
        setSaving(true);
        await apiService.updateLmsModule(moduleId, { title: moduleForm.title.trim(), description: moduleForm.description.trim() || null });
        notify('Module updated.');
        cancelEdit();
        await loadPage();
      } catch (requestError) {
        fail(requestError, 'Could not save the module.');
      } finally {
        setSaving(false);
      }
      return;
    }
    try {
      setSaving(true);
      await apiService.createLmsModule({
        course_id: course.id,
        title: moduleForm.title.trim(),
        description: moduleForm.description.trim() || undefined,
        display_order: nextDisplayOrder(course.modules || []),
      });
      notify('Module added.');
      setModuleForm({ title: '', description: '' });
      await loadPage();
      setPanel('lesson');
    } catch (requestError) {
      fail(requestError, 'Could not add the module.');
    } finally {
      setSaving(false);
    }
  };

  const trackProgress = (key: string) => (progressEvent: { loaded?: number; total?: number }) => {
    const total = Number(progressEvent.total || 0);
    const loaded = Number(progressEvent.loaded || 0);
    if (!total) return;
    setUploadProgress((current) => ({ ...current, [key]: Math.round((loaded / total) * 100) }));
  };

  const finishUpload = (message: string) => {
    notify(message);
    setUploadingKey('');
  };

  const failUpload = (requestError: unknown, fallback: string) => {
    fail(requestError, fallback);
    setUploadingKey('');
  };

  const uploadLessonPrimaryVideo = async (file: File) => {
    try {
      setUploadingKey('lesson-primary-video');
      const response = await apiService.uploadVideo(file, { purpose: 'lms', onUploadProgress: trackProgress('lesson-primary-video') });
      setLessonForm((current) => ({ ...current, video_url: response.data.url }));
      finishUpload('Lesson video uploaded.');
    } catch (requestError) {
      failUpload(requestError, 'Could not upload the lesson video.');
    }
  };

  const uploadLessonResourceFile = async (index: number, file: File, resourceType: string) => {
    const key = `lesson-resource-${index}`;
    try {
      setUploadingKey(key);
      const uploader =
        resourceType === 'mp4'
          ? apiService.uploadVideo(file, { purpose: 'lms', onUploadProgress: trackProgress(key) })
          : apiService.uploadDocument(file, { purpose: 'lms', onUploadProgress: trackProgress(key) });
      const response = await uploader;
      setLessonForm((current) => ({
        ...current,
        resources: current.resources.map((item, itemIndex) =>
          itemIndex === index ? { ...item, resource_url: response.data.url, title: item.title || file.name } : item,
        ),
      }));
      finishUpload('Resource file uploaded.');
    } catch (requestError) {
      failUpload(requestError, 'Could not upload the resource file.');
    }
  };

  const uploadAssignmentBrief = async (file: File) => {
    try {
      setUploadingKey('assignment-brief');
      const response = await apiService.uploadAssignmentFile(file, { onUploadProgress: trackProgress('assignment-brief') });
      setAssignmentForm((current) => ({ ...current, attachment_url: response.data.url }));
      finishUpload('Assignment question file uploaded.');
    } catch (requestError) {
      failUpload(requestError, 'Could not upload the assignment file.');
    }
  };

  const uploadAssignmentReferenceFile = async (index: number, file: File) => {
    const key = `assignment-reference-${index}`;
    try {
      setUploadingKey(key);
      const response = await apiService.uploadAssignmentFile(file, { onUploadProgress: trackProgress(key) });
      setAssignmentForm((current) => ({
        ...current,
        reference_files: current.reference_files.map((item, itemIndex) =>
          itemIndex === index ? { ...item, url: response.data.url, title: item.title || file.name } : item,
        ),
      }));
      finishUpload('Reference file uploaded.');
    } catch (requestError) {
      failUpload(requestError, 'Could not upload the reference file.');
    }
  };

  const handleCreateLesson = async () => {
    if (!course) return;
    if (!lessonForm.module_id) {
      failMessage('Add a module first, then choose it for the lesson.');
      return;
    }
    if (!lessonForm.title.trim()) {
      failMessage('Please enter a lesson title.');
      return;
    }
    const resources = lessonForm.resources.filter((resource) => resource.title.trim() || resource.resource_url.trim());
    const missingUrl = resources.find((resource) => resource.resource_type !== 'note' && !resource.resource_url.trim());
    if (missingUrl) {
      failMessage(`Resource "${missingUrl.title || 'untitled'}" has no file or link yet.`);
      return;
    }
    const targetModule = moduleOptions.find((module) => module.id === lessonForm.module_id);
    const lessonId = editingId('lesson');
    if (lessonId) {
      try {
        setSaving(true);
        // Empty fields are sent as null so clearing a field really clears it; resources are replaced as a set.
        await apiService.updateLmsLesson(lessonId, {
          title: lessonForm.title.trim(),
          description: lessonForm.description.trim() || null,
          lesson_type: lessonForm.lesson_type,
          video_url: lessonForm.video_url.trim() || null,
          content_text: lessonForm.content_text || null,
          duration_seconds: Math.max(Math.round(Number(lessonForm.duration_minutes || 0) * 60), 0),
          resources: resources.map((resource) => ({
            title: resource.title.trim() || 'Resource',
            resource_type: resource.resource_type,
            resource_url: resource.resource_url.trim() || undefined,
            text_content: resource.resource_type === 'note' ? lessonForm.content_text || undefined : undefined,
          })),
        });
        notify('Lesson updated.');
        cancelEdit();
        await loadPage();
      } catch (requestError) {
        fail(requestError, 'Could not save the lesson.');
      } finally {
        setSaving(false);
      }
      return;
    }
    try {
      setSaving(true);
      await apiService.createLmsLesson({
        course_id: course.id,
        module_id: lessonForm.module_id,
        title: lessonForm.title.trim(),
        description: lessonForm.description.trim() || undefined,
        lesson_type: lessonForm.lesson_type,
        video_url: lessonForm.video_url.trim() || undefined,
        content_text: lessonForm.content_text || undefined,
        duration_seconds: Math.max(Math.round(Number(lessonForm.duration_minutes || 0) * 60), 0),
        display_order: nextDisplayOrder(targetModule?.lessons || []),
        resources: resources.map((resource) => ({
          title: resource.title.trim() || 'Resource',
          resource_type: resource.resource_type,
          resource_url: resource.resource_url.trim() || undefined,
          text_content: resource.resource_type === 'note' ? lessonForm.content_text || undefined : undefined,
        })),
      });
      notify('Lesson added.');
      setLessonForm(emptyLessonForm(lessonForm.module_id));
      await loadPage();
    } catch (requestError) {
      fail(requestError, 'Could not add the lesson.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAssignment = async () => {
    if (!course) return;
    if (!assignmentForm.title.trim()) {
      failMessage('Please enter an assignment title.');
      return;
    }
    const maxScore = Number(assignmentForm.max_score);
    if (!Number.isFinite(maxScore) || maxScore <= 0) {
      failMessage('Maximum marks must be more than 0.');
      return;
    }
    const assignmentId = editingId('assignment');
    if (assignmentId) {
      try {
        setSaving(true);
        await apiService.updateLmsAssignment(assignmentId, {
          title: assignmentForm.title.trim(),
          description: assignmentForm.description.trim() || null,
          due_at: localDateTimeToIso(assignmentForm.due_at) ?? null,
          attachment_url: assignmentForm.attachment_url || null,
          max_score: maxScore,
          batch_assignment_ids: assignmentForm.batch_assignment_ids,
          reference_files: assignmentForm.reference_files
            .filter((item) => item.url.trim())
            .map((item) => ({ title: item.title.trim() || 'Reference file', url: item.url.trim(), file_type: item.file_type })),
          status: assignmentForm.status,
        });
        notify('Assignment updated.');
        cancelEdit();
        await loadPage();
      } catch (requestError) {
        fail(requestError, 'Could not save the assignment.');
      } finally {
        setSaving(false);
      }
      return;
    }
    try {
      setSaving(true);
      await apiService.createLmsAssignment({
        course_id: course.id,
        title: assignmentForm.title.trim(),
        description: assignmentForm.description.trim() || undefined,
        due_at: localDateTimeToIso(assignmentForm.due_at),
        attachment_url: assignmentForm.attachment_url || undefined,
        max_score: maxScore,
        batch_assignment_ids: assignmentForm.batch_assignment_ids,
        reference_files: assignmentForm.reference_files
          .filter((item) => item.url.trim())
          .map((item) => ({ title: item.title.trim() || 'Reference file', url: item.url.trim(), file_type: item.file_type })),
        status: assignmentForm.status,
      });
      notify(
        assignmentForm.status !== 'published'
          ? 'Assignment saved as draft.'
          : course.is_published
            ? 'Assignment published.'
            : 'Assignment saved, but this course is still a draft, so students cannot see it. Use "Publish Course" to send it to them.',
      );
      setAssignmentForm(emptyAssignmentForm());
      await loadPage();
    } catch (requestError) {
      fail(requestError, 'Could not create the assignment.');
    } finally {
      setSaving(false);
    }
  };

  const handleAssignmentStatus = async (assignment: LmsAssignment, status: string) => {
    try {
      setSaving(true);
      await apiService.updateLmsAssignment(assignment.id, { status });
      notify(
        status === 'published'
          ? (course?.is_published ? 'Assignment published.' : 'Assignment published, but this course is still a draft, so students cannot see it. Use "Publish Course" to send it to them.')
          : status === 'closed' ? 'Assignment closed.' : 'Assignment moved to draft.',
      );
      await loadPage();
    } catch (requestError) {
      fail(requestError, 'Could not change the assignment status.');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !course) {
    return (
      <PageShell>
        <div className="h-44 animate-pulse rounded-[1.75rem] bg-gradient-to-r from-indigo-200 via-sky-200 to-cyan-200" />
        <section className="grid gap-5 lg:grid-cols-2">
          <SkeletonCards count={2} className="h-64" />
        </section>
      </PageShell>
    );
  }

  if (!course) {
    return (
      <PageShell>
        <Link to="/courses" className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:text-indigo-900">
          <ArrowLeft size={16} /> All courses
        </Link>
        <Notice type="error" message={error || 'Course not found.'} />
      </PageShell>
    );
  }

  const visibility = VISIBILITY_LABELS[course.visibility];
  const audience =
    course.visibility === 'batch' && course.batch_id
      ? `Batch: ${batchNames.get(course.batch_id) || 'selected batch'}`
      : course.visibility === 'batch'
        ? 'All students'
        : course.visibility === 'class' && course.target_class_name
          ? `Class ${course.target_class_name}${course.target_section ? ` - ${course.target_section}` : ''}`
          : visibility?.label || course.visibility;

  const draftAssignments = assignments.filter((item) => item.status === 'draft').length;
  const openLessonForm = (moduleId?: string) => {
    if (editing) cancelEdit();
    if (!moduleOptions.length) {
      showPanel('module');
      return;
    }
    if (moduleId) setLessonForm(emptyLessonForm(moduleId));
    showPanel('lesson');
  };
  const openAssignmentForm = () => {
    if (editing) cancelEdit();
    showPanel('assignment');
  };
  const setupSteps = [
    {
      title: 'Details & who sees it',
      done: true,
      text: audience,
      action: <Link to={`/courses?edit=${course.id}`} className="text-xs font-semibold text-indigo-700 hover:text-indigo-900">Edit details</Link>,
    },
    {
      title: 'Lessons',
      done: course.lesson_count > 0,
      text: course.lesson_count
        ? `${course.module_count} module${course.module_count === 1 ? '' : 's'}, ${course.lesson_count} lesson${course.lesson_count === 1 ? '' : 's'}`
        : course.module_count ? 'Modules ready, add lessons to them' : 'First add a module (unit), then lessons',
      action: (
        <button type="button" onClick={() => openLessonForm()} className="text-xs font-semibold text-indigo-700 hover:text-indigo-900">
          {moduleOptions.length ? '+ Add lesson' : '+ Add module'}
        </button>
      ),
    },
    {
      title: 'Assignments',
      optional: true,
      done: assignments.length > 0,
      text: assignments.length
        ? `${assignments.length} assignment${assignments.length === 1 ? '' : 's'}${draftAssignments ? ` (${draftAssignments} draft)` : ''}`
        : 'Optional: homework with marks',
      action: <button type="button" onClick={openAssignmentForm} className="text-xs font-semibold text-indigo-700 hover:text-indigo-900">+ Add assignment</button>,
    },
    {
      title: 'Publish',
      done: course.is_published,
      text: course.is_published ? 'Live: students can open it' : 'Draft: students see nothing yet',
      action: (
        <button type="button" disabled={saving} onClick={() => void handleTogglePublish()} className={`text-xs font-semibold ${course.is_published ? 'text-slate-500 hover:text-slate-800' : 'text-emerald-700 hover:text-emerald-900'}`}>
          {course.is_published ? 'Move to draft' : 'Publish course'}
        </button>
      ),
    },
  ];

  const panelButton = (key: Panel, label: string, Icon: typeof Layers) => (
    <button
      type="button"
      onClick={() => {
        if (editing && editing.kind !== key) cancelEdit();
        setPanel(key);
      }}
      className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${panel === key ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-700'}`}
    >
      <Icon size={16} /> {label}
    </button>
  );

  return (
    <PageShell>
      <Link to="/courses" className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:text-indigo-900">
        <ArrowLeft size={16} /> All courses
      </Link>

      <Hero
        kicker={course.course_code ? `Course · ${course.course_code}` : 'Course'}
        title={course.title}
        description={course.description || 'No description added.'}
        actions={
          <>
            {course.intro_video_url ? (
              <a href={safeUrl(course.intro_video_url)} target="_blank" rel="noreferrer" className={heroButton}>
                <PlayCircle size={16} /> Intro video
              </a>
            ) : null}
            {canManage ? (
              <>
                <button type="button" className={heroButton} disabled={saving} onClick={() => void handleTogglePublish()}>
                  {course.is_published ? 'Move to Draft' : 'Publish Course'}
                </button>
                <Link to={`/courses?edit=${course.id}`} className={heroButton}>
                  <Pencil size={16} /> Edit Course
                </Link>
                <button
                  type="button"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500/90 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-500"
                  onClick={() => askDelete({ kind: 'course', id: course.id, title: course.title, message: courseDeleteMessage(course) })}
                >
                  <Trash2 size={16} /> Delete Course
                </button>
              </>
            ) : null}
          </>
        }
      >
        {/* Publish state and audience are for the people who run the course; a student is already in it. */}
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${course.is_published ? 'bg-emerald-400/25 text-white' : 'bg-amber-300/30 text-white'}`}>
              {course.is_published ? 'Published' : 'Draft - hidden from students'}
            </span>
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">{audience}</span>
          </div>
        ) : null}
      </Hero>

      {canManage ? (
        <>
          {!course.is_published ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
              <EyeOff size={20} className="shrink-0" />
              <p className="min-w-0 flex-1 text-sm">
                <strong>This course is a draft.</strong> Students see nothing from it: no lessons and no assignments, even published ones.
                {!course.lesson_count ? ' Add lessons first, then publish it.' : ' Publish it when it is ready.'}
              </p>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleTogglePublish()}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-60"
              >
                Publish course
              </button>
            </div>
          ) : null}
          <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {setupSteps.map((step, index) => (
              <li
                key={step.title}
                className={`rounded-2xl border p-4 shadow-sm ${step.done ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white'}`}
              >
                <div className="flex items-center gap-2">
                  {step.done ? (
                    <CheckCircle2 size={22} className="shrink-0 text-emerald-600" />
                  ) : (
                    <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-600">{index + 1}</span>
                  )}
                  <p className="text-sm font-bold text-slate-900">
                    {index + 1}. {step.title}
                    {step.optional ? <span className="ml-1 text-[10px] font-semibold uppercase text-slate-400">optional</span> : null}
                  </p>
                </div>
                <p className="mt-1.5 min-h-[2rem] text-xs text-slate-600">{step.text}</p>
                <div className="mt-2">{step.action}</div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <section className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Modules" value={course.module_count} icon={Layers} tone="indigo" />
          <StatCard label="Lessons" value={course.lesson_count} icon={PlayCircle} tone="sky" />
          <StatCard label="Assignments" value={course.assignment_count} icon={ClipboardList} tone="amber" />
        </section>
      )}

      <Notice type="success" message={banner} onClose={() => setBanner('')} />
      <Notice type="error" message={error} onClose={() => setError('')} />

      {canManage ? (
        <section ref={panelRef} className={`${cardClass} scroll-mt-4 overflow-hidden`}>
          <div className="flex flex-wrap items-center gap-1 border-b border-slate-100 bg-slate-50/70 p-2">
            <span className="px-2 text-xs font-bold uppercase tracking-[0.14em] text-slate-400">Add to course</span>
            {panelButton('module', editingId('module') ? 'Edit Module' : 'Add Module', Layers)}
            {panelButton('lesson', editingId('lesson') ? 'Edit Lesson' : 'Add Lesson', PlayCircle)}
            {panelButton('assignment', editingId('assignment') ? 'Edit Assignment' : 'Add Assignment', ClipboardList)}
          </div>
          {editing && editing.kind === panel ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 bg-amber-50 px-5 py-2.5 text-sm text-amber-800">
              <span className="font-semibold">Editing - change the fields below and press Save Changes.</span>
              <button type="button" className="rounded-lg px-2 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100" onClick={cancelEdit}>
                Cancel edit
              </button>
            </div>
          ) : null}

          {panel === 'module' ? (
            <div className="grid gap-4 p-5 md:grid-cols-2">
              <div>
                <label className={labelClass}>Module title *</label>
                <input className={inputClass} placeholder="e.g. Unit 1 - Motion" value={moduleForm.title} onChange={(e) => setModuleForm({ ...moduleForm, title: e.target.value })} />
              </div>
              <div>
                <label className={labelClass}>Description</label>
                <input className={inputClass} placeholder="Optional" value={moduleForm.description} onChange={(e) => setModuleForm({ ...moduleForm, description: e.target.value })} />
              </div>
              <div className="md:col-span-2 flex items-center justify-between gap-3">
                <p className="text-xs text-slate-500">{editingId('module') ? 'The module keeps its place in the course.' : 'New modules are added at the end of the course.'}</p>
                <button type="button" onClick={() => void handleCreateModule()} disabled={saving} className={primaryButton}>
                  {editingId('module') ? <Save size={16} /> : <Plus size={16} />} {saving ? 'Saving…' : editingId('module') ? 'Save Changes' : 'Add Module'}
                </button>
              </div>
            </div>
          ) : null}

          {panel === 'lesson' ? (
            <div className="space-y-4 p-5">
              {!moduleOptions.length ? (
                <Notice type="warning" message="This course has no modules yet. Add a module first, then add lessons to it." />
              ) : null}
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className={labelClass}>Module *</label>
                  <select className={inputClass} value={lessonForm.module_id} disabled={!!editingId('lesson')} onChange={(e) => setLessonForm({ ...lessonForm, module_id: e.target.value })}>
                    <option value="">Select module</option>
                    {moduleOptions.map((module) => <option key={module.id} value={module.id}>{module.title}</option>)}
                  </select>
                  {editingId('lesson') ? <p className="mt-1 text-xs text-slate-500">A lesson stays in its module.</p> : null}
                </div>
                <div>
                  <label className={labelClass}>Lesson title *</label>
                  <input className={inputClass} placeholder="e.g. Equations of motion" value={lessonForm.title} onChange={(e) => setLessonForm({ ...lessonForm, title: e.target.value })} />
                </div>
                <div>
                  <label className={labelClass}>Lesson type</label>
                  <select className={inputClass} value={lessonForm.lesson_type} onChange={(e) => setLessonForm({ ...lessonForm, lesson_type: e.target.value })}>
                    <option value="video">Video</option>
                    <option value="pdf">PDF</option>
                    <option value="note">Notes</option>
                    <option value="mixed">Mixed</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Duration (minutes)</label>
                  <input type="number" min="0" step="1" className={inputClass} placeholder="Optional" value={lessonForm.duration_minutes} onChange={(e) => setLessonForm({ ...lessonForm, duration_minutes: e.target.value })} />
                </div>
                <div className="md:col-span-2">
                  <label className={labelClass}>Short description</label>
                  <input className={inputClass} placeholder="Optional" value={lessonForm.description} onChange={(e) => setLessonForm({ ...lessonForm, description: e.target.value })} />
                </div>
                <div className="md:col-span-2 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4">
                  <label className={labelClass}>Lesson video</label>
                  <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-center">
                    <input className={inputClass} placeholder="Paste a YouTube / Vimeo / Drive link, or upload a file" value={lessonForm.video_url} onChange={(e) => setLessonForm({ ...lessonForm, video_url: e.target.value })} />
                    <label className={`${secondaryButton} cursor-pointer`}>
                      <Upload size={16} /> Upload video
                      <input type="file" accept={VIDEO_ACCEPT} className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void uploadLessonPrimaryVideo(file); }} />
                    </label>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">MP4, WebM, MOV or M4V, up to 1 GB.</p>
                  {uploadingKey === 'lesson-primary-video' ? <UploadProgress percent={uploadProgress['lesson-primary-video'] || 0} /> : null}
                </div>
                <div className="md:col-span-2">
                  <label className={labelClass}>Lesson notes</label>
                  <textarea className={inputClass} rows={4} placeholder="Notes students read with the lesson (optional)" value={lessonForm.content_text} onChange={(e) => setLessonForm({ ...lessonForm, content_text: e.target.value })} />
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-slate-800">Resources (PDF, notes, links)</p>
                  <button
                    type="button"
                    onClick={() => setLessonForm((current) => ({ ...current, resources: [...current.resources, { title: '', resource_type: 'pdf', resource_url: '' }] }))}
                    className={secondaryButton}
                  >
                    <Plus size={16} /> Add Resource
                  </button>
                </div>
                {lessonForm.resources.map((resource, index) => {
                  const config = RESOURCE_TYPES[resource.resource_type] || RESOURCE_TYPES.pdf;
                  const update = (patch: Partial<LessonResourceDraft>) =>
                    setLessonForm((current) => ({
                      ...current,
                      resources: current.resources.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
                    }));
                  return (
                    <div key={`resource-${index}`} className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 md:grid-cols-[1fr_12rem_1fr_auto] md:items-start">
                      <input className={inputClass} placeholder="Resource title" value={resource.title} onChange={(e) => update({ title: e.target.value })} />
                      <select className={inputClass} value={resource.resource_type} onChange={(e) => update({ resource_type: e.target.value, resource_url: '' })}>
                        {Object.entries(RESOURCE_TYPES).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
                      </select>
                      <div>
                        {resource.resource_type === 'link' ? (
                          <input className={inputClass} placeholder="https://…" value={resource.resource_url} onChange={(e) => update({ resource_url: e.target.value })} />
                        ) : resource.resource_type === 'note' ? (
                          <p className="py-2.5 text-xs text-slate-500">Shows the lesson notes above as a resource.</p>
                        ) : (
                          <>
                            <label className={`${secondaryButton} w-full cursor-pointer`}>
                              <Upload size={16} /> {resource.resource_url ? 'Replace file' : 'Upload file'}
                              <input type="file" accept={config.accept} className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void uploadLessonResourceFile(index, file, resource.resource_type); }} />
                            </label>
                            {resource.resource_url ? (
                              <a href={safeUrl(resource.resource_url)} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs font-semibold text-indigo-700 hover:text-indigo-900">Preview uploaded file</a>
                            ) : null}
                            {uploadingKey === `lesson-resource-${index}` ? <UploadProgress percent={uploadProgress[`lesson-resource-${index}`] || 0} /> : null}
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        className="rounded-xl p-2.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Remove resource"
                        onClick={() => setLessonForm((current) => ({ ...current, resources: current.resources.filter((_, itemIndex) => itemIndex !== index) }))}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <button type="button" onClick={() => void handleCreateLesson()} disabled={saving || !!uploadingKey} className={primaryButton}>
                  {editingId('lesson') ? <Save size={16} /> : <Plus size={16} />} {saving ? 'Saving…' : editingId('lesson') ? 'Save Changes' : 'Add Lesson'}
                </button>
              </div>
            </div>
          ) : null}

          {panel === 'assignment' ? (
            <div className="space-y-4 p-5">
              {!course.is_published ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  This course is a <strong>draft</strong>. Students do not see it or its assignments until you press <strong>Publish Course</strong> above.
                </div>
              ) : null}
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className={labelClass}>Assignment title *</label>
                  <input className={inputClass} placeholder="e.g. Worksheet 1" value={assignmentForm.title} onChange={(e) => setAssignmentForm({ ...assignmentForm, title: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>Maximum marks *</label>
                    <input type="number" min="1" className={inputClass} value={assignmentForm.max_score} onChange={(e) => setAssignmentForm({ ...assignmentForm, max_score: Number(e.target.value) })} />
                  </div>
                  <div>
                    <label className={labelClass}>Assignment status</label>
                    <select className={inputClass} value={assignmentForm.status} onChange={(e) => setAssignmentForm({ ...assignmentForm, status: e.target.value })}>
                      <option value="published">{editingId('assignment') ? 'Published' : 'Publish now'}</option>
                      <option value="draft">{editingId('assignment') ? 'Draft (hidden)' : 'Save as draft'}</option>
                      {editingId('assignment') ? <option value="closed">Closed</option> : null}
                    </select>
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className={labelClass}>Instructions</label>
                  <textarea className={inputClass} rows={3} placeholder="What should students do?" value={assignmentForm.description} onChange={(e) => setAssignmentForm({ ...assignmentForm, description: e.target.value })} />
                </div>
                <div>
                  <label className={labelClass}>Due date and time</label>
                  <input type="datetime-local" className={inputClass} value={assignmentForm.due_at} onChange={(e) => setAssignmentForm({ ...assignmentForm, due_at: e.target.value })} />
                  <p className="mt-1 text-xs text-slate-500">Leave empty for no deadline.</p>
                </div>
                <div>
                  <label className={labelClass}>Question / brief file</label>
                  <label className={`${secondaryButton} w-full cursor-pointer`}>
                    <Upload size={16} /> {assignmentForm.attachment_url ? 'Replace file' : 'Upload file'}
                    <input type="file" accept={ASSIGNMENT_ACCEPT} className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void uploadAssignmentBrief(file); }} />
                  </label>
                  <p className="mt-1 text-xs text-slate-500">PDF, DOCX, ZIP or image, up to 100 MB.</p>
                  {assignmentForm.attachment_url ? (
                    <span className="mt-1 flex items-center gap-3">
                      <a href={safeUrl(assignmentForm.attachment_url)} target="_blank" rel="noreferrer" className="text-xs font-semibold text-indigo-700 hover:text-indigo-900">Preview uploaded file</a>
                      <button type="button" className="text-xs font-semibold text-rose-600 hover:text-rose-800" onClick={() => setAssignmentForm({ ...assignmentForm, attachment_url: '' })}>Remove</button>
                    </span>
                  ) : null}
                  {uploadingKey === 'assignment-brief' ? <UploadProgress percent={uploadProgress['assignment-brief'] || 0} /> : null}
                </div>
                {batches.length ? (
                  <div className="md:col-span-2">
                    <label className={labelClass}>Who gets this assignment</label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setAssignmentForm((current) => ({ ...current, batch_assignment_ids: [] }))}
                        className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition ${assignmentForm.batch_assignment_ids.length === 0 ? 'bg-emerald-600 text-white ring-emerald-600' : 'bg-white text-slate-600 ring-slate-200 hover:ring-emerald-300'}`}
                      >
                        Whole course
                      </button>
                      {batches.map((batch) => {
                        const selected = assignmentForm.batch_assignment_ids.includes(batch.id);
                        return (
                          <button
                            key={batch.id}
                            type="button"
                            onClick={() =>
                              setAssignmentForm((current) => ({
                                ...current,
                                batch_assignment_ids: selected
                                  ? current.batch_assignment_ids.filter((item) => item !== batch.id)
                                  : [...current.batch_assignment_ids, batch.id],
                              }))
                            }
                            className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition ${selected ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-600 ring-slate-200 hover:ring-indigo-300'}`}
                          >
                            {batch.name}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      &quot;Whole course&quot; means every student who sees the course ({audience}). Pick batches to give it only to them.
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-slate-800">Reference files</p>
                  <button
                    type="button"
                    onClick={() => setAssignmentForm((current) => ({ ...current, reference_files: [...current.reference_files, { title: '', url: '', file_type: 'pdf' }] }))}
                    className={secondaryButton}
                  >
                    <Plus size={16} /> Add Reference File
                  </button>
                </div>
                {assignmentForm.reference_files.map((resource, index) => {
                  const update = (patch: Partial<AssignmentFileDraft>) =>
                    setAssignmentForm((current) => ({
                      ...current,
                      reference_files: current.reference_files.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
                    }));
                  return (
                    <div key={`assignment-file-${index}`} className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 md:grid-cols-[1fr_10rem_1fr_auto] md:items-start">
                      <input className={inputClass} placeholder="File title" value={resource.title} onChange={(e) => update({ title: e.target.value })} />
                      <select className={inputClass} value={resource.file_type} onChange={(e) => update({ file_type: e.target.value, url: '' })}>
                        <option value="pdf">PDF</option>
                        <option value="docx">DOCX</option>
                        <option value="zip">ZIP</option>
                        <option value="image">Image</option>
                        <option value="link">Link</option>
                      </select>
                      <div>
                        {resource.file_type === 'link' ? (
                          <input className={inputClass} placeholder="https://…" value={resource.url} onChange={(e) => update({ url: e.target.value })} />
                        ) : (
                          <>
                            <label className={`${secondaryButton} w-full cursor-pointer`}>
                              <Upload size={16} /> {resource.url ? 'Replace file' : 'Upload file'}
                              <input type="file" accept={ASSIGNMENT_ACCEPT} className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void uploadAssignmentReferenceFile(index, file); }} />
                            </label>
                            {resource.url ? <a href={safeUrl(resource.url)} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs font-semibold text-indigo-700 hover:text-indigo-900">Preview uploaded file</a> : null}
                            {uploadingKey === `assignment-reference-${index}` ? <UploadProgress percent={uploadProgress[`assignment-reference-${index}`] || 0} /> : null}
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        className="rounded-xl p-2.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Remove reference file"
                        onClick={() => setAssignmentForm((current) => ({ ...current, reference_files: current.reference_files.filter((_, itemIndex) => itemIndex !== index) }))}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <button type="button" onClick={() => void handleCreateAssignment()} disabled={saving || !!uploadingKey} className={primaryButton}>
                  {editingId('assignment') ? <Save size={16} /> : <Plus size={16} />}{' '}
                  {saving ? 'Saving…' : editingId('assignment') ? 'Save Changes' : assignmentForm.status === 'published' ? 'Publish Assignment' : 'Save Draft'}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
        <div className={`${cardClass} p-5`}>
          <div className="flex items-center gap-2">
            <Layers size={18} className="text-indigo-600" />
            <h2 className="text-lg font-semibold text-slate-900">Modules & lessons</h2>
          </div>
          <div className="mt-4 space-y-4">
            {!course.modules.length ? (
              <EmptyState
                icon={Layers}
                title="No modules yet"
                text={canManage ? 'Use "Add Module" above to create the first unit of this course.' : 'Your teacher has not added lessons to this course yet.'}
              />
            ) : (
              course.modules.map((module, moduleIndex) => (
                <div key={module.id} className="overflow-hidden rounded-2xl border border-slate-200">
                  <div className="flex items-start gap-3 bg-gradient-to-r from-indigo-50 to-sky-50 px-4 py-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-sm font-bold text-white">{moduleIndex + 1}</span>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-slate-900">{module.title}</h3>
                      {module.description ? <p className="text-sm text-slate-600">{module.description}</p> : null}
                    </div>
                    <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <Pill tone="indigo">{module.lessons.length} lesson{module.lessons.length === 1 ? '' : 's'}</Pill>
                      {canManage ? (
                        <>
                          <button type="button" className={`${editButton} bg-emerald-50 text-emerald-700 hover:bg-emerald-100`} onClick={() => openLessonForm(module.id)} aria-label={`Add a lesson to ${module.title}`}>
                            <Plus size={12} /> Lesson
                          </button>
                          <button type="button" className={editButton} onClick={() => startEditModule(module)} aria-label={`Edit module ${module.title}`}>
                            <Pencil size={12} /> Edit
                          </button>
                          <button
                            type="button"
                            className={deleteButton}
                            onClick={() => askDelete({ kind: 'module', id: module.id, title: module.title, message: moduleDeleteMessage(module) })}
                            aria-label={`Delete module ${module.title}`}
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {module.lessons.map((lesson, lessonIndex) => (
                      <div key={lesson.id} className="flex items-center transition hover:bg-indigo-50/60">
                        <Link to={`/lesson/${lesson.id}`} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-sm">
                          <span className="w-6 text-xs font-semibold text-slate-400">{moduleIndex + 1}.{lessonIndex + 1}</span>
                          {lesson.lesson_type === 'video' || lesson.lesson_type === 'mixed' ? (
                            <PlayCircle size={18} className="shrink-0 text-sky-600" />
                          ) : (
                            <FileText size={18} className="shrink-0 text-violet-600" />
                          )}
                          <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{lesson.title}</span>
                          {lesson.duration_seconds ? (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Clock size={12} /> {formatDuration(lesson.duration_seconds)}</span>
                          ) : null}
                          <Pill tone="slate">{lesson.lesson_type}</Pill>
                        </Link>
                        {canManage ? (
                          <div className="flex shrink-0 items-center gap-1 pr-3">
                            <button type="button" className={editButton} onClick={() => startEditLesson(lesson)} aria-label={`Edit lesson ${lesson.title}`}>
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              className={deleteButton}
                              onClick={() => askDelete({ kind: 'lesson', id: lesson.id, title: lesson.title, message: lessonDeleteMessage(lesson) })}
                              aria-label={`Delete lesson ${lesson.title}`}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ))}
                    {!module.lessons.length ? (
                      <p className="px-4 py-3 text-sm text-slate-500">
                        No lessons in this module yet.
                        {canManage ? (
                          <button type="button" onClick={() => openLessonForm(module.id)} className="ml-1 font-semibold text-indigo-700 hover:text-indigo-900">Add the first lesson</button>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className={`${cardClass} p-5`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ClipboardList size={18} className="text-amber-600" />
              <h2 className="text-lg font-semibold text-slate-900">Assignments</h2>
            </div>
            <Link to="/assignments" className="text-xs font-semibold text-indigo-700 hover:text-indigo-900">Open all</Link>
          </div>
          <div className="mt-4 space-y-3">
            {!assignments.length ? (
              <EmptyState icon={BookOpen} title="No assignments" text={canManage ? 'Use "Add Assignment" above to give students work for this course.' : 'No assignments for this course yet.'} />
            ) : (
              assignments.map((assignment) => {
                const status = ASSIGNMENT_STATUS[assignment.status] || { label: assignment.status, tone: 'slate' };
                // A student sees where their own work stands, not whether the teacher published it.
                const dueState = canManage ? '' : assignmentDueState(assignment.due_at, assignment.submission);
                const studentState =
                  dueState === 'graded' ? { label: 'Graded', tone: 'emerald' as const }
                    : dueState === 'submitted' || dueState === 'late' ? { label: dueState === 'late' ? 'Submitted late' : 'Submitted', tone: 'sky' as const }
                      : dueState === 'overdue' ? { label: 'Overdue', tone: 'rose' as const }
                        : { label: 'To do', tone: 'amber' as const };
                return (
                  <div key={assignment.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-slate-900">{assignment.title}</p>
                      {canManage ? (
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <Pill tone={status.tone}>{status.label}</Pill>
                          {!course.is_published && assignment.status !== 'draft' ? <Pill tone="amber">Waiting for course</Pill> : null}
                        </span>
                      ) : <Pill tone={studentState.tone}>{studentState.label}</Pill>}
                    </div>
                    {assignment.description ? <p className="mt-1 line-clamp-2 text-sm text-slate-600">{assignment.description}</p> : null}
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1"><Clock size={12} /> {formatDateTime(assignment.due_at)}</span>
                      <span>Marks: {assignment.max_score}</span>
                      {canManage ? <span>{assignment.submission_count} submitted</span> : null}
                      {canManage && assignment.to_grade_count ? <span className="font-semibold text-rose-600">{assignment.to_grade_count} to mark</span> : null}
                      {canManage ? (
                        <span>
                          For: {assignment.batch_assignment_ids?.length
                            ? assignment.batch_assignment_ids.map((batchId) => batchNames.get(batchId) || 'a batch').join(', ')
                            : 'whole course'}
                        </span>
                      ) : null}
                      {!canManage && (studentState.label === 'To do' || studentState.label === 'Overdue') ? (
                        <Link to="/assignments" className="font-semibold text-indigo-700 hover:text-indigo-900">Submit →</Link>
                      ) : null}
                    </div>
                    {assignment.attachment_url || assignment.reference_files?.length ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {assignment.attachment_url ? (
                          <a href={safeUrl(assignment.attachment_url)} target="_blank" rel="noreferrer" className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">Question file</a>
                        ) : null}
                        {assignment.reference_files.map((file, index) => (
                          <a key={`${assignment.id}-file-${index}`} href={String(file.url || '#')} target="_blank" rel="noreferrer" className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                            {String(file.title || 'Reference file')}
                          </a>
                        ))}
                      </div>
                    ) : null}
                    {canManage && assignment.status === 'draft' ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button type="button" disabled={saving} onClick={() => void handleAssignmentStatus(assignment, 'published')} className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60">Publish</button>
                        <span className="text-xs text-slate-500">Drafts are hidden from students.</span>
                      </div>
                    ) : null}
                    {canManage ? (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
                        <button type="button" className={`${editButton} bg-sky-50 text-sky-700 hover:bg-sky-100`} onClick={() => setGrading(assignment)}>
                          <Users size={12} /> Submissions ({assignment.submission_count})
                        </button>
                        <button type="button" className={editButton} onClick={() => startEditAssignment(assignment)} aria-label={`Edit assignment ${assignment.title}`}>
                          <Pencil size={12} /> Edit
                        </button>
                        <button
                          type="button"
                          className={deleteButton}
                          onClick={() => askDelete({ kind: 'assignment', id: assignment.id, title: assignment.title, message: assignmentDeleteMessage(assignment) })}
                          aria-label={`Delete assignment ${assignment.title}`}
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {grading ? (
        <GradingPanel assignmentId={grading.id} title={grading.title} onClose={() => setGrading(null)} onChanged={() => void loadPage()} />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title={`Delete ${deleteTarget.kind}?`}
          message={deleteTarget.message}
          confirmLabel={`Delete ${deleteTarget.kind.charAt(0).toUpperCase()}${deleteTarget.kind.slice(1)}`}
          busy={deleting}
          error={deleteError}
          onConfirm={() => void handleDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}
    </PageShell>
  );
}
