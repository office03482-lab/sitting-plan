import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarCheck, ClipboardList, PartyPopper } from 'lucide-react';
import { apiService } from '@services/api';
import { assignmentDueState } from '@/utils/lms';
import type { LmsAssignment } from '@types';

type UpcomingTest = { test_id: string; title: string; subject_name?: string | null; topic?: string | null; starts_at?: string | null };

const formatDate = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' });
};

const DUE_LABEL: Record<string, { text: string; tone: string }> = {
  overdue: { text: 'Overdue', tone: 'bg-rose-100 text-rose-700' },
  due_soon: { text: 'Due soon', tone: 'bg-amber-100 text-amber-700' },
  open: { text: 'Open', tone: 'bg-indigo-100 text-indigo-700' },
  no_deadline: { text: 'No deadline', tone: 'bg-slate-100 text-slate-600' },
};
const ORDER = ['overdue', 'due_soon', 'open', 'no_deadline'];

/**
 * The first thing a student sees on Home: the work still to hand in (most urgent first)
 * and the tests coming up, each with a button straight to it.
 */
export default function StudentNextSteps({ upcomingTests, courseTitles }: { upcomingTests: UpcomingTest[]; courseTitles: Map<string, string> }) {
  const [assignments, setAssignments] = useState<LmsAssignment[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    apiService
      .listLmsAssignments()
      .then((response) => { if (active) setAssignments(Array.isArray(response.data) ? response.data : []); })
      .catch(() => { if (active) setAssignments([]); })
      .finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);

  const pending = useMemo(
    () =>
      assignments
        .map((assignment) => ({ assignment, due: assignmentDueState(assignment.due_at, assignment.submission) }))
        .filter((item) => ORDER.includes(item.due))
        .sort((a, b) => ORDER.indexOf(a.due) - ORDER.indexOf(b.due) || String(a.assignment.due_at || '9').localeCompare(String(b.assignment.due_at || '9'))),
    [assignments],
  );

  const nothingToDo = loaded && pending.length === 0 && upcomingTests.length === 0;

  return (
    <section className="rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Do next</h2>
          <p className="mt-0.5 text-sm text-slate-500">Work to hand in and tests coming up.</p>
        </div>
      </div>

      {nothingToDo ? (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          <PartyPopper size={18} /> All caught up. Nothing pending right now.
        </div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-700">
              <ClipboardList size={14} /> Assignments to submit ({loaded ? pending.length : '…'})
            </p>
            <div className="space-y-2">
              {!loaded ? (
                <div className="h-14 animate-pulse rounded-2xl bg-slate-100" />
              ) : pending.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-500">Nothing to submit.</p>
              ) : (
                pending.slice(0, 4).map(({ assignment, due }) => (
                  <Link
                    key={assignment.id}
                    to="/assignments"
                    className="flex items-center justify-between gap-3 rounded-2xl border border-amber-100 bg-amber-50/50 px-4 py-3 transition hover:border-amber-300 hover:bg-amber-50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{assignment.title}</p>
                      <p className="truncate text-xs text-slate-500">
                        {[courseTitles.get(String(assignment.course_id)), assignment.due_at ? `Due ${formatDate(assignment.due_at)}` : null].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${DUE_LABEL[due]?.tone || ''}`}>{DUE_LABEL[due]?.text || ''}</span>
                      <ArrowRight size={16} className="text-slate-400" />
                    </span>
                  </Link>
                ))
              )}
              {pending.length > 4 ? (
                <Link to="/assignments" className="block text-right text-xs font-semibold text-indigo-700 hover:text-indigo-900">
                  See all {pending.length}
                </Link>
              ) : null}
            </div>
          </div>

          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-indigo-700">
              <CalendarCheck size={14} /> Upcoming tests ({upcomingTests.length})
            </p>
            <div className="space-y-2">
              {upcomingTests.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-500">No tests coming up.</p>
              ) : (
                upcomingTests.slice(0, 4).map((test) => (
                  <Link
                    key={test.test_id}
                    to="/online-tests"
                    className="flex items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/50 px-4 py-3 transition hover:border-indigo-300 hover:bg-indigo-50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{test.title}</p>
                      <p className="truncate text-xs text-slate-500">
                        {[test.subject_name, test.starts_at ? formatDate(test.starts_at) : 'Not scheduled'].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <ArrowRight size={16} className="shrink-0 text-slate-400" />
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
