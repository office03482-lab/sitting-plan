import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ClipboardCheck, FileSpreadsheet, ListChecks, Save, Search, Upload, Users } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';

import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { OfflineExam, OfflineExamHallTicket, OfflineExamQuestion } from '@types';
import {
  type BannerState,
  cardClass,
  EmptyState,
  Hero,
  heroButton,
  inputClass,
  Notice,
  noticeType,
  PageShell,
  primaryButton,
  secondaryButton,
  SkeletonCards,
  StatCard,
} from '@/components/exams/ExamUi';
import { parseMarksInput } from '@/utils/examinations';

type MarksMap = Record<string, Record<string, string>>;

const cellKey = (studentId: string, questionId: string) => `${studentId}::${questionId}`;

export default function OfflineExamEvaluate() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session && !!examId;

  const [exam, setExam] = useState<OfflineExam | null>(null);
  const [questions, setQuestions] = useState<OfflineExamQuestion[]>([]);
  const [students, setStudents] = useState<OfflineExamHallTicket[]>([]);
  const [savedMarks, setSavedMarks] = useState<MarksMap>({});
  const [marks, setMarks] = useState<MarksMap>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState<BannerState>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!canRunRequests || !examId) return;
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests, examId]);

  const loadData = async () => {
    if (!examId) return;
    try {
      setLoading(true);
      setError('');
      const [examRes, questionsRes, evalsRes, ticketsRes] = await Promise.all([
        apiService.getOfflineExam(examId),
        apiService.listOfflineExamQuestions(examId),
        apiService.listOfflineExamEvaluations(examId),
        apiService.listOfflineExamHallTickets(examId),
      ]);
      setExam(examRes.data);
      setQuestions(questionsRes.data || []);
      setStudents(ticketsRes.data || []);
      const initial: MarksMap = {};
      for (const evaluation of evalsRes.data || []) {
        initial[evaluation.student_id] = initial[evaluation.student_id] || {};
        initial[evaluation.student_id][evaluation.question_id] = String(evaluation.marks_awarded);
      }
      setSavedMarks(initial);
      setMarks(JSON.parse(JSON.stringify(initial)) as MarksMap);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'The marks could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  const minFor = (question: OfflineExamQuestion) => (exam?.allow_negative_marking ? -Math.abs(Number(question.negative_marks || 0)) : 0);

  const cellState = useMemo(() => {
    const errors: Record<string, string> = {};
    const changed: Array<{ student_id: string; question_id: string; marks_awarded: number; set_label?: string }> = [];
    for (const ticket of students) {
      for (const question of questions) {
        const value = marks[ticket.student_id]?.[question.id] ?? '';
        const before = savedMarks[ticket.student_id]?.[question.id] ?? '';
        const parsed = parseMarksInput(value, Number(question.marks || 0), minFor(question));
        if (!value.trim() && before.trim()) {
          // A saved mark cannot be removed, only changed.
          errors[cellKey(ticket.student_id, question.id)] = 'Enter 0 instead of leaving it empty';
          continue;
        }
        if (parsed.error) {
          errors[cellKey(ticket.student_id, question.id)] = parsed.error;
          continue;
        }
        if (value.trim() !== before.trim() && parsed.value !== null) {
          changed.push({ student_id: ticket.student_id, question_id: question.id, marks_awarded: parsed.value, set_label: ticket.set_label || 'A' });
        }
      }
    }
    return { errors, changed };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marks, savedMarks, students, questions, exam?.allow_negative_marking]);

  const visibleStudents = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return students;
    return students.filter((ticket) =>
      [ticket.student?.full_name, ticket.roll_number, ticket.student?.roll_number].filter(Boolean).join(' ').toLowerCase().includes(query),
    );
  }, [search, students]);

  const maxTotal = questions.reduce((sum, question) => sum + Number(question.marks || 0), 0);
  const errorCount = Object.keys(cellState.errors).length;
  const studentsWithMarks = students.filter((ticket) => Object.values(savedMarks[ticket.student_id] || {}).some((value) => value !== '')).length;

  const setCell = (studentId: string, questionId: string, value: string) => {
    setMarks((current) => ({ ...current, [studentId]: { ...(current[studentId] || {}), [questionId]: value } }));
  };

  const handleSaveAll = async () => {
    if (!examId) return;
    if (errorCount) {
      setBanner({ type: 'error', message: `Fix the ${errorCount} highlighted mark${errorCount === 1 ? '' : 's'} before saving.` });
      return;
    }
    if (!cellState.changed.length) {
      setBanner({ type: 'warning', message: 'No changed marks to save.' });
      return;
    }
    try {
      setSaving(true);
      const response = await apiService.saveOfflineExamEvaluationsBulk(examId, cellState.changed);
      setBanner({ type: 'success', message: `${response.data.saved_count} marks saved. Totals and ranks are updated on the Results tab.` });
      await loadData();
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The marks could not be saved. Nothing was changed.') });
    } finally {
      setSaving(false);
    }
  };

  const handleUploadExcel = async () => {
    if (!examId || !uploadFile) return;
    try {
      setSaving(true);
      const response = await apiService.importOfflineExamScores(examId, uploadFile);
      setBanner({ type: 'success', message: `${response.data.created_count} marks imported.` });
      setUploadFile(null);
      await loadData();
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The file could not be imported. Nothing was changed.') });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <PageShell>
        <div className="h-40 animate-pulse rounded-[1.75rem] bg-indigo-200/60" />
        <div className="grid gap-4 md:grid-cols-3">
          <SkeletonCards count={3} className="h-28" />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <Hero
        kicker="Offline Exam · Marks entry"
        title={exam?.title || 'Marks entry'}
        description="Enter each student's marks per question, then save. Totals, percentages and ranks are worked out for you."
        actions={
          <>
            <button type="button" onClick={() => navigate(`/offline-exams/details/${examId}`)} className={heroButton}>
              <ArrowLeft size={16} /> Exam details
            </button>
            <button type="button" onClick={() => void handleSaveAll()} disabled={saving} className={heroButton}>
              <Save size={16} /> {saving ? 'Saving…' : `Save marks${cellState.changed.length ? ` (${cellState.changed.length})` : ''}`}
            </button>
          </>
        }
      />

      {banner ? <Notice type={noticeType(banner.type)} message={banner.message} onClose={() => setBanner(null)} /> : null}
      {error ? <Notice type="error" message={error} onClose={() => setError('')} /> : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Students" value={students.length} helper="From the hall tickets" icon={Users} tone="indigo" />
        <StatCard label="Questions" value={questions.length} helper={`${maxTotal} marks in all`} icon={ListChecks} tone="sky" />
        <StatCard label="Students with marks" value={`${studentsWithMarks} / ${students.length}`} icon={ClipboardCheck} tone="emerald" />
      </div>

      <section className={`${cardClass} p-6`}>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Marks sheet</h2>
            <p className="text-sm text-slate-500">
              Leave a box empty if the answer is not marked yet. A box turns red when the mark is above the question's maximum.
            </p>
          </div>
          <div className="relative lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search student or roll number" className={`${inputClass} pl-9`} />
          </div>
        </div>

        {!questions.length ? (
          <EmptyState
            icon={ListChecks}
            title="No questions in this exam"
            text="Add the question paper first; marks are entered per question."
            action={
              <button type="button" onClick={() => navigate(`/offline-exams/details/${examId}`)} className={secondaryButton}>
                Open exam details
              </button>
            }
          />
        ) : !students.length ? (
          <EmptyState
            icon={Users}
            title="No students yet"
            text="Generate hall tickets on the exam page. Marks are entered for every student who has a hall ticket."
            action={
              <button type="button" onClick={() => navigate(`/offline-exams/details/${examId}`)} className={secondaryButton}>
                Open exam details
              </button>
            }
          />
        ) : (
          <div className="max-h-[65vh] overflow-auto rounded-2xl border border-slate-200">
            <table className="min-w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="sticky left-0 z-20 border-b border-slate-200 bg-slate-50 px-4 py-3 text-left">Student</th>
                  {questions.map((question, index) => (
                    <th key={question.id} className="border-b border-slate-200 px-2 py-3 text-center" title={question.prompt_text}>
                      Q{index + 1}
                      <span className="block text-[10px] font-medium normal-case text-slate-400">max {question.marks}</span>
                    </th>
                  ))}
                  <th className="border-b border-slate-200 px-4 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {visibleStudents.map((ticket) => {
                  const studentMarks = marks[ticket.student_id] || {};
                  const total = questions.reduce((sum, question) => {
                    const parsed = parseMarksInput(studentMarks[question.id] ?? '', Number(question.marks || 0), minFor(question));
                    return sum + (parsed.value ?? 0);
                  }, 0);
                  return (
                    <tr key={ticket.id} className="hover:bg-indigo-50/40">
                      <td className="sticky left-0 z-10 border-b border-slate-100 bg-white px-4 py-2">
                        <p className="font-semibold text-slate-900">{ticket.student?.full_name || 'Unknown student'}</p>
                        <p className="text-xs text-slate-500">{ticket.roll_number}</p>
                      </td>
                      {questions.map((question) => {
                        const key = cellKey(ticket.student_id, question.id);
                        const value = studentMarks[question.id] ?? '';
                        const cellError = cellState.errors[key];
                        const changed = value.trim() !== (savedMarks[ticket.student_id]?.[question.id] ?? '').trim();
                        return (
                          <td key={question.id} className="border-b border-slate-100 px-1.5 py-1.5 text-center">
                            <input
                              value={value}
                              inputMode="decimal"
                              onChange={(event) => setCell(ticket.student_id, question.id, event.target.value)}
                              title={cellError || undefined}
                              aria-label={`Marks for question ${question.display_order || ''}`}
                              className={`w-16 rounded-lg border px-2 py-1.5 text-center text-sm outline-none transition focus:ring-4 ${
                                cellError
                                  ? 'border-rose-400 bg-rose-50 text-rose-700 focus:ring-rose-100'
                                  : changed
                                    ? 'border-amber-300 bg-amber-50 focus:ring-amber-100'
                                    : 'border-slate-200 bg-white focus:border-indigo-400 focus:ring-indigo-100'
                              }`}
                            />
                          </td>
                        );
                      })}
                      <td className="border-b border-slate-100 px-4 py-2 text-right font-semibold text-slate-900">
                        {Math.round(total * 100) / 100} <span className="text-xs font-normal text-slate-400">/ {maxTotal}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {questions.length && students.length ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-300" /> changed, not saved yet ·
              <span className="mx-1 inline-block h-2.5 w-2.5 rounded-sm bg-rose-400" /> invalid
            </p>
            <button type="button" onClick={() => void handleSaveAll()} disabled={saving} className={primaryButton}>
              <Save size={16} /> {saving ? 'Saving…' : `Save marks${cellState.changed.length ? ` (${cellState.changed.length})` : ''}`}
            </button>
          </div>
        ) : null}
      </section>

      <section className={`${cardClass} p-6`}>
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="h-5 w-5 text-indigo-600" />
          <h2 className="text-lg font-semibold text-slate-900">Import marks from Excel</h2>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          An .xlsx sheet with the columns student_id, question_id and marks_awarded. Every row is checked first; if one row is wrong nothing is saved.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input type="file" accept=".xlsx" onChange={(event) => setUploadFile(event.target.files?.[0] || null)} className={`${inputClass} w-auto`} />
          <button type="button" onClick={() => void handleUploadExcel()} disabled={!uploadFile || saving} className={secondaryButton}>
            <Upload size={16} /> {saving ? 'Importing…' : 'Import marks'}
          </button>
        </div>
      </section>
    </PageShell>
  );
}
