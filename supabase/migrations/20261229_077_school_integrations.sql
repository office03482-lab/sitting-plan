-- External exam connections, one row per school and app.
--   provider 'question_bank' : Master Question Bank (questions are imported from it).
--   provider 'exam_test'     : Exam Test app (students, tests and results).
-- Only the platform admin turns a connection on or off and saves its link and key.
-- The key is stored encrypted by the backend (never in plain text); api_key_hint keeps
-- its last four characters so the screen can show which key is saved.
-- The table is reached only through the backend (service role), so RLS is on with no policies.

create table if not exists public.school_integrations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  provider text not null check (provider in ('question_bank', 'exam_test')),
  enabled boolean not null default false,
  base_url text,
  api_key_encrypted text,
  api_key_hint text,
  settings jsonb not null default '{}'::jsonb,
  last_checked_at timestamptz,
  last_check_ok boolean,
  last_check_message text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, provider)
);

alter table public.school_integrations enable row level security;
