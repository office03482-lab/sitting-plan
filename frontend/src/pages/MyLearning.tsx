import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  GraduationCap,
  ListChecks,
  PlayCircle,
  Target,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';

import {
  EmptyState,
  Notice,
  PageShell,
  Pill,
  ProgressBar,
  SkeletonCards,
  StatCard,
  cardClass,
  primaryButton,
  secondaryButton,
} from '@/components/lms/LmsUi';
import { useAuth, canPreviewStudentPortal } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { LmsDashboardCourseSummary, LmsProgressDashboard, LmsRevisionTrackerItem } from '@types';
import { clampPercent } from '@/utils/lms';
import LiveClassAlerts from '@components/liveClasses/LiveClassAlerts';
import TodayClasses from '@components/TodayClasses';
import StudentNextSteps from '@components/StudentNextSteps';

const formatDate = (value?: string | null, fallback = 'No activity yet') => {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

const revisionButtonClass = (active: boolean, tone: 'slate' | 'amber' | 'emerald') => {
  if (!active) return 'rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700 disabled:opacity-60';
  const fill = tone === 'emerald' ? 'bg-emerald-600' : tone === 'amber' ? 'bg-amber-500' : 'bg-slate-700';
  return `rounded-full ${fill} px-3 py-1.5 text-xs font-semibold text-white shadow-sm disabled:opacity-60`;
};

function TopicBucket({ title, items, tone }: { title: string; items: string[]; tone: 'weak' | 'medium' | 'strong' }) {
  const styles =
    tone === 'weak'
      ? { head: 'from-rose-500 to-pink-600', pill: 'rose' }
      : tone === 'strong'
        ? { head: 'from-emerald-500 to-teal-600', pill: 'emerald' }
        : { head: 'from-amber-500 to-orange-600', pill: 'amber' };
  return (
    <div className={`${cardClass} overflow-hidden`}>
      <div className={`bg-gradient-to-r ${styles.head} px-5 py-3 text-sm font-semibold text-white`}>{title}</div>
      <div className="flex flex-wrap gap-2 p-5">
        {items.length ? items.map((item) => <Pill key={`${title}-${item}`} tone={styles.pill}>{item}</Pill>) : <p className="text-sm text-slate-500">No topics yet. They appear after tests.</p>}
      </div>
    </div>
  );
}

function PreviewBanner({ studentName, onExit }: { studentName: string; onExit: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
      <p className="text-sm font-semibold text-amber-900">
        Previewing as student: <span className="font-bold">{studentName || 'Student'}</span>
        <span className="ml-2 font-normal text-amber-700">(read-only admin view, changes are disabled)</span>
      </p>
      <button type="button" onClick={onExit} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100">
        Exit Preview
      </button>
    </div>
  );
}

function LearningHero({ kicker, title, description, meta, children }: { kicker: string; title: string; description: string; meta?: ReactNode; children?: ReactNode }) {
  return (
    <section className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 p-6 text-white shadow-lg md:p-8">
      <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
      <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/75">{kicker}</p>
          <h1 className="mt-2 text-2xl font-bold md:text-3xl">{title}</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/85">{description}</p>
          {meta ? <div className="mt-3 flex flex-wrap gap-2">{meta}</div> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

export default function MyLearning() {
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;

  const previewStudentId = searchParams.get('preview')?.trim() || '';
  const isAdminPreview = Boolean(previewStudentId) && canPreviewStudentPortal(user);
  // Staff opening "My Learning" without a student preview: there is no personal learning data
  // (teachers were refused by the server and admins saw an empty student page).
  const isStaffView = !isAdminPreview && user?.role !== 'student' && user?.role_key !== 'parent' && (user?.role === 'teacher' || user?.role === 'admin');

  const [dashboard, setDashboard] = useState<LmsProgressDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatingTopicKey, setUpdatingTopicKey] = useState('');

  useEffect(() => {
    if (!canRunRequests) return;
    if (isStaffView) {
      setLoading(false);
      return;
    }
    void loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests, previewStudentId, isStaffView]);

  const isParentView = dashboard?.viewer_mode === 'parent' || user?.role_key === 'parent';
  const studentDashboard = dashboard?.student_dashboard || null;
  const coursesById = useMemo(() => {
    const mapped = new Map<string, string>();
    for (const item of dashboard?.enrolled_courses || []) mapped.set(item.id, item.title);
    return mapped;
  }, [dashboard?.enrolled_courses]);

  const loadDashboard = async () => {
    try {
      setLoading(true);
      setError('');
      const response = await apiService.getLmsProgress(previewStudentId ? { child_student_id: previewStudentId } : {});
      setDashboard(response.data);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load the learning dashboard.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRevisionUpdate = async (item: LmsRevisionTrackerItem, status: 'not_started' | 'in_progress' | 'completed') => {
    try {
      setUpdatingTopicKey(item.topic_key);
      await apiService.updateLmsRevisionTracker({
        topic_key: item.topic_key,
        topic_name: item.topic_name,
        chapter_name: item.chapter_name || undefined,
        subject_name: item.subject_name || undefined,
        course_id: item.course_id || undefined,
        course_title: item.course_title || undefined,
        status,
        metadata: item.metadata || {},
      });
      await loadDashboard();
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not update the revision tracker.'));
    } finally {
      setUpdatingTopicKey('');
    }
  };

  if (isStaffView) {
    return (
      <PageShell>
        <LearningHero kicker="Learning Hub" title="My Learning" description="This is the students' own learning dashboard: course progress, assignments, tests and revision." />
        <EmptyState
          icon={GraduationCap}
          title="Student view only"
          text="Staff have no personal learning data here. To see a student's dashboard, open the student in Student Management and use Preview. To manage content, use Courses and Assignments."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link to="/courses" className={primaryButton}>Open Courses</Link>
              <Link to="/assignments" className={secondaryButton}>Open Assignments</Link>
            </div>
          }
        />
      </PageShell>
    );
  }

  if (loading) {
    return (
      <PageShell>
        <div className="h-44 animate-pulse rounded-[1.75rem] bg-gradient-to-r from-indigo-200 via-sky-200 to-cyan-200" />
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SkeletonCards count={4} className="h-28" />
        </section>
      </PageShell>
    );
  }

  if (isParentView) {
    const childDashboards = dashboard?.child_dashboards || [];
    const avg = Math.round(childDashboards.reduce((sum, item) => sum + clampPercent(item.overall_learning_score), 0) / Math.max(childDashboards.length, 1));
    return (
      <PageShell>
        <LearningHero kicker="Parent view" title="My Learning" description="Your children's learning progress, attendance, pending work and upcoming tests." />
        <Notice type="error" message={error} onClose={() => setError('')} />
        {!childDashboards.length ? (
          <EmptyState icon={Users} title="No linked student found" text="Once your child is linked to your account and starts using courses and tests, their progress shows here." />
        ) : (
          <>
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Children" value={childDashboards.length} helper="Linked to your account" icon={Users} tone="indigo" />
              <StatCard label="Avg. learning score" value={`${avg}%`} helper="Across linked children" icon={TrendingUp} tone="sky" />
              <StatCard label="Pending work" value={childDashboards.reduce((sum, item) => sum + item.assignments_pending, 0)} helper="Assignments not yet submitted" icon={ClipboardList} tone="amber" />
              <StatCard label="Upcoming tests" value={childDashboards.reduce((sum, item) => sum + item.upcoming_tests_count, 0)} helper="Scheduled soon" icon={CalendarCheck} tone="emerald" />
            </section>
            <section className="grid gap-5 xl:grid-cols-2">
              {childDashboards.map((child) => (
                <article key={child.student_id} className={`${cardClass} p-5`}>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-900">{child.student_name}</h2>
                      <p className="mt-1 text-sm text-slate-500">Last activity: {formatDate(child.last_activity)}</p>
                    </div>
                    <span className="rounded-full bg-gradient-to-r from-indigo-600 to-sky-600 px-3 py-1 text-sm font-bold text-white">{Math.round(clampPercent(child.overall_learning_score))}%</span>
                  </div>
                  <div className="mt-3"><ProgressBar value={child.overall_learning_score} /></div>
                  <div className="mt-5 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-sky-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-sky-600">Attendance</p><p className="mt-1 text-2xl font-bold text-sky-700">{Math.round(clampPercent(child.attendance_percentage))}%</p></div>
                    <div className="rounded-2xl bg-indigo-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Upcoming tests</p><p className="mt-1 text-2xl font-bold text-indigo-700">{child.upcoming_tests_count}</p></div>
                    <div className="rounded-2xl bg-rose-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-rose-600">Pending</p><p className="mt-1 text-2xl font-bold text-rose-700">{child.assignments_pending}</p></div>
                    <div className="rounded-2xl bg-emerald-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-600">Graded</p><p className="mt-1 text-2xl font-bold text-emerald-700">{child.assignments_graded}</p></div>
                  </div>
                </article>
              ))}
            </section>
          </>
        )}
      </PageShell>
    );
  }

  if (!studentDashboard) {
    return (
      <PageShell>
        {isAdminPreview ? <PreviewBanner studentName="" onExit={() => navigate('/students')} /> : null}
        <LearningHero kicker="Student Success Center" title="My Learning" description="Your courses, assignments, tests and revision plan in one place." />
        {user?.role === 'student' && !isAdminPreview ? <TodayClasses /> : null}
        <Notice type="error" message={error} onClose={() => setError('')} />
        <EmptyState icon={BookOpen} title="No learning activity yet" text="Open a course, watch lessons and attempt tests; your progress will start showing here." action={<Link to="/courses" className={primaryButton}>Browse Courses</Link>} />
      </PageShell>
    );
  }

  const assignmentStatus = studentDashboard.assignment_status;
  const tests = studentDashboard.test_summary;
  const todayTasks = studentDashboard.today_tasks.length ? studentDashboard.today_tasks : dashboard?.insights.revision_suggestions || [];

  return (
    <PageShell>
      {isAdminPreview ? <PreviewBanner studentName={studentDashboard.student_name} onExit={() => navigate('/students')} /> : null}

      <LearningHero
        kicker={studentDashboard.school_name || 'Student Success Center'}
        title={studentDashboard.student_name}
        description="Course progress, assignments, upcoming tests, weak topics and today's plan in one view."
        meta={<>
          {[
            studentDashboard.school_name ? ['Institute', studentDashboard.school_name] : null,
            studentDashboard.batch_name || studentDashboard.class_name
              ? ['Batch', studentDashboard.batch_name || [studentDashboard.class_name, studentDashboard.section].filter(Boolean).join(' ')]
              : null,
            studentDashboard.roll_number ? ['Roll No.', studentDashboard.roll_number] : null,
          ].filter((item): item is string[] => Boolean(item)).map(([label, value]) => (
            <span key={label} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
              <span className="text-white/70">{label}:</span> {value}
            </span>
          ))}
        </>}
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-white/15 p-4 backdrop-blur">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/75">Learning score</p>
            <p className="mt-1 text-3xl font-bold">{Math.round(clampPercent(studentDashboard.overall_learning_score))}%</p>
          </div>
          <div className="rounded-2xl bg-white/15 p-4 backdrop-blur">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/75">Attendance</p>
            <p className="mt-1 text-3xl font-bold">{Math.round(clampPercent(studentDashboard.attendance_percentage))}%</p>
          </div>
        </div>
      </LearningHero>

      {/* Live classes of the student's own batch: live now (with Join) and today's or tomorrow's. */}
      {!isAdminPreview ? <LiveClassAlerts /> : null}
      {user?.role === 'student' && !isAdminPreview ? (
        <>
          <StudentNextSteps upcomingTests={studentDashboard.upcoming_tests} courseTitles={coursesById} />
          <TodayClasses />
        </>
      ) : null}

      <Notice type="error" message={error} onClose={() => setError('')} />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Tests taken" value={tests.tests_taken} helper="Online tests attempted" icon={ListChecks} tone="indigo" />
        <StatCard label="Average score" value={`${Math.round(clampPercent(tests.average_score))}%`} helper="Across attempted tests" icon={TrendingUp} tone="sky" />
        <StatCard label="Highest score" value={`${Math.round(clampPercent(tests.highest_score))}%`} helper="Best test result" icon={Trophy} tone="emerald" />
        <StatCard label="Pending work" value={assignmentStatus.pending} helper="Assignments to submit" icon={ClipboardList} tone="amber" />
      </section>

      {!studentDashboard.course_summaries.length ? (
        <EmptyState icon={BookOpen} title="No courses yet" text="When a course is published for your batch or class, your progress for it will show here." />
      ) : (
        <section className="grid gap-5 md:grid-cols-2">
          {studentDashboard.course_summaries.map((course: LmsDashboardCourseSummary) => {
            const percent = clampPercent(course.progress_percentage);
            return (
              <article key={course.course_id} className={`${cardClass} p-5`}>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold text-slate-900">{course.course_title || coursesById.get(course.course_id) || 'Course'}</h2>
                    <p className="mt-1 text-xs text-slate-500">Last activity: {formatDate(course.last_activity)}</p>
                  </div>
                  <Pill tone={percent >= 100 ? 'emerald' : percent > 0 ? 'indigo' : 'slate'}>{percent >= 100 ? 'Completed' : `${Math.round(percent)}%`}</Pill>
                </div>
                <div className="mt-4"><ProgressBar value={percent} tone={percent >= 100 ? 'emerald' : 'indigo'} /></div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-sky-50 p-3">
                    <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-sky-600"><PlayCircle size={12} /> Videos</p>
                    <p className="mt-1 text-xl font-bold text-sky-700">{course.videos_watched}</p>
                    <p className="text-xs text-slate-500">{course.videos_remaining} remaining</p>
                  </div>
                  <div className="rounded-2xl bg-amber-50 p-3">
                    <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-amber-600"><ClipboardList size={12} /> Assignments</p>
                    <p className="mt-1 text-xl font-bold text-amber-700">{course.assignments_submitted}</p>
                    <p className="text-xs text-slate-500">of {course.assignments_total} submitted</p>
                  </div>
                </div>
                <div className="mt-4">
                  <Link to={`/course/${course.course_id}`} className={secondaryButton}>Open Course</Link>
                </div>
              </article>
            );
          })}
        </section>
      )}

      <section className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
        <div className="grid gap-5">
          <div className={`${cardClass} p-5`}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Assignments</h2>
                <p className="mt-1 text-sm text-slate-500">What is pending, submitted and graded.</p>
              </div>
              {!isAdminPreview ? <Link to="/assignments" className="text-xs font-semibold text-indigo-700 hover:text-indigo-900">Open all</Link> : null}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-2xl bg-rose-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-rose-600">Pending</p><p className="mt-1 text-2xl font-bold text-rose-700">{assignmentStatus.pending}</p></div>
              <div className="rounded-2xl bg-sky-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-sky-600">Submitted</p><p className="mt-1 text-2xl font-bold text-sky-700">{assignmentStatus.submitted}</p></div>
              <div className="rounded-2xl bg-emerald-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-600">Graded</p><p className="mt-1 text-2xl font-bold text-emerald-700">{assignmentStatus.graded + assignmentStatus.returned}</p></div>
            </div>
          </div>

          <div className={`${cardClass} p-5`}>
            <h2 className="text-lg font-semibold text-slate-900">Revision tracker</h2>
            <p className="mt-1 text-sm text-slate-500">Mark each topic so your revision plan shows what is done and what still needs work.</p>
            <div className="mt-4 space-y-3">
              {studentDashboard.revision_tracker.length ? (
                studentDashboard.revision_tracker.map((item) => (
                  <div key={item.topic_key} className="rounded-2xl border border-slate-200 p-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">{item.topic_name}</p>
                        <p className="mt-1 text-xs text-slate-500">{[item.subject_name, item.chapter_name, item.course_title].filter(Boolean).join(' • ') || 'Revision topic'}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {isAdminPreview ? (
                          <Pill tone="slate">{item.status === 'completed' ? 'Completed' : item.status === 'in_progress' ? 'In progress' : 'Not started'}</Pill>
                        ) : (
                          <>
                            <button type="button" disabled={updatingTopicKey === item.topic_key} onClick={() => void handleRevisionUpdate(item, 'not_started')} className={revisionButtonClass(item.status === 'not_started', 'slate')}>Not started</button>
                            <button type="button" disabled={updatingTopicKey === item.topic_key} onClick={() => void handleRevisionUpdate(item, 'in_progress')} className={revisionButtonClass(item.status === 'in_progress', 'amber')}>In progress</button>
                            <button type="button" disabled={updatingTopicKey === item.topic_key} onClick={() => void handleRevisionUpdate(item, 'completed')} className={revisionButtonClass(item.status === 'completed', 'emerald')}>Completed</button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500">Revision topics appear after you attempt tests or make course progress.</p>
              )}
            </div>
          </div>
        </div>

        <div className="grid content-start gap-5">
          {/* A student already sees upcoming tests in "Do next" at the top of Home. */}
          {user?.role !== 'student' || isAdminPreview ? (
          <div className={`${cardClass} p-5`}>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900"><CalendarCheck size={18} className="text-indigo-600" /> Upcoming tests</h2>
            <div className="mt-4 space-y-3">
              {studentDashboard.upcoming_tests.length ? (
                studentDashboard.upcoming_tests.map((test) => (
                  <div key={test.test_id} className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4">
                    <p className="text-sm font-semibold text-slate-900">{test.title}</p>
                    <p className="mt-1 text-xs text-slate-500">{[test.subject_name, test.topic].filter(Boolean).join(' • ') || 'Scheduled test'}</p>
                    <p className="mt-2 text-sm font-medium text-indigo-700">{formatDate(test.starts_at, 'Not scheduled')}</p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500">No upcoming tests right now.</p>
              )}
            </div>
          </div>
          ) : null}

          <div className={`${cardClass} p-5`}>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900"><Target size={18} className="text-emerald-600" /> Today's tasks</h2>
            <div className="mt-4 space-y-2">
              {todayTasks.length ? (
                todayTasks.map((task) => (
                  <div key={task} className="flex items-start gap-2 rounded-2xl bg-emerald-50/70 p-3 text-sm text-slate-700">
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" /> {task}
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500">Nothing planned for today.</p>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-5 md:grid-cols-3">
        <TopicBucket title="Weak topics" items={studentDashboard.topic_analysis.weak} tone="weak" />
        <TopicBucket title="Medium topics" items={studentDashboard.topic_analysis.medium} tone="medium" />
        <TopicBucket title="Strong topics" items={studentDashboard.topic_analysis.strong} tone="strong" />
      </section>
    </PageShell>
  );
}
