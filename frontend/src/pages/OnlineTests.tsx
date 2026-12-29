import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpenCheck,
  CalendarClock,
  ClipboardList,
  Copy,
  Eye,
  EyeOff,
  Laptop,
  PenSquare,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Timer,
  Trash2,
  Trophy,
  Users,
  ExternalLink,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type { BatchAnalytics, OnlineTest, OnlineTestAnalytics, OnlineTestAttempt, OnlineTestResult, SchoolAnalytics, StudentAnalytics, TestAnalyticsDetail } from '@types';
import {
  type BannerState,
  cardClass,
  dangerButton,
  EmptyState,
  examStatus,
  formatDateTime,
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
import { testWindowState } from '@/utils/examinations';
import StudentExamTestCard from '@/components/exams/StudentExamTestCard';

type Row = Record<string, unknown>;

function MiniList({ title, rows, empty }: { title: string; rows: Array<{ key: string; label: string; value: string }>; empty: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</p>
      <div className="mt-3 space-y-2 text-sm">
        {rows.length ? (
          rows.map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-3">
              <span className="line-clamp-1 text-slate-700">{row.label}</span>
              <span className="shrink-0 font-semibold text-slate-900">{row.value}</span>
            </div>
          ))
        ) : (
          <p className="text-slate-500">{empty}</p>
        )}
      </div>
    </div>
  );
}

export default function OnlineTests() {
  const navigate = useNavigate();
  const location = useLocation();
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const isTeacher = user?.role === 'teacher';
  const isStudent = user?.role === 'student';
  const isAdmin = user?.role === 'admin';
  const isPlatformAdmin = user?.role_key === 'platform_admin';
  const canManage = isTeacher || isAdmin;
  const canViewAnalytics = isAdmin || isTeacher;
  const canViewStudentDashboard = isStudent;
  const canViewTeacherDashboard = isTeacher;
  const canViewSchoolDashboard = isAdmin && !isPlatformAdmin;
  const effectiveSchoolId = useEffectiveSchoolId();
  // "Exam Test" shows for staff only while the platform admin has switched it on.
  const [examTestOn, setExamTestOn] = useState(false);
  useEffect(() => {
    if (!canManage) return;
    let alive = true;
    apiService
      .getExamTestStatus()
      .then((response) => { if (alive) setExamTestOn(Boolean(response.data?.enabled)); })
      .catch(() => { if (alive) setExamTestOn(false); });
    return () => { alive = false; };
  }, [canManage, effectiveSchoolId]);

  const [tests, setTests] = useState<OnlineTest[]>([]);
  const [attempts, setAttempts] = useState<OnlineTestAttempt[]>([]);
  const [results, setResults] = useState<OnlineTestResult[]>([]);
  const [analytics, setAnalytics] = useState<OnlineTestAnalytics | null>(null);
  const [studentAnalytics, setStudentAnalytics] = useState<StudentAnalytics | null>(null);
  const [teacherAnalytics, setTeacherAnalytics] = useState<TestAnalyticsDetail | null>(null);
  const [batchAnalytics, setBatchAnalytics] = useState<BatchAnalytics | null>(null);
  const [schoolAnalytics, setSchoolAnalytics] = useState<SchoolAnalytics | null>(null);
  const [selectedAnalyticsTestId, setSelectedAnalyticsTestId] = useState('');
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
  }, [canRunRequests]);

  useEffect(() => {
    if (!tests.length) {
      setSelectedAnalyticsTestId('');
      return;
    }
    if (!selectedAnalyticsTestId || !tests.some((item) => item.id === selectedAnalyticsTestId)) {
      setSelectedAnalyticsTestId(tests[0].id);
    }
  }, [selectedAnalyticsTestId, tests]);

  useEffect(() => {
    if (!canRunRequests || !canViewTeacherDashboard || !selectedAnalyticsTestId) {
      setTeacherAnalytics(null);
      setBatchAnalytics(null);
      return;
    }
    let active = true;
    const loadTeacherAnalytics = async () => {
      try {
        const testResponse = await apiService.getTestAnalyticsDetail(selectedAnalyticsTestId);
        if (!active) return;
        setTeacherAnalytics(testResponse.data);
        const batchId = tests.find((item) => item.id === selectedAnalyticsTestId)?.batch_id;
        if (batchId) {
          const batchResponse = await apiService.getBatchAnalytics(batchId);
          if (!active) return;
          setBatchAnalytics(batchResponse.data);
        } else {
          setBatchAnalytics(null);
        }
      } catch (requestError) {
        if (!active) return;
        setError(getRequestErrorMessage(requestError, 'Test analysis could not be loaded.'));
      }
    };
    void loadTeacherAnalytics();
    return () => {
      active = false;
    };
  }, [canRunRequests, canViewTeacherDashboard, selectedAnalyticsTestId, tests]);

  const latestResultByTest = useMemo(() => {
    const mapped = new Map<string, OnlineTestResult>();
    for (const result of results) {
      if (!mapped.has(result.test_id)) mapped.set(result.test_id, result);
    }
    return mapped;
  }, [results]);

  const resultCountByTest = useMemo(() => {
    const mapped = new Map<string, number>();
    for (const result of results) mapped.set(result.test_id, (mapped.get(result.test_id) || 0) + 1);
    return mapped;
  }, [results]);

  const attemptsByTest = useMemo(() => {
    const mapped = new Map<string, { used: number; active: OnlineTestAttempt | null }>();
    for (const attempt of attempts) {
      const entry = mapped.get(attempt.test_id) || { used: 0, active: null };
      entry.used += 1;
      if (attempt.status === 'in_progress' && !entry.active) entry.active = attempt;
      mapped.set(attempt.test_id, entry);
    }
    return mapped;
  }, [attempts]);

  const filteredTests = useMemo(() => {
    const query = search.trim().toLowerCase();
    return tests.filter((test) => {
      if (statusFilter && test.status !== statusFilter) return false;
      if (!query) return true;
      return [test.title, test.test_code, test.description].filter(Boolean).join(' ').toLowerCase().includes(query);
    });
  }, [search, statusFilter, tests]);

  const loadDashboard = async (showRefresh = false) => {
    try {
      setError('');
      if (showRefresh) setRefreshing(true);
      else setLoading(true);

      const [testsResponse, attemptsResponse, resultsResponse, analyticsResponse, studentResponse, schoolResponse] = await Promise.all([
        apiService.listOnlineTests(),
        isStudent || canManage ? apiService.listOnlineTestAttempts() : Promise.resolve(null),
        isStudent || canManage ? apiService.listOnlineTestResults() : Promise.resolve(null),
        canViewAnalytics ? apiService.getOnlineTestAnalytics() : Promise.resolve(null),
        canViewStudentDashboard ? apiService.getStudentAnalytics('me') : Promise.resolve(null),
        canViewSchoolDashboard && effectiveSchoolId ? apiService.getSchoolAnalytics(effectiveSchoolId) : Promise.resolve(null),
      ]);
      setTests(testsResponse.data || []);
      setAttempts(attemptsResponse?.data || []);
      setResults(resultsResponse?.data || []);
      setAnalytics(analyticsResponse?.data || null);
      setStudentAnalytics(studentResponse?.data || null);
      setSchoolAnalytics(schoolResponse?.data || null);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Online tests could not be loaded.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleDelete = async (test: OnlineTest) => {
    if (!window.confirm(`Delete "${test.title}"? Its questions and sections are archived and students can no longer open it.`)) return;
    try {
      setBusyId(test.id);
      await apiService.deleteOnlineTest(test.id);
      setBanner({ type: 'success', message: 'Online test deleted.' });
      await loadDashboard(true);
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The test could not be deleted.') });
    } finally {
      setBusyId('');
    }
  };

  const handleLifecycleAction = async (action: 'publish' | 'unpublish' | 'duplicate', test: OnlineTest) => {
    try {
      setBusyId(test.id);
      if (action === 'publish') {
        await apiService.publishOnlineTest(test.id);
        setBanner({ type: 'success', message: `"${test.title}" is published. Students of its batch can now see it.` });
      } else if (action === 'unpublish') {
        await apiService.unpublishOnlineTest(test.id);
        setBanner({ type: 'success', message: `"${test.title}" is back in draft and hidden from students.` });
      } else {
        await apiService.duplicateOnlineTest(test.id);
        setBanner({ type: 'success', message: `A copy of "${test.title}" was created as a draft.` });
      }
      await loadDashboard(true);
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, `The test could not be ${action === 'duplicate' ? 'copied' : `${action}ed`}.`) });
    } finally {
      setBusyId('');
    }
  };

  const publishedCount = tests.filter((test) => ['published', 'in_progress'].includes(test.status)).length;
  const draftCount = tests.filter((test) => test.status === 'draft').length;
  const submittedCount = isStudent ? results.length : analytics?.completed_attempts ?? results.length;

  return (
    <PageShell>
      <Hero
        kicker={isStudent ? 'Tests' : 'Examinations'}
        title={isStudent ? 'My Tests' : 'Online Tests'}
        description={
          isStudent
            ? 'Take the tests assigned to your batch and see your results.'
            : 'Create tests, add questions, publish them to batches and follow the results.'
        }
        actions={
          <>
            <button type="button" onClick={() => void loadDashboard(true)} disabled={refreshing} className={heroButton}>
              <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /> Refresh
            </button>
            {canManage ? (
              <>
                <Link to="/question-bank" className={heroButton}>
                  <BookOpenCheck size={16} /> Question Bank
                </Link>
                <Link to="/online-tests/create" className={heroButton}>
                  <Plus size={16} /> Create test
                </Link>
                {examTestOn ? (
                  <Link to="/exam-test" className={heroButton}>
                    <ExternalLink size={16} /> Exam Test
                  </Link>
                ) : null}
              </>
            ) : null}
          </>
        }
      />

      {banner ? <Notice type={noticeType(banner.type)} message={banner.message} onClose={() => setBanner(null)} /> : null}
      {error ? <Notice type="error" message={error} onClose={() => setError('')} /> : null}

      {isStudent ? <StudentExamTestCard schoolId={effectiveSchoolId} /> : null}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <SkeletonCards count={4} className="h-28" />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label={isStudent ? 'Tests for you' : 'Tests'} value={tests.length} icon={Laptop} tone="indigo" />
          <StatCard label={isStudent ? 'Open now' : 'Published'} value={isStudent ? tests.filter((test) => testWindowState(test) === 'open').length : publishedCount} icon={PlayCircle} tone="emerald" />
          <StatCard label={isStudent ? 'Submitted' : 'Drafts'} value={isStudent ? submittedCount : draftCount} icon={ClipboardList} tone="amber" />
          <StatCard
            label="Average score"
            value={`${isStudent ? studentAnalytics?.overall_percentage ?? 0 : analytics?.average_percentage ?? 0}%`}
            helper={!isStudent && analytics ? `${analytics.completed_attempts} submitted attempts` : undefined}
            icon={Trophy}
            tone="sky"
          />
        </div>
      )}

      {canViewStudentDashboard && studentAnalytics && !loading ? (
        <section className={`${cardClass} p-6`}>
          <h2 className="text-lg font-semibold text-slate-900">Your progress</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ['Overall', `${studentAnalytics.overall_percentage}%`],
              ['Accuracy', `${studentAnalytics.accuracy}%`],
              ['Percentile', `${studentAnalytics.percentile}`],
              ['Time per answer', `${studentAnalytics.speed}s`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-bold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-slate-700">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">Topics to practise</p>
              <p className="mt-2">{studentAnalytics.weak_topics.join(', ') || 'None found yet'}</p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-slate-700">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Strong topics</p>
              <p className="mt-2">{studentAnalytics.strong_topics.join(', ') || 'Take more tests to see your strong topics'}</p>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-700">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Suggestions</p>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {studentAnalytics.suggestions.length ? studentAnalytics.suggestions.map((item) => <li key={item}>{item}</li>) : <li>No suggestions yet</li>}
              </ul>
            </div>
          </div>
        </section>
      ) : null}

      {canViewAnalytics && analytics && !loading && (analytics.student_ranking?.length || analytics.question_wise_analysis?.length) ? (
        <section className={`${cardClass} p-6`}>
          <h2 className="text-lg font-semibold text-slate-900">School summary</h2>
          <p className="text-sm text-slate-500">All online tests you can see.</p>
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            <MiniList
              title="Top students"
              empty="No results yet"
              rows={((analytics.student_ranking || []) as Row[]).slice(0, 5).map((item, index) => ({
                key: String(item.student_id || index),
                label: `${String(item.rank || index + 1)}. ${String(item.student_name || 'Student')}`,
                value: `${String(item.percentage || 0)}%`,
              }))}
            />
            <MiniList
              title="By difficulty"
              empty="No answers yet"
              rows={((analytics.difficulty_wise_analysis || []) as Row[]).map((item, index) => ({
                key: String(item.difficulty_level || index),
                label: String(item.difficulty_level || 'medium'),
                value: `${String(item.correct_rate || 0)}% correct`,
              }))}
            />
            <MiniList
              title="Totals"
              empty=""
              rows={[
                { key: 'a', label: 'Attempts started', value: String(analytics.total_attempts) },
                { key: 'b', label: 'Submitted', value: String(analytics.completed_attempts) },
                { key: 'c', label: 'Highest score', value: String(analytics.highest_score) },
                { key: 'd', label: 'Lowest score', value: String(analytics.lowest_score) },
              ]}
            />
          </div>
        </section>
      ) : null}

      {canViewTeacherDashboard && tests.length && !loading ? (
        <section className={`${cardClass} p-6`}>
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Test analysis</h2>
              <p className="text-sm text-slate-500">Toppers, students who need help and the hardest questions of one test.</p>
            </div>
            <select value={selectedAnalyticsTestId} onChange={(event) => setSelectedAnalyticsTestId(event.target.value)} className={`${inputClass} lg:w-72`}>
              {tests.map((test) => (
                <option key={test.id} value={test.id}>
                  {test.title}
                </option>
              ))}
            </select>
          </div>
          {teacherAnalytics ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  ['Average', `${teacherAnalytics.average_percentage}%`],
                  ['Students', teacherAnalytics.participant_count],
                  ['Completion', `${teacherAnalytics.completion_rate}%`],
                  ['Average score', teacherAnalytics.average_score],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                    <p className="mt-1 text-lg font-bold text-slate-900">{value}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 grid gap-3 xl:grid-cols-3">
                <MiniList
                  title="Toppers"
                  empty="No results yet"
                  rows={teacherAnalytics.topper_list.map((item) => ({ key: item.student_id, label: item.student_name, value: `${item.percentage}%` }))}
                />
                <MiniList
                  title="Need help"
                  empty="No results yet"
                  rows={teacherAnalytics.weak_students.map((item) => ({ key: item.student_id, label: item.student_name, value: `${item.percentage}%` }))}
                />
                <MiniList
                  title="Hardest questions"
                  empty="No answers yet"
                  rows={teacherAnalytics.question_difficulty_analysis.slice(0, 5).map((item) => ({
                    key: item.question_id,
                    label: item.prompt_text,
                    value: `${item.correct_rate}% correct`,
                  }))}
                />
              </div>
              {batchAnalytics ? (
                <p className="mt-4 text-sm text-slate-600">
                  Batch <span className="font-semibold text-slate-900">{batchAnalytics.batch_name}</span>: {batchAnalytics.overall_percentage}% overall
                  {batchAnalytics.weak_topics.length ? ` · topics to revise: ${batchAnalytics.weak_topics.join(', ')}` : ''}
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-slate-500">Loading test analysis…</p>
          )}
        </section>
      ) : null}

      {canViewSchoolDashboard && schoolAnalytics && !loading ? (
        <section className={`${cardClass} p-6`}>
          <h2 className="text-lg font-semibold text-slate-900">Performance by class and teacher</h2>
          <div className="mt-4 grid gap-3 xl:grid-cols-3">
            <MiniList
              title="By class"
              empty="No results yet"
              rows={schoolAnalytics.class_wise_performance.slice(0, 6).map((item) => ({ key: item.name, label: item.name, value: `${item.average_percentage}%` }))}
            />
            <MiniList
              title="By teacher"
              empty="No results yet"
              rows={schoolAnalytics.teacher_wise_performance.slice(0, 6).map((item) => ({ key: item.name, label: item.name, value: `${item.average_percentage}%` }))}
            />
            <MiniList
              title="Month by month"
              empty="No results yet"
              rows={schoolAnalytics.monthly_progress.slice(-6).map((item) => ({ key: item.period, label: item.period, value: `${item.average_percentage}%` }))}
            />
          </div>
        </section>
      ) : null}

      <section className={`${cardClass} p-6`}>
        <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="text-lg font-semibold text-slate-900">{isStudent ? 'Your tests' : 'All tests'}</h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by title or code" className={`${inputClass} pl-9`} />
            </div>
            {!isStudent ? (
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={`${inputClass} sm:w-44`}>
                <option value="">All statuses</option>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="in_progress">Live</option>
                <option value="closed">Closed</option>
              </select>
            ) : null}
          </div>
        </div>

        {loading ? (
          <div className="grid gap-4 xl:grid-cols-2">
            <SkeletonCards count={4} className="h-52" />
          </div>
        ) : !filteredTests.length ? (
          <EmptyState
            icon={Laptop}
            title={tests.length ? 'No test matches the filters' : isStudent ? 'No tests for you right now' : 'No online tests yet'}
            text={
              tests.length
                ? 'Clear the search or status filter to see every test.'
                : isStudent
                  ? 'Tests published for your batch will appear here.'
                  : 'Create the first test, add questions from the Question Bank and publish it.'
            }
            action={
              canManage && !tests.length ? (
                <button type="button" onClick={() => navigate('/online-tests/create')} className={primaryButton}>
                  <Plus size={16} /> Create test
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {filteredTests.map((test) => {
              const status = examStatus(test.status);
              const questionCount = test.sections.reduce((sum, section) => sum + (section.question_count || 0), 0);
              const attemptInfo = attemptsByTest.get(test.id) || { used: 0, active: null };
              const latestResult = latestResultByTest.get(test.id);
              const windowState = testWindowState(test);
              const attemptsLeft = Math.max((test.max_attempts || 1) - attemptInfo.used, 0);
              const isPublished = ['published', 'in_progress'].includes(test.status);
              const busy = busyId === test.id;

              return (
                <article key={test.id} className="flex flex-col rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 hover:shadow-md">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">{test.title}</h3>
                        <Pill tone={status.tone}>{status.label}</Pill>
                        {test.test_code ? <Pill tone="violet">{test.test_code}</Pill> : null}
                      </div>
                      <p className="mt-1 line-clamp-2 text-sm text-slate-500">{test.description || 'No description added.'}</p>
                    </div>
                    <div className="shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500 to-sky-500 px-3 py-2 text-center text-white">
                      <Timer size={16} className="mx-auto opacity-80" />
                      <p className="text-sm font-bold">{test.duration_minutes} min</p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    {[
                      ['Questions', questionCount],
                      ['Marks', test.total_marks],
                      ['Attempts', isStudent ? `${attemptInfo.used} / ${test.max_attempts}` : test.max_attempts],
                      [isStudent ? 'Result' : 'Submitted', isStudent ? (latestResult ? `${latestResult.percentage ?? 0}%` : '—') : resultCountByTest.get(test.id) || 0],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="rounded-xl bg-slate-50 px-3 py-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                        <p className="font-semibold text-slate-900">{value}</p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <CalendarClock size={14} />
                    <span>{formatDateTime(test.starts_at, 'Any time')}</span>
                    <span>→</span>
                    <span>{formatDateTime(test.ends_at, 'No end time')}</span>
                    {test.shuffle_questions ? <Pill tone="sky">Shuffled</Pill> : null}
                    {isStudent && windowState === 'upcoming' ? <Pill tone="indigo">Not started yet</Pill> : null}
                    {isStudent && (windowState === 'ended' || windowState === 'closed') ? <Pill tone="amber">Ended</Pill> : null}
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                    {canManage ? (
                      <>
                        <Link to={`/online-tests/edit/${test.id}`} className={smallButton}>
                          <PenSquare size={14} /> Edit
                        </Link>
                        <Link to={`/online-tests/${test.id}/build`} className={smallButton}>
                          <ClipboardList size={14} /> Questions
                        </Link>
                        <button type="button" disabled={busy} onClick={() => void handleLifecycleAction(isPublished ? 'unpublish' : 'publish', test)} className={smallButton}>
                          {isPublished ? <EyeOff size={14} /> : <Eye size={14} />} {isPublished ? 'Unpublish' : 'Publish'}
                        </button>
                        <button type="button" disabled={busy} onClick={() => void handleLifecycleAction('duplicate', test)} className={smallButton}>
                          <Copy size={14} /> Duplicate
                        </button>
                        {latestResult ? (
                          <Link to={`/online-tests/results/${latestResult.id}`} className={smallButton}>
                            <Users size={14} /> Results
                          </Link>
                        ) : null}
                        <button type="button" disabled={busy} onClick={() => void handleDelete(test)} className={`${dangerButton} px-3 py-2 text-xs`}>
                          <Trash2 size={14} /> {busy ? 'Working…' : 'Delete'}
                        </button>
                      </>
                    ) : null}

                    {isStudent ? (
                      attemptInfo.active ? (
                        <Link to={`/online-tests/take/${test.id}`} className={primaryButton}>
                          <PlayCircle size={16} /> Resume test
                        </Link>
                      ) : attemptsLeft > 0 && windowState === 'open' ? (
                        <Link to={`/online-tests/take/${test.id}`} className={primaryButton}>
                          <PlayCircle size={16} /> {attemptInfo.used ? 'Start new attempt' : 'Start test'}
                        </Link>
                      ) : (
                        <Link to={`/online-tests/take/${test.id}`} className={smallButton}>
                          <Eye size={14} /> Details
                        </Link>
                      )
                    ) : null}

                    {isStudent && latestResult ? (
                      <Link to={`/online-tests/results/${latestResult.id}`} className={smallButton}>
                        <BarChart3 size={14} /> View result
                      </Link>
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
