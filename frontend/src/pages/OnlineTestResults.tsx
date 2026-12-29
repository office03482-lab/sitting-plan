import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Award, BarChart3, CheckCircle2, CircleOff, Search, Target, Trophy, Users, XCircle } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';

import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { OnlineTest, OnlineTestAnalytics, OnlineTestResult } from '@types';
import {
  cardClass,
  EmptyState,
  formatDateTime,
  Hero,
  heroButton,
  inputClass,
  Notice,
  PageShell,
  Pill,
  ProgressBar,
  SkeletonCards,
  StatCard,
} from '@/components/exams/ExamUi';
import MathText from '@components/MathText';

type AnalyticsRow = Record<string, unknown>;

export default function OnlineTestResults() {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const isStaff = user?.role === 'admin' || user?.role === 'teacher';

  const [result, setResult] = useState<OnlineTestResult | null>(null);
  const [test, setTest] = useState<OnlineTest | null>(null);
  const [allResults, setAllResults] = useState<OnlineTestResult[]>([]);
  const [analytics, setAnalytics] = useState<OnlineTestAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!canRunRequests || !id) return;
    void loadPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests, id]);

  const loadPage = async () => {
    try {
      setLoading(true);
      setError('');
      const resultResponse = await apiService.getOnlineTestResult(id);
      setResult(resultResponse.data);
      const testId = resultResponse.data.test_id;
      const [testResponse, resultsResponse, analyticsResponse] = await Promise.all([
        apiService.getOnlineTest(testId),
        isStaff ? apiService.listOnlineTestResults({ test_id: testId }) : Promise.resolve(null),
        isStaff ? apiService.getOnlineTestAnalytics({ test_id: testId }) : Promise.resolve(null),
      ]);
      setTest(testResponse.data);
      setAllResults(resultsResponse?.data || []);
      setAnalytics(analyticsResponse?.data || null);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'This result could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  const sortedResults = useMemo(() => {
    const query = search.trim().toLowerCase();
    return [...allResults]
      .filter((row) => !query || String(row.student_name || '').toLowerCase().includes(query))
      .sort((left, right) => (left.rank_in_school ?? 99999) - (right.rank_in_school ?? 99999) || right.score_obtained - left.score_obtained);
  }, [allResults, search]);

  if (loading) {
    return (
      <PageShell>
        <div className="h-40 animate-pulse rounded-[1.75rem] bg-indigo-200/60" />
        <div className="grid gap-4 md:grid-cols-4">
          <SkeletonCards count={4} className="h-28" />
        </div>
      </PageShell>
    );
  }

  if (!result || !test) {
    return (
      <PageShell>
        <Notice type="error" message={error || 'Result not found.'} />
      </PageShell>
    );
  }

  const percentage = result.percentage ?? 0;
  const passLabel = result.passed === null || result.passed === undefined ? 'No pass mark' : result.passed ? 'Passed' : 'Not passed';
  const studentLabel = isStaff && result.student_name ? `${result.student_name} · ` : '';
  const autoMarked = result.correct_answers + result.incorrect_answers;

  return (
    <PageShell>
      <Hero
        kicker="Online Test Result"
        title={test.title}
        description={`${studentLabel}Submitted ${formatDateTime(result.published_at || result.created_at, '—')}`}
        actions={
          <button type="button" onClick={() => navigate('/online-tests')} className={heroButton}>
            <ArrowLeft size={16} /> Back to Online Tests
          </button>
        }
      />

      {error ? <Notice type="error" message={error} onClose={() => setError('')} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Score" value={`${result.score_obtained} / ${result.max_score}`} icon={Award} tone="indigo" />
        <StatCard label="Percentage" value={`${percentage}%`} icon={Target} tone="sky" />
        <StatCard
          label="Rank in school"
          value={result.rank_in_school ?? '—'}
          helper={result.rank_in_batch ? `Rank in batch: ${result.rank_in_batch}` : undefined}
          icon={Trophy}
          tone="amber"
        />
        <StatCard
          label="Result"
          value={passLabel}
          helper={result.pass_marks !== null && result.pass_marks !== undefined ? `Pass mark: ${result.pass_marks}` : undefined}
          icon={result.passed === false ? XCircle : CheckCircle2}
          tone={result.passed === false ? 'rose' : 'emerald'}
        />
      </div>

      <section className={`${cardClass} p-6`}>
        <h2 className="text-lg font-semibold text-slate-900">Answer summary</h2>
        <div className="mt-4">
          <ProgressBar value={percentage} tone={percentage >= 60 ? 'emerald' : percentage >= 35 ? 'amber' : 'indigo'} />
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Questions', value: result.total_questions, tone: 'bg-slate-50 text-slate-800', icon: BarChart3 },
            { label: 'Correct', value: result.correct_answers, tone: 'bg-emerald-50 text-emerald-700', icon: CheckCircle2 },
            { label: 'Wrong', value: result.incorrect_answers, tone: 'bg-rose-50 text-rose-700', icon: XCircle },
            { label: 'Not answered', value: result.unanswered_questions, tone: 'bg-amber-50 text-amber-700', icon: CircleOff },
          ].map(({ label, value, tone, icon: Icon }) => (
            <div key={label} className={`flex items-center gap-3 rounded-2xl px-4 py-3 ${tone}`}>
              <Icon size={20} />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{label}</p>
                <p className="text-xl font-bold">{value}</p>
              </div>
            </div>
          ))}
        </div>
        {result.attempted_questions > autoMarked ? (
          <p className="mt-3 text-xs text-slate-500">Written (short or long) answers are not marked automatically and score 0 here.</p>
        ) : null}
      </section>

      {isStaff && analytics ? (
        <section className={`${cardClass} p-6`}>
          <div className="mb-4 flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-semibold text-slate-900">Test analysis</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[
              ['Attempts', analytics.total_attempts],
              ['Submitted', analytics.completed_attempts],
              ['Results', analytics.evaluated_results],
              ['Average score', analytics.average_score],
              ['Average %', `${analytics.average_percentage}%`],
              ['Highest', analytics.highest_score],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-bold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 grid gap-4 xl:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Questions most answered wrong</p>
              <div className="mt-3 space-y-3">
                {[...((analytics.question_wise_analysis || []) as AnalyticsRow[])]
                  .sort((left, right) => Number(left.correct_rate || 0) - Number(right.correct_rate || 0))
                  .slice(0, 5)
                  .map((item, index) => (
                    <div key={String(item.question_id || index)}>
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <MathText as="p" className="line-clamp-1 text-slate-800" text={String(item.prompt_text || 'Question')} />
                        <span className="shrink-0 font-semibold text-slate-700">{String(item.correct_rate || 0)}% correct</span>
                      </div>
                      <div className="mt-1">
                        <ProgressBar value={Number(item.correct_rate || 0)} tone="amber" />
                      </div>
                    </div>
                  ))}
                {!(analytics.question_wise_analysis || []).length ? <p className="text-sm text-slate-500">No answers yet.</p> : null}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">By difficulty</p>
              <div className="mt-3 space-y-2">
                {((analytics.difficulty_wise_analysis || []) as AnalyticsRow[]).map((item, index) => (
                  <div key={String(item.difficulty_level || index)} className="flex items-center justify-between gap-3 text-sm">
                    <Pill tone={item.difficulty_level === 'hard' ? 'rose' : item.difficulty_level === 'easy' ? 'emerald' : 'amber'}>
                      {String(item.difficulty_level || 'medium')}
                    </Pill>
                    <span className="font-semibold text-slate-700">{String(item.correct_rate || 0)}% correct</span>
                  </div>
                ))}
                {!(analytics.difficulty_wise_analysis || []).length ? <p className="text-sm text-slate-500">No answers yet.</p> : null}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {isStaff ? (
        <section className={`${cardClass} p-6`}>
          <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-indigo-600" />
              <h2 className="text-lg font-semibold text-slate-900">All students ({allResults.length})</h2>
            </div>
            <div className="relative md:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search student" className={`${inputClass} pl-9`} />
            </div>
          </div>
          {!sortedResults.length ? (
            <EmptyState icon={Users} title="No results yet" text="Results appear here as students submit the test." />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3">%</th>
                    <th className="px-4 py-3">Correct</th>
                    <th className="px-4 py-3">Wrong</th>
                    <th className="px-4 py-3">Not answered</th>
                    <th className="px-4 py-3">Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {sortedResults.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => navigate(`/online-tests/results/${row.id}`)}
                      className={`cursor-pointer transition hover:bg-indigo-50/50 ${row.id === result.id ? 'bg-indigo-50' : ''}`}
                    >
                      <td className="px-4 py-3 font-semibold text-slate-900">{row.rank_in_school ?? '—'}</td>
                      <td className="px-4 py-3 text-slate-800">{row.student_name || 'Unknown student'}</td>
                      <td className="px-4 py-3 text-slate-700">{row.score_obtained} / {row.max_score}</td>
                      <td className="px-4 py-3 text-slate-700">{row.percentage ?? 0}%</td>
                      <td className="px-4 py-3 text-emerald-700">{row.correct_answers}</td>
                      <td className="px-4 py-3 text-rose-700">{row.incorrect_answers}</td>
                      <td className="px-4 py-3 text-amber-700">{row.unanswered_questions}</td>
                      <td className="px-4 py-3 text-slate-500">{formatDateTime(row.published_at || row.created_at, '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </PageShell>
  );
}
