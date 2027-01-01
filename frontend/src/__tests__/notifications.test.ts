import { describe, expect, it } from 'vitest';

import {
  AUDIT_ACTION_LABELS,
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  SCOPE_LABELS,
  STATUS_LABELS,
  TARGET_ROLES,
} from '@/modules/notifications/constants';
import type { Audience } from '@/modules/notifications/types';
import {
  audienceSummary,
  auditActionLabel,
  categoryBadgeClass,
  categoryLabel,
  deviceLabel,
  extractErrorMessage,
  formatDateTime,
  isSafeActionUrl,
  isUrgentPriority,
  normalizeAudience,
  normalizeSelection,
  parseIdList,
  priorityBadgeClass,
  priorityLabel,
  roleLabel,
  safeActionUrl,
  scopeLabel,
  statusBadgeClass,
  statusLabel,
  timeAgoLabel,
  truncateText,
  urlBase64ToUint8Array,
  validateAudienceForSubmit,
} from '@/modules/notifications/utils';

describe('notification labels', () => {
  it('maps categories, priorities, statuses and scopes with safe fallbacks', () => {
    expect(categoryLabel('fees')).toBe(CATEGORY_LABELS.fees);
    expect(categoryLabel(undefined)).toBe('General');
    expect(categoryLabel('unknown')).toBe('General');
    expect(categoryBadgeClass('emergency')).toContain('rose');
    expect(categoryBadgeClass('unknown')).toBe(categoryBadgeClass('general'));

    expect(priorityLabel('urgent')).toBe(PRIORITY_LABELS.urgent);
    expect(priorityLabel('')).toBe('Normal');
    expect(priorityBadgeClass('high')).toBe(priorityBadgeClass('high'));
    expect(priorityBadgeClass('nope')).toBe(priorityBadgeClass('normal'));

    expect(statusLabel('published')).toBe(STATUS_LABELS.published);
    expect(statusLabel('bogus')).toBe('Draft');
    expect(statusBadgeClass('failed')).toContain('rose');
    expect(statusBadgeClass('bogus')).toBe(statusBadgeClass('draft'));

    expect(scopeLabel('batches')).toBe(SCOPE_LABELS.batches);
    expect(scopeLabel('bogus')).toBe(SCOPE_LABELS.school);
    expect(roleLabel('teacher')).toBe('Teacher');
    expect(roleLabel('custom_role')).toBe('custom_role');
    expect(auditActionLabel('campaign.published')).toBe(AUDIT_ACTION_LABELS['campaign.published']);
    expect(auditActionLabel('unknown.action')).toBe('unknown.action');
  });

  it('flags urgent priorities and exposes target roles', () => {
    expect(isUrgentPriority('urgent')).toBe(true);
    expect(isUrgentPriority('high')).toBe(true);
    expect(isUrgentPriority('normal')).toBe(false);
    expect(isUrgentPriority(null)).toBe(false);
    expect(TARGET_ROLES).toContain('student');
    expect(TARGET_ROLES).toContain('parent');
  });
});

describe('audience helpers', () => {
  it('parses, trims and de-duplicates id lists ignoring case', () => {
    expect(parseIdList(' A1, a1\nB2; ; c3 ')).toEqual(['A1', 'B2', 'c3']);
    expect(parseIdList('')).toEqual([]);
    expect(normalizeSelection([' x ', 'X', 'y', ''])).toEqual(['x', 'y']);
  });

  it('normalizes audience per scope so irrelevant fields are cleared', () => {
    const input: Partial<Audience> = {
      scope: 'roles',
      roles: ['teacher', 'Teacher'],
      batch_ids: ['b1'],
      profile_ids: ['p1'],
    };
    expect(normalizeAudience(input)).toEqual({ scope: 'roles', roles: ['teacher'], batch_ids: [], profile_ids: [] });
    expect(normalizeAudience({ scope: 'batches', batch_ids: ['b1', 'b1'] })).toEqual({
      scope: 'batches', roles: [], batch_ids: ['b1'], profile_ids: [],
    });
    expect(normalizeAudience({ scope: 'users', profile_ids: ['p2'] })).toEqual({
      scope: 'users', roles: [], batch_ids: [], profile_ids: ['p2'],
    });
    expect(normalizeAudience({ scope: 'mystery' as never, roles: ['x'], profile_ids: ['p'] })).toEqual({
      scope: 'school', roles: [], batch_ids: [], profile_ids: [],
    });
    expect(normalizeAudience(null)).toEqual({ scope: 'school', roles: [], batch_ids: [], profile_ids: [] });
  });

  it('validates required selections for scoped audiences', () => {
    expect(validateAudienceForSubmit({ scope: 'school' })).toBeNull();
    expect(validateAudienceForSubmit({ scope: 'roles', roles: [] })).toMatch(/role/i);
    expect(validateAudienceForSubmit({ scope: 'roles', roles: ['teacher'] })).toBeNull();
    expect(validateAudienceForSubmit({ scope: 'batches', batch_ids: [] })).toMatch(/batch/i);
    expect(validateAudienceForSubmit({ scope: 'batches', batch_ids: ['b1'] })).toBeNull();
    expect(validateAudienceForSubmit({ scope: 'users', profile_ids: [] })).toMatch(/user/i);
    expect(validateAudienceForSubmit({ scope: 'users', profile_ids: ['p1'] })).toBeNull();
    const tooMany = Array.from({ length: 2001 }, (_, index) => `p${index}`);
    expect(validateAudienceForSubmit({ scope: 'users', profile_ids: tooMany })).toMatch(/2000/);
  });

  it('summarizes audiences for display', () => {
    expect(audienceSummary({ scope: 'school' })).toBe(SCOPE_LABELS.school);
    expect(audienceSummary({ scope: 'roles', roles: ['teacher', 'student'] })).toBe('Teacher, Student');
    expect(audienceSummary({ scope: 'roles', roles: [] })).toBe('No roles selected');
    expect(
      audienceSummary({ scope: 'batches', batch_ids: ['b1', 'b2'] }, { b1: 'Class 10 · A' })
    ).toBe('Class 10 · A, Batch b2');
    expect(audienceSummary({ scope: 'batches', batch_ids: [] })).toBe('No batches selected');
    expect(audienceSummary({ scope: 'users', profile_ids: ['p1'] })).toBe('1 selected person');
    expect(audienceSummary({ scope: 'users', profile_ids: ['p1', 'p2'] })).toBe('2 selected people');
    expect(audienceSummary({ scope: 'users', profile_ids: [] })).toBe('No people selected');
  });
});

describe('links and text helpers', () => {
  it('accepts only relative single-slash paths or https urls', () => {
    expect(isSafeActionUrl('')).toBe(true);
    expect(isSafeActionUrl(null)).toBe(true);
    expect(isSafeActionUrl('/notifications')).toBe(true);
    expect(isSafeActionUrl('/fees?tab=due')).toBe(true);
    expect(isSafeActionUrl('//evil.example')).toBe(false);
    expect(isSafeActionUrl('https://school.example/notice')).toBe(true);
    expect(isSafeActionUrl('http://school.example/notice')).toBe(false);
    expect(isSafeActionUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeActionUrl('relative/path')).toBe(false);
    expect(isSafeActionUrl('/x'.repeat(600))).toBe(false);
    expect(safeActionUrl(' https://school.example ')).toBe('https://school.example');
    expect(safeActionUrl('javascript:alert(1)')).toBeNull();
    expect(safeActionUrl('')).toBeNull();
  });

  it('truncates text with an ellipsis only when needed', () => {
    expect(truncateText('hello', 10)).toBe('hello');
    expect(truncateText('hello world', 8)).toBe('hello w…');
    expect(truncateText('hello', 0)).toBe('');
    expect(truncateText('hello', 1)).toBe('h');
  });

  it('formats relative time labels', () => {
    const now = new Date('2027-01-01T12:00:00.000Z').getTime();
    expect(timeAgoLabel(null, now)).toBe('');
    expect(timeAgoLabel('not-a-date', now)).toBe('');
    expect(timeAgoLabel('2027-01-01T11:59:50.000Z', now)).toBe('Just now');
    expect(timeAgoLabel('2027-01-01T11:55:00.000Z', now)).toBe('5m ago');
    expect(timeAgoLabel('2027-01-01T10:00:00.000Z', now)).toBe('2h ago');
    expect(timeAgoLabel('2026-12-29T12:00:00.000Z', now)).toBe('3d ago');
    expect(timeAgoLabel('2026-12-01T12:00:00.000Z', now)).not.toBe('');
  });

  it('formats date time and device labels without throwing', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('nope')).toBe('');
    expect(formatDateTime('2027-01-01T12:00:00.000Z')).not.toBe('');
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0)')).toBe('Windows desktop');
    expect(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X)')).toBe('Mac desktop');
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 14)')).toBe('Android device');
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toBe('iOS device');
    expect(deviceLabel('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Linux desktop');
    expect(deviceLabel('custom-agent')).toBe('This browser');
  });

  it('extracts fastapi error messages for inline display', () => {
    expect(extractErrorMessage({ response: { data: { detail: 'No access' } } }, 'fallback')).toBe('No access');
    expect(extractErrorMessage({ response: { data: { detail: [{ msg: 'Bad field' }] } } }, 'fallback')).toBe('Bad field');
    expect(extractErrorMessage({ response: { data: { detail: { nope: true } } } }, 'fallback')).toBe('fallback');
    expect(extractErrorMessage(new Error('boom'), 'fallback')).toBe('fallback');
    expect(extractErrorMessage(null, 'fallback')).toBe('fallback');
  });
});

describe('push key decoding', () => {
  it('decodes base64 and base64url VAPID public keys to bytes', () => {
    expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([251, 255]);
    expect(Array.from(urlBase64ToUint8Array('AQIDBA'))).toEqual([1, 2, 3, 4]);
  });
});
