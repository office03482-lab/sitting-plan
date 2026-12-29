import { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';

import { apiService, getRequestErrorMessage } from '@services/api';
import type { ExamTestStudentTest } from '@types';

const STATE: Record<ExamTestStudentTest['availability'], { label: string; tone: string; open: boolean }> = {
  available: { label: 'Open now', tone: 'bg-emerald-50 text-emerald-700', open: true },
  in_progress: { label: 'Started', tone: 'bg-amber-50 text-amber-700', open: true },
  upcoming: { label: 'Upcoming', tone: 'bg-sky-50 text-sky-700', open: true },
  submitted: { label: 'Submitted', tone: 'bg-slate-100 text-slate-600', open: true },
  ended: { label: 'Ended', tone: 'bg-slate-100 text-slate-500', open: false },
};

/**
 * A student's tests in the Exam Test app. Shown only while the school's Exam Test
 * connection is on and the student has such a test; otherwise nothing is shown.
 */
export default function StudentExamTestCard({ schoolId }: { schoolId?: string | null }) {
  const [tests, setTests] = useState<ExamTestStudentTest[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setTests([]);
    setMessage(null);
    apiService
      .getMyExamTestTests()
      .then((response) => {
        if (!alive) return;
        setTests(response.data?.tests || []);
        setMessage(response.data?.enabled && response.data?.message ? response.data.message : null);
      })
      .catch(() => { if (alive) setTests([]); });
    return () => { alive = false; };
  }, [schoolId]);

  const open = async () => {
    setOpening(true);
    setError(null);
    // Opened before the wait, so the browser does not block it as a pop-up.
    const tab = window.open('', '_blank');
    try {
      const { data } = await apiService.openMyExamTest();
      if (tab) {
        tab.opener = null;
        tab.location.href = data.url;
      } else {
        window.location.assign(data.url);
      }
    } catch (requestError) {
      tab?.close();
      setError(getRequestErrorMessage(requestError, 'Exam Test could not be opened. Try again.'));
    } finally {
      setOpening(false);
    }
  };

  if (!tests.length && !message) return null;

  return (
    <section className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Exam Test</h2>
          <p className="text-sm text-slate-600">Tests your school gave you in the Exam Test app. They open in a new tab; you are signed in there by yourself.</p>
        </div>
        {tests.length ? (
          <button
            type="button"
            onClick={() => void open()}
            disabled={opening}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
            {opening ? 'Opening…' : 'Open Exam Test'}
          </button>
        ) : null}
      </div>
      {message ? <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{message}</p> : null}
      {error ? <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{error}</p> : null}
      {tests.length ? (
        <ul className="mt-4 divide-y divide-slate-100">
          {tests.map((test) => {
            const state = STATE[test.availability] || STATE.ended;
            return (
              <li key={test.test_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{test.name}</p>
                  <p className="text-xs text-slate-500">{[test.subject, test.date, test.start_time, test.duration ? `${test.duration} min` : null].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="flex items-center gap-2">
                  {test.result_released ? <span className="rounded-full bg-violet-50 px-2 py-1 text-xs font-semibold text-violet-700">Result out</span> : null}
                  <span className={`rounded-full px-2 py-1 text-xs font-semibold ${state.tone}`}>{state.label}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
