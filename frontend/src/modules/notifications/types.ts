export type NotificationCategory =
  | 'general'
  | 'academic'
  | 'attendance'
  | 'exams'
  | 'fees'
  | 'events'
  | 'emergency';

export type NotificationPriority = 'normal' | 'high' | 'urgent';

export type CampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'failed'
  | 'cancelled';

export type AudienceScope = 'school' | 'roles' | 'batches' | 'users';

export interface Audience {
  scope: AudienceScope | string;
  roles: string[];
  batch_ids: string[];
  profile_ids: string[];
}

export interface Campaign {
  id: string;
  school_id: string;
  title: string;
  body: string;
  category: string;
  priority: string;
  audience: Audience;
  action_url: string | null;
  status: CampaignStatus | string;
  scheduled_for: string | null;
  published_at: string | null;
  cancelled_at: string | null;
  created_by_profile_id: string | null;
  created_by_name: string;
  published_by_profile_id: string | null;
  recipient_count: number;
  push_sent_count: number;
  push_failed_count: number;
  created_at: string | null;
  updated_at?: string | null;
}

export interface CampaignPayload {
  title: string;
  body: string;
  category: string;
  priority: string;
  audience: Audience;
  action_url?: string | null;
  scheduled_for?: string | null;
  clear_schedule?: boolean;
}

export interface CampaignListResponse {
  items: Campaign[];
  has_more: boolean;
}

export interface InboxItem {
  id: string;
  notification_id: string;
  title: string;
  body: string;
  category: string;
  priority: string;
  action_url: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string | null;
  published_at: string | null;
  sender_name: string;
}

export interface InboxResponse {
  items: InboxItem[];
  next_cursor: string | null;
  unread_count: number;
}

export interface MeResponse {
  profile_id: string;
  school_id: string;
  can_manage: boolean;
  categories: string[];
  priorities: string[];
  roles: string[];
  unread_count: number;
}

export interface PreferenceItem {
  category: string;
  in_app_enabled: boolean;
  push_enabled: boolean;
  is_default?: boolean;
  locked?: boolean;
}

export interface PreferencesResponse {
  preferences: PreferenceItem[];
}

export interface TemplateItem {
  id: string;
  school_id: string;
  name: string;
  category: string;
  priority: string;
  title: string;
  body: string;
  action_url: string | null;
  created_by_profile_id: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface TemplatePayload {
  name: string;
  category: string;
  priority: string;
  title: string;
  body: string;
  action_url?: string | null;
}

export interface BatchOption {
  id: string;
  name: string;
  batch_code: string;
  class_name: string;
  section: string;
}

export interface AudienceOptionsResponse {
  roles: string[];
  batches: BatchOption[];
  categories: string[];
  priorities: string[];
}

export interface AuditLogItem {
  id: string;
  school_id?: string;
  actor_profile_id?: string | null;
  actor_name?: string | null;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  notification_id?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string | null;
}

export interface AuditLogResponse {
  items: AuditLogItem[];
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface PushPublicKeyResponse {
  public_key: string;
  enabled: boolean;
}

export interface PushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  device_label?: string | null;
}

export interface EventPayload {
  event_type: string;
  idempotency_key: string;
  payload?: Record<string, unknown>;
}
