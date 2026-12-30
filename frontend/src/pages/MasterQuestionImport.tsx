import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Download, Eye, Library, Loader2, Search, X } from 'lucide-react';

import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService, getRequestErrorMessage } from '@services/api';
import { Hero, heroButton, inputClass } from '@/components/exams/ExamUi';
import type { MasterQuestionPreview, MasterQuestionSummary, MasterTaxonomy, OfflineExam, OnlineTest } from '@types';
import MathText from '@components/MathText';
import QuestionText from '@components/QuestionText';

const TYPE_LABELS: Record<string, string> = {
  MCQ_SINGLE_CORRECT: 'Single correct',
  MCQ_MULTIPLE_CORRECT: 'Multiple correct',
  NUMERICAL: 'Numerical',
  INTEGER_TYPE: 'Integer',
  ASSERTION_REASON: 'Assertion & reason',
  MATCH_THE_FOLLOWING: 'Match the following',
  TRUE_FALSE: 'True / false',
  SUBJECTIVE: 'Subjective',
};

const PAGE_SIZE = 20;

/** A Question Bank picture, loaded through this app (an <img> cannot send the sign-in). */
function MasterPicture({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    apiService
      .getMasterPicture(path)
      .then((response) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(response.data);
        setUrl(objectUrl);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  if (failed) return <p className="text-xs text-rose-600">A figure could not be loaded.</p>;
  if (!url) return <div className="h-24 w-40 animate-pulse rounded-lg bg-slate-100" />;
  return <img src={url} alt="Figure" className="max-h-64 max-w-full rounded-lg border border-slate-200 bg-white object-contain" />;
}

function correctOptionIds(data: MasterQuestionPreview): Set<string> {
  const key = data.answer_key as Record<string, unknown>;
  return new Set<string>([String(key.correct_option_id || ''), ...((key.correct_option_ids as string[]) || [])].filter(Boolean));
}

function textAnswerOf(data: MasterQuestionPreview): string {
  const key = data.answer_key as Record<string, unknown>;
  return String(key.expected_value ?? ((key.accepted_values as string[]) || []).join(', ') ?? '');
}

/** Under a question in the list: its figures, the correct answer and the solution. */
function InlineAnswer({ id }: { id: number }) {
  const [data, setData] = useState<MasterQuestionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    apiService
      .getMasterQuestion(id)
      .then((response) => { if (alive) setData(response.data); })
      .catch((requestError) => { if (alive) setError(getRequestErrorMessage(requestError, 'The answer could not be loaded.')); });
    return () => { alive = false; };
  }, [id]);

  if (error) return <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>;
  if (!data) return <p className="mt-2 text-xs text-slate-500">Loading answer…</p>;
  const correct = correctOptionIds(data);
  const correctLetters = data.option_items
    .map((option, index) => (correct.has(option.id) ? String.fromCharCode(65 + index) : null))
    .filter(Boolean)
    .join(', ');
  const textAnswer = textAnswerOf(data);
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-sm">
      {data.picture_links.length ? (
        <div className="flex flex-wrap gap-3">
          {data.picture_links.map((link) => <MasterPicture key={link} path={link} />)}
        </div>
      ) : null}
      {correctLetters ? (
        <p className="font-semibold text-emerald-900">Answer: {correctLetters}</p>
      ) : textAnswer ? (
        <p className="font-semibold text-emerald-900">Answer: <MathText text={textAnswer} /></p>
      ) : null}
      {data.explanation || data.solution ? (
        <div className="text-slate-700">
          <p className="font-semibold text-slate-900">Solution</p>
          <MathText as="p" className="whitespace-pre-wrap" text={[data.explanation, data.solution].filter(Boolean).join('\n\n')} />
        </div>
      ) : null}
      {data.notes.length ? <p className="text-xs text-amber-800">Note: this question {data.notes.join('; ')}.</p> : null}
    </div>
  );
}

function PreviewPanel({ id, onClose, onImport, importing, inPaper, targetName }: { id: number; onClose: () => void; onImport: (id: number) => void; importing: boolean; inPaper: boolean; targetName: string | null }) {
  const [data, setData] = useState<MasterQuestionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    apiService
      .getMasterQuestion(id)
      .then((response) => { if (alive) setData(response.data); })
      .catch((requestError) => { if (alive) setError(getRequestErrorMessage(requestError, 'This question could not be loaded.')); });
    return () => { alive = false; };
  }, [id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const correct = data ? correctOptionIds(data) : new Set<string>();
  const textAnswer = data ? textAnswerOf(data) : '';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" aria-label="Question preview" onClick={onClose}>
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Preview</p>
            <h2 className="text-lg font-semibold text-slate-900">{data?.code || `Question ${id}`}</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-slate-500 hover:bg-slate-100" aria-label="Close preview">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
          {!data && !error ? <p className="text-sm text-slate-500">Loading question…</p> : null}
          {data ? (
            <>
              <p className="text-xs text-slate-500">
                {[data.subject, data.chapter, data.topic].filter(Boolean).join(' › ')} · {data.difficulty_level} · {data.marks} marks
                {data.negative_marks ? ` (−${data.negative_marks})` : ''}
              </p>
              <QuestionText as="p" className="whitespace-pre-wrap text-base text-slate-900" text={data.prompt_text} />
              {data.picture_links.length ? (
                <div className="flex flex-wrap gap-3">
                  {data.picture_links.map((link) => <MasterPicture key={link} path={link} />)}
                </div>
              ) : null}
              {data.option_items.length ? (
                <ol className="space-y-2">
                  {data.option_items.map((option, index) => (
                    <li
                      key={option.id}
                      className={`rounded-lg border px-3 py-2 text-sm ${correct.has(option.id) ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-200 text-slate-800'}`}
                    >
                      <span className="mr-2 font-semibold">{String.fromCharCode(65 + index)}.</span>
                      <MathText text={option.label} />
                      {correct.has(option.id) ? <span className="ml-2 text-xs font-semibold">Correct</span> : null}
                    </li>
                  ))}
                </ol>
              ) : textAnswer ? (
                <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Answer: {textAnswer}</p>
              ) : null}
              {data.explanation || data.solution ? (
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  <p className="font-semibold text-slate-900">Solution</p>
                  <MathText as="p" className="whitespace-pre-wrap" text={[data.explanation, data.solution].filter(Boolean).join('\n\n')} />
                </div>
              ) : null}
              {data.notes.length ? (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Note: this question {data.notes.join('; ')}.</p>
              ) : null}
              <p className="text-xs text-slate-500">Formulas show as written in the Master Question Bank. The question goes into the chosen paper or test only, not into your Question Bank.</p>
            </>
          ) : null}
        </div>
        <div className="border-t border-slate-200 px-5 py-3">
          {inPaper ? (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Already in {targetName}</p>
          ) : !targetName ? (
            <p className="text-sm text-slate-500">Choose an offline exam paper or an online test above to add this question.</p>
          ) : (
            <button
              type="button"
              disabled={!data || importing}
              onClick={() => onImport(id)}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Add to {targetName}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MasterQuestionImport() {
  const navigate = useNavigate();
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRun = authReady && sessionReady && schoolContextReady && !!session;
  const schoolId = useEffectiveSchoolId();

  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [taxonomy, setTaxonomy] = useState<MasterTaxonomy | null>(null);
  const [subject, setSubject] = useState('');
  const [chapter, setChapter] = useState('');
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [questionType, setQuestionType] = useState('');
  const [searchText, setSearchText] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<MasterQuestionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [answersShown, setAnswersShown] = useState<Set<number>>(new Set());
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ added: number; already: number; failed: Array<{ master_id: number; reason: string }>; notes: string[] } | null>(null);
  const requestRef = useRef(0);

  // Where chosen questions go: one offline exam paper (to print) or one online test. Never the
  // school's own Question Bank. Opened from a paper or test, that one is already chosen.
  const [searchParams] = useSearchParams();
  const [targetKind, setTargetKind] = useState<'offline' | 'online'>(searchParams.get('test') ? 'online' : 'offline');
  const [targetId, setTargetId] = useState<string>(searchParams.get('test') || searchParams.get('exam') || '');
  const [offlineExams, setOfflineExams] = useState<OfflineExam[]>([]);
  const [onlineTests, setOnlineTests] = useState<OnlineTest[]>([]);
  const [inPaper, setInPaper] = useState<Set<string>>(new Set());
  const [paperCount, setPaperCount] = useState(0);
  const targets = targetKind === 'offline' ? offlineExams : onlineTests;
  const target = targets.find((row) => row.id === targetId) || null;
  const targetName = target ? `${targetKind === 'offline' ? 'paper' : 'test'} "${target.title}"` : null;
  const targetPath = target ? (targetKind === 'offline' ? `/offline-exams/details/${target.id}` : `/online-tests/${target.id}/build`) : null;

  // Another school: start again.
  useEffect(() => {
    // Wait for the school: a request without it is refused and would show "switched off".
    if (!canRun || !schoolId) return;
    let alive = true;
    setEnabled(null);
    setTaxonomy(null);
    setItems([]);
    setSelected(new Set());
    setResult(null);
    setSubject('');
    setChapter('');
    setTopic('');
    apiService
      .getMasterQuestionBankStatus()
      .then((response) => {
        if (!alive) return;
        const on = Boolean(response.data?.enabled);
        setEnabled(on);
        if (on) {
          apiService.getMasterTaxonomy().then((tax) => { if (alive) setTaxonomy(tax.data); }).catch(() => { if (alive) setTaxonomy({ subjects: [], chapters: [], topics: [] }); });
          apiService.listOfflineExams().then((response) => { if (alive) setOfflineExams(response.data || []); }).catch(() => { if (alive) setOfflineExams([]); });
          apiService.listOnlineTests().then((response) => { if (alive) setOnlineTests(response.data || []); }).catch(() => { if (alive) setOnlineTests([]); });
        }
      })
      .catch(() => { if (alive) setEnabled(false); });
    return () => { alive = false; };
  }, [canRun, schoolId]);

  // A newer Question Bank says how many questions each choice holds: empty ones are left out,
  // so a filter never lands on nothing.
  const hasCounts = Boolean(taxonomy?.subjects.some((row) => typeof row.question_count === 'number'));
  const withQuestions = <T extends { question_count?: number | null }>(rows: T[]) =>
    hasCounts ? rows.filter((row) => (row.question_count || 0) > 0) : rows;
  const withCount = (name: string, count?: number | null) => (typeof count === 'number' ? `${name} (${count})` : name);
  const subjects = useMemo(() => withQuestions(taxonomy?.subjects || []), [taxonomy, hasCounts]);
  const subjectRow = subjects.find((row) => row.name === subject);
  const chapters = useMemo(
    () => withQuestions((taxonomy?.chapters || []).filter((row) => !subjectRow || row.subject_id === subjectRow.id)),
    [taxonomy, subjectRow, hasCounts],
  );
  const chapterRow = chapters.find((row) => row.name === chapter);
  const topics = useMemo(
    () => withQuestions((taxonomy?.topics || []).filter((row) => chapterRow && row.chapter_id === chapterRow.id)),
    [taxonomy, chapterRow, hasCounts],
  );
  const topicRow = topics.find((row) => row.name === topic);
  // Counts within the chosen subject, chapter and topic, and within the chosen type (for
  // difficulties) or difficulty (for types), so a choice never promises questions it cannot show.
  const { difficultyCounts, typeCounts } = useMemo(() => {
    const rows = taxonomy?.count_rows;
    if (!rows) return { difficultyCounts: taxonomy?.difficulty_counts || null, typeCounts: taxonomy?.type_counts || null };
    const inPlace = rows.filter(
      (row) =>
        (!subjectRow || row.subject_id === subjectRow.id) &&
        (!chapterRow || row.chapter_id === chapterRow.id) &&
        (!topicRow || row.topic_id === topicRow.id),
    );
    const difficulties: Record<string, number> = {};
    const types: Record<string, number> = {};
    for (const row of inPlace) {
      if (!questionType || row.type === questionType) difficulties[row.difficulty] = (difficulties[row.difficulty] || 0) + row.count;
      if (!difficulty || row.difficulty === difficulty) types[row.type] = (types[row.type] || 0) + row.count;
    }
    return { difficultyCounts: difficulties, typeCounts: types };
  }, [taxonomy, subjectRow, chapterRow, topicRow, difficulty, questionType]);

  const load = async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const response = await apiService.searchMasterQuestions({
        subject: subject || undefined,
        chapter: chapter || undefined,
        topic: topic || undefined,
        difficulty: difficulty || undefined,
        question_type: questionType || undefined,
        search: appliedSearch || undefined,
        page,
        page_size: PAGE_SIZE,
      });
      if (request !== requestRef.current) return;
      setItems(response.data.items || []);
      setTotal(response.data.pagination?.total || 0);
      setTotalPages(response.data.pagination?.totalPages || 1);
    } catch (requestError) {
      if (request === requestRef.current) {
        setItems([]);
        setError(getRequestErrorMessage(requestError, 'Questions could not be loaded from the Master Question Bank.'));
      }
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, subject, chapter, topic, difficulty, questionType, appliedSearch, page]);

  useEffect(() => {
    setPage(1);
  }, [subject, chapter, topic, difficulty, questionType, appliedSearch]);

  // Master questions already in the chosen paper or test (their copies keep the master id).
  const loadPaper = async () => {
    if (!targetId) {
      setInPaper(new Set());
      setPaperCount(0);
      return;
    }
    try {
      const rows: Array<{ metadata?: Record<string, unknown> | null }> =
        targetKind === 'offline'
          ? (await apiService.listOfflineExamQuestions(targetId)).data || []
          : (await apiService.listOnlineTestQuestions({ test_id: targetId })).data || [];
      setPaperCount(rows.length);
      setInPaper(new Set(rows.map((row) => String(((row.metadata || {}).master_qb as Record<string, unknown> | undefined)?.id || '')).filter(Boolean)));
    } catch {
      setInPaper(new Set());
      setPaperCount(0);
    }
  };

  useEffect(() => {
    if (enabled) void loadPaper();
  }, [enabled, targetKind, targetId]);

  const selectable = items.filter((item) => !inPaper.has(String(item.id)));
  const allOnPage = selectable.length > 0 && selectable.every((item) => selected.has(item.id));

  const toggle = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < 50) next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected((current) => {
      const next = new Set(current);
      if (allOnPage) selectable.forEach((item) => next.delete(item.id));
      else selectable.forEach((item) => { if (next.size < 50) next.add(item.id); });
      return next;
    });

  const runImport = async (ids: number[]) => {
    if (!ids.length || !targetId) return;
    const fresh = ids.filter((id) => !inPaper.has(String(id)));
    setImporting(true);
    setError(null);
    let added = 0;
    const failed: Array<{ master_id: number; reason: string }> = [];
    const notes: string[] = [];
    try {
      if (fresh.length) {
        const response = await apiService.prepareMasterQuestions(fresh, targetKind);
        failed.push(...response.data.failed);
        let order = paperCount;
        // One by one, in the order chosen, through the paper's or test's own question routes.
        for (const item of response.data.prepared) {
          order += 1;
          try {
            if (targetKind === 'offline') {
              await apiService.createOfflineExamQuestion({ ...item.question, exam_id: targetId, display_order: order });
            } else {
              await apiService.createOnlineTestQuestion({ ...item.question, test_id: targetId, display_order: order });
            }
            added += 1;
            if (item.notes.length) notes.push(`${item.code || item.master_id}: ${item.notes.join('; ')}`);
          } catch (requestError) {
            order -= 1;
            failed.push({ master_id: item.master_id, reason: getRequestErrorMessage(requestError, 'Could not be added') });
          }
        }
      }
      setResult({ added, already: ids.length - fresh.length, failed, notes });
      setSelected(new Set());
      setPreviewId(null);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'The questions could not be added.'));
    } finally {
      setImporting(false);
      void loadPaper();
    }
  };

  if (enabled === false) {
    return (
      <div className="p-4 md:p-6">
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <Library className="mx-auto h-8 w-8 text-slate-400" />
          <h1 className="mt-3 text-lg font-semibold text-slate-900">Master Question Bank is not connected</h1>
          <p className="mt-2 text-sm text-slate-600">The platform admin can switch it on for this school. Until then, use your own Question Bank as usual.</p>
          <button type="button" onClick={() => navigate('/question-bank')} className="mt-5 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">
            Back to Question Bank
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40 p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <Hero
          kicker="Question Bank"
          title="Master Question Bank"
          description="Pick ready questions for an offline exam paper (to print) or an online test. They go into that paper or test only, not into your Question Bank."
          actions={
            targetPath ? (
              <button type="button" onClick={() => navigate(targetPath)} className={heroButton}>
                <ArrowLeft className="h-4 w-4" /> Back to the {targetKind === 'offline' ? 'paper' : 'test'}
              </button>
            ) : (
              <button type="button" onClick={() => navigate('/question-bank')} className={heroButton}>
                <ArrowLeft className="h-4 w-4" /> Your Question Bank
              </button>
            )
          }
        />

        {result ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900" role="status">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-semibold">
                {result.added} added to the {targetName || 'paper'}
                {result.already ? `, ${result.already} already there` : ''}
                {result.failed.length ? `, ${result.failed.length} not added` : ''}.
              </p>
              <button type="button" onClick={() => setResult(null)} className="text-emerald-800 hover:underline">Close</button>
            </div>
            {result.notes.length ? (
              <ul className="mt-2 list-disc pl-5 text-amber-800">
                {result.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            ) : null}
            {result.failed.length ? (
              <ul className="mt-2 list-disc pl-5 text-rose-700">
                {result.failed.map((item) => <li key={item.master_id}>Question {item.master_id}: {item.reason}</li>)}
              </ul>
            ) : null}
            {targetPath ? (
              <button type="button" onClick={() => navigate(targetPath)} className="mt-3 font-semibold text-emerald-800 underline">
                Open the {targetKind === 'offline' ? 'paper' : 'test'}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-sm">
          <span className="font-semibold text-indigo-900">Add to</span>
          <select
            aria-label="Paper kind"
            className={`${inputClass} w-auto`}
            value={targetKind}
            onChange={(event) => { setTargetKind(event.target.value as 'offline' | 'online'); setTargetId(''); setSelected(new Set()); }}
          >
            <option value="offline">Offline exam paper (print)</option>
            <option value="online">Online test</option>
          </select>
          <select aria-label="Paper" className={`${inputClass} min-w-[16rem] flex-1`} value={targetId} onChange={(event) => { setTargetId(event.target.value); setSelected(new Set()); }}>
            <option value="">{targetKind === 'offline' ? 'Choose an offline exam' : 'Choose an online test'}</option>
            {targets.map((row) => (
              <option key={row.id} value={row.id}>{row.title}{row.status ? ` (${row.status})` : ''}</option>
            ))}
          </select>
          {target ? <span className="text-indigo-800">{paperCount} question{paperCount === 1 ? '' : 's'} in it now</span> : null}
        </div>

        <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-3 xl:grid-cols-6">
          <select aria-label="Subject" className={inputClass} value={subject} onChange={(event) => { setSubject(event.target.value); setChapter(''); setTopic(''); }}>
            <option value="">All subjects</option>
            {subjects.map((row) => <option key={row.id} value={row.name}>{withCount(row.name, row.question_count)}</option>)}
          </select>
          <select aria-label="Chapter" className={inputClass} value={chapter} disabled={!subject} onChange={(event) => { setChapter(event.target.value); setTopic(''); }}>
            <option value="">{subject ? 'All chapters' : 'Choose a subject first'}</option>
            {chapters.map((row) => <option key={row.id} value={row.name}>{withCount(row.name, row.question_count)}</option>)}
          </select>
          <select aria-label="Topic" className={inputClass} value={topic} disabled={!chapter} onChange={(event) => setTopic(event.target.value)}>
            <option value="">{chapter ? 'All topics' : 'Choose a chapter first'}</option>
            {topics.map((row) => <option key={row.id} value={row.name}>{withCount(row.name, row.question_count)}</option>)}
          </select>
          <select aria-label="Difficulty" className={inputClass} value={difficulty} onChange={(event) => setDifficulty(event.target.value)}>
            <option value="">Any difficulty</option>
            {[['EASY', 'Easy'], ['MEDIUM', 'Medium'], ['HARD', 'Hard']].map(([value, label]) => {
              const count = difficultyCounts ? difficultyCounts[value] || 0 : null;
              return (
                <option key={value} value={value} disabled={count === 0}>
                  {withCount(label, count)}
                </option>
              );
            })}
          </select>
          <select aria-label="Question type" className={inputClass} value={questionType} onChange={(event) => setQuestionType(event.target.value)}>
            <option value="">Any type</option>
            {Object.entries(TYPE_LABELS).map(([value, label]) => {
              const count = typeCounts ? typeCounts[value] || 0 : null;
              return (
                <option key={value} value={value} disabled={count === 0}>
                  {withCount(label, count)}
                </option>
              );
            })}
          </select>
          <form
            className="relative"
            onSubmit={(event) => { event.preventDefault(); setAppliedSearch(searchText.trim()); }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              aria-label="Search questions"
              className={`${inputClass} pl-9`}
              placeholder="Search and press Enter"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
          </form>
        </div>

        {error ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
            <button type="button" onClick={() => void load()} className="font-semibold underline">Try again</button>
          </div>
        ) : null}

        <div className="rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 text-sm">
            <label className="flex items-center gap-2 font-medium text-slate-700">
              <input type="checkbox" checked={allOnPage} onChange={toggleAll} disabled={!selectable.length} />
              Select this page
            </label>
            <span className="text-slate-500">
              {enabled === null || (loading && !items.length) ? 'Loading…' : `${total} question${total === 1 ? '' : 's'}`}
            </span>
          </div>
          {!loading && !error && enabled && !items.length ? (
            <p className="px-4 py-10 text-center text-sm text-slate-500">No question matches these filters.</p>
          ) : null}
          <ul className="divide-y divide-slate-100">
            {items.map((item) => {
              const added = inPaper.has(String(item.id));
              return (
                <li key={item.id} className={`flex gap-3 px-4 py-3 ${loading ? 'opacity-60' : ''}`}>
                  <input
                    type="checkbox"
                    className="mt-1"
                    aria-label={`Select ${item.code || item.id}`}
                    checked={selected.has(item.id)}
                    disabled={added}
                    onChange={() => toggle(item.id)}
                  />
                  <div className="min-w-0 flex-1">
                    <QuestionText as="p" className="whitespace-pre-wrap text-sm text-slate-900" text={item.question || '(Question with figure or table — open the preview)'} />
                    {item.figures ? (
                      <p className="mt-1 text-xs font-medium text-indigo-700">
                        Has {item.figures === 1 ? 'a figure' : `${item.figures} figures`} — open Preview to see {item.figures === 1 ? 'it' : 'them'}.
                      </p>
                    ) : null}
                    {item.options?.length ? (
                      <ol className="mt-2 grid gap-1 sm:grid-cols-2">
                        {item.options.map((option, index) => (
                          <li key={`${option.label}-${index}`} className="rounded-lg border border-slate-200 px-2 py-1 text-sm text-slate-800">
                            <span className="mr-1.5 font-semibold">{option.label || String.fromCharCode(65 + index)}.</span>
                            <MathText text={option.text} />
                          </li>
                        ))}
                      </ol>
                    ) : null}
                    <p className="mt-1 text-xs text-slate-500">
                      {[item.code, TYPE_LABELS[item.type || ''] || item.type, item.difficulty?.toLowerCase(), [item.subject, item.chapter, item.topic].filter(Boolean).join(' › ')]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {answersShown.has(item.id) ? <InlineAnswer id={item.id} /> : null}
                  </div>
                  <div className="flex shrink-0 items-start gap-2">
                    {added ? <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">In this {targetKind === 'offline' ? 'paper' : 'test'}</span> : null}
                    <button
                      type="button"
                      onClick={() =>
                        setAnswersShown((current) => {
                          const next = new Set(current);
                          if (next.has(item.id)) next.delete(item.id);
                          else next.add(item.id);
                          return next;
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> {answersShown.has(item.id) ? 'Hide answer' : 'Show answer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewId(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm">
              <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium disabled:opacity-40">
                Previous
              </button>
              <span className="text-slate-600">Page {page} of {totalPages}</span>
              <button type="button" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium disabled:opacity-40">
                Next
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {selected.size ? (
        // Stays at the bottom of the page area (beside the menu, never over it).
        <div className="sticky bottom-0 z-30 mx-auto mt-4 max-w-7xl rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">
              <span className="font-semibold">{selected.size}</span> selected{selected.size >= 50 ? ' (50 at a time)' : ''}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSelected(new Set())} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Clear
              </button>
              <button
                type="button"
                disabled={importing || !targetId}
                onClick={() => void runImport([...selected])}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                {importing ? 'Adding…' : targetName ? `Add ${selected.size} to the ${targetName}` : 'Choose a paper or test above'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {previewId !== null ? (
        <PreviewPanel
          id={previewId}
          importing={importing}
          inPaper={inPaper.has(String(previewId))}
          targetName={targetName}
          onClose={() => setPreviewId(null)}
          onImport={(id) => void runImport([id])}
        />
      ) : null}
    </div>
  );
}
