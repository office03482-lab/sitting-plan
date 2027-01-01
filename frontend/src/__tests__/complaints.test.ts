import { describe, expect, it } from 'vitest';

import {
  ALL_STATUS_OPTIONS,
  COMPLAINTS_ADMIN_PATH,
  COMPLAINTS_PATH,
  COMPLAINTS_STAFF_PATH,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from '@/modules/complaints/constants';
import {
  attachmentFileNameFromDisposition,
  authorTypeLabel,
  categoryLabel,
  categoryOptionsForType,
  extractErrorMessage,
  formatBytes,
  messageAttachmentCount,
  priorityBadgeClass,
  priorityLabel,
  roleLabel,
  statusBadgeClass,
  statusLabel,
  ticketTypeLabel,
  timeAgoLabel,
  truncateText,
  typeBadgeClass,
  validateAttachmentFiles,
} from '@/modules/complaints/utils';

const file = (name: string, type: string, size: number) => ({ name, type, size }) as File;

describe('complaint labels and options', () => {
  it('exposes the expected routes and status options', () => {
    expect(COMPLAINTS_PATH).toBe('/complaints');
    expect(COMPLAINTS_ADMIN_PATH).toBe('/complaints/admin');
    expect(COMPLAINTS_STAFF_PATH).toBe('/complaints/staff');
    expect(ALL_STATUS_OPTIONS.map((option) => option.value)).toEqual([
      'open',
      'in_progress',
      'resolved',
      'closed',
      'submitted',
      'under_review',
      'accepted',
      'rejected',
      'implemented',
    ]);
  });

  it('maps ticket, status, priority, category and role labels with fallbacks', () => {
    expect(ticketTypeLabel('complaint')).toBe('Complaint');
    expect(ticketTypeLabel('suggestion')).toBe('Suggestion');
    expect(ticketTypeLabel('')).toBe('Ticket');
    expect(statusLabel('in_progress')).toBe('In Progress');
    expect(statusLabel('under_review')).toBe('Under Review');
    expect(statusLabel('')).toBe('Unknown');
    expect(priorityLabel('urgent')).toBe('Urgent');
    expect(priorityLabel('')).toBe('Medium');
    expect(categoryLabel('staff_behaviour')).toBe('Staff behaviour');
    expect(categoryLabel('')).toBe('Other');
    expect(roleLabel('teacher')).toBe('Teacher');
    expect(roleLabel('managed_teacher')).toBe('Staff');
    expect(roleLabel('')).toBe('User');
    expect(authorTypeLabel('admin')).toBe('Administration');
    expect(authorTypeLabel('unknown')).toBe('Participant');
  });

  it('builds category options for a ticket type with union fallback', () => {
    const map = {
      complaint: ['academic', 'fees'],
      suggestion: ['events', 'facilities'],
    };
    expect(categoryOptionsForType(map, 'complaint')).toEqual(['academic', 'fees']);
    expect(categoryOptionsForType(map, 'suggestion')).toEqual(['events', 'facilities']);
    expect(categoryOptionsForType(map, 'missing')).toEqual(['academic', 'fees', 'events', 'facilities']);
    expect(categoryOptionsForType(null, 'complaint')).toEqual([]);
  });

  it('returns semantic badge classes for known and unknown values', () => {
    expect(statusBadgeClass('open')).toContain('sky');
    expect(statusBadgeClass('in_progress')).toContain('amber');
    expect(statusBadgeClass('resolved')).toContain('emerald');
    expect(statusBadgeClass('closed')).toContain('slate');
    expect(statusBadgeClass('bogus')).toBe(statusBadgeClass('closed'));
    expect(priorityBadgeClass('urgent')).toContain('rose');
    expect(priorityBadgeClass('high')).toContain('orange');
    expect(priorityBadgeClass('medium')).toContain('indigo');
    expect(priorityBadgeClass('low')).toContain('slate');
    expect(priorityBadgeClass('bogus')).toBe(priorityBadgeClass('low'));
    expect(typeBadgeClass('suggestion')).toContain('violet');
    expect(typeBadgeClass('complaint')).toContain('blue');
  });
});

describe('complaint attachment validation', () => {
  it('accepts supported files within limits', () => {
    expect(validateAttachmentFiles([file('a.pdf', 'application/pdf', 1024)], 0)).toBeNull();
  });

  it('rejects too many files', () => {
    const files = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, index) =>
      file(`f${index}.png`, 'image/png', 100)
    );
    expect(validateAttachmentFiles(files, 0)).toMatch(/at most/i);
    expect(validateAttachmentFiles([file('a.png', 'image/png', 100)], MAX_ATTACHMENTS)).toMatch(/at most/i);
  });

  it('rejects unsupported, empty and oversized files', () => {
    expect(validateAttachmentFiles([file('a.exe', 'application/x-msdownload', 100)], 0)).toMatch(/not a supported/i);
    expect(validateAttachmentFiles([file('a.pdf', 'application/pdf', 0)], 0)).toMatch(/empty/i);
    expect(validateAttachmentFiles([file('a.pdf', 'application/pdf', MAX_ATTACHMENT_BYTES + 1)], 0)).toMatch(
      /larger than/i
    );
  });
});

describe('complaint formatting helpers', () => {
  it('formats bytes for display', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('truncates long text and keeps short text intact', () => {
    expect(truncateText('short', 10)).toBe('short');
    expect(truncateText('this is long', 8)).toBe('this is…');
    expect(truncateText('anything', 0)).toBe('');
    expect(truncateText(null, 5)).toBe('');
  });

  it('formats relative times with safe fallbacks', () => {
    const now = new Date('2027-01-01T12:00:00.000Z').getTime();
    expect(timeAgoLabel(null, now)).toBe('');
    expect(timeAgoLabel('invalid', now)).toBe('');
    expect(timeAgoLabel('2027-01-01T11:59:40.000Z', now)).toBe('Just now');
    expect(timeAgoLabel('2027-01-01T11:30:00.000Z', now)).toBe('30m ago');
    expect(timeAgoLabel('2027-01-01T09:00:00.000Z', now)).toBe('3h ago');
    expect(timeAgoLabel('2026-12-30T12:00:00.000Z', now)).toBe('2d ago');
  });

  it('extracts FastAPI error details', () => {
    expect(extractErrorMessage({ response: { data: { detail: 'Not allowed' } } }, 'fallback')).toBe('Not allowed');
    expect(extractErrorMessage({ response: { data: { detail: [{ msg: 'Bad title' }] } } }, 'fallback')).toBe(
      'Bad title'
    );
    expect(extractErrorMessage(new Error('boom'), 'fallback')).toBe('fallback');
  });

  it('parses RFC5987 and quoted content-disposition filenames', () => {
    expect(
      attachmentFileNameFromDisposition(
        "attachment; filename*=UTF-8''report%20final.pdf; filename=\"fallback.pdf\"",
        'fallback.pdf'
      )
    ).toBe('report final.pdf');
    expect(attachmentFileNameFromDisposition('attachment; filename="notes.txt"', 'fallback.txt')).toBe('notes.txt');
    expect(attachmentFileNameFromDisposition('attachment', 'photo.png')).toBe('photo.png');
    expect(attachmentFileNameFromDisposition(null, '')).toBe('attachment');
  });

  it('counts unique attachments across ticket and messages', () => {
    const ticketAttachments = [
      { id: 'a1' },
      { id: 'a2' },
    ] as unknown as Parameters<typeof messageAttachmentCount>[0];
    const messageAttachments = [
      { id: 'a2' },
      { id: 'a3' },
    ] as unknown as Parameters<typeof messageAttachmentCount>[1];
    expect(messageAttachmentCount(ticketAttachments, messageAttachments)).toBe(3);
    expect(messageAttachmentCount([], [])).toBe(0);
  });
});
