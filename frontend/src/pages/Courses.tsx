import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, ClipboardList, Layers, Pencil, PlayCircle, Plus, Search, Trash2, X } from 'lucide-react';

import {
  ConfirmDialog,
  EmptyState,
  Hero,
  Notice,
  PageShell,
  Pill,
  SkeletonCards,
  StatCard,
  VISIBILITY_LABELS,
  cardClass,
  deleteButton,
  editButton,
  heroButton,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from '@/components/lms/LmsUi';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService, getRequestErrorMessage } from '@services/api';
import { useRefDataStore } from '@store/referenceData';
import type { LmsCourse } from '@types';
import { courseDeleteMessage } from '@/utils/lms';
import { safeUrl } from '@/utils/safeUrl';

type BatchOption = { id: string; name: string };

const emptyForm = {
  title: '',
  description: '',
  visibility: 'batch',
  batch_id: '',
  target_class_name: '',
  target_section: '',
  course_code: '',
  intro_video_url: '',
  thumbnail_url: '',
  is_published: true,
};

export default function Courses() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const canManage = user?.role === 'teacher' || user?.role === 'admin';
  const effectiveSchoolId = useEffectiveSchoolId();

  const [courses, setCourses] = useState<LmsCourse[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [classNames, setClassNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [banner, setBanner] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LmsCourse | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const formRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!canRunRequests) return;
    void loadCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests]);

  useEffect(() => {
    if (!canRunRequests || !canManage || !effectiveSchoolId) return;
    const { getBatches } = useRefDataStore.getState();
    // The batch / class pickers are a convenience: if they cannot load, the free-text fields still work.
    getBatches(effectiveSchoolId, 'batch')
      .then((rows) => setBatches(rows.filter((row) => row?.id && row?.is_active !== false).map((row) => ({ id: String(row.id), name: String(row.name || '') }))))
      .catch(() => setBatches([]));
    getBatches(effectiveSchoolId, 'class')
      .then((rows) => setClassNames(Array.from(new Set(rows.map((row) => String(row.class_name || row.name || '').trim()).filter(Boolean)))))
      .catch(() => setClassNames([]));
  }, [canRunRequests, canManage, effectiveSchoolId]);

  const loadCourses = async () => {
    try {
      setLoading(true);
      setError('');
      const response = await apiService.listLmsCourses();
      setCourses(response.data || []);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load courses.'));
    } finally {
      setLoading(false);
    }
  };

  const batchNames = useMemo(() => new Map(batches.map((batch) => [batch.id, batch.name])), [batches]);

  const openForm = (course?: LmsCourse) => {
    setEditingId(course ? course.id : null);
    setForm(
      course
        ? {
            title: course.title || '',
            description: course.description || '',
            visibility: course.visibility || 'batch',
            batch_id: course.batch_id || '',
            target_class_name: course.target_class_name || '',
            target_section: course.target_section || '',
            course_code: course.course_code || '',
            intro_video_url: course.intro_video_url || '',
            thumbnail_url: course.thumbnail_url || '',
            is_published: !!course.is_published,
          }
        : emptyForm,
    );
    setShowForm(true);
    setFormError('');
    window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(emptyForm);
  };

  // "New Course" on the Learning Hub overview links here with ?new=1.
  useEffect(() => {
    if (!canManage || searchParams.get('new') !== '1') return;
    openForm();
    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, canManage]);

  // "Edit course" on the course page links here with ?edit=<id>.
  useEffect(() => {
    const editId = searchParams.get('edit');
    if (!editId || loading || !canManage) return;
    const course = courses.find((item) => item.id === editId);
    if (course) openForm(course);
    const next = new URLSearchParams(searchParams);
    next.delete('edit');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, loading, courses, canManage]);

  const handleUpdateCourse = async () => {
    if (!editingId) return;
    try {
      setSaving(true);
      setFormError('');
      // Every field is sent, cleared ones as null, so emptying a field really empties it.
      await apiService.updateLmsCourse(editingId, {
        title: form.title.trim(),
        description: form.description.trim() || null,
        visibility: form.visibility,
        course_code: form.course_code.trim() || null,
        intro_video_url: form.intro_video_url.trim() || null,
        thumbnail_url: form.thumbnail_url.trim() || null,
        is_published: form.is_published,
        batch_id: form.visibility === 'batch' && form.batch_id ? form.batch_id : null,
        target_class_name: form.visibility === 'class' ? form.target_class_name.trim() || null : null,
        target_section: form.visibility === 'class' ? form.target_section.trim() || null : null,
      });
      closeForm();
      setBanner('Course updated.');
      await loadCourses();
    } catch (requestError) {
      setFormError(getRequestErrorMessage(requestError, 'Could not save the course.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCourse = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      setDeleteError('');
      await apiService.deleteLmsCourse(deleteTarget.id);
      setBanner(`Course "${deleteTarget.title}" deleted.`);
      if (editingId === deleteTarget.id) closeForm();
      setDeleteTarget(null);
      await loadCourses();
    } catch (requestError) {
      setDeleteError(getRequestErrorMessage(requestError, 'Could not delete the course.'));
    } finally {
      setDeleting(false);
    }
  };

  const handleCreateCourse = async () => {
    if (!form.title.trim()) {
      setFormError('Please enter a course title.');
      return;
    }
    if (editingId) {
      await handleUpdateCourse();
      return;
    }
    try {
      setSaving(true);
      setFormError('');
      const payload: Record<string, unknown> = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        visibility: form.visibility,
        course_code: form.course_code.trim() || undefined,
        intro_video_url: form.intro_video_url.trim() || undefined,
        thumbnail_url: form.thumbnail_url.trim() || undefined,
        is_published: form.is_published,
        batch_id: form.visibility === 'batch' && form.batch_id ? form.batch_id : undefined,
        target_class_name: form.visibility === 'class' ? form.target_class_name.trim() || undefined : undefined,
        target_section: form.visibility === 'class' ? form.target_section.trim() || undefined : undefined,
      };
      const response = await apiService.createLmsCourse(payload);
      setForm(emptyForm);
      setShowForm(false);
      navigate(`/course/${response.data.id}`);
    } catch (requestError) {
      setFormError(getRequestErrorMessage(requestError, 'Could not create the course.'));
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return courses.filter((course) => {
      if (statusFilter === 'published' && !course.is_published) return false;
      if (statusFilter === 'draft' && course.is_published) return false;
      if (!term) return true;
      return [course.title, course.description, course.course_code].some((value) => String(value || '').toLowerCase().includes(term));
    });
  }, [courses, search, statusFilter]);

  const totals = useMemo(
    () => ({
      courses: courses.length,
      published: courses.filter((course) => course.is_published).length,
      lessons: courses.reduce((sum, course) => sum + (course.lesson_count || 0), 0),
      assignments: courses.reduce((sum, course) => sum + (course.assignment_count || 0), 0),
    }),
    [courses],
  );

  const visibilityText = (course: LmsCourse) => {
    if (course.visibility === 'batch' && course.batch_id) return `Batch: ${batchNames.get(course.batch_id) || 'selected batch'}`;
    // "Batch" with no batch chosen: every student can open it.
    if (course.visibility === 'batch') return 'All students';
    if (course.visibility === 'class' && course.target_class_name) {
      return `Class ${course.target_class_name}${course.target_section ? ` - ${course.target_section}` : ''}`;
    }
    return VISIBILITY_LABELS[course.visibility]?.label || course.visibility;
  };

  return (
    <PageShell>
      <Hero
        kicker="Learning Hub"
        title={canManage ? 'Courses' : 'My Courses'}
        description={
          canManage
            ? 'Build recorded courses with modules, video lessons, notes and assignments for your students.'
            : 'Your course library: video lessons, notes and assignments shared by your teachers.'
        }
        actions={
          canManage ? (
            <button type="button" className={heroButton} onClick={() => openForm()}>
              <Plus size={16} /> New Course
            </button>
          ) : null
        }
      />

      <section className={`grid gap-4 sm:grid-cols-2 ${canManage ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <StatCard label="Courses" value={loading ? '…' : totals.courses} helper={canManage ? `${totals.published} published` : 'Available to you'} icon={BookOpen} tone="indigo" />
        {canManage ? <StatCard label="Published" value={loading ? '…' : totals.published} helper="Visible to students" icon={PlayCircle} tone="emerald" /> : null}
        <StatCard label="Lessons" value={loading ? '…' : totals.lessons} helper="Across all courses" icon={Layers} tone="sky" />
        <StatCard label="Assignments" value={loading ? '…' : totals.assignments} helper="Linked to courses" icon={ClipboardList} tone="amber" />
      </section>

      <Notice type="success" message={banner} onClose={() => setBanner('')} />
      <Notice type="error" message={error} onClose={() => setError('')} />

      {canManage && showForm ? (
        <section ref={formRef} className={`${cardClass} overflow-hidden`}>
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-indigo-50 to-sky-50 px-5 py-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{editingId ? 'Edit course' : 'New course'}</h2>
              <p className="text-sm text-slate-500">
                {editingId ? 'Change the details and press "Save Changes".' : 'Step 1 of 4: name the course and choose who sees it. Lessons and assignments come on the next screen.'}
              </p>
            </div>
            <button type="button" onClick={closeForm} className="rounded-lg p-1 text-slate-500 hover:bg-white" aria-label="Close">
              <X size={18} />
            </button>
          </div>
          <div className="space-y-4 p-5">
            <Notice type="error" message={formError} onClose={() => setFormError('')} />
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className={labelClass}>Course title *</label>
                <input className={inputClass} placeholder="e.g. Physics - Mechanics" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </div>
              <div>
                <label className={labelClass}>Course code</label>
                <input className={inputClass} placeholder="Optional, e.g. PHY-11" value={form.course_code} onChange={(e) => setForm({ ...form, course_code: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <label className={labelClass}>Description</label>
                <textarea className={inputClass} rows={3} placeholder="What will students learn?" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div>
                <label className={labelClass}>Who can see it</label>
                <select className={inputClass} value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })}>
                  {Object.entries(VISIBILITY_LABELS).map(([key, item]) => (
                    <option key={key} value={key}>{item.label}</option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">{VISIBILITY_LABELS[form.visibility]?.help}</p>
              </div>
              {form.visibility === 'batch' ? (
                <div>
                  <label className={labelClass}>Batch</label>
                  <select className={inputClass} value={form.batch_id} onChange={(e) => setForm({ ...form, batch_id: e.target.value })}>
                    <option value="">All batches</option>
                    {batches.map((batch) => (
                      <option key={batch.id} value={batch.id}>{batch.name}</option>
                    ))}
                  </select>
                </div>
              ) : null}
              {form.visibility === 'class' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>Class</label>
                    <input className={inputClass} list="lms-class-options" placeholder="e.g. 11th" value={form.target_class_name} onChange={(e) => setForm({ ...form, target_class_name: e.target.value })} />
                    <datalist id="lms-class-options">
                      {classNames.map((name) => <option key={name} value={name} />)}
                    </datalist>
                  </div>
                  <div>
                    <label className={labelClass}>Section</label>
                    <input className={inputClass} placeholder="Optional" value={form.target_section} onChange={(e) => setForm({ ...form, target_section: e.target.value })} />
                  </div>
                </div>
              ) : null}
              <div>
                <label className={labelClass}>Intro video link</label>
                <input className={inputClass} placeholder="YouTube / Vimeo / video file link" value={form.intro_video_url} onChange={(e) => setForm({ ...form, intro_video_url: e.target.value })} />
              </div>
              <div>
                <label className={labelClass}>Cover image link</label>
                <input className={inputClass} placeholder="Optional image URL" value={form.thumbnail_url} onChange={(e) => setForm({ ...form, thumbnail_url: e.target.value })} />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-indigo-600" checked={form.is_published} onChange={(e) => setForm({ ...form, is_published: e.target.checked })} />
                {editingId ? 'Published (students can see it)' : 'Publish now (students can see it straight away)'}
              </label>
              <div className="flex gap-2">
                <button type="button" className={secondaryButton} onClick={closeForm}>Cancel</button>
                <button type="button" className={primaryButton} disabled={saving} onClick={() => void handleCreateCourse()}>
                  {editingId ? (saving ? 'Saving…' : 'Save Changes') : saving ? 'Creating…' : 'Create Course'}
                </button>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <section className={`${cardClass} p-4 md:p-5`}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative md:w-80">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={`${inputClass} pl-9`} placeholder="Search courses" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {canManage ? (
            <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
              {(['all', 'published', 'draft'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${statusFilter === key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  {key}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      {loading ? (
        <section className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          <SkeletonCards count={6} className="h-56" />
        </section>
      ) : !courses.length ? (
        <EmptyState
          icon={BookOpen}
          title="No courses yet"
          text={
            canManage
              ? 'Create the first course, then add modules, lessons and assignments to it.'
              : 'When your teacher publishes a course for your batch or class, it will appear here.'
          }
          action={canManage ? <button type="button" className={primaryButton} onClick={() => openForm()}><Plus size={16} /> Create First Course</button> : null}
        />
      ) : !filtered.length ? (
        <EmptyState icon={Search} title="No matching courses" text="Try a different search word or filter." />
      ) : (
        <section className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((course) => (
            <article key={course.id} className={`${cardClass} group flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-md`}>
              <div className="relative h-28 bg-gradient-to-br from-indigo-500 via-sky-500 to-cyan-400">
                {course.thumbnail_url ? <img src={course.thumbnail_url} alt="" className="h-full w-full object-cover" /> : null}
                <BookOpen size={72} className="absolute -bottom-3 right-3 text-white/20" />
                <div className="absolute left-4 top-4 flex flex-wrap gap-1.5">
                  {canManage ? <Pill tone={course.is_published ? 'emerald' : 'amber'}>{course.is_published ? 'Published' : 'Draft · hidden'}</Pill> : null}
                  {course.course_code ? <Pill tone="slate">{course.course_code}</Pill> : null}
                </div>
              </div>
              <div className="flex flex-1 flex-col p-5">
                <h2 className="text-lg font-semibold text-slate-900">{course.title}</h2>
                <p className="mt-1 line-clamp-2 text-sm text-slate-500">{course.description || 'No description added yet.'}</p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {canManage ? <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Who sees it</span> : null}
                  <Pill tone={VISIBILITY_LABELS[course.visibility]?.tone || 'slate'}>{visibilityText(course)}</Pill>
                </div>
                {canManage ? (
                  <p
                    className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${
                      !course.is_published ? 'bg-amber-50 text-amber-800' : !course.lesson_count ? 'bg-sky-50 text-sky-800' : 'bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    {!course.is_published
                      ? course.lesson_count
                        ? 'Draft: students see nothing yet. Next step: publish it.'
                        : 'Draft: students see nothing yet. Next step: add lessons.'
                      : !course.lesson_count
                        ? 'Live, but no lessons yet. Next step: add lessons.'
                        : 'Live: students can open it.'}
                  </p>
                ) : null}
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-indigo-50 px-2 py-2">
                    <p className="text-lg font-bold text-indigo-700">{course.module_count}</p>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-500">Modules</p>
                  </div>
                  <div className="rounded-xl bg-sky-50 px-2 py-2">
                    <p className="text-lg font-bold text-sky-700">{course.lesson_count}</p>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-500">Lessons</p>
                  </div>
                  <div className="rounded-xl bg-amber-50 px-2 py-2">
                    <p className="text-lg font-bold text-amber-700">{course.assignment_count}</p>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-500">Assignments</p>
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap gap-2 pt-5">
                  <Link to={`/course/${course.id}`} className={primaryButton}>Open Course</Link>
                  {course.intro_video_url ? (
                    <a href={safeUrl(course.intro_video_url)} target="_blank" rel="noreferrer" className={secondaryButton}>
                      <PlayCircle size={16} /> Intro
                    </a>
                  ) : null}
                  {canManage ? (
                    <div className="ml-auto flex items-center gap-1.5">
                      <button type="button" className={editButton} onClick={() => openForm(course)} aria-label={`Edit ${course.title}`}>
                        <Pencil size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className={deleteButton}
                        onClick={() => {
                          setDeleteError('');
                          setDeleteTarget(course);
                        }}
                        aria-label={`Delete ${course.title}`}
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </article>
          ))}
        </section>
      )}

      {deleteTarget ? (
        <ConfirmDialog
          title="Delete course?"
          message={courseDeleteMessage(deleteTarget)}
          confirmLabel="Delete Course"
          busy={deleting}
          error={deleteError}
          onConfirm={() => void handleDeleteCourse()}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}
    </PageShell>
  );
}
