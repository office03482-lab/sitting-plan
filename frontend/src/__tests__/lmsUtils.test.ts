import { describe, expect, it } from 'vitest';
import {
  assignmentDueState,
  assignmentDeleteMessage,
  buildSubmissionPayload,
  clampPercent,
  courseDeleteMessage,
  filterGradingRows,
  formatDuration,
  isoToLocalDateTimeInput,
  lessonDeleteMessage,
  localDateTimeToIso,
  moduleDeleteMessage,
  nextDisplayOrder,
  parseScore,
  videoSource,
} from '@/utils/lms';

describe('videoSource', () => {
  it('plays uploaded files in a video tag', () => {
    expect(videoSource('https://x.supabase.co/storage/v1/object/public/lms-videos/a/b.mp4')).toEqual({
      kind: 'file',
      src: 'https://x.supabase.co/storage/v1/object/public/lms-videos/a/b.mp4',
    });
    expect(videoSource('https://cdn/x.MOV?token=1')?.kind).toBe('file');
  });

  it('turns YouTube, Vimeo and Drive share links into embed links', () => {
    expect(videoSource('https://www.youtube.com/watch?v=abc123&t=10')?.src).toBe('https://www.youtube.com/embed/abc123');
    expect(videoSource('https://youtu.be/abc123?si=x')?.src).toBe('https://www.youtube.com/embed/abc123');
    expect(videoSource('https://youtube.com/shorts/xyz')?.src).toBe('https://www.youtube.com/embed/xyz');
    expect(videoSource('https://m.youtube.com/watch?v=q1')?.src).toBe('https://www.youtube.com/embed/q1');
    expect(videoSource('https://vimeo.com/123456')?.src).toBe('https://player.vimeo.com/video/123456');
    expect(videoSource('https://drive.google.com/file/d/FILEID/view?usp=sharing')?.src).toBe('https://drive.google.com/file/d/FILEID/preview');
  });

  it('keeps other links and handles empty values', () => {
    expect(videoSource('https://example.com/player/1')).toEqual({ kind: 'embed', src: 'https://example.com/player/1' });
    expect(videoSource('')).toBeNull();
    expect(videoSource(null)).toBeNull();
  });
});

describe('localDateTimeToIso', () => {
  it('sends the local time with its zone', () => {
    const iso = localDateTimeToIso('2026-12-28T10:00');
    expect(iso).toBe(new Date('2026-12-28T10:00').toISOString());
    expect(iso?.endsWith('Z')).toBe(true);
  });
  it('drops empty or broken values', () => {
    expect(localDateTimeToIso('')).toBeUndefined();
    expect(localDateTimeToIso('soon')).toBeUndefined();
  });
});

describe('assignmentDueState', () => {
  const now = new Date('2026-12-27T12:00:00Z');
  it('reads the deadline when nothing is submitted', () => {
    expect(assignmentDueState(null, null, now)).toBe('no_deadline');
    expect(assignmentDueState('2026-12-26T12:00:00Z', null, now)).toBe('overdue');
    expect(assignmentDueState('2026-12-28T12:00:00Z', null, now)).toBe('due_soon');
    expect(assignmentDueState('2027-01-10T12:00:00Z', null, now)).toBe('open');
  });
  it('marks late and graded work', () => {
    expect(assignmentDueState('2026-12-26T12:00:00Z', { status: 'submitted', submitted_at: '2026-12-26T13:00:00Z' }, now)).toBe('late');
    expect(assignmentDueState('2026-12-26T12:00:00Z', { status: 'submitted', submitted_at: '2026-12-26T11:00:00Z' }, now)).toBe('submitted');
    expect(assignmentDueState('2026-12-26T12:00:00Z', { status: 'graded', submitted_at: '2026-12-26T13:00:00Z' }, now)).toBe('graded');
  });
});

describe('buildSubmissionPayload', () => {
  const saved = {
    submission_text: 'old answer',
    attachment_url: 'https://x/a.pdf',
    submission_files: [{ title: 'a.pdf', url: 'https://x/a.pdf', file_type: 'pdf' }],
  };
  it('keeps saved files when only the text changes', () => {
    expect(buildSubmissionPayload({ submission_text: 'new answer' }, saved)).toEqual({
      submission_text: 'new answer',
      attachment_url: 'https://x/a.pdf',
      submission_files: [{ title: 'a.pdf', url: 'https://x/a.pdf', file_type: 'pdf' }],
    });
  });
  it('keeps saved text when only files change, and skips empty file rows', () => {
    const payload = buildSubmissionPayload(
      { submission_files: [{ title: 'b.pdf', url: 'https://x/b.pdf', file_type: 'pdf' }, { title: '', url: '', file_type: 'pdf' }] },
      saved,
    );
    expect(payload.submission_text).toBe('old answer');
    expect(payload.attachment_url).toBe('https://x/b.pdf');
    expect(payload.submission_files).toHaveLength(1);
  });
  it('resubmitting untouched sends the saved work again', () => {
    expect(buildSubmissionPayload(undefined, saved).submission_text).toBe('old answer');
    expect(buildSubmissionPayload(undefined, null)).toEqual({ submission_text: undefined, attachment_url: undefined, submission_files: [] });
  });
});

describe('small helpers', () => {
  it('clamps percentages', () => {
    expect(clampPercent(140)).toBe(100);
    expect(clampPercent(-3)).toBe(0);
    expect(clampPercent('nope')).toBe(0);
    expect(clampPercent(42.5)).toBe(42.5);
  });
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('—');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(750)).toBe('12m 30s');
    expect(formatDuration(600)).toBe('10m');
    expect(formatDuration(3900)).toBe('1h 05m');
  });
  it('puts new items at the end', () => {
    expect(nextDisplayOrder([])).toBe(1);
    expect(nextDisplayOrder([{ display_order: 1 }, { display_order: 1 }, { display_order: 3 }])).toBe(4);
  });
});

describe('private submission files', () => {
  it('sends the storage path and never uses a signed link as the attachment', () => {
    const payload = buildSubmissionPayload(
      { submission_files: [{ title: 'a.pdf', url: 'https://signed/a?token=1', file_type: 'pdf', storage_path: 's/stu/a.pdf' }] },
      null,
    );
    expect(payload.submission_files).toEqual([{ title: 'a.pdf', url: 'https://signed/a?token=1', file_type: 'pdf', storage_path: 's/stu/a.pdf' }]);
    expect(payload.attachment_url).toBeUndefined();
  });
  it('keeps a saved private file even when its link could not be signed', () => {
    const payload = buildSubmissionPayload({ submission_text: 'x' }, {
      submission_files: [{ title: 'a.pdf', url: '', file_type: 'pdf', storage_path: 's/stu/a.pdf' }],
    });
    expect(payload.submission_files).toHaveLength(1);
  });
  it('still uses the first public file of an old submission as the attachment', () => {
    const payload = buildSubmissionPayload(undefined, {
      submission_files: [
        { title: 'new', url: 'https://signed/n', storage_path: 's/stu/n.pdf' },
        { title: 'old', url: 'https://public/o.pdf' },
      ],
    });
    expect(payload.attachment_url).toBe('https://public/o.pdf');
  });
});

describe('marking helpers', () => {
  const rows = [
    { id: 1, status: 'submitted', is_late: false },
    { id: 2, status: 'graded', is_late: true },
    { id: 3, status: 'returned', is_late: false },
    { id: 4, status: 'submitted', is_late: true },
  ];
  it('filters by marked / not marked / late', () => {
    expect(filterGradingRows(rows, 'all').map((row) => row.id)).toEqual([1, 2, 3, 4]);
    expect(filterGradingRows(rows, 'graded').map((row) => row.id)).toEqual([2, 3]);
    expect(filterGradingRows(rows, 'ungraded').map((row) => row.id)).toEqual([1, 4]);
    expect(filterGradingRows(rows, 'late').map((row) => row.id)).toEqual([2, 4]);
  });
  it('accepts marks from 0 to the maximum only', () => {
    expect(parseScore('8.5', 10)).toEqual({ score: 8.5 });
    expect(parseScore('0', 10)).toEqual({ score: 0 });
    expect(parseScore('', 10).error).toBe('Enter the marks.');
    expect(parseScore('abc', 10).error).toBe('Marks must be a number.');
    expect(parseScore('11', 10).error).toBe('Marks must be between 0 and 10.');
    expect(parseScore('-1', 10).error).toBe('Marks must be between 0 and 10.');
  });
});

describe('edit form helpers', () => {
  it('turns a saved due time back into the datetime-local value it came from', () => {
    const iso = localDateTimeToIso('2026-12-28T10:05');
    expect(isoToLocalDateTimeInput(iso)).toBe('2026-12-28T10:05');
    expect(isoToLocalDateTimeInput(null)).toBe('');
    expect(isoToLocalDateTimeInput('not a date')).toBe('');
  });
  it('delete messages name the item and what goes with it', () => {
    expect(courseDeleteMessage({ title: 'Physics', module_count: 2, lesson_count: 1, assignment_count: 0 })).toContain(
      '"Physics" will be removed for everyone, together with its 2 modules, 1 lesson and 0 assignments',
    );
    expect(moduleDeleteMessage({ title: 'Unit 1', lessons: [1, 2] })).toContain('together with its 2 lessons');
    expect(moduleDeleteMessage({ title: 'Unit 1', lessons: [] })).toContain('Module "Unit 1" will be removed.');
    expect(lessonDeleteMessage({ title: 'Motion', resources: [1] })).toContain('with its 1 resource');
    expect(assignmentDeleteMessage({ title: 'HW', submission_count: 3 })).toContain('Its 3 student submissions and marks');
  });
});

describe('videoSource refuses unsafe links', () => {
  it('never plays javascript: or data: links', () => {
    expect(videoSource('javascript:alert(1)')).toBeNull();
    expect(videoSource(' JavaScript:alert(document.cookie)')).toBeNull();
    expect(videoSource('data:text/html,<script>alert(1)</script>')).toBeNull();
  });
});
