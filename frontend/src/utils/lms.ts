/** Learning Hub helpers: video URLs, due dates, submission payloads, progress maths. */

import { safeUrl } from './safeUrl';

export type VideoSource = { kind: 'file' | 'embed'; src: string };

const VIDEO_FILE_PATTERN = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;

/**
 * How a lesson video should be played.
 * Files (.mp4 etc.) go in a <video> tag. YouTube/Vimeo/Drive "watch"/"share" links refuse to load
 * inside an iframe, so they are turned into their embed address.
 */
export function videoSource(rawUrl?: string | null): VideoSource | null {
  // Only http(s) or this app's own paths: a "javascript:" link in an iframe would run in the app.
  const url = safeUrl(rawUrl);
  if (!url) return null;
  if (VIDEO_FILE_PATTERN.test(url)) return { kind: 'file', src: url };
  let parsed: URL;
  try {
    parsed = new URL(url, globalThis.location?.origin ?? 'http://localhost');
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\.|^m\./, '').toLowerCase();
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0];
    if (id) return { kind: 'embed', src: `https://www.youtube.com/embed/${id}` };
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    const id = parsed.searchParams.get('v') || (['shorts', 'live', 'embed'].includes(parts[0]) ? parts[1] : '');
    if (id) return { kind: 'embed', src: `https://www.youtube.com/embed/${id}` };
  }
  if (host === 'vimeo.com') {
    const id = parsed.pathname.split('/').filter(Boolean).find((part) => /^\d+$/.test(part));
    if (id) return { kind: 'embed', src: `https://player.vimeo.com/video/${id}` };
  }
  if (host === 'drive.google.com') {
    const match = parsed.pathname.match(/\/file\/d\/([^/]+)/);
    if (match) return { kind: 'embed', src: `https://drive.google.com/file/d/${match[1]}/preview` };
  }
  return { kind: 'embed', src: url };
}

/**
 * A value from <input type="datetime-local"> ("2026-12-28T10:00", no zone) as a full ISO time.
 * Sent without a zone it was stored as UTC, so the due time moved 5h30m.
 */
export function localDateTimeToIso(value?: string | null): string | undefined {
  const text = String(value || '').trim();
  if (!text) return undefined;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export type DueState = 'no_deadline' | 'open' | 'due_soon' | 'overdue' | 'submitted' | 'late' | 'graded';

type SubmissionLike = { status?: string | null; submitted_at?: string | null } | null | undefined;

const SUBMITTED = new Set(['submitted', 'graded', 'returned']);

/** Where an assignment stands for a student (or, with no submission, by its deadline). */
export function assignmentDueState(dueAt: string | null | undefined, submission: SubmissionLike, now: Date = new Date()): DueState {
  const due = dueAt ? new Date(dueAt) : null;
  const dueValid = due && !Number.isNaN(due.getTime()) ? due : null;
  const status = String(submission?.status || '').toLowerCase();
  if (status === 'graded' || status === 'returned') return 'graded';
  if (SUBMITTED.has(status)) {
    const submittedAt = submission?.submitted_at ? new Date(submission.submitted_at) : null;
    if (dueValid && submittedAt && !Number.isNaN(submittedAt.getTime()) && submittedAt.getTime() > dueValid.getTime()) return 'late';
    return 'submitted';
  }
  if (!dueValid) return 'no_deadline';
  const msLeft = dueValid.getTime() - now.getTime();
  if (msLeft < 0) return 'overdue';
  if (msLeft <= 48 * 3600 * 1000) return 'due_soon';
  return 'open';
}

/** storage_path is set for files in the private bucket: url is then a short-lived signed link. */
export type SubmissionFileDraft = { title: string; url: string; file_type: string; storage_path?: string };

/** A saved submission file as the form keeps it. */
export function toSubmissionFileDraft(file: Record<string, unknown>): SubmissionFileDraft {
  const draft: SubmissionFileDraft = {
    title: String(file.title || ''),
    url: String(file.url || ''),
    file_type: String(file.file_type || 'file'),
  };
  if (file.storage_path) draft.storage_path = String(file.storage_path);
  return draft;
}
export type SubmissionDraft = { submission_text?: string; submission_files?: SubmissionFileDraft[] };
type ExistingSubmission = {
  submission_text?: string | null;
  attachment_url?: string | null;
  submission_files?: Array<Record<string, unknown>> | null;
} | null | undefined;

/**
 * What to send when a student submits. Starts from the saved submission, so updating only the text
 * keeps the uploaded files (and the other way round) instead of wiping them.
 */
export function buildSubmissionPayload(draft: SubmissionDraft | undefined, existing: ExistingSubmission) {
  const text = draft?.submission_text !== undefined ? draft.submission_text : String(existing?.submission_text || '');
  const savedFiles = (existing?.submission_files || []).map(toSubmissionFileDraft);
  const files = (draft?.submission_files !== undefined ? draft.submission_files : savedFiles).filter(
    (file) => file.url.trim() || file.storage_path,
  );
  // A private file's link expires, so only a public link may stand as the attachment.
  const firstPublic = files.find((file) => !file.storage_path)?.url || '';
  const attachment = firstPublic || (draft?.submission_files === undefined ? String(existing?.attachment_url || '') : '');
  return {
    submission_text: text.trim() ? text : undefined,
    attachment_url: attachment || undefined,
    submission_files: files,
  };
}

export function clampPercent(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(Math.max(number, 0), 100);
}

/** "1h 05m", "12m 30s", "45s"; "—" for nothing. */
export function formatDuration(seconds?: number | null): string {
  const total = Math.max(Math.round(Number(seconds) || 0), 0);
  if (!total) return '—';
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes) return secs ? `${minutes}m ${String(secs).padStart(2, '0')}s` : `${minutes}m`;
  return `${secs}s`;
}

/** The next display order after the existing items (new modules/lessons go to the end). */
export function nextDisplayOrder(items: Array<{ display_order?: number | null }>): number {
  return items.reduce((max, item) => Math.max(max, Number(item.display_order) || 0), 0) + 1;
}

export function fileTypeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'image';
  return ext || 'file';
}

/** An ISO time as the value of <input type="datetime-local"> (local time, minutes). */
export function isoToLocalDateTimeInput(value?: string | null): string {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const pad = (number: number) => String(number).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

export type GradingFilter = 'all' | 'ungraded' | 'graded' | 'late';

type GradingRowLike = { status?: string | null; is_late?: boolean };

export function isGradedStatus(status?: string | null): boolean {
  const value = String(status || '').toLowerCase();
  return value === 'graded' || value === 'returned';
}

export function filterGradingRows<T extends GradingRowLike>(rows: T[], filter: GradingFilter): T[] {
  if (filter === 'graded') return rows.filter((row) => isGradedStatus(row.status));
  if (filter === 'ungraded') return rows.filter((row) => !isGradedStatus(row.status));
  if (filter === 'late') return rows.filter((row) => !!row.is_late);
  return rows;
}

/** The marks typed by a teacher: a number from 0 to the maximum, or an error to show. */
export function parseScore(value: string, maxScore: number): { score?: number; error?: string } {
  const text = String(value ?? '').trim();
  if (!text) return { error: 'Enter the marks.' };
  const score = Number(text);
  if (!Number.isFinite(score)) return { error: 'Marks must be a number.' };
  if (score < 0 || (maxScore > 0 && score > maxScore)) return { error: `Marks must be between 0 and ${maxScore}.` };
  return { score };
}

const countOf = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/*
 * What a delete takes with it. The backend hides the item (soft delete): a deleted course hides its
 * modules, lessons, assignments and submissions; a deleted module also deletes its lessons.
 * Uploaded files are not erased from storage.
 */
export function courseDeleteMessage(course: { title: string; module_count?: number; lesson_count?: number; assignment_count?: number }): string {
  return `"${course.title}" will be removed for everyone, together with its ${countOf(course.module_count || 0, 'module')}, ${countOf(course.lesson_count || 0, 'lesson')} and ${countOf(course.assignment_count || 0, 'assignment')}. Students lose access to it, and its submissions and marks are no longer shown. This cannot be undone from the app.`;
}

export function moduleDeleteMessage(module: { title: string; lessons?: unknown[] }): string {
  const lessons = module.lessons?.length || 0;
  return `Module "${module.title}" will be removed${lessons ? ` together with its ${countOf(lessons, 'lesson')}` : ''}. Students lose access to ${lessons === 1 ? 'that lesson' : 'those lessons'} and they no longer count in course progress. The course's assignments stay. This cannot be undone from the app.`;
}

export function lessonDeleteMessage(lesson: { title: string; resources?: unknown[] }): string {
  const resources = lesson.resources?.length || 0;
  return `Lesson "${lesson.title}" will be removed${resources ? ` with its ${countOf(resources, 'resource')}` : ''}. Students can no longer open it and it no longer counts in course progress. This cannot be undone from the app.`;
}

export function assignmentDeleteMessage(assignment: { title: string; submission_count?: number }): string {
  const submissions = assignment.submission_count || 0;
  return `Assignment "${assignment.title}" will be removed for everyone.${submissions ? ` Its ${countOf(submissions, 'student submission')} and marks will no longer be shown.` : ''} This cannot be undone from the app.`;
}
