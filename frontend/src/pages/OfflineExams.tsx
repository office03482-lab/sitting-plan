import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ClipboardCheck, Copy, Eye, EyeOff, FileText, ListChecks, PenSquare, Plus, RefreshCw, Search, Settings2, Timer, Trash2 } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { OfflineExam } from '@types';
import {
  type BannerState,
  cardClass,
  dangerButton,
  EmptyState,
  examStatus,
  Hero,
  heroButton,
  inputClass,
  Notice,
  noticeType,
  PageShell,
  Pill,
  primaryButton,
  SkeletonCards,
  smallButton,
  StatCard,
} from '@/components/exams/ExamUi';
import { EXAM_TYPE_OPTIONS, PAPER_FORMAT_OPTIONS } from '@pages/offlineExamsShared';

const examTypeLabel = (value?: string | null) => EXAM_TYPE_OPTIONS.find((item) => item.value === value)?.label || String(value || 'Custom').replace(/_/g, ' ');
const paperFormatLabel = (value?: string | null) => PAPER_FORMAT_OPTIONS.find((item) => item.value === value)?.label || String(value || '').toUpperCase();

function formatExamDate(exam: OfflineExam) {
  if (!exam.exam_date) return 'Date not set';
  const parsed = new Date(`${exam.exam_date}T00:00:00`);
  const date = Number.isNaN(parsed.getTime())
    ? exam.exam_date
    : parsed.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  const start = exam.exam_start_time ? String(exam.exam_start_time).slice(0, 5) : '';
  const end = exam.exam_end_time ? String(exam.exam_end_time).slice(0, 5) : '';
  return start ? `${date} · ${start}${end ? `–${end}` : ''}` : date;
}

export default function OfflineExams() {
  const navigate = useNavigate();
  const location = useLocation();
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const effectiveSchoolId = useEffectiveSchoolId();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const isTeacher = user?.role === 'teacher';
  const isStudent = user?.role === 'student';
  const isAdmin = user?.role === 'admin';
  const canManage = isTeacher || isAdmin;

  const [exams, setExams] = useState<OfflineExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [banner, setBanner] = useState<BannerState>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  useEffect(() => {
    const routeBanner = (location.state as { banner?: BannerState } | null)?.banner;
    if (routeBanner) {
      setBanner(routeBanner);
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  useEffect(() => {
    if (!canRunRequests) return;
    void loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests, effectiveSchoolId]);

  const loadDashboard = async (showRefresh = false) => {
    try {
      setError('');
      if (showRefresh) setRefreshing(true);
      else setLoading(true);
      const response = await apiService.listOfflineExams();
      setExams(response.data || []);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Offline exams could not be loaded.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleDelete = async (exam: OfflineExam) => {
    if (!window.confirm(`Delete "${exam.title}"? Its question paper, hall tickets and marks will no longer be shown.`)) return;
    try {
      setBusyId(exam.id);
      await apiService.deleteOfflineExam(exam.id);
      setBanner({ type: 'success', message: 'Offline exam deleted.' });
      await loadDashboard(true);
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The exam could not be deleted.') });
    } finally {
      setBusyId('');
    }
  };

  const handleLifecycleAction = async (action: 'publish' | 'unpublish' | 'duplicate', exam: OfflineExam) => {
    try {
      setBusyId(exam.id);
      if (action === 'publish') {
        await apiService.publishOfflineExam(exam.id);
        setBanner({ type: 'success', message: `"${exam.title}" is published.` });
      } else if (action === 'unpublish') {
        await apiService.unpublishOfflineExam(exam.id);
        setBanner({ type: 'success', message: `"${exam.title}" is back in draft.` });
      } else {
        await apiService.duplicateOfflineExam(exam.id);
        setBanner({ type: 'success', message: `A copy of "${exam.title}" was created as a draft (settings and sections only).` });
      }
      await loadDashboard(true);
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, `The exam could not be ${action === 'duplicate' ? 'copied' : `${action}ed`}.`) });
    } finally {
      setBusyId('');
    }
  };

  const filteredExams = useMemo(() => {
    const query = search.trim().toLowerCase();
    return exams.filter((exam) => {
      if (statusFilter && exam.status !== statusFilter) return false;
      if (!query) return true;
      return [exam.title, exam.exam_code, exam.description, examTypeLabel(exam.exam_type)].filter(Boolean).join(' ').toLowerCase().includes(query);
    });
  }, [exams, search, statusFilter]);

  const draftCount = exams.filter((exam) => exam.status === 'draft').length;
  const publishedCount = exams.filter((exam) => exam.status === 'published').length;
  const totalQuestions = exams.reduce((sum, exam) => sum + exam.sections.reduce((inner, section) => inner + (section.question_count || 0), 0), 0);
  const upcomingCount = exams.filter((exam) => exam.exam_date && new Date(`${exam.exam_date}T23:59:59`) >= new Date()).length;

  return (
    <PageShell>
      <Hero
        kicker="Examinations"
        title="Offline Exams"
        description={
          isStudent
            ? 'Your written exams: date, hall ticket, seat and published result.'
            : 'Plan written exams: question paper, hall tickets, seating, attendance, marks and results.'
        }
        actions={
          <>
            <button type="button" onClick={() => void loadDashboard(true)} disabled={refreshing} className={heroButton}>
              <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /> Refresh
            </button>
            {canManage ? (
              <Link to="/offline-exams/create" className={heroButton}>
                <Plus size={16} /> Create exam
              </Link>
            ) : null}
          </>
        }
      />

      {banner ? <Notice type={noticeType(banner.type)} message={banner.message} onClose={() => setBanner(null)} /> : null}
      {error ? <Notice type="error" message={error} onClose={() => setError('')} /> : null}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <SkeletonCards count={4} className="h-28" />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Exams" value={exams.length} icon={FileText} tone="indigo" />
          <StatCard label="Upcoming" value={upcomingCount} helper="Exam date today or later" icon={CalendarDays} tone="sky" />
          <StatCard label={isStudent ? 'Published' : 'Published / Draft'} value={isStudent ? publishedCount : `${publishedCount} / ${draftCount}`} icon={ClipboardCheck} tone="emerald" />
          <StatCard label="Questions" value={totalQuestions} helper="In all question papers" icon={ListChecks} tone="amber" />
        </div>
      )}

      <section className={`${cardClass} p-6`}>
        <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="text-lg font-semibold text-slate-900">{isStudent ? 'Your exams' : 'All exams'}</h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by title, code or type" className={`${inputClass} pl-9`} />
            </div>
            {!isStudent ? (
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={`${inputClass} sm:w-44`}>
                <option value="">All statuses</option>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
              </select>
            ) : null}
          </div>
        </div>

        {loading ? (
          <div className="grid gap-4 xl:grid-cols-2">
            <SkeletonCards count={4} className="h-52" />
          </div>
        ) : !filteredExams.length ? (
          <EmptyState
            icon={FileText}
            title={exams.length ? 'No exam matches the filters' : isStudent ? 'No exams scheduled for you yet' : 'No offline exams yet'}
            text={
              exams.length
                ? 'Clear the search or status filter to see every exam.'
                : isStudent
                  ? 'Exams for your batch appear here once they are published.'
                  : 'Create the first exam, then add its question paper, hall tickets and seating.'
            }
            action={
              canManage && !exams.length ? (
                <button type="button" onClick={() => navigate('/offline-exams/create')} className={primaryButton}>
                  <Plus size={16} /> Create exam
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {filteredExams.map((exam) => {
              const status = examStatus(exam.status);
              const questionCount = exam.sections.reduce((sum, section) => sum + (section.question_count || 0), 0);
              const isPublished = exam.status === 'published';
              const busy = busyId === exam.id;
              return (
                <article key={exam.id} className="flex flex-col rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 hover:shadow-md">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">{exam.title}</h3>
                        <Pill tone={status.tone}>{status.label}</Pill>
                        <Pill tone="violet">{examTypeLabel(exam.exam_type)}</Pill>
                      </div>
                      <p className="mt-1 line-clamp-2 text-sm text-slate-500">{exam.description || 'No description added.'}</p>
                    </div>
                    <div className="shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500 to-sky-500 px-3 py-2 text-center text-white">
                      <Timer size={16} className="mx-auto opacity-80" />
                      <p className="text-sm font-bold">{exam.duration_minutes} min</p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    {[
                      ['Questions', questionCount],
                      ['Marks', exam.total_marks],
                      ['Sets', exam.total_sets],
                      ['Paper', paperFormatLabel(exam.paper_format)],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="rounded-xl bg-slate-50 px-3 py-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                        <p className="line-clamp-1 font-semibold text-slate-900">{value}</p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <CalendarDays size={14} />
                    <span>{formatExamDate(exam)}</span>
                    {exam.hall_tickets_required ? <Pill tone="indigo">Hall tickets</Pill> : null}
                    {exam.seating_required ? <Pill tone="sky">Seating</Pill> : null}
                    {exam.invigilators_required ? <Pill tone="emerald">Invigilators</Pill> : null}
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                    <Link to={`/offline-exams/details/${exam.id}`} className={canManage ? smallButton : primaryButton}>
                      {canManage ? <Settings2 size={14} /> : <Eye size={16} />} {canManage ? 'Manage' : 'View details'}
                    </Link>
                    {canManage ? (
                      <>
                        <Link to={`/offline-exams/edit/${exam.id}`} className={smallButton}>
                          <PenSquare size={14} /> Edit
                        </Link>
                        <Link to={`/offline-exams/evaluate/${exam.id}`} className={smallButton}>
                          <ClipboardCheck size={14} /> Enter marks
                        </Link>
                        <button type="button" disabled={busy} onClick={() => void handleLifecycleAction(isPublished ? 'unpublish' : 'publish', exam)} className={smallButton}>
                          {isPublished ? <EyeOff size={14} /> : <Eye size={14} />} {isPublished ? 'Unpublish' : 'Publish'}
                        </button>
                        <button type="button" disabled={busy} onClick={() => void handleLifecycleAction('duplicate', exam)} className={smallButton}>
                          <Copy size={14} /> Duplicate
                        </button>
                        <button type="button" disabled={busy} onClick={() => void handleDelete(exam)} className={`${dangerButton} px-3 py-2 text-xs`}>
                          <Trash2 size={14} /> {busy ? 'Working…' : 'Delete'}
                        </button>
                      </>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </PageShell>
  );
}
