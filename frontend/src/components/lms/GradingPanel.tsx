import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Lock, RefreshCw, Save, Users } from 'lucide-react';

import { Modal, Notice, Pill, formatDateTime, inputClass, primaryButton, secondaryButton } from '@/components/lms/LmsUi';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { LmsAssignmentSubmissions, LmsGradingRow } from '@types';
import { filterGradingRows, isGradedStatus, parseScore, type GradingFilter } from '@/utils/lms';

type RowDraft = { score: string; feedback: string; state: 'idle' | 'saving' | 'saved' | 'error'; message: string };

const draftFor = (row: LmsGradingRow): RowDraft => ({
  score: row.score_awarded === null || row.score_awarded === undefined ? '' : String(row.score_awarded),
  feedback: String(row.feedback || ''),
  state: 'idle',
  message: '',
});

const FILTERS: Array<[GradingFilter, string]> = [
  ['all', 'All'],
  ['ungraded', 'Not marked'],
  ['graded', 'Marked'],
  ['late', 'Late'],
];

/** Teacher's marking screen for one assignment: who submitted, their files, marks and feedback. */
export default function GradingPanel({
  assignmentId,
  title,
  onClose,
  onChanged,
}: {
  assignmentId: string;
  title: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<LmsAssignmentSubmissions | null>(null);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<GradingFilter>('all');
  const [changed, setChanged] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const response = await apiService.listLmsAssignmentSubmissions(assignmentId);
      setData(response.data);
      setDrafts(Object.fromEntries(response.data.submissions.map((row) => [row.student_id, draftFor(row)])));
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load the submissions.'));
    } finally {
      setLoading(false);
    }
  }, [assignmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const close = useCallback(() => {
    if (changed) onChanged?.();
    onClose();
  }, [changed, onChanged, onClose]);

  const maxScore = data?.assignment.max_score || 0;
  const rows = useMemo(() => filterGradingRows(data?.submissions || [], filter), [data, filter]);

  const patchDraft = (studentId: string, patch: Partial<RowDraft>) =>
    setDrafts((current) => ({ ...current, [studentId]: { ...(current[studentId] || { score: '', feedback: '', state: 'idle', message: '' }), ...patch } }));

  const save = async (row: LmsGradingRow) => {
    const draft = drafts[row.student_id] || draftFor(row);
    const parsed = parseScore(draft.score, maxScore);
    if (parsed.error) {
      patchDraft(row.student_id, { state: 'error', message: parsed.error });
      return;
    }
    try {
      patchDraft(row.student_id, { state: 'saving', message: '' });
      const response = await apiService.gradeLmsAssignmentSubmission(assignmentId, row.student_id, {
        score_awarded: parsed.score,
        feedback: draft.feedback.trim() || null,
        status: 'graded',
      });
      setData((current) =>
        current
          ? {
              ...current,
              submissions: current.submissions.map((item) =>
                item.student_id === row.student_id
                  ? { ...item, status: response.data.status, score_awarded: response.data.score_awarded, feedback: response.data.feedback, graded_at: response.data.graded_at }
                  : item,
              ),
            }
          : current,
      );
      patchDraft(row.student_id, { state: 'saved', message: 'Saved' });
      setChanged(true);
    } catch (requestError) {
      patchDraft(row.student_id, { state: 'error', message: getRequestErrorMessage(requestError, 'Could not save the marks.') });
    }
  };

  const graded = (data?.submissions || []).filter((row) => isGradedStatus(row.status)).length;
  const late = (data?.submissions || []).filter((row) => row.is_late).length;

  return (
    <Modal
      wide
      title={`Submissions: ${title}`}
      subtitle={
        data ? (
          <span>
            {data.assignment.course_title} · Due {formatDateTime(data.assignment.due_at)} · Out of {maxScore}
          </span>
        ) : null
      }
      onClose={close}
    >
      <div className="space-y-4 p-5">
        <Notice type="error" message={error} onClose={() => setError('')} />

        {data ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl bg-sky-50 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-600">Submitted</p>
              <p className="mt-0.5 text-2xl font-bold text-sky-800">{data.submitted_count}</p>
            </div>
            <div className="rounded-2xl bg-emerald-50 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600">Marked</p>
              <p className="mt-0.5 text-2xl font-bold text-emerald-800">{graded}</p>
            </div>
            <div className="rounded-2xl bg-amber-50 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600">Late</p>
              <p className="mt-0.5 text-2xl font-bold text-amber-800">{late}</p>
            </div>
            <div className="rounded-2xl bg-rose-50 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-600">Not submitted</p>
              <p className="mt-0.5 text-2xl font-bold text-rose-800">
                {data.not_submitted_count ?? '—'}
                {data.audience_count !== null && data.audience_count !== undefined ? (
                  <span className="ml-1 text-sm font-semibold text-rose-600">of {data.audience_count} students</span>
                ) : null}
              </p>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${filter === key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className={secondaryButton} disabled={loading} onClick={() => void load()}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>

        {loading && !data ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="h-20 animate-pulse rounded-2xl bg-slate-100" />
            ))}
          </div>
        ) : data && !data.submissions.length ? (
          <div className="flex flex-col items-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-10 text-center">
            <Users size={28} className="text-indigo-500" />
            <p className="mt-3 font-semibold text-slate-900">No submissions yet</p>
            <p className="mt-1 text-sm text-slate-500">When students send their work it will appear here for marking.</p>
          </div>
        ) : data && !rows.length ? (
          <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">No submission matches this filter.</p>
        ) : data ? (
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Work</th>
                  <th className="px-4 py-3">Marks</th>
                  <th className="px-4 py-3">Feedback</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white align-top">
                {rows.map((row) => {
                  const draft = drafts[row.student_id] || draftFor(row);
                  const disabled = !row.can_grade || draft.state === 'saving';
                  const group = row.batch_name || (row.class_name ? `Class ${row.class_name}${row.section ? ` - ${row.section}` : ''}` : '');
                  return (
                    <tr key={row.submission_id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{row.student_name}</p>
                        <p className="text-xs text-slate-500">{[row.roll_number ? `Roll ${row.roll_number}` : '', group].filter(Boolean).join(' · ') || '—'}</p>
                        <div className="mt-1">
                          {isGradedStatus(row.status) ? <Pill tone="emerald">Marked</Pill> : <Pill tone="sky">Not marked</Pill>}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <p className="text-slate-700">{formatDateTime(row.submitted_at, '—')}</p>
                        {row.is_late ? (
                          <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-amber-700"><AlertTriangle size={12} /> Late</span>
                        ) : null}
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        {row.submission_text ? (
                          <details className="text-slate-700">
                            <summary className="cursor-pointer text-xs font-semibold text-indigo-700">Written answer</summary>
                            <p className="mt-1 whitespace-pre-wrap text-sm">{row.submission_text}</p>
                          </details>
                        ) : null}
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {row.submission_files.map((file, index) =>
                            file.url ? (
                              <a
                                key={`${row.submission_id}-file-${index}`}
                                href={String(file.url)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex max-w-[12rem] items-center gap-1 truncate rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                              >
                                <FileText size={12} className="shrink-0" /> <span className="truncate">{String(file.title || 'File')}</span>
                              </a>
                            ) : (
                              <span key={`${row.submission_id}-file-${index}`} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-500">
                                <FileText size={12} /> {String(file.title || 'File')} (link unavailable, press Refresh)
                              </span>
                            ),
                          )}
                          {!row.submission_text && !row.submission_files.length ? <span className="text-xs text-slate-400">Nothing attached</span> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={0}
                            max={maxScore || undefined}
                            step="0.5"
                            aria-label={`Marks for ${row.student_name}`}
                            className={`${inputClass} w-20 px-2 py-1.5`}
                            value={draft.score}
                            disabled={disabled}
                            onChange={(e) => patchDraft(row.student_id, { score: e.target.value, state: 'idle', message: '' })}
                          />
                          <span className="text-xs text-slate-500">/ {maxScore}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <textarea
                          rows={2}
                          aria-label={`Feedback for ${row.student_name}`}
                          className={`${inputClass} min-w-[12rem] px-2 py-1.5`}
                          placeholder="Optional note for the student"
                          value={draft.feedback}
                          disabled={disabled}
                          onChange={(e) => patchDraft(row.student_id, { feedback: e.target.value, state: 'idle', message: '' })}
                        />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {row.can_grade ? (
                          <button type="button" className={`${primaryButton} px-3 py-1.5`} disabled={disabled} onClick={() => void save(row)}>
                            <Save size={14} /> {draft.state === 'saving' ? 'Saving…' : 'Save'}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Lock size={12} /> Outside your batches</span>
                        )}
                        {draft.state === 'saved' ? (
                          <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 size={12} /> Saved</p>
                        ) : null}
                        {draft.state === 'error' ? <p className="mt-1 max-w-[10rem] whitespace-normal text-xs font-semibold text-rose-600">{draft.message}</p> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="text-xs text-slate-500">File links work for one hour; press Refresh for new ones. Students see their marks and feedback on their Assignments page.</p>
      </div>
    </Modal>
  );
}
