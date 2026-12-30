import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BarChart3, CheckSquare, ClipboardCheck, FileText, MapPin, PlayCircle, Plus, Printer, Search, Settings, Square, Trash2, X } from 'lucide-react';
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom';

import { Alert } from '@components/Alert';
import { LoadingSpinner } from '@components/LoadingSpinner';
import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type {
  OfflineExam, OfflineExamAnalytics, OfflineExamAttendance, OfflineExamEvaluation,
  OfflineExamHallTicket, OfflineExamQuestion, OfflineExamResult, OfflineExamSeatingPlan,
} from '@types';
import {
  offlineExamCardClass,
  EXAM_TYPE_OPTIONS, PAPER_FORMAT_OPTIONS,
} from '@pages/offlineExamsShared';
import { examStatus, Hero, heroButton, Pill } from '@/components/exams/ExamUi';
import QuestionText from '@components/QuestionText';
import MasterBankButton from '@/components/exams/MasterBankButton';

type BannerState = { type: 'success' | 'error' | 'warning' | 'info'; message: string } | null;
type TabKey = 'overview' | 'questions' | 'hall-tickets' | 'seating' | 'attendance' | 'evaluation' | 'results' | 'reports';
// The question paper holds the answer key; marks entry and reports are for staff.
const STAFF_ONLY_TABS: TabKey[] = ['questions', 'evaluation', 'reports'];
type BankQuestion = {
  id: string;
  question_code?: string;
  prompt_text: string;
  subject?: string;
  chapter?: string;
  topic?: string;
  difficulty_level?: string;
  question_type?: string;
  marks?: number;
  negative_marks?: number;
  option_items?: Array<Record<string, unknown>>;
  answer_key?: Record<string, unknown>;
  explanation?: string;
  source_name?: string;
  tags?: string[];
};

const TABS: { key: TabKey; label: string; icon: typeof FileText }[] = [
  { key: 'overview', label: 'Overview', icon: FileText },
  { key: 'questions', label: 'Question Paper', icon: FileText },
  { key: 'hall-tickets', label: 'Hall Tickets', icon: Printer },
  { key: 'seating', label: 'Seating Plan', icon: MapPin },
  { key: 'attendance', label: 'Attendance', icon: ClipboardCheck },
  { key: 'evaluation', label: 'Evaluation', icon: Settings },
  { key: 'results', label: 'Results', icon: BarChart3 },
  { key: 'reports', label: 'Reports', icon: BarChart3 },
];

export default function OfflineExamDetails() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session && !!examId;
  const isTeacher = user?.role === 'teacher';
  const isAdmin = user?.role === 'admin';
  const canManage = isTeacher || isAdmin;

  const [exam, setExam] = useState<OfflineExam | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [questions, setQuestions] = useState<OfflineExamQuestion[]>([]);
  const [hallTickets, setHallTickets] = useState<OfflineExamHallTicket[]>([]);
  const [seating, setSeating] = useState<OfflineExamSeatingPlan[]>([]);
  const [attendance, setAttendance] = useState<OfflineExamAttendance[]>([]);
  const [evaluations, setEvaluations] = useState<OfflineExamEvaluation[]>([]);
  const [results, setResults] = useState<OfflineExamResult[]>([]);
  const [analytics, setAnalytics] = useState<OfflineExamAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState<BannerState>(null);
  const [showQuestionBankPicker, setShowQuestionBankPicker] = useState(false);
  const [questionBankLoading, setQuestionBankLoading] = useState(false);
  const [questionBankImporting, setQuestionBankImporting] = useState(false);
  const [questionBankSearch, setQuestionBankSearch] = useState('');
  const [questionBankItems, setQuestionBankItems] = useState<BankQuestion[]>([]);
  const [selectedBankQuestionIds, setSelectedBankQuestionIds] = useState<string[]>([]);

  useEffect(() => {
    const routeBanner = (location.state as { banner?: BannerState } | null)?.banner;
    if (routeBanner) {
      setBanner(routeBanner);
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  useEffect(() => {
    if (!canRunRequests || !examId) return;
    void loadExamData();
  }, [canRunRequests, examId]);

  useEffect(() => {
    if (!examId || !canRunRequests) return;
    void loadTabData(activeTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, examId, canRunRequests]);

  useEffect(() => {
    if (!showQuestionBankPicker) return;
    void loadQuestionBankOptions();
  }, [showQuestionBankPicker]);

  const loadExamData = async () => {
    if (!examId) return;
    try {
      setLoading(true);
      const response = await apiService.getOfflineExam(examId);
      setExam(response.data);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'The exam could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  const loadTabData = async (tab: TabKey) => {
    if (!examId) return;
    try {
      setRefreshing(true);
      if (tab === 'questions') {
        const res = await apiService.listOfflineExamQuestions(examId);
        setQuestions(res.data || []);
      } else if (tab === 'hall-tickets') {
        const res = await apiService.listOfflineExamHallTickets(examId);
        setHallTickets(res.data || []);
      } else if (tab === 'seating') {
        const res = await apiService.listOfflineExamSeating(examId);
        setSeating(res.data || []);
      } else if (tab === 'attendance') {
        const res = await apiService.listOfflineExamAttendance(examId);
        setAttendance(res.data || []);
      } else if (tab === 'evaluation') {
        const [res, ticketsRes] = await Promise.all([
          apiService.listOfflineExamEvaluations(examId),
          apiService.listOfflineExamHallTickets(examId),
        ]);
        setEvaluations(res.data || []);
        setHallTickets(ticketsRes.data || []);
      } else if (tab === 'results') {
        const res = await apiService.listOfflineExamResults(examId);
        setResults(res.data || []);
      } else if (tab === 'reports') {
        const res = await apiService.getOfflineExamAnalytics(examId);
        setAnalytics(res.data);
      }
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'This tab could not be loaded.'));
    } finally {
      setRefreshing(false);
    }
  };

  const handleGenerateHallTickets = async () => {
    if (!examId) return;
    try {
      setRefreshing(true);
      await apiService.generateOfflineExamHallTickets(examId);
      setBanner({ type: 'success', message: 'Hall tickets generated successfully!' });
      await loadTabData('hall-tickets');
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'Hall tickets could not be generated.') });
    } finally {
      setRefreshing(false);
    }
  };

  const handleGenerateSeating = async () => {
    if (!examId) return;
    try {
      setRefreshing(true);
      await apiService.generateOfflineExamSeating(examId);
      setBanner({ type: 'success', message: 'Seating plan generated successfully!' });
      await loadTabData('seating');
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The seating plan could not be generated.') });
    } finally {
      setRefreshing(false);
    }
  };

  const handlePublishResults = async () => {
    if (!examId) return;
    try {
      setRefreshing(true);
      await apiService.publishOfflineExamResults(examId);
      const published = await apiService.listOfflineExamResults(examId);
      setBanner({ type: 'success', message: `Results of ${(published.data || []).length} students published. Students can now see their own result.` });
      await loadTabData('results');
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'Results could not be published.') });
    } finally {
      setRefreshing(false);
    }
  };

  const handlePublishExam = async () => {
    if (!examId) return;
    try {
      await apiService.publishOfflineExam(examId);
      setBanner({ type: 'success', message: 'Exam published.' });
      await loadExamData();
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The exam could not be published.') });
    }
  };

  const handleDelete = async () => {
    if (!examId) return;
    const confirmed = window.confirm('Delete this offline exam? Its question paper, hall tickets and marks will no longer be shown.');
    if (!confirmed) return;
    try {
      await apiService.deleteOfflineExam(examId);
      navigate('/offline-exams', { state: { banner: { type: 'success', message: 'Offline exam deleted.' } } });
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'Delete failed.') });
    }
  };

  const loadQuestionBankOptions = async () => {
    try {
      setQuestionBankLoading(true);
      // Only the exam type narrows the list; filtering by the first subject alone hid every other subject.
      const params: Record<string, unknown> = { limit: 5000 };
      if (exam?.exam_type) {
        params.exam_type_slug = String(exam.exam_type).toLowerCase();
      }
      const response = await apiService.listQBQuestions(params);
      setQuestionBankItems((response.data || []) as BankQuestion[]);
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The Question Bank could not be loaded.') });
    } finally {
      setQuestionBankLoading(false);
    }
  };

  const filteredQuestionBankItems = useMemo(() => {
    const searchValue = questionBankSearch.trim().toLowerCase();
    if (!searchValue) return questionBankItems;
    return questionBankItems.filter((question) =>
      [
        question.prompt_text,
        question.question_code,
        question.subject,
        question.chapter,
        question.topic,
        ...(question.tags || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchValue),
    );
  }, [questionBankItems, questionBankSearch]);

  const toggleBankQuestionSelection = (questionId: string) => {
    setSelectedBankQuestionIds((current) =>
      current.includes(questionId) ? current.filter((id) => id !== questionId) : [...current, questionId],
    );
  };

  const mapBankQuestionTypeToOfflineType = (value?: string) => {
    if (value === 'single_choice') return 'mcq';
    if (value === 'multiple_choice') return 'multiple_choice';
    return value || 'mcq';
  };

  const handleImportSelectedBankQuestions = async () => {
    if (!examId || !selectedBankQuestionIds.length) return;
    try {
      setQuestionBankImporting(true);
      const selectedQuestions = filteredQuestionBankItems.filter((question) => selectedBankQuestionIds.includes(question.id));
      await Promise.all(
        selectedQuestions.map((question, index) =>
          apiService.createOfflineExamQuestion({
            exam_id: examId,
            display_order: questions.length + index + 1,
            question_code: question.question_code,
            question_type: mapBankQuestionTypeToOfflineType(question.question_type),
            difficulty_level: question.difficulty_level || 'medium',
            prompt_text: question.prompt_text,
            option_items: question.option_items || [],
            answer_key: question.answer_key || {},
            explanation: question.explanation || undefined,
            marks: Number(question.marks || 1),
            negative_marks: Number(question.negative_marks || 0),
            metadata: {
              subject: question.subject || undefined,
              chapter: question.chapter || undefined,
              topic: question.topic || undefined,
              source: question.source_name || 'question_bank',
              bank_question_id: question.id,
              imported_from: 'question_bank',
              tags: question.tags || [],
            },
          }),
        ),
      );
      setBanner({
        type: 'success',
        message: `${selectedBankQuestionIds.length} question${selectedBankQuestionIds.length > 1 ? 's' : ''} added from Question Bank.`,
      });
      setShowQuestionBankPicker(false);
      setQuestionBankSearch('');
      setSelectedBankQuestionIds([]);
      await loadTabData('questions');
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'The questions could not be added.') });
    } finally {
      setQuestionBankImporting(false);
    }
  };

  if (loading) {
    return <LoadingSpinner message="Loading exam…" />;
  }

  if (!exam) {
    return (
      <div className="p-4 md:p-6">
        <Alert type="error" message="Exam not found." onClose={() => navigate('/offline-exams')} />
      </div>
    );
  }

  const examSubjects = Array.isArray(exam.metadata?.subjects)
    ? exam.metadata.subjects
    : exam.subject_id
      ? [exam.subject_id]
      : [];

  return (
    <div className="min-h-full bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40 p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
      <Hero
        kicker={`Offline Exam · ${EXAM_TYPE_OPTIONS.find((o) => o.value === exam.exam_type)?.label || exam.exam_type}`}
        title={exam.title}
        description={exam.description || 'Question paper, hall tickets, seating, attendance, marks and results of this exam.'}
        actions={
          <>
            <button type="button" onClick={() => navigate('/offline-exams')} className={heroButton}>
              <ArrowLeft className="h-4 w-4" /> All exams
            </button>
            {canManage && (
              <button type="button" onClick={() => navigate(`/offline-exams/edit/${examId}`)} className={heroButton}>
                <FileText className="h-4 w-4" /> Edit
              </button>
            )}
            {canManage && (
              <button type="button" onClick={() => navigate(`/offline-exams/evaluate/${examId}`)} className={heroButton}>
                <ClipboardCheck className="h-4 w-4" /> Enter marks
              </button>
            )}
            {canManage && exam.status !== 'published' && (
              <button type="button" onClick={() => void handlePublishExam()} className={heroButton}>
                <PlayCircle className="h-4 w-4" /> Publish
              </button>
            )}
            {canManage && (
              <button type="button" onClick={() => void handleDelete()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500/90 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-500">
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            )}
          </>
        }
      >
        <div className="flex flex-wrap gap-2">
          <Pill tone={examStatus(exam.status).tone}>{examStatus(exam.status).label}</Pill>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">{exam.duration_minutes} min</span>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">{exam.total_marks} marks</span>
          {exam.exam_date ? <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">{exam.exam_date}{exam.exam_start_time ? ` · ${String(exam.exam_start_time).slice(0, 5)}` : ''}</span> : null}
        </div>
      </Hero>

      {banner ? <Alert type={banner.type} message={banner.message} onClose={() => setBanner(null)} /> : null}
      {error ? <Alert type="error" message={error} onClose={() => setError('')} /> : null}

      <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200/70 bg-white p-1.5 shadow-sm">
        {TABS.filter((tab) => canManage || !STAFF_ONLY_TABS.includes(tab.key)).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              activeTab === tab.key
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-500 hover:bg-indigo-50 hover:text-indigo-700'
            }`}
          >
            <tab.icon className="h-4 w-4" />
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <div className="space-y-6">
          <section className={`${offlineExamCardClass} p-5`}>
            <h2 className="text-lg font-semibold text-slate-900">Exam Details</h2>
            <div className="mt-4 grid gap-4 md:grid-cols-3 xl:grid-cols-6">
              {[
                ['Duration', `${exam.duration_minutes} min`],
                ['Total Marks', exam.total_marks],
                ['Pass Marks', exam.pass_marks || 'N/A'],
                ['Sets', exam.total_sets],
                ['Format', PAPER_FORMAT_OPTIONS.find((o) => o.value === exam.paper_format)?.label],
                ['Source', exam.question_source.replace('_', ' ')],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">{label}</p>
                  <p className="mt-2 text-base font-semibold text-slate-900">{value}</p>
                </div>
              ))}
            </div>
            {examSubjects.length > 0 ? (
              <div className="mt-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Subjects</p>
                <div className="flex flex-wrap gap-2">
                  {examSubjects.map((subject) => (
                    <span key={subject} className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-700">{subject}</span>
                  ))}
                </div>
              </div>
            ) : null}
            {exam.instructions && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Instructions</p>
                <p className="mt-2 text-sm text-slate-700 whitespace-pre-wrap">{exam.instructions}</p>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'questions' && (
        <section className={`${offlineExamCardClass} p-5`}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Question Paper ({questions.length} questions)</h2>
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBankQuestionIds([]);
                    setQuestionBankSearch('');
                    setShowQuestionBankPicker(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <FileText className="h-4 w-4" />
                  Add from Question Bank
                </button>
                <MasterBankButton
                  onOpen={() => navigate(`/question-bank/master?exam=${examId}`)}
                  className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
                />
                {questions.length ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/offline-exams/print/${examId}`)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-4 w-4" />
                    Print paper
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => navigate(`/offline-exams/build/${examId}`)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#c07a10] px-3 py-2 text-sm font-semibold text-white hover:bg-[#a6650b]"
                >
                  <Plus className="h-4 w-4" />
                  Create / Edit Questions
                </button>
              </div>
            ) : null}
          </div>
          {questions.length === 0 ? (
            <p className="text-sm text-slate-600">No questions added yet. Add questions from the Question Bank or create new ones.</p>
          ) : (
            <div className="space-y-3">
              {questions.map((q, idx) => (
                <div key={q.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-500">Q{idx + 1} | {q.question_type} | {q.difficulty_level}</p>
                      <QuestionText as="p" className="mt-1 whitespace-pre-wrap text-sm font-medium text-slate-900" text={q.prompt_text} />
                    </div>
                    <span className="whitespace-nowrap rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700">
                      {q.marks} marks
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {showQuestionBankPicker ? (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30 backdrop-blur-[1px]">
          <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Add from Question Bank</h3>
                <p className="mt-1 text-sm text-slate-500">Select existing bank questions and add them into this question paper.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowQuestionBankPicker(false)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-slate-200 px-5 py-4">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={questionBankSearch}
                  onChange={(event) => setQuestionBankSearch(event.target.value)}
                  placeholder="Search bank questions by text, subject, chapter, topic..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-4 text-sm outline-none focus:border-[#d58a17] focus:bg-white"
                />
              </div>
              <div className="mt-3 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
                <span>{filteredQuestionBankItems.length} available</span>
                <span>{selectedBankQuestionIds.length} selected</span>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {questionBankLoading ? (
                <LoadingSpinner message="Loading Question Bank…" />
              ) : filteredQuestionBankItems.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 py-12 text-center">
                  <p className="text-sm font-medium text-slate-600">No bank questions found</p>
                  <p className="mt-1 text-sm text-slate-400">Try a different search or add questions to the question bank.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredQuestionBankItems.map((question) => {
                    const selected = selectedBankQuestionIds.includes(question.id);
                    return (
                      <button
                        key={question.id}
                        type="button"
                        onClick={() => toggleBankQuestionSelection(question.id)}
                        className={`w-full rounded-2xl border p-4 text-left transition ${
                          selected
                            ? 'border-[#d58a17] bg-amber-50/40 ring-2 ring-amber-100'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 text-slate-500">
                            {selected ? <CheckSquare className="h-5 w-5 text-[#d58a17]" /> : <Square className="h-5 w-5" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px]">
                              {question.question_code ? (
                                <span className="rounded-full bg-blue-100 px-2.5 py-1 font-semibold text-blue-700">
                                  {question.question_code}
                                </span>
                              ) : null}
                              {question.subject ? (
                                <span className="rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-700">
                                  {question.subject}
                                </span>
                              ) : null}
                              {question.chapter ? (
                                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600">
                                  {question.chapter}
                                </span>
                              ) : null}
                              {question.topic ? (
                                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600">
                                  {question.topic}
                                </span>
                              ) : null}
                              <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-700">
                                {question.marks || 1} marks
                              </span>
                            </div>
                            <QuestionText as="p" className="whitespace-pre-wrap text-sm font-medium leading-6 text-slate-900" text={question.prompt_text} />
                            <p className="mt-2 text-xs text-slate-500">
                              {question.question_type || 'mcq'} · {question.difficulty_level || 'medium'} · {question.source_name || 'Question Bank'}
                            </p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-4">
              <p className="text-sm text-slate-500">
                Selected questions are added at the end of the exam paper.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowQuestionBankPicker(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleImportSelectedBankQuestions()}
                  disabled={!selectedBankQuestionIds.length || questionBankImporting}
                  className="rounded-lg bg-[#c07a10] px-4 py-2 text-sm font-semibold text-white hover:bg-[#a6650b] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {questionBankImporting ? 'Adding...' : `Add ${selectedBankQuestionIds.length || ''} Question${selectedBankQuestionIds.length === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {activeTab === 'hall-tickets' && (
        <section className={`${offlineExamCardClass} p-5`}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Hall Tickets ({hallTickets.length})</h2>
            {canManage && hallTickets.length === 0 && (
              <button
                type="button"
                onClick={() => void handleGenerateHallTickets()}
                disabled={refreshing}
                className="inline-flex items-center gap-2 rounded-lg bg-[#c07a10] px-3 py-2 text-sm font-semibold text-white hover:bg-[#a6650b] disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                {refreshing ? 'Generating...' : 'Generate Hall Tickets'}
              </button>
            )}
          </div>
          {hallTickets.length === 0 ? (
            <p className="text-sm text-slate-600">No hall tickets generated yet. Click the button above to generate.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Roll No.</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Student</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Set</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {hallTickets.map((ticket) => (
                    <tr key={ticket.id} className="border-b border-slate-100">
                      <td className="px-4 py-3 font-medium text-slate-900">{ticket.roll_number}</td>
                      <td className="px-4 py-3 text-slate-700">{ticket.student?.full_name || ticket.student_id}</td>
                      <td className="px-4 py-3 text-slate-700">{ticket.set_label || 'A'}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">{ticket.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'seating' && (
        <section className={`${offlineExamCardClass} p-5`}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Seating Plan ({seating.length} seats)</h2>
            {canManage && seating.length === 0 && (
              <button
                type="button"
                onClick={() => void handleGenerateSeating()}
                disabled={refreshing}
                className="inline-flex items-center gap-2 rounded-lg bg-[#c07a10] px-3 py-2 text-sm font-semibold text-white hover:bg-[#a6650b] disabled:opacity-50"
              >
                <MapPin className="h-4 w-4" />
                {refreshing ? 'Generating...' : 'Generate Seating Plan'}
              </button>
            )}
          </div>
          {seating.length === 0 ? (
            <p className="text-sm text-slate-600">No seating plan generated yet. Generate hall tickets first.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Room</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Seat</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Student</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Set</th>
                  </tr>
                </thead>
                <tbody>
                  {seating.map((seat) => (
                    <tr key={seat.id} className="border-b border-slate-100">
                      <td className="px-4 py-3 font-medium text-slate-900">{seat.room?.name || 'Room'}</td>
                      <td className="px-4 py-3 text-slate-700">{seat.seat_number}</td>
                      <td className="px-4 py-3 text-slate-700">{seat.student?.full_name || 'Unknown student'}</td>
                      <td className="px-4 py-3 text-slate-700">{seat.set_label || 'A'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'attendance' && (
        <section className={`${offlineExamCardClass} p-5`}>
          <h2 className="mb-4 text-lg font-semibold text-slate-900">Attendance ({attendance.length} records)</h2>
          {attendance.length === 0 ? (
            <p className="text-sm text-slate-600">No attendance records yet. Mark attendance on exam day.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Student</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Status</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Entry Time</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {attendance.map((att) => (
                    <tr key={att.id} className="border-b border-slate-100">
                      <td className="px-4 py-3 font-medium text-slate-900">{att.student?.full_name || att.student_id}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                          att.status === 'present' ? 'bg-emerald-100 text-emerald-700' :
                          att.status === 'absent' ? 'bg-rose-100 text-rose-700' :
                          'bg-amber-100 text-amber-700'
                        }`}>{att.status}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{att.entry_time || '-'}</td>
                      <td className="px-4 py-3 text-slate-700">{att.remarks || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'evaluation' && (
        <section className={`${offlineExamCardClass} p-5`}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Marks entry ({evaluations.length} marks entered)</h2>
            {canManage && (
              <Link
                to={`/offline-exams/evaluate/${examId}`}
                className="inline-flex items-center gap-2 rounded-lg bg-[#c07a10] px-3 py-2 text-sm font-semibold text-white hover:bg-[#a6650b]"
              >
                <Settings className="h-4 w-4" />
                Enter marks
              </Link>
            )}
          </div>
          {evaluations.length === 0 ? (
            <p className="text-sm text-slate-600">No marks entered yet. Click "Enter marks" to start.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Student</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Questions marked</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Marks so far</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.values(
                    evaluations.reduce<Record<string, { student_id: string; count: number; marks: number; max: number }>>((acc, ev) => {
                      const entry = acc[ev.student_id] || { student_id: ev.student_id, count: 0, marks: 0, max: 0 };
                      entry.count += 1;
                      entry.marks += Number(ev.marks_awarded || 0);
                      entry.max += Number(ev.max_marks || 0);
                      acc[ev.student_id] = entry;
                      return acc;
                    }, {}),
                  ).map((row) => (
                    <tr key={row.student_id} className="border-b border-slate-100">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {hallTickets.find((ticket) => ticket.student_id === row.student_id)?.student?.full_name || 'Unknown student'}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{row.count}</td>
                      <td className="px-4 py-3 text-slate-700">{Math.round(row.marks * 100) / 100} / {row.max}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'results' && (
        <section className={`${offlineExamCardClass} p-5`}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Results ({results.length} students)</h2>
            {canManage && (
              <button
                type="button"
                onClick={() => void handlePublishResults()}
                disabled={refreshing}
                className="inline-flex items-center gap-2 rounded-lg bg-[#c07a10] px-3 py-2 text-sm font-semibold text-white hover:bg-[#a6650b] disabled:opacity-50"
              >
                <PlayCircle className="h-4 w-4" />
                Publish results
              </button>
            )}
          </div>
          {results.length === 0 ? (
            <p className="text-sm text-slate-600">{canManage ? 'No results yet. Results appear as soon as marks are entered.' : 'Your result is not published yet.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Rank</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Student</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Score</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Percentage</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Result</th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-700">Published</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((result, idx) => (
                    <tr key={result.id} className="border-b border-slate-100">
                      <td className="px-4 py-3 font-medium text-slate-900">#{result.rank_in_school || idx + 1}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{result.student?.full_name || result.student_id}</td>
                      <td className="px-4 py-3 text-slate-700">{result.score_obtained}/{result.max_score}</td>
                      <td className="px-4 py-3 text-slate-700">{result.percentage !== null && result.percentage !== undefined ? `${result.percentage}%` : '-'}</td>
                      <td className="px-4 py-3">
                        {result.passed === null || result.passed === undefined ? (
                          <span className="text-xs text-slate-400">No pass mark</span>
                        ) : (
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${result.passed ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                            {result.passed ? 'Passed' : 'Not passed'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">{result.published_at ? 'Yes' : 'Not yet'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'reports' && (
        <section className={`${offlineExamCardClass} p-5`}>
          <h2 className="mb-4 text-lg font-semibold text-slate-900">Reports & Analytics</h2>
          {!analytics ? (
            <p className="text-sm text-slate-600">Analytics loading...</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
              {[
                ['Total Students', analytics.total_students],
                ['Average Score', Number(analytics.average_score).toFixed(1)],
                ['Average %', `${Number(analytics.average_percentage).toFixed(1)}%`],
                ['Highest', analytics.highest_score],
                ['Lowest', analytics.lowest_score],
                ['Pass Rate', `${Number(analytics.pass_rate).toFixed(1)}%`],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">{label}</p>
                  <p className="mt-2 text-xl font-bold text-slate-900">{value}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      </div>
    </div>
  );
}
