/**
 * Learning Hub overview for staff: how the hub works (five steps) and what is left to do
 * (draft courses, empty courses, work to mark).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  EyeOff,
  Layers,
  PlayCircle,
  Plus,
  Send,
} from 'lucide-react';

import { Hero, Notice, PageShell, SkeletonCards, StatCard, cardClass, heroButton, primaryButton } from '@/components/lms/LmsUi';
import GradingPanel from '@/components/lms/GradingPanel';
import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { LmsAssignment, LmsCourse } from '@types';

export const LEARNING_STEPS = [
  { title: 'Create course', text: 'Name it and choose who sees it (a batch, a class or all students).', icon: BookOpen },
  { title: 'Add lessons', text: 'Make modules (units) and put video, PDF or notes lessons in them.', icon: PlayCircle },
  { title: 'Add assignments', text: 'Optional: homework with marks and a deadline, for the whole course or some batches.', icon: ClipboardList },
  { title: 'Publish', text: 'Until the course is published, students see nothing from it.', icon: Send },
  { title: 'Check work', text: 'Open submissions, give marks and feedback.', icon: ClipboardCheck },
];

type Task = {
  key: string;
  tone: 'amber' | 'rose' | 'sky' | 'indigo';
  icon: typeof BookOpen;
  title: string;
  text: string;
  action: { label: string; to?: string; onClick?: () => void };
};

const TASK_TONES: Record<Task['tone'], string> = {
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
};

export function LearningSteps({ compact = false }: { compact?: boolean }) {
  return (
    <ol className={`grid gap-3 ${compact ? 'sm:grid-cols-5' : 'sm:grid-cols-2 lg:grid-cols-5'}`}>
      {LEARNING_STEPS.map((step, index) => (
        <li key={step.title} className="relative rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">{index + 1}</span>
            <step.icon size={16} className="text-indigo-500" />
            <p className="text-sm font-bold text-slate-900">{step.title}</p>
          </div>
          {!compact ? <p className="mt-2 text-xs leading-relaxed text-slate-500">{step.text}</p> : null}
        </li>
      ))}
    </ol>
  );
}

export default function LearningHubOverview() {
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const [courses, setCourses] = useState<LmsCourse[]>([]);
  const [assignments, setAssignments] = useState<LmsAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [grading, setGrading] = useState<LmsAssignment | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setError('');
      const [courseResponse, assignmentResponse] = await Promise.all([
        apiService.listLmsCourses(),
        apiService.listLmsAssignments(),
      ]);
      setCourses(courseResponse.data || []);
      setAssignments(assignmentResponse.data || []);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load the Learning Hub.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (canRunRequests) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests]);

  const courseById = useMemo(() => new Map(courses.map((course) => [course.id, course])), [courses]);

  const totals = useMemo(() => ({
    published: courses.filter((course) => course.is_published).length,
    draft: courses.filter((course) => !course.is_published).length,
    lessons: courses.reduce((sum, course) => sum + (course.lesson_count || 0), 0),
    assignments: assignments.length,
    toGrade: assignments.reduce((sum, item) => sum + (item.to_grade_count || 0), 0),
  }), [courses, assignments]);

  const tasks = useMemo<Task[]>(() => {
    const list: Task[] = [];
    assignments
      .filter((item) => (item.to_grade_count || 0) > 0)
      .forEach((item) => list.push({
        key: `grade-${item.id}`,
        tone: 'rose',
        icon: ClipboardCheck,
        title: `${item.to_grade_count} submission${item.to_grade_count === 1 ? '' : 's'} to mark: ${item.title}`,
        text: courseById.get(item.course_id)?.title || 'Course',
        action: { label: 'Mark now', onClick: () => setGrading(item) },
      }));
    courses
      .filter((course) => !course.is_published)
      .forEach((course) => list.push({
        key: `draft-${course.id}`,
        tone: 'amber',
        icon: EyeOff,
        title: `"${course.title}" is a draft`,
        text: course.lesson_count
          ? `Students see nothing from this course yet: ${course.lesson_count} lesson(s) and ${course.assignment_count} assignment(s) are waiting.`
          : 'Students see nothing from this course yet. Add lessons, then publish it.',
        action: { label: 'Open & publish', to: `/course/${course.id}` },
      }));
    courses
      .filter((course) => course.is_published && !course.lesson_count)
      .forEach((course) => list.push({
        key: `empty-${course.id}`,
        tone: 'sky',
        icon: Layers,
        title: `"${course.title}" has no lessons`,
        text: 'Students can open it, but there is nothing to study yet.',
        action: { label: 'Add lessons', to: `/course/${course.id}` },
      }));
    const draftAssignments = assignments.filter((item) => item.status === 'draft');
    if (draftAssignments.length) {
      list.push({
        key: 'draft-assignments',
        tone: 'indigo',
        icon: ClipboardList,
        title: `${draftAssignments.length} assignment${draftAssignments.length === 1 ? ' is' : 's are'} saved as draft`,
        text: draftAssignments.slice(0, 3).map((item) => item.title).join(', ') + (draftAssignments.length > 3 ? '…' : ''),
        action: { label: 'Review', to: '/assignments' },
      });
    }
    return list;
  }, [assignments, courses, courseById]);

  return (
    <PageShell>
      <Hero
        kicker="Learning Hub"
        title="Overview"
        description="Recorded courses for your students: lessons, notes and assignments. Follow the steps below; the list shows what is left to do."
        actions={
          <Link to="/courses?new=1" className={heroButton}>
            <Plus size={16} /> New Course
          </Link>
        }
      />

      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-[0.16em] text-slate-500">How it works</h2>
        <LearningSteps />
      </section>

      <Notice type="error" message={error} onClose={() => setError('')} />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Live courses" value={loading ? '…' : totals.published} helper="Published, students can open" icon={BookOpen} tone="emerald" />
        <StatCard label="Draft courses" value={loading ? '…' : totals.draft} helper="Hidden from students" icon={EyeOff} tone="amber" />
        <StatCard label="Lessons" value={loading ? '…' : totals.lessons} helper="Across all courses" icon={PlayCircle} tone="sky" />
        <StatCard label="To mark" value={loading ? '…' : totals.toGrade} helper="Submissions without marks" icon={ClipboardCheck} tone="rose" />
      </section>

      <section className={`${cardClass} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">What is left to do</h2>
          <div className="flex gap-2 text-sm font-semibold">
            <Link to="/courses" className="rounded-xl px-3 py-1.5 text-indigo-700 hover:bg-indigo-50">All courses</Link>
            <Link to="/assignments" className="rounded-xl px-3 py-1.5 text-indigo-700 hover:bg-indigo-50">Assignments &amp; Grading</Link>
          </div>
        </div>
        <div className="mt-4 space-y-2.5">
          {loading ? (
            <SkeletonCards count={3} className="h-16" />
          ) : !courses.length ? (
            <div className="rounded-2xl bg-indigo-50/60 px-5 py-8 text-center">
              <BookOpen className="mx-auto text-indigo-500" size={28} />
              <p className="mt-2 font-semibold text-slate-900">Start with step 1: create your first course</p>
              <Link to="/courses?new=1" className={`${primaryButton} mt-4`}><Plus size={16} /> New Course</Link>
            </div>
          ) : !tasks.length ? (
            <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 px-5 py-4 text-emerald-800 ring-1 ring-emerald-200">
              <CheckCircle2 size={22} />
              <div>
                <p className="font-semibold">All set</p>
                <p className="text-sm">Every course is published with lessons, and every submission has marks.</p>
              </div>
            </div>
          ) : (
            tasks.map((task) => (
              <div key={task.key} className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ${TASK_TONES[task.tone]}`}>
                  <task.icon size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">{task.title}</p>
                  <p className="text-xs text-slate-500">{task.text}</p>
                </div>
                {task.action.to ? (
                  <Link to={task.action.to} className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500">
                    {task.action.label} <ArrowRight size={13} />
                  </Link>
                ) : (
                  <button type="button" onClick={task.action.onClick} className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500">
                    {task.action.label} <ArrowRight size={13} />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {grading ? (
        <GradingPanel assignmentId={grading.id} title={grading.title} onClose={() => setGrading(null)} onChanged={() => void load()} />
      ) : null}
    </PageShell>
  );
}
