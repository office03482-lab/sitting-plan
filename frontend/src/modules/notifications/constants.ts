import type { NotificationCategory, NotificationPriority } from './types';

export const MAX_TITLE_LENGTH = 160;
export const MAX_BODY_LENGTH = 5000;
export const MAX_ACTION_URL_LENGTH = 500;
export const MAX_TEMPLATE_NAME_LENGTH = 80;
export const MAX_AUDIENCE_USERS = 2000;
export const UNREAD_POLL_INTERVAL_MS = 30000;
export const SERVICE_WORKER_PATH = '/notification-sw.js';
export const SERVICE_WORKER_SCOPE = '/';
export const PUSH_ENABLED_STORAGE_KEY = 'notification_push_enabled';
export const DEFAULT_ACTION_URL = '/notifications';

export const INBOX_PATH = '/notifications';
export const ADMIN_PATH = '/notifications/admin';

export const CATEGORIES: NotificationCategory[] = [
  'general',
  'academic',
  'attendance',
  'exams',
  'fees',
  'events',
  'emergency',
];

export const PRIORITIES: NotificationPriority[] = ['normal', 'high', 'urgent'];

export const CAMPAIGN_STATUSES = [
  'draft',
  'scheduled',
  'publishing',
  'published',
  'failed',
  'cancelled',
] as const;

export const AUDIENCE_SCOPES = ['school', 'roles', 'batches', 'users'] as const;

export const TARGET_ROLES = [
  'school_admin',
  'teacher',
  'staff',
  'store_manager',
  'viewer',
  'student',
  'parent',
] as const;

export const CATEGORY_LABELS: Record<string, string> = {
  general: 'General',
  academic: 'Academic',
  attendance: 'Attendance',
  exams: 'Exams',
  fees: 'Fees',
  events: 'Events',
  emergency: 'Emergency',
};

export const CATEGORY_BADGE_CLASSES: Record<string, string> = {
  general: 'bg-slate-100 text-slate-700',
  academic: 'bg-indigo-100 text-indigo-700',
  attendance: 'bg-teal-100 text-teal-700',
  exams: 'bg-violet-100 text-violet-700',
  fees: 'bg-amber-100 text-amber-800',
  events: 'bg-sky-100 text-sky-700',
  emergency: 'bg-rose-100 text-rose-700',
};

export const PRIORITY_LABELS: Record<string, string> = {
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export const PRIORITY_BADGE_CLASSES: Record<string, string> = {
  normal: 'bg-slate-100 text-slate-600',
  high: 'bg-orange-100 text-orange-700',
  urgent: 'bg-rose-100 text-rose-700',
};

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  publishing: 'Publishing',
  published: 'Published',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const STATUS_BADGE_CLASSES: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  scheduled: 'bg-sky-100 text-sky-700',
  publishing: 'bg-indigo-100 text-indigo-700',
  published: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-rose-100 text-rose-700',
  cancelled: 'bg-amber-100 text-amber-800',
};

export const SCOPE_LABELS: Record<string, string> = {
  school: 'Everyone in the school',
  roles: 'Selected roles',
  batches: 'Selected batches (students and parents)',
  users: 'Specific people',
};

export const ROLE_LABELS: Record<string, string> = {
  platform_admin: 'Platform admin',
  school_admin: 'School admin',
  teacher: 'Teacher',
  staff: 'Staff',
  store_manager: 'Store manager',
  viewer: 'Viewer',
  student: 'Student',
  parent: 'Parent',
};

export const EVENT_TYPE_LABELS: Record<string, string> = {
  'fee.reminder': 'Fee reminder',
  'attendance.absent': 'Absent student',
  'exam.published': 'Exam published',
  'meeting.scheduled': 'Meeting scheduled',
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'campaign.created': 'Notification created',
  'campaign.updated': 'Notification updated',
  'campaign.published': 'Notification published',
  'campaign.cancelled': 'Notification cancelled',
  'campaign.retried': 'Push delivery retried',
  'template.created': 'Template created',
  'template.updated': 'Template updated',
};
