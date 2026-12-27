import { useEffect, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, X, type LucideIcon } from 'lucide-react';

import { clampPercent } from '@/utils/lms';

/** Shared look for the Learning Hub pages (same theme as Student Directory / Batch Management). */

export const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-50';
export const labelClass = 'mb-1.5 block text-xs font-semibold text-slate-600';
export const cardClass = 'rounded-[1.75rem] border border-slate-200/70 bg-white shadow-sm';
export const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60';
export const secondaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-60';
export const heroButton =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-indigo-700 shadow-sm transition hover:bg-indigo-50 disabled:opacity-60';

export function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-full bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40">
      <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6">{children}</div>
    </div>
  );
}

export function Hero({
  kicker,
  title,
  description,
  actions,
  children,
}: {
  kicker: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 p-6 text-white shadow-lg md:p-8">
      <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/75">{kicker}</p>
          <h1 className="mt-2 text-2xl font-bold md:text-3xl">{title}</h1>
          {description ? <p className="mt-2 max-w-2xl text-sm text-white/85">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="relative mt-6">{children}</div> : null}
    </section>
  );
}

const STAT_TONES: Record<string, string> = {
  indigo: 'from-indigo-500 to-violet-600',
  sky: 'from-sky-500 to-cyan-600',
  emerald: 'from-emerald-500 to-teal-600',
  amber: 'from-amber-500 to-orange-600',
  rose: 'from-rose-500 to-pink-600',
  violet: 'from-violet-500 to-fuchsia-600',
};

export function StatCard({
  label,
  value,
  helper,
  icon: Icon,
  tone = 'indigo',
}: {
  label: string;
  value: ReactNode;
  helper?: string;
  icon: LucideIcon;
  tone?: keyof typeof STAT_TONES | string;
}) {
  return (
    <div className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${STAT_TONES[tone] || STAT_TONES.indigo} p-4 text-white shadow-sm`}>
      <Icon size={64} className="pointer-events-none absolute -bottom-3 -right-2 text-white/15" />
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/80">{label}</p>
      <p className="mt-2 text-3xl font-bold">{value}</p>
      {helper ? <p className="mt-1 text-xs text-white/80">{helper}</p> : null}
    </div>
  );
}

export function Notice({ type, message, onClose }: { type: 'success' | 'error' | 'warning'; message: string; onClose?: () => void }) {
  if (!message) return null;
  const tone =
    type === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : type === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-rose-200 bg-rose-50 text-rose-700';
  const Icon = type === 'success' ? CheckCircle2 : AlertCircle;
  return (
    <div role={type === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 rounded-2xl border px-4 py-3 text-sm ${tone}`}>
      <Icon size={18} className="mt-0.5 shrink-0" />
      <p className="flex-1">{message}</p>
      {onClose ? (
        <button type="button" onClick={onClose} className="rounded-lg p-0.5 opacity-70 hover:opacity-100" aria-label="Dismiss">
          <X size={16} />
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-10 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-100 to-sky-100 text-indigo-600">
        <Icon size={26} />
      </div>
      <h3 className="mt-4 text-base font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-slate-500">{text}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ProgressBar({ value, tone = 'indigo' }: { value: number; tone?: 'indigo' | 'emerald' | 'amber' }) {
  const fill = tone === 'emerald' ? 'from-emerald-400 to-teal-500' : tone === 'amber' ? 'from-amber-400 to-orange-500' : 'from-indigo-500 to-sky-500';
  return (
    <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
      <div className={`h-full rounded-full bg-gradient-to-r ${fill} transition-all`} style={{ width: `${clampPercent(value)}%` }} />
    </div>
  );
}

const PILL_TONES: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
};

export function Pill({ tone = 'slate', children }: { tone?: string; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${PILL_TONES[tone] || PILL_TONES.slate}`}>
      {children}
    </span>
  );
}

export function SkeletonCards({ count = 4, className = 'h-40' }: { count?: number; className?: string }) {
  return (
    <>
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className={`${className} animate-pulse rounded-[1.75rem] border border-slate-200/70 bg-white p-5 shadow-sm`}>
          <div className="h-4 w-1/3 rounded bg-slate-100" />
          <div className="mt-3 h-3 w-2/3 rounded bg-slate-100" />
          <div className="mt-6 h-3 w-full rounded bg-slate-100" />
        </div>
      ))}
    </>
  );
}

export function UploadProgress({ percent }: { percent: number }) {
  return (
    <div className="mt-2 space-y-1">
      <ProgressBar value={percent} />
      <p className="text-xs text-slate-500">Uploading… {Math.round(percent)}%</p>
    </div>
  );
}

export const VISIBILITY_LABELS: Record<string, { label: string; tone: string; help: string }> = {
  public: { label: 'All students', tone: 'emerald', help: 'Every student of the school can open it.' },
  batch: { label: 'Batch', tone: 'indigo', help: 'Students of the chosen batch. With no batch chosen, every student can open it.' },
  class: { label: 'Class', tone: 'sky', help: 'Students of the chosen class (and section, if given).' },
  private: { label: 'Private', tone: 'slate', help: 'Hidden from students; only staff can open it.' },
};

export const ASSIGNMENT_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'slate' },
  published: { label: 'Published', tone: 'emerald' },
  closed: { label: 'Closed', tone: 'amber' },
};

export const DUE_STATE: Record<string, { label: string; tone: string }> = {
  no_deadline: { label: 'No deadline', tone: 'slate' },
  open: { label: 'Open', tone: 'sky' },
  due_soon: { label: 'Due soon', tone: 'amber' },
  overdue: { label: 'Overdue', tone: 'rose' },
  submitted: { label: 'Submitted', tone: 'indigo' },
  late: { label: 'Submitted late', tone: 'amber' },
  graded: { label: 'Graded', tone: 'emerald' },
};

export function formatDateTime(value?: string | null, fallback = 'No deadline') {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** A centred dialog over a dimmed page; closes on Escape or the X. */
export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-sm md:p-8" role="dialog" aria-modal="true">
      <div className={`w-full ${wide ? 'max-w-6xl' : 'max-w-lg'} overflow-hidden rounded-[1.75rem] bg-white shadow-2xl`}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-indigo-50 to-sky-50 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
            {subtitle ? <div className="mt-0.5 text-sm text-slate-500">{subtitle}</div> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-500 hover:bg-white" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** "Are you sure?" before deleting something; names the item and what goes with it. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Delete',
  busy = false,
  error = '',
  onConfirm,
  onCancel,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  busy?: boolean;
  error?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={busy ? () => undefined : onCancel}>
      <div className="space-y-4 p-5">
        <div className="text-sm leading-6 text-slate-700">{message}</div>
        <Notice type="error" message={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} disabled={busy} onClick={onCancel}>Cancel</button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? 'Deleting…' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Small icon button used for Edit / Delete on cards and rows. */
export const iconButton =
  'inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60';
export const editButton = `${iconButton} bg-indigo-50 text-indigo-700 hover:bg-indigo-100`;
export const deleteButton = `${iconButton} bg-rose-50 text-rose-700 hover:bg-rose-100`;
