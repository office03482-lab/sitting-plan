import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Clock, Download, ExternalLink, FileText, PlayCircle } from 'lucide-react';

import {
  EmptyState,
  Notice,
  PageShell,
  Pill,
  ProgressBar,
  cardClass,
  inputClass,
  labelClass,
  primaryButton,
} from '@/components/lms/LmsUi';
import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { LmsLesson, LmsProgressDashboard } from '@types';
import { clampPercent, formatDuration, videoSource } from '@/utils/lms';
import { safeUrl } from '@/utils/safeUrl';

export default function LessonPlayer() {
  const { id = '' } = useParams();
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const canUpdateProgress = user?.role === 'student';

  const [lesson, setLesson] = useState<LmsLesson | null>(null);
  const [dashboard, setDashboard] = useState<LmsProgressDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [watchPercentage, setWatchPercentage] = useState(0);
  const [positionSeconds, setPositionSeconds] = useState(0);

  useEffect(() => {
    if (!canRunRequests || !id) return;
    void loadPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests, id]);

  const progressItem = useMemo(
    () => dashboard?.progress_items.find((item) => item.lesson_id === lesson?.id),
    [dashboard?.progress_items, lesson?.id],
  );
  const isCompleted = Boolean(progressItem?.is_completed);
  const video = videoSource(lesson?.video_url);

  const loadPage = async () => {
    try {
      setLoading(true);
      setError('');
      const requests: Promise<unknown>[] = [apiService.getLmsLesson(id)];
      if (canUpdateProgress) {
        requests.push(apiService.getLmsProgress());
      }
      const responses = await Promise.all(requests);
      const lessonResponse = responses[0] as Awaited<ReturnType<typeof apiService.getLmsLesson>>;
      setLesson(lessonResponse.data);
      if (canUpdateProgress) {
        const dashboardResponse = responses[1] as Awaited<ReturnType<typeof apiService.getLmsProgress>>;
        setDashboard(dashboardResponse.data);
        const current = dashboardResponse.data.progress_items.find((item) => item.lesson_id === lessonResponse.data.id);
        setWatchPercentage(clampPercent(current?.watch_percentage || 0));
        setPositionSeconds(Number(current?.last_watched_position_seconds || 0));
      }
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load this lesson.'));
    } finally {
      setLoading(false);
    }
  };

  const handleSaveProgress = async (markComplete = false) => {
    if (!lesson) return;
    try {
      setSaving(true);
      setError('');
      await apiService.updateLmsProgress({
        course_id: lesson.course_id,
        module_id: lesson.module_id,
        lesson_id: lesson.id,
        last_watched_position_seconds: Math.max(Math.round(positionSeconds) || 0, 0),
        watch_percentage: markComplete ? 100 : clampPercent(watchPercentage),
        is_completed: markComplete || watchPercentage >= 100,
      });
      setBanner(markComplete ? 'Lesson marked as complete.' : 'Progress saved.');
      await loadPage();
    } catch (requestError) {
      setBanner('');
      setError(getRequestErrorMessage(requestError, 'Could not save your progress.'));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !lesson) {
    return (
      <PageShell>
        <div className="aspect-video w-full animate-pulse rounded-[1.75rem] bg-slate-200" />
        <div className="h-32 animate-pulse rounded-[1.75rem] bg-white" />
      </PageShell>
    );
  }

  if (!lesson) {
    return (
      <PageShell>
        <Link to="/courses" className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:text-indigo-900">
          <ArrowLeft size={16} /> All courses
        </Link>
        <Notice type="error" message={error || 'Lesson not found.'} />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <Link to={`/course/${lesson.course_id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:text-indigo-900">
        <ArrowLeft size={16} /> Back to course
      </Link>

      <section className="rounded-[1.75rem] bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 p-6 text-white shadow-lg md:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/75">Lesson</p>
        <h1 className="mt-2 text-2xl font-bold md:text-3xl">{lesson.title}</h1>
        {lesson.description ? <p className="mt-2 max-w-3xl text-sm text-white/85">{lesson.description}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold">
          <span className="rounded-full bg-white/15 px-3 py-1 capitalize">{lesson.lesson_type}</span>
          {lesson.duration_seconds ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1"><Clock size={12} /> {formatDuration(lesson.duration_seconds)}</span>
          ) : null}
          {lesson.is_preview ? <span className="rounded-full bg-white/15 px-3 py-1">Free preview</span> : null}
          {canUpdateProgress && isCompleted ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/30 px-3 py-1"><CheckCircle2 size={12} /> Completed</span>
          ) : null}
        </div>
      </section>

      <Notice type="success" message={banner} onClose={() => setBanner('')} />
      <Notice type="error" message={error} onClose={() => setError('')} />

      <section className="grid gap-5 xl:grid-cols-[1.6fr_0.9fr]">
        <div className="space-y-5">
          {video ? (
            <div className="overflow-hidden rounded-[1.75rem] border border-slate-200/70 bg-black shadow-sm">
              {video.kind === 'file' ? (
                <video src={video.src} controls preload="metadata" className="aspect-video w-full bg-black" />
              ) : (
                <iframe
                  src={video.src}
                  title={lesson.title}
                  className="aspect-video w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              )}
            </div>
          ) : null}
          {video?.kind === 'embed' && lesson.video_url ? (
            <a href={safeUrl(lesson.video_url)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900">
              <ExternalLink size={12} /> Video not loading? Open it in a new tab
            </a>
          ) : null}

          {lesson.content_text ? (
            <div className={`${cardClass} p-5`}>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900"><FileText size={18} className="text-violet-600" /> Notes</h2>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{lesson.content_text}</p>
            </div>
          ) : null}

          <div className={`${cardClass} p-5`}>
            <h2 className="text-lg font-semibold text-slate-900">Resources</h2>
            <div className="mt-3 space-y-3">
              {lesson.resources.map((resource) => (
                <div key={resource.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">{resource.title}</p>
                      <Pill tone="violet">{resource.resource_type}</Pill>
                    </div>
                    {resource.resource_url ? (
                      <a href={safeUrl(resource.resource_url)} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500">
                        {resource.is_downloadable ? <Download size={14} /> : <ExternalLink size={14} />}
                        {resource.is_downloadable ? 'Download' : 'Open'}
                      </a>
                    ) : null}
                  </div>
                  {String(resource.metadata?.preview_image_url || '') ? (
                    <img src={String(resource.metadata?.preview_image_url)} alt={resource.title} className="mt-3 max-h-40 rounded-xl border border-slate-200 object-contain" />
                  ) : null}
                  {resource.text_content ? <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{resource.text_content}</p> : null}
                </div>
              ))}
              {!lesson.resources.length ? (
                <EmptyState icon={FileText} title="No resources" text="This lesson has no extra files or links." />
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-5">
          {canUpdateProgress ? (
            <div className={`${cardClass} p-5`}>
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-900">Your progress</p>
                <Pill tone={isCompleted ? 'emerald' : watchPercentage > 0 ? 'sky' : 'slate'}>
                  {isCompleted ? 'Completed' : watchPercentage > 0 ? 'In progress' : 'Not started'}
                </Pill>
              </div>
              <div className="mt-4 space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span>How much have you watched?</span>
                    <span className="text-indigo-700">{Math.round(watchPercentage)}%</span>
                  </div>
                  <input type="range" min={0} max={100} value={watchPercentage} onChange={(e) => setWatchPercentage(Number(e.target.value))} className="w-full accent-indigo-600" />
                  <div className="mt-2"><ProgressBar value={watchPercentage} tone={isCompleted ? 'emerald' : 'indigo'} /></div>
                </div>
                <div>
                  <label className={labelClass}>Stopped at (seconds)</label>
                  <input type="number" min={0} value={positionSeconds} onChange={(e) => setPositionSeconds(Number(e.target.value))} className={inputClass} />
                  <p className="mt-1 text-xs text-slate-500">Last saved point: {formatDuration(progressItem?.last_watched_position_seconds || 0)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void handleSaveProgress(false)} disabled={saving} className={primaryButton}>
                    {saving ? 'Saving…' : 'Save Progress'}
                  </button>
                  {!isCompleted ? (
                    <button type="button" onClick={() => void handleSaveProgress(true)} disabled={saving} className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60">
                      <CheckCircle2 size={16} /> Mark Complete
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className={`${cardClass} p-5`}>
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-900"><PlayCircle size={16} className="text-sky-600" /> Staff view</p>
              <p className="mt-2 text-sm text-slate-600">Students see the same lesson and can save their watch progress here.</p>
            </div>
          )}
        </div>
      </section>
    </PageShell>
  );
}
