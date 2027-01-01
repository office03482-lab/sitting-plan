export const COMPLAINTS_PATH = '/complaints';
export const COMPLAINTS_ADMIN_PATH = '/complaints/admin';
export const COMPLAINTS_STAFF_PATH = '/complaints/staff';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_TITLE_LENGTH = 160;
export const MAX_DESCRIPTION_LENGTH = 5000;
export const MAX_MESSAGE_LENGTH = 3000;
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

export const TICKET_TYPE_LABELS: Record<string, string> = {
  complaint: 'Complaint',
  suggestion: 'Suggestion',
};

export const STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
  submitted: 'Submitted',
  under_review: 'Under Review',
  accepted: 'Accepted',
  rejected: 'Rejected',
  implemented: 'Implemented',
};

export const CATEGORY_LABELS: Record<string, string> = {
  academic: 'Academic',
  examination: 'Examination',
  fees: 'Fees',
  transport: 'Transport',
  hostel: 'Hostel',
  library: 'Library',
  facilities: 'Facilities',
  staff_behaviour: 'Staff behaviour',
  safety: 'Safety',
  events: 'Events',
  administration: 'Administration',
  other: 'Other',
};

export const PRIORITY_LABELS: Record<string, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export const TICKET_TYPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'complaint', label: 'Complaint' },
  { value: 'suggestion', label: 'Suggestion' },
];

export const PRIORITY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

export const COMPLAINT_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];

export const SUGGESTION_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'submitted', label: 'Submitted' },
  { value: 'under_review', label: 'Under Review' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'implemented', label: 'Implemented' },
];

export const ALL_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  ...COMPLAINT_STATUS_OPTIONS,
  ...SUGGESTION_STATUS_OPTIONS,
];

export const ALLOWED_MIME_TYPES: string[] = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

export const ATTACHMENT_ACCEPT =
  '.pdf,.png,.jpg,.jpeg,.webp,.txt,.doc,.docx,application/pdf,image/png,image/jpeg,image/webp,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const ROLE_LABELS: Record<string, string> = {
  student: 'Student',
  parent: 'Parent',
  teacher: 'Teacher',
  staff: 'Staff',
  store_manager: 'Store manager',
  school_admin: 'School admin',
  platform_admin: 'Platform admin',
  admin: 'Admin',
};

export const AUTHOR_TYPE_LABELS: Record<string, string> = {
  submitter: 'Submitter',
  staff: 'Staff',
  admin: 'Administration',
};
