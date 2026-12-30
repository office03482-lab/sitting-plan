import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';

import MathText from '@components/MathText';
import QuestionText from '@components/QuestionText';
import { apiService, getRequestErrorMessage } from '@services/api';
import { optionDisplayText } from '@/utils/examinations';
import type { OfflineExam, OfflineExamQuestion } from '@types';

// Only the paper is printed: the app's menu, header and these buttons are hidden.
const PRINT_CSS = `
@media print {
  @page { margin: 14mm; }
  body * { visibility: hidden !important; }
  .exam-paper, .exam-paper * { visibility: visible !important; }
  .exam-paper { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: 0 !important; padding: 0 !important; }
  .exam-paper .no-print { display: none !important; }
  .exam-paper li { break-inside: avoid; }
}
`;

const formatDate = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
};

/** The question paper of an offline exam, ready to print: questions, options and formulas, no answers. */
export default function OfflineExamPaperPrint() {
  const { examId = '' } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const [exam, setExam] = useState<OfflineExam | null>(null);
  const [questions, setQuestions] = useState<OfflineExamQuestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([apiService.getOfflineExam(examId), apiService.listOfflineExamQuestions(examId)])
      .then(([examRes, questionRes]) => {
        if (!alive) return;
        setExam(examRes.data);
        const rows = [...(questionRes.data || [])].filter((q) => q.is_active !== false);
        rows.sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
        setQuestions(rows);
      })
      .catch((requestError) => { if (alive) setError(getRequestErrorMessage(requestError, 'The question paper could not be loaded.')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [examId]);

  const totalMarks = questions.reduce((sum, q) => sum + (Number(q.marks) || 0), 0);

  return (
    <div className="p-4 md:p-6">
      <style>{PRINT_CSS}</style>
      <div className="exam-paper mx-auto max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:p-10">
        <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => navigate(`/offline-exams/details/${examId}`)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            <ArrowLeft className="h-4 w-4" /> Back to exam
          </button>
          <button type="button" onClick={() => window.print()} disabled={loading || !questions.length} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
            <Printer className="h-4 w-4" /> Print paper
          </button>
        </div>

        {error ? <p className="no-print rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
        {loading ? <p className="text-sm text-slate-500">Loading the question paper…</p> : null}

        {exam ? (
          <header className="border-b-2 border-slate-900 pb-4 text-center">
            <h1 className="text-2xl font-bold text-slate-900">{exam.title}</h1>
            <p className="mt-2 text-sm text-slate-700">
              {[exam.exam_code ? `Code: ${exam.exam_code}` : null, formatDate(exam.exam_date), exam.duration_minutes ? `Time: ${exam.duration_minutes} minutes` : null, `Maximum marks: ${totalMarks || exam.total_marks || 0}`]
                .filter(Boolean)
                .join('   ·   ')}
            </p>
            {exam.instructions ? (
              <div className="mt-3 text-left text-sm text-slate-700">
                <p className="font-semibold">Instructions</p>
                <MathText as="p" className="whitespace-pre-wrap" text={exam.instructions} />
              </div>
            ) : null}
          </header>
        ) : null}

        {!loading && !error && !questions.length ? <p className="mt-6 text-sm text-slate-600">This exam has no questions yet.</p> : null}

        <ol className="mt-6 space-y-6">
          {questions.map((question, index) => {
            const options = Array.isArray(question.option_items) ? question.option_items : [];
            const image = String((question.metadata as Record<string, unknown> | undefined)?.question_image_url || '');
            return (
              <li key={question.id} className="text-[15px] leading-7 text-slate-900">
                <div className="flex gap-3">
                  <span className="shrink-0 font-semibold">Q{index + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <QuestionText as="div" className="whitespace-pre-wrap" text={question.prompt_text} />
                    {image ? <img src={image} alt="" className="mt-2 max-h-64 max-w-full object-contain" /> : null}
                    {options.length ? (
                      <ol className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                        {options.map((option, optionIndex) => (
                          <li key={String(option.id || optionIndex)} className="flex gap-2">
                            <span className="font-medium">({String.fromCharCode(65 + optionIndex)})</span>
                            <span className="min-w-0">
                              <MathText text={optionDisplayText(option as Parameters<typeof optionDisplayText>[0])} />
                              {option.image_url ? <img src={String(option.image_url)} alt="" className="mt-1 max-h-24 object-contain" /> : null}
                            </span>
                          </li>
                        ))}
                      </ol>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-sm text-slate-600">
                    [{question.marks || 0}{question.negative_marks ? `, −${question.negative_marks}` : ''}]
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
