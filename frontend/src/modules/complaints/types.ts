export type TicketType = 'complaint' | 'suggestion';

export type ComplaintStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export type SuggestionStatus = 'submitted' | 'under_review' | 'accepted' | 'rejected' | 'implemented';

export type TicketStatus = ComplaintStatus | SuggestionStatus;

export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface AttachmentInput {
  file_name: string;
  mime_type: string;
  data_base64: string;
}

export interface Attachment {
  id: string;
  ticket_id: string;
  message_id: string | null;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string | null;
  download_url: string;
}

export interface TicketMessage {
  id: string;
  ticket_id?: string;
  author_profile_id: string;
  author_name: string;
  author_role: string;
  author_type: 'submitter' | 'staff' | 'admin' | string;
  body: string;
  created_at: string | null;
  attachments: Attachment[];
}

export interface TicketHistoryItem {
  id: string;
  ticket_id?: string;
  actor_profile_id: string | null;
  actor_name: string;
  actor_role: string;
  action: string;
  from_status: string | null;
  to_status: string | null;
  metadata: Record<string, unknown>;
  created_at: string | null;
}

export interface Ticket {
  id: string;
  school_id?: string;
  ticket_type: TicketType | string;
  reference_no: string;
  title: string;
  description: string;
  category: string;
  priority: TicketPriority | string;
  status: TicketStatus | string;
  status_label: string;
  allowed_next_statuses: string[];
  submitted_by_profile_id: string;
  submitted_by_name: string;
  submitted_by_role: string;
  submitted_by_email: string;
  student_id: string | null;
  student_name: string;
  assigned_to_profile_id: string | null;
  assigned_to_name: string;
  assigned_by_profile_id: string | null;
  assigned_at: string | null;
  last_activity_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  is_overdue: boolean;
  is_active: boolean;
}

export interface TicketDetail extends Ticket {
  messages: TicketMessage[];
  attachments: Attachment[];
  history: TicketHistoryItem[];
}

export interface TicketListResponse {
  items: Ticket[];
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface ComplaintSummary {
  total: number;
  complaints: number;
  suggestions: number;
  unassigned: number;
  overdue: number;
  [status: string]: number;
}

export interface AdminTicketListResponse extends TicketListResponse {
  summary: ComplaintSummary;
}

export interface TicketCreatePayload {
  ticket_type: TicketType;
  title: string;
  description: string;
  category: string;
  priority: TicketPriority;
  student_id?: string | null;
  attachments?: AttachmentInput[];
}

export interface MessageCreatePayload {
  body: string;
  attachments?: AttachmentInput[];
}

export interface ChildOption {
  id: string;
  full_name: string;
}

export interface ComplaintsMeta {
  ticket_types: string[];
  initial_status: Record<string, string>;
  statuses_by_type: Record<string, string[]>;
  transitions: Record<string, Record<string, string[]>>;
  categories_by_type: Record<string, string[]>;
  priorities: string[];
  children: ChildOption[];
  can_manage: boolean;
  staff_permission_active: boolean;
  role_key: string;
  profile_id: string;
  max_attachments: number;
  max_attachment_bytes: number;
  allowed_mime_types: string[];
  overdue_hours: Record<string, number>;
}

export interface MessageCreateResponse {
  message: TicketMessage;
  ticket: Ticket;
}

export interface StaffPermission {
  profile_id: string;
  can_handle: boolean;
  permission_active: boolean;
  granted_by_name: string;
  granted_at: string | null;
  revoked_by_name: string;
  revoked_at: string | null;
  updated_at: string | null;
}

export interface StaffItem extends StaffPermission {
  name: string;
  email: string;
  role_key: string;
  role_label: string;
  active_assigned_count: number;
}

export interface StaffListResponse {
  items: StaffItem[];
}

export interface StaffPermissionResponse {
  permission: StaffPermission;
  unassigned_count: number;
}

export interface MyTicketsParams {
  ticket_type?: string;
  status?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface AdminTicketsParams {
  ticket_type?: string;
  status?: string;
  category?: string;
  priority?: string;
  role?: string;
  assigned_to?: string;
  unassigned?: boolean;
  overdue?: boolean;
  search?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}
