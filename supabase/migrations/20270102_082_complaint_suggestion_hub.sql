-- Centralized Complaint & Suggestion Management module.
-- Dedicated, additive tables only. No existing business table is altered.
-- All tables are reached only through the backend (service role); RLS is on with no
-- policies and anon/authenticated privileges are revoked.

begin;

create sequence if not exists public.complaint_ticket_ref_seq;

create or replace function public.set_complaint_ticket_reference()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.reference_no is null or btrim(new.reference_no) = '' then
    new.reference_no :=
      case when new.ticket_type = 'suggestion' then 'SUG-' else 'CMP-' end
      || to_char(timezone('utc', now()), 'YYYYMMDD')
      || '-'
      || lpad(nextval('public.complaint_ticket_ref_seq')::text, 6, '0');
  end if;
  return new;
end;
$$;

create table if not exists public.complaint_tickets (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  ticket_type text not null,
  reference_no text not null unique,
  title text not null,
  description text not null,
  category text not null default 'other',
  priority text not null default 'medium',
  status text not null,
  submitted_by_profile_id text not null,
  submitted_by_name text not null default '',
  submitted_by_role text not null default '',
  submitted_by_email text not null default '',
  student_id uuid,
  student_name text not null default '',
  assigned_to_profile_id text,
  assigned_to_name text not null default '',
  assigned_by_profile_id text,
  assigned_at timestamptz,
  last_activity_at timestamptz not null default timezone('utc', now()),
  resolved_at timestamptz,
  closed_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint complaint_tickets_type_check check (ticket_type in ('complaint', 'suggestion')),
  constraint complaint_tickets_title_len check (char_length(btrim(title)) between 1 and 160),
  constraint complaint_tickets_description_len check (char_length(btrim(description)) between 1 and 5000),
  constraint complaint_tickets_priority_check check (priority in ('low', 'medium', 'high', 'urgent')),
  constraint complaint_tickets_status_check check (
    (ticket_type = 'complaint' and status in ('open', 'in_progress', 'resolved', 'closed'))
    or
    (ticket_type = 'suggestion' and status in ('submitted', 'under_review', 'accepted', 'rejected', 'implemented'))
  )
);

create index if not exists complaint_tickets_school_created_idx
  on public.complaint_tickets (school_id, created_at desc);

create index if not exists complaint_tickets_school_status_idx
  on public.complaint_tickets (school_id, ticket_type, status, created_at desc);

create index if not exists complaint_tickets_submitter_idx
  on public.complaint_tickets (school_id, submitted_by_profile_id, created_at desc);

create index if not exists complaint_tickets_assignee_idx
  on public.complaint_tickets (school_id, assigned_to_profile_id)
  where assigned_to_profile_id is not null;

create index if not exists complaint_tickets_reference_idx
  on public.complaint_tickets (school_id, reference_no);

create table if not exists public.complaint_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.complaint_tickets(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  author_profile_id text not null,
  author_name text not null default '',
  author_role text not null default '',
  author_type text not null check (author_type in ('submitter', 'staff', 'admin')),
  body text not null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint complaint_messages_body_len check (char_length(btrim(body)) between 1 and 3000)
);

create index if not exists complaint_messages_ticket_idx
  on public.complaint_messages (ticket_id, created_at);

create table if not exists public.complaint_attachments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.complaint_tickets(id) on delete cascade,
  message_id uuid references public.complaint_messages(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  uploaded_by_profile_id text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null,
  content_base64 text not null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint complaint_attachments_size_check check (size_bytes between 1 and 2097152),
  constraint complaint_attachments_mime_check check (
    mime_type in (
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'text/plain',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )
  )
);

create index if not exists complaint_attachments_ticket_idx
  on public.complaint_attachments (ticket_id, created_at);
create index if not exists complaint_attachments_message_idx
  on public.complaint_attachments (message_id)
  where message_id is not null;

create table if not exists public.complaint_history (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.complaint_tickets(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  actor_profile_id text,
  actor_name text not null default '',
  actor_role text not null default '',
  action text not null,
  from_status text,
  to_status text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists complaint_history_ticket_idx
  on public.complaint_history (ticket_id, created_at);

create table if not exists public.complaint_staff_permissions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  profile_id text not null,
  can_handle boolean not null default true,
  granted_by_profile_id text,
  granted_by_name text not null default '',
  granted_at timestamptz,
  revoked_by_profile_id text,
  revoked_by_name text not null default '',
  revoked_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (school_id, profile_id)
);

create index if not exists complaint_staff_permissions_school_idx
  on public.complaint_staff_permissions (school_id, can_handle);

create table if not exists public.complaint_audit_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  actor_profile_id text,
  actor_name text not null default '',
  actor_role text not null default '',
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists complaint_audit_logs_school_created_idx
  on public.complaint_audit_logs (school_id, created_at desc);

drop trigger if exists set_complaint_ticket_reference on public.complaint_tickets;
create trigger set_complaint_ticket_reference
before insert on public.complaint_tickets
for each row execute function public.set_complaint_ticket_reference();

drop trigger if exists set_updated_at_complaint_tickets on public.complaint_tickets;
create trigger set_updated_at_complaint_tickets
before update on public.complaint_tickets
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at_complaint_staff_permissions on public.complaint_staff_permissions;
create trigger set_updated_at_complaint_staff_permissions
before update on public.complaint_staff_permissions
for each row execute function public.set_updated_at();

-- Service-role only: RLS with no policies, explicit revokes and grants.
alter table public.complaint_tickets enable row level security;
alter table public.complaint_messages enable row level security;
alter table public.complaint_attachments enable row level security;
alter table public.complaint_history enable row level security;
alter table public.complaint_staff_permissions enable row level security;
alter table public.complaint_audit_logs enable row level security;

revoke all on table
  public.complaint_tickets,
  public.complaint_messages,
  public.complaint_attachments,
  public.complaint_history,
  public.complaint_staff_permissions,
  public.complaint_audit_logs
from anon, authenticated;

grant select, insert, update, delete on table
  public.complaint_tickets,
  public.complaint_messages,
  public.complaint_attachments,
  public.complaint_history,
  public.complaint_staff_permissions,
  public.complaint_audit_logs
to service_role;

-- Sequences/functions are backend-only as well.
revoke all on sequence public.complaint_ticket_ref_seq from anon, authenticated;
grant usage, select on sequence public.complaint_ticket_ref_seq to service_role;
revoke all on function public.set_complaint_ticket_reference() from public, anon, authenticated;
grant execute on function public.set_complaint_ticket_reference() to service_role;

commit;
