/** Look of the Examinations pages: the same theme as the other redone modules. */
export {
  cardClass,
  EmptyState,
  formatDateTime,
  Hero,
  heroButton,
  inputClass,
  labelClass,
  Notice,
  PageShell,
  Pill,
  primaryButton,
  ProgressBar,
  secondaryButton,
  SkeletonCards,
  StatCard,
} from '@/components/lms/LmsUi';

export const dangerButton =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60';
export const smallButton =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-60';

export const EXAM_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'slate' },
  published: { label: 'Published', tone: 'emerald' },
  in_progress: { label: 'Live', tone: 'sky' },
  scheduled: { label: 'Scheduled', tone: 'indigo' },
  ongoing: { label: 'Ongoing', tone: 'sky' },
  completed: { label: 'Completed', tone: 'violet' },
  closed: { label: 'Closed', tone: 'amber' },
  archived: { label: 'Archived', tone: 'slate' },
};

export function examStatus(status?: string | null) {
  const key = String(status || 'draft').toLowerCase();
  return EXAM_STATUS[key] || { label: key.replace(/_/g, ' '), tone: 'slate' };
}

/** Banner type used by older pages ('info' shown as a success-style note). */
export type BannerState = { type: 'success' | 'error' | 'warning' | 'info'; message: string } | null;

export const noticeType = (type: 'success' | 'error' | 'warning' | 'info'): 'success' | 'error' | 'warning' =>
  type === 'info' ? 'success' : type;
