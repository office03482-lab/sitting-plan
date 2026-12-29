import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ClipboardList, Clock, FileText, Lock, Plus, Search, Send, Trash2, Upload, Users } from 'lucide-react';

import {
  ASSIGNMENT_STATUS,
  DUE_STATE,
  EmptyState,
  Hero,
  Notice,
  PageShell,
  Pill,
  SkeletonCards,
  StatCard,
  UploadProgress,
  cardClass,
  formatDateTime,
  heroButton,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from '@/components/lms/LmsUi';
import GradingPanel from '@/components/lms/GradingPanel';
import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { LmsAssignment } from '@types';
import {
  assignmentDueState,
  buildSubmissionPayload,
  fileTypeFromName,
  toSubmissionFileDraft,
  type SubmissionDraft,
  type SubmissionFileDraft,
} from '@/utils/lms';
import { safeUrl } from '@/utils/safeUrl';

const SUBMISSION_ACCEPT = '.pdf,.docx,.zip,image/png,image/jpeg,image/webp';

const savedFiles = (assignment: LmsAssignment): SubmissionFileDraft[] =>
  (assignment.submission?.submission_files || []).map(toSubmissionFileDraft);

export default function LmsAssignments() {
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const isStudent = user?.role === 'student';
  const canGrade = user?.role === 'teacher' || user?.role === 'admin';

  const [assignments, setAssignments] = useState<LmsAssignment[]>([]);
  const [courseTitles, setCourseTitles] = useState<Map<string, string>>(new Map());
  const [draftCourses, setDraftCourses] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [uploadingKey, setUploadingKey] = useState('');
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [drafts, setDrafts] = useState<Record<string, SubmissionDraft>>({});
  const [grading, setGrading] = useState<LmsAssignment | null>(null);

  useEffect(() => {
    if (!canRunRequests) return;
    void loadAssignments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests]);

  const loadAssignments = async () => {
    try {
      setLoading(true);
      setError('');
      const [response, coursesResponse] = await Promise.all([
        apiService.listLmsAssignments(),
        apiService.listLmsCourses().catch(() => null),
      ]);
      setAssignments(response.data || []);
      if (coursesResponse) {
        setCourseTitles(new Map((coursesResponse.data || []).map((course) => [course.id, course.title])));
        setDraftCourses(new Set((coursesResponse.data || []).filter((course) => !course.is_published).map((course) => course.id)));
      }
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load assignments.'));
    } finally {
      setLoading(false);
    }
  };

  const filesFor = (assignment: LmsAssignment) => drafts[assignment.id]?.submission_files ?? savedFiles(assignment);
  const textFor = (assignment: LmsAssignment) => drafts[assignment.id]?.submission_text ?? String(assignment.submission?.submission_text || '');

  const setFiles = (assignment: LmsAssignment, update: (files: SubmissionFileDraft[]) => SubmissionFileDraft[]) =>
    setDrafts((current) => ({
      ...current,
      [assignment.id]: { ...current[assignment.id], submission_files: update(current[assignment.id]?.submission_files ?? savedFiles(assignment)) },
    }));

  const handleSubmit = async (assignment: LmsAssignment) => {
    const payload = buildSubmissionPayload(drafts[assignment.id], assignment.submission);
    if (!payload.submission_text && !payload.submission_files.length) {
      setBanner('');
      setError('Write an answer or upload at least one file before submitting.');
      return;
    }
    try {
      setSavingId(assignment.id);
      setError('');
      await apiService.submitLmsAssignment(assignment.id, payload);
      setBanner(assignment.submission ? 'Your submission was updated.' : 'Assignment submitted.');
      setDrafts((current) => {
        const next = { ...current };
        delete next[assignment.id];
        return next;
      });
      await loadAssignments();
    } catch (requestError) {
      setBanner('');
      setError(getRequestErrorMessage(requestError, 'Could not submit the assignment.'));
    } finally {
      setSavingId('');
    }
  };

  const trackProgress = (key: string) => (progressEvent: { loaded?: number; total?: number }) => {
    const total = Number(progressEvent.total || 0);
    const loaded = Number(progressEvent.loaded || 0);
    if (!total) return;
    setUploadProgress((current) => ({ ...current, [key]: Math.round((loaded / total) * 100) }));
  };

  const handleUploadSubmissionFile = async (assignment: LmsAssignment, file: File) => {
    const key = `${assignment.id}-upload`;
    try {
      setUploadingKey(key);
      setError('');
      const response = await apiService.uploadAssignmentFile(file, { submission: true, onUploadProgress: trackProgress(key) });
      const uploaded: SubmissionFileDraft = { title: file.name, url: response.data.url, file_type: fileTypeFromName(file.name) };
      if (response.data.storage_path) uploaded.storage_path = response.data.storage_path;
      setFiles(assignment, (files) => [...files, uploaded]);
      setBanner('File uploaded. Press "Submit" to send it to your teacher.');
    } catch (requestError) {
      setBanner('');
      setError(getRequestErrorMessage(requestError, 'Could not upload the file.'));
    } finally {
      setUploadingKey('');
    }
  };

  const decorated = useMemo(
    () =>
      assignments.map((assignment) => ({
        assignment,
        due: assignmentDueState(assignment.due_at, isStudent ? assignment.submission : null),
      })),
    [assignments, isStudent],
  );

  const stats = useMemo(() => {
    const count = (states: string[]) => decorated.filter((item) => states.includes(item.due)).length;
    if (isStudent) {
      return {
        total: decorated.length,
        pending: count(['open', 'due_soon', 'no_deadline', 'overdue']),
        submitted: count(['submitted', 'late']),
        graded: count(['graded']),
        overdue: count(['overdue']),
      };
    }
    return {
      total: decorated.length,
      pending: assignments.filter((item) => item.status === 'published').length,
      submitted: assignments.reduce((sum, item) => sum + (item.to_grade_count || 0), 0),
      graded: assignments.filter((item) => item.status === 'draft').length,
      overdue: count(['overdue']),
    };
  }, [decorated, assignments, isStudent]);

  const filterOptions = isStudent
    ? [
        ['all', 'All'],
        ['pending', 'To do'],
        ['done', 'Submitted'],
        ['graded', 'Graded'],
      ]
    : [
        ['all', 'All'],
        ['to_mark', 'To mark'],
        ['published', 'Published'],
        ['draft', 'Draft'],
        ['closed', 'Closed'],
      ];

  const visible = decorated.filter(({ assignment, due }) => {
    if (filter !== 'all') {
      if (isStudent) {
        if (filter === 'pending' && !['open', 'due_soon', 'no_deadline', 'overdue'].includes(due)) return false;
        if (filter === 'done' && !['submitted', 'late'].includes(due)) return false;
        if (filter === 'graded' && due !== 'graded') return false;
      } else if (filter === 'to_mark') {
        if (!assignment.to_grade_count) return false;
      } else if (assignment.status !== filter) {
        return false;
      }
    }
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return [assignment.title, assignment.description, courseTitles.get(assignment.course_id)].some((value) => String(value || '').toLowerCase().includes(term));
  });

  return (
    <PageShell>
      <Hero
        kicker="Learning Hub"
        title={isStudent ? 'Assignments' : 'Assignments & Grading'}
        description={
          isStudent
            ? 'See what is due, upload your work and check your marks.'
            : 'Every assignment of your courses. Open "Submissions" to give marks; "To mark" shows the work still waiting. New assignments are added inside a course.'
        }
        actions={!isStudent ? <Link to="/courses" className={heroButton}><Plus size={16} /> Add from a course</Link> : null}
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Assignments" value={loading ? '…' : stats.total} icon={ClipboardList} tone="indigo" />
        {isStudent ? (
          <>
            <StatCard label="To do" value={loading ? '…' : stats.pending} helper={stats.overdue ? `${stats.overdue} overdue` : 'Nothing overdue'} icon={Clock} tone="amber" />
            <StatCard label="Submitted" value={loading ? '…' : stats.submitted} helper="Waiting for marks" icon={Send} tone="sky" />
            <StatCard label="Graded" value={loading ? '…' : stats.graded} helper="Marks given" icon={CheckCircle2} tone="emerald" />
          </>
        ) : (
          <>
            <StatCard label="Published" value={loading ? '…' : stats.pending} helper="Visible to students" icon={Send} tone="emerald" />
            <StatCard label="To mark" value={loading ? '…' : stats.submitted} helper="Submissions without marks" icon={CheckCircle2} tone="rose" />
            <StatCard label="Drafts" value={loading ? '…' : stats.graded} helper="Hidden from students" icon={FileText} tone="amber" />
          </>
        )}
      </section>

      <Notice type="success" message={banner} onClose={() => setBanner('')} />
      <Notice type="error" message={error} onClose={() => setError('')} />

      <section className={`${cardClass} p-4 md:p-5`}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative md:w-80">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={`${inputClass} pl-9`} placeholder="Search by title or course" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {filterOptions.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${filter === key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {loading ? (
        <section className="grid gap-5 xl:grid-cols-2">
          <SkeletonCards count={4} className="h-56" />
        </section>
      ) : !assignments.length ? (
        <EmptyState
          icon={ClipboardList}
          title="No assignments yet"
          text={isStudent ? 'When your teacher publishes an assignment for your course, it will appear here.' : 'Open a course and use "Add Assignment" to create one.'}
          action={!isStudent ? <Link to="/courses" className={primaryButton}>Go to Courses</Link> : null}
        />
      ) : !visible.length ? (
        <EmptyState icon={Search} title="Nothing here" text="No assignment matches this search or filter." />
      ) : (
        <section className="grid gap-5 xl:grid-cols-2">
          {visible.map(({ assignment, due }) => {
            const dueInfo = DUE_STATE[due];
            const statusInfo = ASSIGNMENT_STATUS[assignment.status] || { label: assignment.status, tone: 'slate' };
            const files = filesFor(assignment);
            const submission = assignment.submission;
            const graded = submission && submission.score_awarded !== null && submission.score_awarded !== undefined;
            return (
              <article key={assignment.id} className={`${cardClass} flex flex-col p-5`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">{courseTitles.get(assignment.course_id) || 'Course'}</p>
                    <h2 className="mt-1 text-lg font-semibold text-slate-900">{assignment.title}</h2>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {isStudent ? <Pill tone={dueInfo.tone}>{dueInfo.label}</Pill> : <Pill tone={statusInfo.tone}>{statusInfo.label}</Pill>}
                    {!isStudent && due === 'overdue' ? <Pill tone="rose">Past due</Pill> : null}
                    {!isStudent && draftCourses.has(assignment.course_id) && assignment.status !== 'draft' ? <Pill tone="amber">Course is draft</Pill> : null}
                    {!isStudent && assignment.to_grade_count ? <Pill tone="rose">{assignment.to_grade_count} to mark</Pill> : null}
                  </div>
                </div>
                {assignment.description ? <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{assignment.description}</p> : null}

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className={`rounded-xl px-3 py-2.5 ${due === 'overdue' ? 'bg-rose-50' : due === 'due_soon' ? 'bg-amber-50' : 'bg-slate-50'}`}>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Due</p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">{formatDateTime(assignment.due_at)}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{isStudent ? 'Marks' : 'Submissions'}</p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {isStudent ? (graded ? `${submission?.score_awarded} / ${assignment.max_score}` : `Out of ${assignment.max_score}`) : assignment.submission_count}
                    </p>
                  </div>
                </div>

                {assignment.attachment_url || assignment.reference_files?.length ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {assignment.attachment_url ? (
                      <a href={safeUrl(assignment.attachment_url)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
                        <FileText size={14} /> Question file
                      </a>
                    ) : null}
                    {assignment.reference_files.map((file, index) => (
                      <a key={`${assignment.id}-reference-${index}`} href={String(file.url || '#')} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                        <FileText size={14} /> {String(file.title || 'Reference file')}
                      </a>
                    ))}
                  </div>
                ) : null}

                {isStudent ? (
                  <div className="mt-4 space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Your work</p>
                      {submission?.submitted_at ? <span className="text-xs text-slate-500">Last sent {formatDateTime(submission.submitted_at, '')}</span> : null}
                    </div>
                    {due === 'overdue' ? (
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-rose-700"><AlertTriangle size={14} /> The deadline has passed. You can still send your work; it will show as late.</p>
                    ) : null}
                    {graded || submission?.feedback ? (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                        {graded ? <p className="font-semibold">Marks: {submission?.score_awarded} / {assignment.max_score}</p> : null}
                        {submission?.feedback ? <p className="mt-0.5 whitespace-pre-wrap">Teacher&apos;s note: {submission.feedback}</p> : null}
                      </div>
                    ) : null}
                    <div>
                      <label className={labelClass}>Answer</label>
                      <textarea
                        className={inputClass}
                        rows={3}
                        placeholder="Type your answer (optional if you upload a file)"
                        value={textFor(assignment)}
                        onChange={(e) => setDrafts((current) => ({ ...current, [assignment.id]: { ...current[assignment.id], submission_text: e.target.value } }))}
                      />
                    </div>
                    <div className="space-y-2">
                      {files.map((file, index) => (
                        <div key={`${assignment.id}-file-${index}`} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                          <FileText size={16} className="shrink-0 text-indigo-600" />
                          {file.url ? (
                            <a href={file.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800 hover:text-indigo-700">{file.title || 'File'}</a>
                          ) : (
                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-500">{file.title || 'File'} (reload the page to open)</span>
                          )}
                          {file.storage_path ? <span title="Only you and your teachers can open this file"><Lock size={12} className="shrink-0 text-slate-400" /></span> : null}
                          <button
                            type="button"
                            aria-label="Remove file"
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            onClick={() => setFiles(assignment, (current) => current.filter((_, itemIndex) => itemIndex !== index))}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                      <label className={`${secondaryButton} cursor-pointer`}>
                        {files.length ? <Plus size={16} /> : <Upload size={16} />} {files.length ? 'Add another file' : 'Upload file'}
                        <input
                          type="file"
                          accept={SUBMISSION_ACCEPT}
                          className="hidden"
                          disabled={!!uploadingKey}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (file) void handleUploadSubmissionFile(assignment, file);
                          }}
                        />
                      </label>
                      <p className="text-xs text-slate-500">PDF, DOCX, ZIP or photo (PNG/JPG/WebP), up to 100 MB each. Only you and your teachers can open your files.</p>
                      {uploadingKey === `${assignment.id}-upload` ? <UploadProgress percent={uploadProgress[`${assignment.id}-upload`] || 0} /> : null}
                    </div>
                    <button type="button" onClick={() => void handleSubmit(assignment)} disabled={savingId === assignment.id || !!uploadingKey} className={`${primaryButton} w-full`}>
                      <Send size={16} /> {savingId === assignment.id ? 'Submitting…' : submission ? 'Update Submission' : 'Submit'}
                    </button>
                  </div>
                ) : (
                  <div className="mt-auto flex flex-wrap gap-2 pt-4">
                    {canGrade ? (
                      <button type="button" className={primaryButton} onClick={() => setGrading(assignment)}>
                        <Users size={16} /> Submissions ({assignment.submission_count})
                      </button>
                    ) : null}
                    <Link to={`/course/${assignment.course_id}`} className={secondaryButton}>Open course</Link>
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}

      {grading ? (
        <GradingPanel assignmentId={grading.id} title={grading.title} onClose={() => setGrading(null)} onChanged={() => void loadAssignments()} />
      ) : null}
    </PageShell>
  );
}
