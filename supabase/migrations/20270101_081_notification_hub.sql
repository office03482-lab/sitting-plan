-- Centralized Notification Hub (Phase 1-9 implementation).
-- Dedicated, additive tables only. No existing table is altered, renamed or reused.
-- Existing attendance.notifications and public.platform_notifications stay untouched.
-- All tables are reached only through the backend (service role); RLS is on with no
-- policies and anon/authenticated privileges are revoked.

begin;

create table if not exists public.notification_campaigns (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  title text not null,
  body text not null,
  category text not null default 'general',
  priority text not null default 'normal',
  audience jsonb not null default '{"scope":"school","roles":[],"batch_ids":[],"profile_ids":[]}'::jsonb,
  action_url text,
  status text not null default 'draft',
  scheduled_for timestamptz,
  published_at timestamptz,
  cancelled_at timestamptz,
  created_by_profile_id text,
  created_by_name text,
  published_by_profile_id text,
  recipient_count integer not null default 0,
  push_sent_count integer not null default 0,
  push_failed_count integer not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint notification_campaigns_title_len check (char_length(btrim(title)) between 1 and 160),
  constraint notification_campaigns_body_len check (char_length(body) between 1 and 5000),
  constraint notification_campaigns_category_check check (
    category in ('general', 'academic', 'attendance', 'exams', 'fees', 'events', 'emergency')
  ),
  constraint notification_campaigns_priority_check check (
    priority in ('normal', 'high', 'urgent')
  ),
  constraint notification_campaigns_status_check check (
    status in ('draft', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')
  ),
  constraint notification_campaigns_audience_scope_check check (
    coalesce(audience ->> 'scope', 'school') in ('school', 'roles', 'batches', 'users')
  )
);

create index if not exists notification_campaigns_school_created_idx
  on public.notification_campaigns (school_id, created_at desc);

create index if not exists notification_campaigns_school_status_idx
  on public.notification_campaigns (school_id, status, created_at desc);

create index if not exists notification_campaigns_due_idx
  on public.notification_campaigns (scheduled_for)
  where status = 'scheduled';

create table if not exists public.notification_recipients (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notification_campaigns(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  profile_id text not null,
  role_key text not null default '',
  recipient_name text not null default '',
  category text not null default 'general',
  in_app_enabled boolean not null default true,
  push_enabled boolean not null default true,
  is_visible boolean not null default false,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  unique (notification_id, profile_id)
);

create index if not exists notification_recipients_inbox_idx
  on public.notification_recipients (school_id, profile_id, created_at desc)
  where is_visible = true and in_app_enabled = true;

create index if not exists notification_recipients_unread_idx
  on public.notification_recipients (school_id, profile_id)
  where is_visible = true and in_app_enabled = true and is_read = false;

create index if not exists notification_recipients_campaign_idx
  on public.notification_recipients (notification_id);

create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  profile_id text not null,
  category text not null,
  in_app_enabled boolean not null default true,
  push_enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (school_id, profile_id, category),
  constraint notification_preferences_category_check check (
    category in ('general', 'academic', 'attendance', 'exams', 'fees', 'events', 'emergency')
  )
);

create table if not exists public.notification_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  profile_id text not null,
  endpoint text not null,
  endpoint_hash text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  device_label text,
  is_active boolean not null default true,
  failure_count integer not null default 0,
  last_error text,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists notification_push_subs_owner_idx
  on public.notification_push_subscriptions (school_id, profile_id, is_active);

create table if not exists public.notification_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notification_campaigns(id) on delete cascade,
  recipient_id uuid not null references public.notification_recipients(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  profile_id text not null,
  channel text not null,
  status text not null default 'queued',
  provider text not null default '',
  attempt_count integer not null default 0,
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  error text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (recipient_id, channel),
  constraint notification_delivery_logs_channel_check check (channel in ('in_app', 'web_push')),
  constraint notification_delivery_logs_status_check check (
    status in ('queued', 'sent', 'failed', 'skipped')
  )
);

create index if not exists notification_delivery_logs_campaign_idx
  on public.notification_delivery_logs (notification_id, channel, status);

create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  event_type text not null,
  idempotency_key text not null,
  payload jsonb not null default '{}'::jsonb,
  notification_id uuid references public.notification_campaigns(id) on delete set null,
  status text not null default 'received',
  error text,
  created_at timestamptz not null default timezone('utc', now()),
  processed_at timestamptz,
  unique (school_id, idempotency_key),
  constraint notification_events_status_check check (status in ('received', 'processed', 'ignored', 'failed'))
);

create table if not exists public.notification_templates (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  name text not null,
  category text not null default 'general',
  priority text not null default 'normal',
  title text not null,
  body text not null,
  action_url text,
  created_by_profile_id text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint notification_templates_name_len check (char_length(btrim(name)) between 1 and 80),
  constraint notification_templates_title_len check (char_length(btrim(title)) between 1 and 160),
  constraint notification_templates_body_len check (char_length(body) between 1 and 5000),
  constraint notification_templates_category_check check (
    category in ('general', 'academic', 'attendance', 'exams', 'fees', 'events', 'emergency')
  ),
  constraint notification_templates_priority_check check (
    priority in ('normal', 'high', 'urgent')
  )
);

create unique index if not exists notification_templates_school_name_key
  on public.notification_templates (school_id, lower(btrim(name)));

create table if not exists public.notification_push_settings (
  id text primary key default 'default',
  public_key text not null,
  private_key text not null,
  subject text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint notification_push_settings_single_row check (id = 'default')
);

create table if not exists public.notification_audit_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  actor_profile_id text,
  actor_name text,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists notification_audit_logs_school_created_idx
  on public.notification_audit_logs (school_id, created_at desc);

-- updated_at triggers (reuses the shared function from the core foundation migration).
drop trigger if exists set_updated_at_notification_campaigns on public.notification_campaigns;
create trigger set_updated_at_notification_campaigns
before update on public.notification_campaigns
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at_notification_preferences on public.notification_preferences;
create trigger set_updated_at_notification_preferences
before update on public.notification_preferences
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at_notification_push_subscriptions on public.notification_push_subscriptions;
create trigger set_updated_at_notification_push_subscriptions
before update on public.notification_push_subscriptions
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at_notification_delivery_logs on public.notification_delivery_logs;
create trigger set_updated_at_notification_delivery_logs
before update on public.notification_delivery_logs
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at_notification_templates on public.notification_templates;
create trigger set_updated_at_notification_templates
before update on public.notification_templates
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at_notification_push_settings on public.notification_push_settings;
create trigger set_updated_at_notification_push_settings
before update on public.notification_push_settings
for each row execute function public.set_updated_at();

-- Service-role only: RLS with no policies, explicit revokes and grants.
alter table public.notification_campaigns enable row level security;
alter table public.notification_recipients enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notification_push_subscriptions enable row level security;
alter table public.notification_delivery_logs enable row level security;
alter table public.notification_events enable row level security;
alter table public.notification_templates enable row level security;
alter table public.notification_push_settings enable row level security;
alter table public.notification_audit_logs enable row level security;

revoke all on table
  public.notification_campaigns,
  public.notification_recipients,
  public.notification_preferences,
  public.notification_push_subscriptions,
  public.notification_delivery_logs,
  public.notification_events,
  public.notification_templates,
  public.notification_push_settings,
  public.notification_audit_logs
from anon, authenticated;

grant select, insert, update, delete on table
  public.notification_campaigns,
  public.notification_recipients,
  public.notification_preferences,
  public.notification_push_subscriptions,
  public.notification_delivery_logs,
  public.notification_events,
  public.notification_templates,
  public.notification_push_settings,
  public.notification_audit_logs
to service_role;

commit;
