import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Download, Loader2, RefreshCw, Send, Users } from 'lucide-react';

import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService, getRequestErrorMessage } from '@services/api';
import { Hero, heroButton } from '@/components/exams/ExamUi';
import type { ExamTestBatch, ExamTestSyncResult, ExamTestTest } from '@types';

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const primary = 'inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50';
const secondary = 'inline-flex items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

const SCHEDULE_LABEL: Record<string, string> = { upcoming: 'Upcoming', open: 'Open now', closed: 'Closed', always: 'Open any time', unscheduled: 'Open any time' };

function Step({ n, title, children, hint }: { n: number; title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className={card}>
      <div className="flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">{n}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-600">{hint}</p>
          <div className="mt-4">{children}</div>
        </div>
      </div>
    </section>
  );
}

export default function ExamTestConnect() {
  const navigate = useNavigate();
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRun = authReady && sessionReady && schoolContextReady && !!session;
  const schoolId = useEffectiveSchoolId();

  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [batches, setBatches] = useState<ExamTestBatch[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [tests, setTests] = useState<ExamTestTest[] | null>(null);
  const [testsError, setTestsError] = useState<string | null>(null);
  const [loadingTests, setLoadingTests] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [synced, setSynced] = useState<ExamTestSyncResult | null>(null);
  const [assigned, setAssigned] = useState<Record<number, string>>({});
  const [fetched, setFetched] = useState<{ results: number; tests: number } | null>(null);
  const requestRef = useRef(0);

  const loadTests = async () => {
    const request = ++requestRef.current;
    setLoadingTests(true);
    setTestsError(null);
    try {
      const response = await apiService.listExamTestTests();
      if (request === requestRef.current) setTests(response.data || []);
    } catch (requestError) {
      if (request === requestRef.current) {
        setTests([]);
        setTestsError(getRequestErrorMessage(requestError, 'Tests could not be loaded from Exam Test.'));
      }
    } finally {
      if (request === requestRef.current) setLoadingTests(false);
    }
  };

  useEffect(() => {
    // Wait for the school: a request without it is refused and would show "not connected".
    if (!canRun || !schoolId) return;
    let alive = true;
    // Another school: start again.
    setEnabled(null);
    setBatches([]);
    setChosen(new Set());
    setTests(null);
    setSynced(null);
    setAssigned({});
    setFetched(null);
    apiService
      .getExamTestStatus()
      .then((response) => {
        if (!alive) return;
        const on = Boolean(response.data?.enabled);
        setEnabled(on);
        if (!on) return;
        apiService.listExamTestBatches()
          .then((res) => { if (alive) setBatches(res.data || []); })
          .catch((e) => { if (alive) setError(getRequestErrorMessage(e, 'Batches could not be loaded.')); });
        void loadTests();
      })
      .catch(() => { if (alive) setEnabled(false); });
    return () => { alive = false; };
  }, [canRun, schoolId]);

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'That did not work. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const sync = () =>
    run('sync', async () => {
      const response = await apiService.syncExamTestStudents([...chosen]);
      setSynced(response.data);
      void loadTests();
    });

  const assign = (test: ExamTestTest) =>
    run(`assign-${test.id}`, async () => {
      const response = await apiService.assignExamTestTest(test.id, [...chosen]);
      const { assigned: count, already, batches_not_sent: notSent } = response.data;
      setAssigned((current) => ({
        ...current,
        [test.id]: notSent.length
          ? `Send these batches first (step 1): ${notSent.join(', ')}.`
          : `${count} student${count === 1 ? '' : 's'} given this test${already ? `, ${already} already had it` : ''}.`,
      }));
      void loadTests();
    });

  const fetchResults = () =>
    run('results', async () => {
      const response = await apiService.fetchExamTestResults();
      setFetched(response.data);
    });

  const chosenStudents = batches.filter((batch) => chosen.has(batch.id)).reduce((sum, batch) => sum + batch.student_count, 0);

  if (enabled === false) {
    return (
      <div className="p-4 md:p-6">
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="text-lg font-semibold text-slate-900">Exam Test is not connected</h1>
          <p className="mt-2 text-sm text-slate-600">The platform admin can switch it on for this school. Until then, use Online Tests and Offline Exams as usual.</p>
          <button type="button" onClick={() => navigate('/online-tests')} className={`mt-5 ${secondary}`}>Back to Online Tests</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40 p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <Hero
          kicker="Examinations"
          title="Exam Test"
          description="Send your students to the Exam Test app, give them its tests, and bring their results back here. Students open their tests from My Tests with one click."
          actions={
            <button type="button" onClick={() => navigate('/online-tests')} className={heroButton}>
              <ArrowLeft className="h-4 w-4" /> Online Tests
            </button>
          }
        />

        {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">{error}</div> : null}
        {enabled === null ? <p className="text-sm text-slate-500">Loading…</p> : null}

        {enabled ? (
          <>
            <Step n={1} title="Choose batches and send their students" hint="Students are made once in Exam Test and updated when you send again. Their roll numbers there start with your school code.">
              {batches.length === 0 ? (
                <p className="text-sm text-slate-500">No batches yet.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {batches.map((batch) => (
                    <label
                      key={batch.id}
                      className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm ${chosen.has(batch.id) ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}`}
                    >
                      <input type="checkbox" checked={chosen.has(batch.id)} onChange={() => toggle(batch.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-slate-900">{batch.name}</span>
                        <span className="text-xs text-slate-500">{batch.student_count} student{batch.student_count === 1 ? '' : 's'}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button type="button" className={primary} disabled={!chosen.size || busy !== null} onClick={() => void sync()}>
                  {busy === 'sync' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
                  {busy === 'sync' ? 'Sending…' : `Send ${chosenStudents} student${chosenStudents === 1 ? '' : 's'}`}
                </button>
                {chosen.size ? <span className="text-sm text-slate-500">{chosen.size} batch{chosen.size === 1 ? '' : 'es'} chosen</span> : null}
              </div>
              {synced ? (
                <div className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
                  <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" /> Sent: {synced.students.created} new, {synced.students.updated} updated.</p>
                  {synced.students.skipped.length ? (
                    <ul className="mt-2 list-disc pl-5 text-amber-800">
                      {synced.students.skipped.slice(0, 20).map((item, index) => <li key={index}>{item.name}: {item.reason}</li>)}
                      {synced.students.skipped.length > 20 ? <li>and {synced.students.skipped.length - 20} more</li> : null}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </Step>

            <Step n={2} title="Give a test to the chosen batches" hint="Published tests of Exam Test. The batches chosen in step 1 get the test; send them first.">
              <div className="mb-3 flex justify-end">
                <button type="button" className={secondary} disabled={loadingTests} onClick={() => void loadTests()}>
                  <RefreshCw className={`h-4 w-4 ${loadingTests ? 'animate-spin' : ''}`} /> Refresh tests
                </button>
              </div>
              {testsError ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{testsError}</p> : null}
              {tests === null || (loadingTests && !tests.length) ? <p className="text-sm text-slate-500">Loading tests (Exam Test may take up to a minute to wake up)…</p> : null}
              {tests && !tests.length && !testsError && !loadingTests ? <p className="text-sm text-slate-500">Exam Test has no published test yet.</p> : null}
              <ul className="divide-y divide-slate-100">
                {(tests || []).map((test) => (
                  <li key={test.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">{test.name}</p>
                      <p className="text-xs text-slate-500">
                        {[test.subject, test.date, test.start_time, test.duration ? `${test.duration} min` : null, SCHEDULE_LABEL[test.schedule_status] || test.schedule_status]
                          .filter(Boolean)
                          .join(' · ')}
                        {' · '}
                        {test.assigned_students} of your students have it
                      </p>
                      {assigned[test.id] ? <p className="mt-1 text-xs font-medium text-emerald-700">{assigned[test.id]}</p> : null}
                    </div>
                    <button type="button" className={secondary} disabled={!chosen.size || busy !== null} onClick={() => void assign(test)} title={chosen.size ? undefined : 'Choose batches in step 1'}>
                      {busy === `assign-${test.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      Give to {chosen.size || 'chosen'} batch{chosen.size === 1 ? '' : 'es'}
                    </button>
                  </li>
                ))}
              </ul>
            </Step>

            <Step n={3} title="Bring the results here" hint="Released results of your students come into Exam Reports. Press again any time to get new ones.">
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={primary} disabled={busy !== null} onClick={() => void fetchResults()}>
                  {busy === 'results' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {busy === 'results' ? 'Getting results…' : 'Get results'}
                </button>
                {fetched ? (
                  <span className="text-sm text-emerald-800" role="status">
                    {fetched.results} result{fetched.results === 1 ? '' : 's'} of {fetched.tests} test{fetched.tests === 1 ? '' : 's'} are here now.{' '}
                    <Link to="/exam-reports" className="font-semibold underline">Open Exam Reports</Link>
                  </span>
                ) : null}
              </div>
            </Step>
          </>
        ) : null}
      </div>
    </div>
  );
}
