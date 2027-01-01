import { useEffect, useMemo, useState } from 'react';
import { Bell, BookOpen, CalendarCheck, CreditCard, GraduationCap, TrendingUp, ClipboardCheck, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Alert } from '@components/Alert';
import { LoadingSpinner } from '@components/LoadingSpinner';
import { useAuth } from '@/contexts/AuthProvider';
import { ParentStudentPicker, PickStudentPrompt, useIsParentPortalAdmin, useParentPortalAdminStudent } from '@components/ParentStudentPicker';
import {
  apiService,
  getMissingSchoolContextMessage,
  getRequestErrorMessage,
  isMissingSchoolContextError,
} from '@services/api';
import type { ParentPortalChildDashboard } from '@types';

const cardClass = 'rounded-3xl border border-slate-200 bg-white p-5 shadow-sm';
type ParentDashboardViewState =
  | 'loading'
  | 'success'
  | 'empty'
  | 'unauthorized'
  | 'session_expired'
  | 'school_context_unavailable'
  | 'pick_student'
  | 'error';

export default function ParentDashboard() {
  const {
    authReady,
    sessionReady,
    schoolContextReady,
    session,
    user,
    initialized,
    loading: authLoading,
    authError,
  } = useAuth();
  const canRun = authReady && sessionReady && schoolContextReady && !!session;
  const adminMode = useIsParentPortalAdmin();
  const [adminStudent, setAdminStudent] = useParentPortalAdminStudent();
  const adminStudentId = adminMode ? adminStudent?.student_id : undefined;

  const [children, setChildren] = useState<ParentPortalChildDashboard[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [viewState, setViewState] = useState<ParentDashboardViewState>('loading');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (authLoading || !initialized) {
      setViewState('loading');
      return;
    }
    if (!user || !session) {
      setViewState('session_expired');
      setError('Session expired. Please sign in again.');
      return;
    }
    if (!schoolContextReady) {
      setViewState('school_context_unavailable');
      setError(getMissingSchoolContextMessage('Parent dashboard'));
      return;
    }
    if (!authReady) {
      setViewState('loading');
      if (authError) {
        setError(authError);
      }
      return;
    }
    void loadDashboard();
  }, [authError, authLoading, authReady, initialized, schoolContextReady, session, user, adminMode, adminStudentId]);

  const loadDashboard = async () => {
    if (!canRun) {
      return;
    }
    if (adminMode && !adminStudentId) {
      // Admin: the dashboard waits until a student is searched and picked.
      setChildren([]);
      setError('');
      setViewState('pick_student');
      return;
    }
    try {
      setViewState('loading');
      setError('');
      setChildren([]);
      setSelectedChildId('');
      const res = await apiService.getParentPortalDashboard(adminStudentId);
      const data = res.data;
      const nextChildren = Array.isArray(data.children) ? data.children : [];
      setChildren(nextChildren);
      if (nextChildren.length > 0) {
        if (!selectedChildId) {
          setSelectedChildId(nextChildren[0].student_id);
        }
        setViewState('success');
      } else {
        setSelectedChildId('');
        setViewState('empty');
      }
    } catch (err) {
      setChildren([]);
      setSelectedChildId('');
      const status = Number((err as any)?.response?.status || 0);
      const message = getRequestErrorMessage(err, 'Dashboard load failed.');
      if (status === 404 && message.toLowerCase().includes('no linked students')) {
        setError('');
        setViewState('empty');
        return;
      }
      if (status === 403) {
        setError(message || 'You are not authorized to view the parent dashboard.');
        setViewState('unauthorized');
        return;
      }
      if (status === 401) {
        setError(message || 'Session expired. Please sign in again.');
        setViewState('session_expired');
        return;
      }
      if (isMissingSchoolContextError(err)) {
        setError(getMissingSchoolContextMessage('Parent dashboard'));
        setViewState('school_context_unavailable');
        return;
      }
      setError(message);
      setViewState('error');
    }
  };

  const selectedChild = useMemo(
    () => children.find((c) => c.student_id === selectedChildId) || children[0],
    [children, selectedChildId]
  );

  if (viewState === 'loading') {
    return <LoadingSpinner message="Loading parent dashboard..." />;
  }

  if (viewState === 'pick_student') {
    return (
      <div className="space-y-6 p-4 md:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Parent Dashboard</h1>
            <p className="mt-1 text-sm text-slate-500">See the Parent Portal the way a student&apos;s parent sees it</p>
          </div>
          <ParentStudentPicker value={adminStudent} onChange={setAdminStudent} />
        </div>
        <PickStudentPrompt />
      </div>
    );
  }

  if (viewState !== 'success') {
    return (
      <div className="space-y-6 p-4 md:p-6">
        {adminMode ? (
          <div className="flex justify-end">
            <ParentStudentPicker value={adminStudent} onChange={setAdminStudent} />
          </div>
        ) : null}
        <section className={cardClass}>
          <h1 className="text-2xl font-bold text-slate-900">Parent Dashboard</h1>
          <p className="mt-2 text-sm text-slate-500">
            {viewState === 'empty'
              ? 'No linked children found for this account.'
              : viewState === 'unauthorized'
                ? 'You do not have permission to access the parent dashboard.'
                : viewState === 'session_expired'
                  ? 'Your session has expired. Please sign in again.'
                  : viewState === 'school_context_unavailable'
                    ? 'School context is unavailable for this parent account right now.'
                    : 'We could not load the parent dashboard.'}
          </p>
          {error ? <div className="mt-4"><Alert type={viewState === 'empty' ? 'info' : 'error'} message={error} /></div> : null}
          {(viewState === 'error' || viewState === 'school_context_unavailable') ? (
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="mt-4 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Retry
            </button>
          ) : null}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <section className="relative rounded-[1.75rem] bg-gradient-to-r from-violet-700 via-indigo-700 to-sky-600 p-6 text-white shadow-lg md:p-8">
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[1.75rem]">
          <div className="pointer-events-none absolute -right-14 -top-16 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
        </div>
        <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            {selectedChild ? (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white/20 text-2xl font-bold ring-1 ring-white/40">
                {selectedChild.student_name.charAt(0)}
              </div>
            ) : null}
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/75">Parent Dashboard</p>
              <h1 className="mt-1 text-2xl font-bold md:text-3xl">{selectedChild?.student_name || "Your child's progress"}</h1>
              {selectedChild ? <p className="mt-1 text-sm text-white/85">{[selectedChild.class_name, selectedChild.section].filter(Boolean).join(' · ')}</p> : null}
            </div>
          </div>
          {adminMode ? (
            <div className="rounded-2xl bg-white p-1 text-slate-900"><ParentStudentPicker value={adminStudent} onChange={setAdminStudent} /></div>
          ) : children.length > 1 ? (
            <select
              value={selectedChildId}
              onChange={(e) => setSelectedChildId(e.target.value)}
              className="rounded-xl border-0 bg-white/95 px-4 py-2.5 text-sm font-semibold text-slate-900 shadow"
              aria-label="Choose child"
            >
              {children.map((c) => (
                <option key={c.student_id} value={c.student_id}>{c.student_name}</option>
              ))}
            </select>
          ) : null}
        </div>
      </section>

      {error ? <Alert type="error" message={error} onClose={() => setError('')} /> : null}

      {selectedChild && (
        <>

          {/* Key Metrics */}
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard icon={CalendarCheck} label="Attendance"
              value={selectedChild.total_days > 0 && selectedChild.attendance_percentage !== null ? `${selectedChild.attendance_percentage}%` : 'No data'}
              sub={selectedChild.total_days > 0 ? `${selectedChild.present_days} present, ${selectedChild.absent_days} absent` : 'No attendance recorded'} color="emerald" />
            <MetricCard icon={GraduationCap} label="Learning Score"
              value={selectedChild.learning_score === null ? 'N/A' : `${selectedChild.learning_score}%`}
              sub={selectedChild.learning_score === null ? 'No active courses' : 'Course progress'} color="sky" />
            <MetricCard icon={ClipboardCheck} label="Assignments" value={String(selectedChild.pending_assignments)}
              sub="Pending" color="amber" />
            <MetricCard icon={TrendingUp} label="Latest Test" value={
              selectedChild.latest_test_result ? `${selectedChild.latest_test_result.percentage}%` : 'N/A'
            } sub={selectedChild.latest_test_result?.title || 'No tests taken'} color="violet" />
          </section>

          {/* Fee Status */}
          <section className={cardClass}>
            <div className="flex items-center gap-3">
              <CreditCard className="h-5 w-5 text-slate-600" />
              <h3 className="text-lg font-semibold text-slate-900">Fee Status</h3>
            </div>
            {selectedChild.fee_status.status === 'unavailable' || (!selectedChild.fee_status.total_fee && !selectedChild.fee_status.paid_amount) ? (
              <p className="mt-4 text-sm text-slate-500">No fee information yet. It will appear here once the school adds fees.</p>
            ) : (
            <>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <FeeBar label="Total Fee" amount={selectedChild.fee_status.total_fee} />
              <FeeBar label="Paid" amount={selectedChild.fee_status.paid_amount} />
              <FeeBar label="Due" amount={selectedChild.fee_status.due_amount} />
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${selectedChild.fee_status.payment_percentage}%` }} />
            </div>
            <p className="mt-2 text-xs text-slate-500">{selectedChild.fee_status.payment_percentage}% paid</p>
            </>
            )}
          </section>

          {/* Upcoming Tests */}
          <section className={cardClass}>
            <div className="flex items-center gap-3">
              <BookOpen className="h-5 w-5 text-slate-600" />
              <h3 className="text-lg font-semibold text-slate-900">Upcoming Tests</h3>
            </div>
            {selectedChild.upcoming_tests.length > 0 ? (
              <div className="mt-4 space-y-3">
                {selectedChild.upcoming_tests.map((test) => (
                  <div key={test.id} className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{test.title}</p>
                      <p className="text-xs text-slate-500">{test.subject} · {test.total_marks} marks</p>
                    </div>
                    <span className="text-sm text-slate-600">{test.starts_at ? new Date(test.starts_at).toLocaleDateString() : 'TBD'}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-sm text-slate-500">No upcoming tests scheduled.</p>
            )}
          </section>
        </>
      )}

      {selectedChild ? (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {[
            { to: '/parent/attendance', label: 'Attendance', text: 'Day-by-day record', tone: 'bg-emerald-100 text-emerald-700', icon: CalendarCheck },
            { to: '/parent/progress', label: 'Progress', text: 'Courses and scores', tone: 'bg-sky-100 text-sky-700', icon: GraduationCap },
            { to: '/parent/assignments', label: 'Assignments', text: 'Pending and graded', tone: 'bg-amber-100 text-amber-700', icon: ClipboardCheck },
            { to: '/parent/tests', label: 'Tests', text: 'Marks and results', tone: 'bg-violet-100 text-violet-700', icon: TrendingUp },
            { to: '/parent/alerts', label: 'Alerts', text: 'Important updates', tone: 'bg-orange-100 text-orange-700', icon: Bell },
            { to: '/parent/fees', label: 'Fees', text: 'Paid and due', tone: 'bg-rose-100 text-rose-700', icon: CreditCard },
          ].map((item) => (
            <Link key={item.to} to={item.to} className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
              <span className={`rounded-xl p-2.5 ${item.tone}`}><item.icon className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-slate-900">{item.label}</span>
                <span className="block truncate text-xs text-slate-500">{item.text}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
            </Link>
          ))}
        </section>
      ) : null}

      {!selectedChild && (
        <section className={cardClass}>
          <p className="text-sm text-slate-500">No children linked to this account.</p>
        </section>
      )}
    </div>
  );
}

function MetricCard({ icon: Icon, label, value, sub, color }: {
  icon: typeof CalendarCheck; label: string; value: string; sub: string;
  color?: 'emerald' | 'sky' | 'amber' | 'violet' | 'rose';
}) {
  const colors: Record<string, string> = {
    emerald: 'bg-emerald-100 text-emerald-700', sky: 'bg-sky-100 text-sky-700',
    amber: 'bg-amber-100 text-amber-700', violet: 'bg-violet-100 text-violet-700', rose: 'bg-rose-100 text-rose-700',
  };
  const c = colors[color || 'emerald'] || colors.emerald;
  return (
    <section className={cardClass}>
      <div className={`inline-flex rounded-2xl p-3 ${c}`}><Icon className="h-5 w-5" /></div>
      <p className="mt-3 text-sm text-slate-500">{label}</p>
      <p className="text-2xl font-bold text-slate-900">{value}</p>
      <p className="text-xs text-slate-400">{sub}</p>
    </section>
  );
}

function FeeBar({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-bold text-slate-900">₹{amount.toLocaleString()}</p>
    </div>
  );
}
