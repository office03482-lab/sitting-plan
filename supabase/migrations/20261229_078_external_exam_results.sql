-- Results of tests taken in the Exam Test app by this school's students.
-- Filled only when a teacher presses "Get results" while the school's Exam Test
-- connection is on. One row per school, test and student; fetching again updates it.
-- Rows of one school are never shown to another school (every query filters on school_id).
-- The table is reached only through the backend (service role), so RLS is on with no policies.

create table if not exists public.external_exam_results (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  provider text not null default 'exam_test',
  external_test_id text not null,
  test_name text not null default '',
  test_code text,
  subject text,
  test_date text,
  student_id uuid not null references public.students(id) on delete cascade,
  marks_obtained numeric,
  max_marks numeric,
  percentage numeric,
  correct integer,
  incorrect integer,
  unattempted integer,
  time_taken_seconds integer,
  released_at timestamptz,
  synced_at timestamptz not null default now(),
  unique (school_id, provider, external_test_id, student_id)
);

create index if not exists external_exam_results_school_idx
  on public.external_exam_results (school_id, provider, external_test_id);

alter table public.external_exam_results enable row level security;
