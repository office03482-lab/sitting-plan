import { describe, expect, it } from 'vitest';

import {
  formatCountdown,
  hasAnswer,
  optionDisplayText,
  parseMarksInput,
  resolveCorrectOptionIds,
  resolveOptionId,
  seededShuffle,
  testWindowState,
} from '@/utils/examinations';

const textOptions = [
  { id: 'option_1', label: '1 ampere', value: '1 ampere' },
  { id: 'option_2', label: '2 amperes', value: '2 amperes' },
];
const letterOptions = [
  { id: 'A', label: 'A', value: 'First statement' },
  { id: 'B', label: 'B', value: 'Second statement' },
];

describe('optionDisplayText', () => {
  it('shows the text of letter-labelled options', () => {
    expect(optionDisplayText(letterOptions[1])).toBe('B. Second statement');
  });
  it('shows the label when label and value are the same', () => {
    expect(optionDisplayText(textOptions[0])).toBe('1 ampere');
  });
  it('falls back to the id', () => {
    expect(optionDisplayText({ id: 'x' })).toBe('x');
  });
});

describe('resolveCorrectOptionIds', () => {
  it('maps text, letter and id keys to the option id', () => {
    expect(resolveOptionId('2 amperes', textOptions)).toBe('option_2');
    expect(resolveOptionId('B', textOptions)).toBe('option_2');
    expect(resolveOptionId('option_1', textOptions)).toBe('option_1');
    expect(resolveCorrectOptionIds({ correct_option_id: 'B' }, letterOptions)).toEqual(['B']);
    expect(resolveCorrectOptionIds({ correct_option_ids: ['a', 'option_2'] }, textOptions)).toEqual(['option_1', 'option_2']);
  });
});

describe('hasAnswer', () => {
  it('treats empty selections as unanswered', () => {
    expect(hasAnswer({})).toBe(false);
    expect(hasAnswer({ selected_option_ids: [] })).toBe(false);
    expect(hasAnswer({ text: '  ' })).toBe(false);
    expect(hasAnswer({ selected_option_id: 'option_1' })).toBe(true);
    expect(hasAnswer({ text: '0' })).toBe(true);
  });
});

describe('seededShuffle', () => {
  it('is stable for one seed and keeps every item', () => {
    const items = Array.from({ length: 20 }, (_, index) => index);
    const first = seededShuffle(items, 'attempt-1');
    expect(seededShuffle(items, 'attempt-1')).toEqual(first);
    expect([...first].sort((a, b) => a - b)).toEqual(items);
    expect(seededShuffle(items, 'attempt-2')).not.toEqual(first);
  });
});

describe('testWindowState', () => {
  const now = new Date('2026-06-18T10:00:00Z');
  it('knows upcoming, open, ended and closed tests', () => {
    expect(testWindowState({ status: 'published', starts_at: '2026-06-18T11:00:00Z' }, now)).toBe('upcoming');
    expect(testWindowState({ status: 'published', starts_at: '2026-06-18T09:00:00Z', ends_at: '2026-06-18T12:00:00Z' }, now)).toBe('open');
    expect(testWindowState({ status: 'published', ends_at: '2026-06-18T09:59:00Z' }, now)).toBe('ended');
    expect(testWindowState({ status: 'closed' }, now)).toBe('closed');
  });
});

describe('marks and countdown', () => {
  it('validates marks against the question maximum', () => {
    expect(parseMarksInput('', 4)).toEqual({ value: null, error: '' });
    expect(parseMarksInput('3.5', 4)).toEqual({ value: 3.5, error: '' });
    expect(parseMarksInput('5', 4).error).toBe('Max 4');
    expect(parseMarksInput('-1', 4).error).toBe('Min 0');
    expect(parseMarksInput('abc', 4).error).toBe('Enter a number');
  });
  it('formats the timer', () => {
    expect(formatCountdown(65)).toBe('01:05');
    expect(formatCountdown(3 * 3600 + 5)).toBe('3:00:05');
    expect(formatCountdown(-3)).toBe('00:00');
  });
});

describe('builder answer marking', () => {
  it('matches whole answers, not parts of them', async () => {
    const { isDraftAnswer, toggleDraftAnswer } = await import('@/utils/examinations');
    expect(isDraftAnswer('10', '1', 0)).toBe(false);
    expect(isDraftAnswer('10', '10', 3)).toBe(true);
    expect(isDraftAnswer('B', 'Paris', 1)).toBe(true);
    expect(toggleDraftAnswer('Paris', 'London', false)).toBe('London');
    expect(toggleDraftAnswer('Paris', 'London', true)).toBe('Paris\nLondon');
    expect(toggleDraftAnswer('Paris\nLondon', 'paris', true)).toBe('London');
  });
});
