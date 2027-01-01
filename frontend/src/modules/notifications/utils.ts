import {
  AUDIT_ACTION_LABELS,
  CATEGORY_BADGE_CLASSES,
  CATEGORY_LABELS,
  MAX_ACTION_URL_LENGTH,
  MAX_AUDIENCE_USERS,
  PRIORITY_BADGE_CLASSES,
  PRIORITY_LABELS,
  ROLE_LABELS,
  SCOPE_LABELS,
  STATUS_BADGE_CLASSES,
  STATUS_LABELS,
} from './constants';
import type { Audience, AudienceScope } from './types';

export const categoryLabel = (value?: string | null): string =>
  CATEGORY_LABELS[String(value || 'general')] || 'General';

export const categoryBadgeClass = (value?: string | null): string =>
  CATEGORY_BADGE_CLASSES[String(value || 'general')] || CATEGORY_BADGE_CLASSES.general;

export const priorityLabel = (value?: string | null): string =>
  PRIORITY_LABELS[String(value || 'normal')] || 'Normal';

export const priorityBadgeClass = (value?: string | null): string =>
  PRIORITY_BADGE_CLASSES[String(value || 'normal')] || PRIORITY_BADGE_CLASSES.normal;

export const statusLabel = (value?: string | null): string =>
  STATUS_LABELS[String(value || 'draft')] || 'Draft';

export const statusBadgeClass = (value?: string | null): string =>
  STATUS_BADGE_CLASSES[String(value || 'draft')] || STATUS_BADGE_CLASSES.draft;

export const scopeLabel = (value?: string | null): string =>
  SCOPE_LABELS[String(value || 'school')] || SCOPE_LABELS.school;

export const roleLabel = (value?: string | null): string =>
  ROLE_LABELS[String(value || '')] || String(value || '');

export const auditActionLabel = (value?: string | null): string =>
  AUDIT_ACTION_LABELS[String(value || '')] || String(value || '');

export const isUrgentPriority = (priority?: string | null): boolean =>
  priority === 'high' || priority === 'urgent';

export const parseIdList = (raw: string): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  String(raw || '')
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const key = part.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      result.push(part);
    });
  return result;
};

export const normalizeSelection = (values: string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  (values || []).forEach((value) => {
    const trimmed = String(value || '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(trimmed);
  });
  return result;
};

export const normalizeAudience = (audience?: Partial<Audience> | null): Audience => {
  const scope = String(audience?.scope || 'school');
  const allowed: AudienceScope[] = ['school', 'roles', 'batches', 'users'];
  const safeScope = allowed.includes(scope as AudienceScope) ? (scope as AudienceScope) : 'school';
  return {
    scope: safeScope,
    roles: safeScope === 'roles' ? normalizeSelection(audience?.roles || []) : [],
    batch_ids: safeScope === 'batches' ? normalizeSelection(audience?.batch_ids || []) : [],
    profile_ids: safeScope === 'users' ? normalizeSelection(audience?.profile_ids || []) : [],
  };
};

export const validateAudienceForSubmit = (audience?: Partial<Audience> | null): string | null => {
  const normalized = normalizeAudience(audience);
  if (normalized.scope === 'roles' && normalized.roles.length === 0) {
    return 'Choose at least one role for this notification';
  }
  if (normalized.scope === 'batches' && normalized.batch_ids.length === 0) {
    return 'Choose at least one batch for this notification';
  }
  if (normalized.scope === 'users') {
    if (normalized.profile_ids.length === 0) {
      return 'Add at least one user for this notification';
    }
    if (normalized.profile_ids.length > MAX_AUDIENCE_USERS) {
      return `You can target at most ${MAX_AUDIENCE_USERS} specific users at once`;
    }
  }
  return null;
};

export const isSafeActionUrl = (raw?: string | null): boolean => {
  const value = String(raw || '').trim();
  if (!value) return true;
  if (value.length > MAX_ACTION_URL_LENGTH) return false;
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

export const safeActionUrl = (raw?: string | null): string | null => {
  const value = String(raw || '').trim();
  return value && isSafeActionUrl(value) ? value : null;
};

export const openActionUrl = (raw?: string | null): void => {
  const value = safeActionUrl(raw);
  if (!value || typeof window === 'undefined') return;
  if (value.startsWith('/')) {
    window.location.assign(value);
    return;
  }
  window.open(value, '_blank', 'noopener,noreferrer');
};

export const truncateText = (value: string, maxLength: number): string => {
  const text = String(value || '');
  if (text.length <= maxLength) return text;
  if (maxLength <= 1) return text.slice(0, Math.max(0, maxLength));
  return `${text.slice(0, maxLength - 1)}…`;
};

export const timeAgoLabel = (value?: string | null, nowMs: number = Date.now()): string => {
  if (!value) return '';
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '';
  const diffSeconds = Math.round((nowMs - then) / 1000);
  if (diffSeconds < 45) return 'Just now';
  const minutes = Math.round(diffSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  const date = new Date(then);
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export const formatDateTime = (value?: string | null): string => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const audienceSummary = (
  audience?: Partial<Audience> | null,
  batchNames?: Record<string, string>
): string => {
  const normalized = normalizeAudience(audience);
  if (normalized.scope === 'school') return SCOPE_LABELS.school;
  if (normalized.scope === 'roles') {
    if (normalized.roles.length === 0) return 'No roles selected';
    return normalized.roles.map(roleLabel).join(', ');
  }
  if (normalized.scope === 'batches') {
    if (normalized.batch_ids.length === 0) return 'No batches selected';
    return normalized.batch_ids
      .map((id) => batchNames?.[id] || `Batch ${id.slice(0, 8)}`)
      .join(', ');
  }
  if (normalized.profile_ids.length === 0) return 'No people selected';
  if (normalized.profile_ids.length === 1) return '1 selected person';
  return `${normalized.profile_ids.length} selected people`;
};

export const deviceLabel = (userAgent?: string | null): string => {
  const ua = String(userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : ''));
  if (/android/i.test(ua)) return 'Android device';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iOS device';
  if (/windows/i.test(ua)) return 'Windows desktop';
  if (/mac os|macintosh/i.test(ua)) return 'Mac desktop';
  if (/linux/i.test(ua)) return 'Linux desktop';
  return 'This browser';
};

export const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = `${base64String}${padding}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = typeof atob === 'function' ? atob(base64) : '';
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
};

export const extractErrorMessage = (error: unknown, fallback: string): string => {
  const candidate = error as {
    response?: { data?: { detail?: unknown } };
    message?: string;
  } | null;
  const detail = candidate?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: string } | null;
    if (first && typeof first.msg === 'string' && first.msg.trim()) return first.msg;
  }
  return fallback;
};
