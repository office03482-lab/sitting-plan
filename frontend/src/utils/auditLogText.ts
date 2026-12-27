import type { PlatformAuditLog } from '@types';

/** Plain-English text for the Audit Logs page, built from the raw log rows. */

const AREA_LABELS: Record<string, string> = {
  account_security: 'Accounts & security',
  attendance: 'Attendance',
  edupay: 'Fees',
  leaves: 'Leaves',
  lms: 'Learning Hub',
  offline_exams: 'Offline exams',
  online_tests: 'Online tests',
  platform: 'Platform',
  platform_control_plane: 'Platform',
  school_self_service: 'School settings',
  staff: 'Staff',
  students: 'Students',
  timetable: 'Time table',
  hostels: 'Hostel',
  inventory: 'Inventory',
  analytics: 'Analytics (automatic)',
};

const VERB_LABELS: Record<string, string> = {
  soft_deleted: 'deleted',
  force_logout: 'logged out by admin',
};

const SUBJECT_KEYS = ['entity_name', 'title', 'school_name', 'full_name', 'name', 'username'] as const;
const HIDDEN_DETAIL_KEYS = new Set(['action_label', 'entity_type', 'is_active', 'display_order', 'severity']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AuditTone = 'created' | 'updated' | 'removed' | 'security' | 'other';

function humanize(value: string): string {
  const text = value.replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function singular(word: string): string {
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ses') || word.endsWith('ss') || word.endsWith('ics')) return word;
  return word.endsWith('s') ? word.slice(0, -1) : word;
}

export function areaLabel(moduleKey?: string | null): string {
  if (!moduleKey) return 'General';
  return AREA_LABELS[moduleKey] || humanize(moduleKey);
}

/** "online_tests.test_questions.updated" -> "Test question updated". */
export function describeAction(log: Pick<PlatformAuditLog, 'action' | 'payload'>): string {
  const label = log.payload?.action_label;
  if (typeof label === 'string' && label.trim()) return label.trim();

  const parts = String(log.action || '').split('.').filter(Boolean);
  if (!parts.length) return 'Activity';
  if (parts.length === 1) return humanize(parts[0]);

  const verbKey = parts[parts.length - 1];
  const verb = VERB_LABELS[verbKey] || verbKey.replace(/_/g, ' ');
  // The first part is the area (shown separately); the middle parts name the record.
  const nounParts = parts.length > 2 ? parts.slice(1, -1) : [];
  if (!nounParts.length) {
    // e.g. "account.created", "online_tests.test_created"
    return parts.length === 2 && parts[0].includes('_') ? humanize(verbKey) : humanize(`${parts[0]} ${verb}`);
  }
  const noun = nounParts
    .map((part) => part.split('_').map((word, index, words) => (index === words.length - 1 ? singular(word) : word)).join(' '))
    .join(' ');
  return humanize(`${noun} ${verb}`);
}

export function actionTone(action: string): AuditTone {
  const verb = String(action || '').split('.').pop() || '';
  if (/(created|added|published|started|approved|completed)$/.test(verb)) return 'created';
  if (/(deleted|removed|cancelled|rejected|deactivated|revoked)$/.test(verb)) return 'removed';
  if (/(password|reset|logout|login|locked|unlocked|mfa|code)/.test(action)) return 'security';
  if (/(updated|changed|saved|edited|moved|assigned)$/.test(verb)) return 'updated';
  return 'other';
}

/** The person or record the action was about, if the log names one. */
export function auditSubject(log: Pick<PlatformAuditLog, 'payload'>): string | null {
  for (const key of SUBJECT_KEYS) {
    const value = log.payload?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function formatValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    const items = value.map((item) => formatValue(item)).filter(Boolean);
    return items.length ? items.join(', ') : null;
  }
  if (typeof value === 'object') return null;
  const text = String(value).trim();
  if (!text || text === 'None' || text === 'null' || UUID_PATTERN.test(text)) return null;
  return text.replace(/_/g, ' ');
}

/** Readable "label: value" pairs from the log details, without ids. */
export function auditDetails(log: Pick<PlatformAuditLog, 'payload'>): Array<{ label: string; value: string }> {
  const subjectKey = SUBJECT_KEYS.find((key) => typeof log.payload?.[key] === 'string' && String(log.payload?.[key]).trim());
  return Object.entries(log.payload || {})
    .filter(([key]) => key !== subjectKey && !HIDDEN_DETAIL_KEYS.has(key) && key !== 'id' && !key.endsWith('_id'))
    .map(([key, value]) => ({ label: humanize(key), value: formatValue(value) }))
    .filter((item): item is { label: string; value: string } => Boolean(item.value));
}
