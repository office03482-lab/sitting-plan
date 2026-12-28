import { SCHOOL_WORKSPACE_LANDING_ROUTE } from '@/contexts/AuthProvider';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Activity, Building2, CalendarCheck, CheckCircle2, Clock3, GraduationCap, ShieldCheck, Users, Wallet, XCircle } from 'lucide-react';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { PlatformCentresOverview } from '@services/api';
import { usePlatformAdminSchoolStore } from '@store/platformAdminSchool';
import type { PlatformAnalytics, PlatformDashboardSummary } from '@types';

const countCardClass = 'rounded-3xl border border-slate-200 bg-white p-5 shadow-sm';

const money = (value?: number | null) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));

function formatDateTime(value?: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export default function PlatformDashboard() {
  const [summary, setSummary] = useState<PlatformDashboardSummary | null>(null);
  const [analytics, setAnalytics] = useState<PlatformAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [centres, setCentres] = useState<PlatformCentresOverview | null>(null);
  const [centresError, setCentresError] = useState<string | null>(null);
  const setActiveSchool = usePlatformAdminSchoolStore((s) => s.setActiveSchool);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    apiService
      .getPlatformCentresOverview()
      .then((response) => active && setCentres(response.data))
      .catch((requestError: any) => active && setCentresError(getRequestErrorMessage(requestError, 'Schools overview could not be loaded.')));
    return () => {
      active = false;
    };
  }, []);

  const openCentre = (schoolId: string, schoolName: string) => {
    setActiveSchool(schoolId, schoolName);
    navigate(SCHOOL_WORKSPACE_LANDING_ROUTE);
  };

  useEffect(() => {
    let active = true;

    const loadSummary = async () => {
      setLoading(true);
      try {
        const [summaryResponse, analyticsResponse] = await Promise.all([
          apiService.getPlatformDashboardSummary(),
          apiService.getPlatformAnalytics(),
        ]);
        if (!active) return;
        setSummary(summaryResponse.data);
        setAnalytics(analyticsResponse.data);
        setError(null);
      } catch (requestError: any) {
        if (!active) return;
        setError(getRequestErrorMessage(requestError, 'Platform dashboard could not be loaded.'));
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadSummary();
    return () => {
      active = false;
    };
  }, []);

  const cards = useMemo(() => {
    const counts = summary?.workflow_counts || {};
    return [
      { label: 'Pending Requests', value: counts.pending || 0, icon: Clock3, tone: 'text-amber-600' },
      { label: 'Approved Requests', value: counts.approved || 0, icon: CheckCircle2, tone: 'text-sky-600' },
      { label: 'Rejected Requests', value: counts.rejected || 0, icon: XCircle, tone: 'text-rose-600' },
      { label: 'Executed Requests', value: counts.executed || 0, icon: ShieldCheck, tone: 'text-emerald-600' },
      { label: 'Schools Count', value: summary?.schools_count || 0, icon: Activity, tone: 'text-indigo-600' },
      { label: 'Active Users', value: summary?.active_users_count || 0, icon: Users, tone: 'text-violet-600' },
    ];
  }, [summary]);

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="rounded-[2rem] bg-gradient-to-br from-slate-900 via-sky-900 to-cyan-700 p-8 text-white shadow-xl">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.28em] text-sky-100/80">Platform Administration</p>
            <h1 className="mt-3 text-3xl font-bold">Platform Dashboard</h1>
            <p className="mt-3 max-w-3xl text-sm text-sky-50/90">
              Head office view of every school and centre, plus approvals and system activity.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link to="/platform/workflow" className="rounded-full bg-white px-5 py-2 text-sm font-semibold text-slate-900 shadow-sm hover:bg-slate-100">
              Open Workflow Queue
            </Link>
            <Link to="/admin/portal-access" className="rounded-full border border-white/30 px-5 py-2 text-sm font-semibold text-white hover:bg-white/10">
              Open Users &amp; Access
            </Link>
          </div>
        </div>
      </div>

      {/* Head office: all schools / centres */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">All schools & centres</h2>
            <p className="text-sm text-slate-500">Today{centres?.date ? ` (${centres.date})` : ''} across every school. Open a school to work inside it.</p>
          </div>
        </div>
        {centresError ? <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{centresError}</div> : null}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: 'Schools / centres', value: centres?.totals.schools, hint: undefined, Icon: Building2, cls: 'from-sky-500 to-blue-600' },
            { label: 'Students', value: centres?.totals.students, hint: centres ? `${centres.totals.students_present} present · ${centres.totals.students_absent} absent today` : undefined, Icon: Users, cls: 'from-violet-600 to-indigo-700' },
            { label: 'Teachers & staff', value: centres ? `${centres.totals.teachers} + ${centres.totals.staff}` : undefined, hint: centres ? `${centres.totals.staff_present} present · ${centres.totals.staff_absent} absent today` : undefined, Icon: GraduationCap, cls: 'from-teal-600 to-emerald-700' },
            { label: 'Fees collected', value: centres ? money(centres.totals.fees_collected) : undefined, hint: centres ? `Pending ${money(centres.totals.fees_pending)} · Overdue ${money(centres.totals.fees_overdue)}` : undefined, Icon: Wallet, cls: 'from-amber-500 to-orange-600' },
          ].map(({ label, value, hint, Icon, cls }) => (
            <div key={label} className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${cls} p-4 text-white shadow-[0_16px_34px_-20px_rgba(15,23,42,0.6)]`}>
              <div className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-white/15" />
              <div className="relative flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/20 ring-1 ring-white/30">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-white/85">{label}</p>
                  {value === undefined ? <div className="mt-1 h-6 w-16 animate-pulse rounded bg-white/30" /> : <p className="truncate text-2xl font-bold">{value}</p>}
                  {hint ? <p className="truncate text-[11px] text-white/80">{hint}</p> : null}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">School / centre</th>
                <th className="px-4 py-3 text-right">Students</th>
                <th className="px-4 py-3 text-right">Teachers</th>
                <th className="px-4 py-3 text-right">Staff</th>
                <th className="px-4 py-3">Attendance today</th>
                <th className="px-4 py-3">Fees</th>
                <th className="px-4 py-3">Exams</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!centres && !centresError
                ? [0, 1].map((index) => (
                    <tr key={index}>
                      <td colSpan={8} className="px-4 py-4"><div className="h-5 animate-pulse rounded bg-slate-100" /></td>
                    </tr>
                  ))
                : null}
              {(centres?.centres || []).map((centre) => (
                <tr key={centre.school_id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{centre.school_name}</p>
                    <p className="text-xs text-slate-500">{centre.school_code} · <span className={centre.status === 'active' ? 'text-emerald-600' : 'text-amber-600'}>{centre.status}</span></p>
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">{centre.students}</td>
                  <td className="px-4 py-3 text-right">{centre.teachers}</td>
                  <td className="px-4 py-3 text-right">{centre.staff}</td>
                  <td className="px-4 py-3 text-xs">
                    {centre.attendance ? (
                      <>
                        <p>Students <b className="text-emerald-600">{centre.attendance.students_present}</b> / <b className="text-rose-600">{centre.attendance.students_absent}</b></p>
                        <p>Staff <b className="text-emerald-600">{centre.attendance.staff_present}</b> / <b className="text-rose-600">{centre.attendance.staff_absent}</b></p>
                      </>
                    ) : <span className="text-slate-400">Not available</span>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {centre.fees ? (
                      <>
                        <p>Collected <b>{money(centre.fees.collected)}</b></p>
                        <p className="text-slate-500">Pending {money(centre.fees.pending)} · <span className="text-rose-600">Overdue {money(centre.fees.overdue)}</span></p>
                      </>
                    ) : <span className="text-slate-400">Not available</span>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {centre.exams ? (
                      <p className="inline-flex items-center gap-1.5"><CalendarCheck className="h-3.5 w-3.5 text-slate-400" />{centre.exams.upcoming} upcoming · {centre.exams.with_seating_plan} with seating</p>
                    ) : <span className="text-slate-400">Not available</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openCentre(centre.school_id, centre.school_name)}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400">Present / absent for students and staff. Figures refresh every minute.</p>
        </div>
      </section>

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      ) : null}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className={countCardClass}>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-slate-500">{card.label}</p>
                  <p className="mt-2 text-3xl font-bold text-slate-900">{loading ? '...' : card.value}</p>
                </div>
                <div className={`rounded-2xl bg-slate-100 p-3 ${card.tone}`}>
                  <Icon className="h-6 w-6" />
                </div>
              </div>
            </div>
          );
        })}
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Recent Workflow Activity</h2>
            <p className="mt-1 text-sm text-slate-500">Latest approval, rejection, and execution events.</p>
          </div>
          <Link to="/platform/workflow" className="text-sm font-semibold text-sky-700 hover:text-sky-900">
            View full queue
          </Link>
        </div>

        <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200">
          <div className="grid grid-cols-[1.2fr_1fr_1fr_1fr] gap-4 bg-slate-50 px-4 py-3 text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
            <span>Event</span>
            <span>Actor</span>
            <span>Role</span>
            <span>When</span>
          </div>
          <div className="divide-y divide-slate-100">
            {(summary?.recent_workflow_activity || []).map((event, index) => (
              <div key={`${event.id || event.request_id}-${index}`} className="grid grid-cols-[1.2fr_1fr_1fr_1fr] gap-4 px-4 py-3 text-sm text-slate-700">
                <span className="font-medium text-slate-900">{event.event_type}</span>
                <span>{event.actor_name || event.actor_profile_id || '-'}</span>
                <span>{event.actor_role || '-'}</span>
                <span>{formatDateTime(event.created_at)}</span>
              </div>
            ))}
            {!loading && !(summary?.recent_workflow_activity || []).length ? (
              <div className="px-4 py-8 text-center text-sm text-slate-500">No workflow activity yet.</div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Online Test Platform Analytics</h2>
            <p className="mt-1 text-sm text-slate-500">Cross-school comparison, adoption, and usage metrics.</p>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[
            ['Active Students', analytics?.active_students || 0],
            ['Active Tests', analytics?.active_tests || 0],
            ['Average Score', analytics?.average_score || 0],
            ['Average %', `${analytics?.average_percentage || 0}%`],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-slate-500">{label}</p>
              <p className="mt-2 text-2xl font-bold text-slate-900">{loading ? '...' : value}</p>
            </div>
          ))}
        </div>

        <div className="mt-5 grid gap-5 xl:grid-cols-[1.8fr_1fr]">
          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <div className="grid grid-cols-[1.4fr_0.8fr_0.8fr_0.8fr] gap-4 bg-slate-50 px-4 py-3 text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
              <span>School</span>
              <span>Average %</span>
              <span>Tests</span>
              <span>Students</span>
            </div>
            <div className="divide-y divide-slate-100">
              {(analytics?.cross_school_comparison || []).slice(0, 8).map((item) => (
                <div key={item.school_id} className="grid grid-cols-[1.4fr_0.8fr_0.8fr_0.8fr] gap-4 px-4 py-3 text-sm text-slate-700">
                  <span className="font-medium text-slate-900">{item.school_name}</span>
                  <span>{item.average_percentage}%</span>
                  <span>{item.tests_count}</span>
                  <span>{item.active_students}</span>
                </div>
              ))}
              {!loading && !(analytics?.cross_school_comparison || []).length ? (
                <div className="px-4 py-8 text-center text-sm text-slate-500">No online test results yet.</div>
              ) : null}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-slate-500">Usage Metrics</p>
            <div className="mt-4 space-y-3 text-sm text-slate-700">
              {Object.entries(analytics?.usage_metrics || {}).map(([key, value]) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <span className="capitalize">{key.replace(/_/g, ' ')}</span>
                  <span className="font-semibold text-slate-900">{value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
