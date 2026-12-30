import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Flag, ListChecks, PlayCircle, Send, Target, Trophy } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';

import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { OnlineTest, OnlineTestAttempt, OnlineTestQuestion, OnlineTestResult } from '@types';
import {
  cardClass,
  EmptyState,
  formatDateTime,
  Hero,
  heroButton,
  inputClass,
  Notice,
  PageShell,
  Pill,
  primaryButton,
  secondaryButton,
  SkeletonCards,
  StatCard,
} from '@/components/exams/ExamUi';
import { formatCountdown, hasAnswer, optionDisplayText, seededShuffle, testWindowState } from '@/utils/examinations';
import MathText from '@components/MathText';
import QuestionText from '@components/QuestionText';

type ResponseDraft = {
  question_id: string;
  response_payload: Record<string, unknown>;
  is_marked_for_review: boolean;
};

const WINDOW_MESSAGE: Record<string, string> = {
  upcoming: 'This test has not started yet.',
  ended: 'This test has ended.',
  closed: 'This test is closed.',
};

export default function OnlineTestTake() {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;

  const [test, setTest] = useState<OnlineTest | null>(null);
  const [questions, setQuestions] = useState<OnlineTestQuestion[]>([]);
  const [attempt, setAttempt] = useState<OnlineTestAttempt | null>(null);
  const [attemptsUsed, setAttemptsUsed] = useState(0);
  const [latestResult, setLatestResult] = useState<OnlineTestResult | null>(null);
  const [responseMap, setResponseMap] = useState<Record<string, ResponseDraft>>({});
  const [dirtyIds, setDirtyIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const autoSubmitTriggeredRef = useRef(false);

  useEffect(() => {
    if (!canRunRequests || !id) return;
    void loadPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRunRequests, id]);

  // The countdown runs only for an attempt that is still open.
  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress' || !attempt.started_at || !test?.duration_minutes) {
      setTimeLeft(null);
      return;
    }
    const tick = () => {
      const startedAt = new Date(attempt.started_at || '').getTime();
      const expiresAt = startedAt + test.duration_minutes * 60_000;
      setTimeLeft(Math.max(Math.floor((expiresAt - Date.now()) / 1000), 0));
    };
    tick();
    const intervalId = window.setInterval(tick, 1000);
    return () => window.clearInterval(intervalId);
  }, [attempt, test?.duration_minutes]);

  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress' || timeLeft === null || timeLeft > 0 || autoSubmitTriggeredRef.current) return;
    autoSubmitTriggeredRef.current = true;
    setBanner('Time is over. Your answers are being submitted.');
    void submitAttempt(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, timeLeft]);

  // Shuffle settings: one fixed order per attempt, so a reload does not reorder the paper.
  const orderedQuestions = useMemo(() => {
    if (!attempt || !test) return questions;
    const base = test.shuffle_questions ? seededShuffle(questions, attempt.id) : questions;
    if (!test.shuffle_options) return base;
    return base.map((question) => ({
      ...question,
      option_items: seededShuffle(question.option_items || [], `${attempt.id}:${question.id}`),
    }));
  }, [attempt, questions, test]);

  const currentQuestion = orderedQuestions[currentIndex] || null;
  const answeredCount = useMemo(
    () => orderedQuestions.filter((question) => hasAnswer(responseMap[question.id]?.response_payload)).length,
    [orderedQuestions, responseMap],
  );
  const reviewCount = useMemo(
    () => orderedQuestions.filter((question) => responseMap[question.id]?.is_marked_for_review).length,
    [orderedQuestions, responseMap],
  );

  const loadPage = async () => {
    try {
      setLoading(true);
      setError('');
      const [testResponse, attemptsResponse, resultsResponse] = await Promise.all([
        apiService.getOnlineTest(id),
        apiService.listOnlineTestAttempts({ test_id: id }),
        apiService.listOnlineTestResults({ test_id: id }),
      ]);
      const attempts = attemptsResponse.data || [];
      // Only an unfinished attempt is resumed; a submitted one used to reopen with a dead timer.
      const openAttempt = attempts.find((item) => item.status === 'in_progress') || null;
      setTest(testResponse.data);
      setAttemptsUsed(attempts.length);
      setLatestResult((resultsResponse.data || [])[0] || null);
      setAttempt(null);
      setResponseMap({});
      setDirtyIds([]);

      if (openAttempt) {
        const attemptResponse = await apiService.getOnlineTestAttempt(openAttempt.id);
        setAttempt(attemptResponse.data);
        setResponseMap(
          (attemptResponse.data.responses || []).reduce<Record<string, ResponseDraft>>((accumulator, item) => {
            accumulator[item.question_id] = {
              question_id: item.question_id,
              response_payload: item.response_payload || {},
              is_marked_for_review: item.is_marked_for_review,
            };
            return accumulator;
          }, {}),
        );
      }

      try {
        const questionsResponse = await apiService.listOnlineTestQuestions({ test_id: id });
        setQuestions(questionsResponse.data || []);
      } catch (questionError) {
        setQuestions([]);
        setError(getRequestErrorMessage(questionError, 'The question paper could not be loaded. Please try again.'));
      }
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'This test could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  const startAttempt = async () => {
    try {
      setStarting(true);
      setError('');
      const response = await apiService.createOnlineTestAttempt({ test_id: id });
      setAttempt(response.data);
      setResponseMap({});
      setDirtyIds([]);
      setCurrentIndex(0);
      setAttemptsUsed((value) => value + 1);
      autoSubmitTriggeredRef.current = false;
      setBanner('Test started. Your answer is saved each time you move to another question.');
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'The test could not be started.'));
    } finally {
      setStarting(false);
    }
  };

  const markDirty = (questionId: string) => setDirtyIds((current) => (current.includes(questionId) ? current : [...current, questionId]));

  const updateDraft = (questionId: string, payload: Record<string, unknown>) => {
    setResponseMap((current) => ({
      ...current,
      [questionId]: {
        question_id: questionId,
        response_payload: payload,
        is_marked_for_review: current[questionId]?.is_marked_for_review || false,
      },
    }));
    markDirty(questionId);
  };

  const toggleMarkedForReview = (questionId: string) => {
    setResponseMap((current) => ({
      ...current,
      [questionId]: {
        question_id: questionId,
        response_payload: current[questionId]?.response_payload || {},
        is_marked_for_review: !current[questionId]?.is_marked_for_review,
      },
    }));
    markDirty(questionId);
  };

  const saveCurrentQuestion = async () => {
    if (!attempt || !currentQuestion) return true;
    const draft = responseMap[currentQuestion.id];
    if (!draft || !dirtyIds.includes(currentQuestion.id)) return true;
    try {
      setSaving(true);
      const response = await apiService.saveOnlineTestResponse(attempt.id, draft);
      setAttempt(response.data);
      setDirtyIds((current) => current.filter((item) => item !== currentQuestion.id));
      return true;
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Your answer could not be saved. Please try again.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const moveToQuestion = async (index: number) => {
    const saved = await saveCurrentQuestion();
    if (!saved) return;
    setCurrentIndex(index);
  };

  const submitAttempt = async (auto = false) => {
    if (!attempt) return;
    if (!auto) {
      const unanswered = orderedQuestions.length - answeredCount;
      const message = unanswered
        ? `Submit the test? ${unanswered} question${unanswered === 1 ? ' is' : 's are'} not answered. You cannot change answers after submitting.`
        : 'Submit the test? You cannot change answers after submitting.';
      if (!window.confirm(message)) return;
    }
    const saved = await saveCurrentQuestion();
    // When time is over the last answer may be refused; the attempt must still be submitted.
    if (!saved && !auto) return;
    try {
      setSubmitting(true);
      const response = await apiService.submitOnlineTestAttempt(attempt.id);
      navigate(`/online-tests/results/${response.data.id}`);
    } catch (requestError) {
      autoSubmitTriggeredRef.current = false;
      setError(getRequestErrorMessage(requestError, 'The test could not be submitted. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const renderAnswerArea = () => {
    if (!currentQuestion) return null;
    const currentResponse = responseMap[currentQuestion.id];
    const selectedOptionId = String(currentResponse?.response_payload?.selected_option_id || '');
    const selectedOptionIds = Array.isArray(currentResponse?.response_payload?.selected_option_ids)
      ? (currentResponse?.response_payload?.selected_option_ids as string[])
      : [];
    const textAnswer = String(currentResponse?.response_payload?.text || '');
    const isMulti = currentQuestion.question_type === 'multiple_choice';

    if (isMulti || currentQuestion.question_type === 'single_choice' || (currentQuestion.option_items || []).length) {
      return (
        <div className="space-y-3">
          {isMulti ? <p className="text-xs font-semibold text-indigo-600">Select every correct option.</p> : null}
          {(currentQuestion.option_items || []).map((option, optionIndex) => {
            const optionId = String(option.id || '');
            const label = optionDisplayText(option);
            const imageUrl = String(option.image_url || '');
            const checked = isMulti ? selectedOptionIds.includes(optionId) : selectedOptionId === optionId;
            return (
              <label
                key={optionId || optionIndex}
                className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 text-sm transition ${
                  checked ? 'border-indigo-400 bg-indigo-50 text-indigo-900 ring-4 ring-indigo-100' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-200 hover:bg-indigo-50/40'
                }`}
              >
                <input
                  type={isMulti ? 'checkbox' : 'radio'}
                  name={`question-${currentQuestion.id}`}
                  className="mt-1 accent-indigo-600"
                  checked={checked}
                  onChange={(event) => {
                    if (isMulti) {
                      const next = event.target.checked ? [...selectedOptionIds, optionId] : selectedOptionIds.filter((item) => item !== optionId);
                      updateDraft(currentQuestion.id, { selected_option_ids: next });
                    } else {
                      updateDraft(currentQuestion.id, { selected_option_id: optionId });
                    }
                  }}
                />
                <div className="min-w-0">
                  <MathText className="whitespace-pre-wrap" text={label} />
                  {imageUrl ? <img src={imageUrl} alt={label} className="mt-2 max-h-28 rounded-lg border border-slate-200 object-contain" /> : null}
                </div>
              </label>
            );
          })}
          {hasAnswer(currentResponse?.response_payload) ? (
            <button type="button" onClick={() => updateDraft(currentQuestion.id, {})} className="text-xs font-semibold text-slate-500 hover:text-rose-600">
              Clear answer
            </button>
          ) : null}
        </div>
      );
    }

    if (currentQuestion.question_type === 'numeric' || currentQuestion.question_type === 'numerical') {
      return (
        <input
          type="number"
          value={textAnswer}
          onChange={(event) => updateDraft(currentQuestion.id, { text: event.target.value })}
          className={inputClass}
          placeholder="Enter the numerical answer"
        />
      );
    }

    return (
      <textarea
        value={textAnswer}
        onChange={(event) => updateDraft(currentQuestion.id, { text: event.target.value })}
        className={`${inputClass} min-h-[160px]`}
        placeholder="Type your answer here"
      />
    );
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

  if (!test) {
    return (
      <PageShell>
        <Notice type="error" message={error || 'Online test not found.'} />
        <div>
          <button type="button" onClick={() => navigate('/online-tests')} className={secondaryButton}>
            <ArrowLeft size={16} /> Back to Online Tests
          </button>
        </div>
      </PageShell>
    );
  }

  const windowState = testWindowState(test);
  const maxAttempts = Math.max(test.max_attempts || 1, 1);
  const attemptsLeft = Math.max(maxAttempts - attemptsUsed, 0);
  const canStart = !attempt && attemptsLeft > 0 && windowState === 'open' && questions.length > 0;
  const totalQuestions = questions.length || test.sections.reduce((sum, item) => sum + (item.question_count || 0), 0);
  const lowTime = timeLeft !== null && timeLeft <= 60;

  return (
    <PageShell>
      <Hero
        kicker="Online Test"
        title={test.title}
        description={test.description || 'Read the instructions carefully before you start.'}
        actions={
          attempt ? (
            <div className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-lg font-bold shadow-sm ${lowTime ? 'bg-rose-500 text-white' : 'bg-white text-indigo-700'}`}>
              <Clock3 size={18} />
              {timeLeft === null ? `${test.duration_minutes} min` : formatCountdown(timeLeft)}
            </div>
          ) : (
            <button type="button" onClick={() => navigate('/online-tests')} className={heroButton}>
              <ArrowLeft size={16} /> All tests
            </button>
          )
        }
      />

      {banner ? <Notice type="success" message={banner} onClose={() => setBanner('')} /> : null}
      {error ? <Notice type="error" message={error} onClose={() => setError('')} /> : null}

      {!attempt ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Questions" value={totalQuestions} icon={ListChecks} tone="indigo" />
            <StatCard label="Total marks" value={test.total_marks} icon={Target} tone="sky" />
            <StatCard label="Duration" value={`${test.duration_minutes} min`} icon={Clock3} tone="amber" />
            <StatCard label="Attempts left" value={`${attemptsLeft} of ${maxAttempts}`} icon={Trophy} tone="emerald" />
          </div>

          {latestResult ? (
            <section className={`${cardClass} flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between`}>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-8 w-8 shrink-0 text-emerald-500" />
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">You have submitted this test</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Latest score: {latestResult.score_obtained} / {latestResult.max_score}
                    {latestResult.percentage !== null && latestResult.percentage !== undefined ? ` (${latestResult.percentage}%)` : ''}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => navigate(`/online-tests/results/${latestResult.id}`)} className={secondaryButton}>
                <Trophy size={16} /> View result
              </button>
            </section>
          ) : null}

          <section className={`${cardClass} p-6`}>
            <h2 className="text-lg font-semibold text-slate-900">Instructions</h2>
            <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{test.instructions || 'No extra instructions were added for this test.'}</p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <Pill tone="sky">Starts: {formatDateTime(test.starts_at, 'Any time')}</Pill>
              <Pill tone="amber">Ends: {formatDateTime(test.ends_at, 'No end time')}</Pill>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void startAttempt()} disabled={!canStart || starting} className={primaryButton}>
                <PlayCircle size={16} />
                {starting ? 'Starting…' : attemptsUsed > 0 ? 'Start new attempt' : 'Start test'}
              </button>
              {!canStart && !starting ? (
                <p className="text-sm text-amber-700">
                  {windowState !== 'open'
                    ? WINDOW_MESSAGE[windowState]
                    : attemptsLeft === 0
                      ? 'You have used all attempts for this test.'
                      : !questions.length
                        ? 'This test has no questions yet.'
                        : ''}
                </p>
              ) : null}
            </div>
          </section>
        </>
      ) : !orderedQuestions.length ? (
        <section className={`${cardClass} p-6`}>
          <EmptyState icon={AlertTriangle} title="Question paper unavailable" text="The questions of this test could not be loaded. Refresh the page; your attempt and saved answers are kept." />
        </section>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[300px_minmax(0,1fr)]">
          <aside className={`${cardClass} h-fit p-5`}>
            <p className="text-sm font-semibold text-slate-900">Questions</p>
            <p className="mt-1 text-xs text-slate-500">
              {answeredCount} answered · {reviewCount} marked for review · {orderedQuestions.length - answeredCount} left
            </p>
            <div className="mt-4 grid grid-cols-5 gap-2">
              {orderedQuestions.map((question, index) => {
                const isAnswered = hasAnswer(responseMap[question.id]?.response_payload);
                const isMarked = Boolean(responseMap[question.id]?.is_marked_for_review);
                const isCurrent = index === currentIndex;
                return (
                  <button
                    key={question.id}
                    type="button"
                    onClick={() => void moveToQuestion(index)}
                    disabled={saving}
                    className={`rounded-xl border py-2 text-sm font-semibold transition ${
                      isCurrent
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : isMarked
                          ? 'border-amber-300 bg-amber-50 text-amber-700'
                          : isAnswered
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </div>
            <div className="mt-4 space-y-1 text-xs text-slate-500">
              <p><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full bg-emerald-400" />Answered</p>
              <p><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full bg-amber-400" />Marked for review</p>
              <p><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full bg-slate-300" />Not answered</p>
            </div>
            <button type="button" onClick={() => void submitAttempt()} disabled={submitting || saving} className={`${primaryButton} mt-5 w-full bg-emerald-600 hover:bg-emerald-500`}>
              <Send size={16} /> {submitting ? 'Submitting…' : 'Submit test'}
            </button>
          </aside>

          <section className={`${cardClass} p-6`}>
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">
                  Question {currentIndex + 1} of {orderedQuestions.length}
                </p>
                <QuestionText as="h2" className="mt-2 block whitespace-pre-wrap text-lg font-semibold text-slate-900" text={currentQuestion?.prompt_text} />
                {String(currentQuestion?.metadata?.question_image_url || '') ? (
                  <img
                    src={String(currentQuestion?.metadata?.question_image_url)}
                    alt="Question"
                    className="mt-3 max-h-56 rounded-xl border border-slate-200 object-contain"
                  />
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Pill tone="emerald">+{currentQuestion?.marks} marks</Pill>
                {currentQuestion?.negative_marks ? <Pill tone="rose">−{currentQuestion.negative_marks} if wrong</Pill> : null}
              </div>
            </div>

            {renderAnswerArea()}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
              <button
                type="button"
                onClick={() => currentQuestion && toggleMarkedForReview(currentQuestion.id)}
                className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-700 hover:bg-amber-100"
              >
                <Flag size={16} />
                {responseMap[currentQuestion?.id || '']?.is_marked_for_review ? 'Unmark review' : 'Mark for review'}
              </button>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void moveToQuestion(Math.max(currentIndex - 1, 0))}
                  disabled={currentIndex === 0 || saving}
                  className={secondaryButton}
                >
                  <ChevronLeft size={16} /> Previous
                </button>
                {currentIndex < orderedQuestions.length - 1 ? (
                  <button type="button" onClick={() => void moveToQuestion(currentIndex + 1)} disabled={saving} className={primaryButton}>
                    {saving ? 'Saving…' : 'Save & next'} <ChevronRight size={16} />
                  </button>
                ) : (
                  <button type="button" onClick={() => void submitAttempt()} disabled={submitting || saving} className={`${primaryButton} bg-emerald-600 hover:bg-emerald-500`}>
                    <Send size={16} /> {submitting ? 'Submitting…' : 'Submit test'}
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </PageShell>
  );
}
