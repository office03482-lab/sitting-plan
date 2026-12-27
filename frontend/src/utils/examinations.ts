// Pure helpers for the Examinations pages (online tests, question bank, offline exams).

export type ExamOption = { id?: unknown; label?: unknown; value?: unknown; text?: unknown; image_url?: unknown };

const clean = (value: unknown) => String(value ?? '').trim();

/**
 * The text a student should read for an option.
 * Question Bank options come as {id: "A", label: "A", value: "<text>"} as well as
 * {id: "option_1", label: "<text>"}; showing only the label printed a bare "A".
 */
export function optionDisplayText(option: ExamOption): string {
  const label = clean(option.label) || clean(option.text);
  const value = clean(option.value);
  if (label && value && label !== value) {
    return label.length <= 3 ? `${label}. ${value}` : label;
  }
  return label || value || clean(option.id);
}

/** Map an answer written as an option id, its text or a letter (A, B, ...) to the option id. */
export function resolveOptionId(answer: unknown, options: ExamOption[]): string {
  const candidate = clean(answer).toLowerCase();
  if (!candidate) return '';
  const byId = options.find((option) => clean(option.id).toLowerCase() === candidate);
  if (byId) return clean(byId.id);
  for (const field of ['label', 'value', 'text'] as const) {
    const match = options.find((option) => clean(option[field]).toLowerCase() === candidate);
    if (match) return clean(match.id) || candidate;
  }
  const letter = candidate.replace(/[().]/g, '');
  if (/^[a-z]$/.test(letter)) {
    const option = options[letter.charCodeAt(0) - 97];
    if (option) return clean(option.id);
  }
  return candidate;
}

/** Option ids marked correct by an answer key, whatever form the key was written in. */
export function resolveCorrectOptionIds(answerKey: Record<string, unknown> | null | undefined, options: ExamOption[]): string[] {
  const key = answerKey || {};
  const raw: unknown[] = [];
  if (key.correct_option_id !== undefined && key.correct_option_id !== null && key.correct_option_id !== '') raw.push(key.correct_option_id);
  if (Array.isArray(key.correct_option_ids)) raw.push(...key.correct_option_ids);
  const ids = raw.map((item) => resolveOptionId(item, options)).filter(Boolean);
  return Array.from(new Set(ids));
}

/** True when a saved response actually holds an answer (not just "marked for review"). */
export function hasAnswer(payload: Record<string, unknown> | null | undefined): boolean {
  if (!payload) return false;
  return Object.values(payload).some((value) => {
    if (Array.isArray(value)) return value.some((item) => clean(item) !== '');
    return clean(value) !== '';
  });
}

/** Same order for the same seed (one attempt always sees one order); a new seed gives a new order. */
export function seededShuffle<T>(items: T[], seed: string): T[] {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    state ^= seed.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }
  const next = () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    state ^= state >>> 16;
    return (state >>> 0) / 4294967296;
  };
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/** mm:ss, or h:mm:ss for long papers. */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${pad(minutes)}:${pad(rest)}`;
}

export type TestWindowState = 'upcoming' | 'open' | 'ended' | 'closed';

/** Whether a student can start a new attempt right now, by status and start/end time. */
export function testWindowState(
  test: { status?: string | null; starts_at?: string | null; ends_at?: string | null },
  now: Date = new Date(),
): TestWindowState {
  const status = clean(test.status).toLowerCase();
  if (['closed', 'completed', 'archived'].includes(status)) return 'closed';
  const startsAt = test.starts_at ? new Date(test.starts_at) : null;
  const endsAt = test.ends_at ? new Date(test.ends_at) : null;
  if (startsAt && !Number.isNaN(startsAt.getTime()) && now < startsAt) return 'upcoming';
  if (endsAt && !Number.isNaN(endsAt.getTime()) && now > endsAt) return 'ended';
  return 'open';
}

/** Parse a marks cell; '' means "not entered". Returns an error message for invalid input. */
export function parseMarksInput(value: string, max: number, min = 0): { value: number | null; error: string } {
  const text = value.trim();
  if (!text) return { value: null, error: '' };
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return { value: null, error: 'Enter a number' };
  if (parsed > max) return { value: null, error: `Max ${max}` };
  if (parsed < min) return { value: null, error: `Min ${min}` };
  return { value: parsed, error: '' };
}

export const humanize = (value?: string | null) =>
  clean(value)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());

/** Is option number `index` (text `text`) one of the answers typed in the builder (one per line)? */
export function isDraftAnswer(answerLines: string, text: string, index: number): boolean {
  const answers = answerLines
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);
  const optionText = text.trim().toLowerCase();
  if (!optionText) return false;
  return answers.includes(optionText) || answers.includes(`option_${index + 1}`) || answers.includes(String.fromCharCode(97 + index));
}

/** Click on an option's circle: one answer for single choice, add/remove for multiple choice. */
export function toggleDraftAnswer(answerLines: string, text: string, multiple: boolean): string {
  const optionText = text.trim();
  if (!optionText) return answerLines;
  if (!multiple) return optionText;
  const lines = answerLines
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const exists = lines.some((line) => line.toLowerCase() === optionText.toLowerCase());
  return (exists ? lines.filter((line) => line.toLowerCase() !== optionText.toLowerCase()) : [...lines, optionText]).join('\n');
}
