-- Bring back exam.seating_plans for Exam Planner -> Seating Generation / Seating Plans.
--
-- 20260726_001_offline_exam_tables.sql dropped exam.seating_plans (with the old exam tables)
-- and did not create it again, so every "Generate Seating Plans" has failed since: the backend
-- fell back to exam.seating (the per-student seat table of offline exams), which has none of
-- the plan columns ("Could not find the 'algorithm_version' column").
--
-- Same columns as 20260513_005 plus the 'all_in_one' plan type from 20260602_028; the exam
-- reference points at the current exam.exams. Nothing existing is dropped or changed.

begin;

create table if not exists exam.seating_plans (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  exam_id uuid not null references exam.exams (id) on delete cascade,
  room_id uuid not null references public.rooms (id) on delete cascade,
  generated_by_profile_id uuid references public.profiles (id) on delete set null,
  plan_name text not null,
  plan_type text not null default 'strict',
  status text not null default 'draft',
  algorithm_version text not null default '1.0',
  students_assigned integer not null default 0,
  is_valid boolean not null default true,
  validation_errors jsonb not null default '[]'::jsonb,
  batch_distribution jsonb not null default '{}'::jsonb,
  plan_metadata jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint seating_plans_plan_type_check check (
    plan_type in ('strict', 'compact', 'manual', 'all_in_one')
  ),
  constraint seating_plans_status_check check (
    status in ('draft', 'reviewed', 'finalized', 'archived')
  )
);

create index if not exists seating_plans_school_exam_room_idx
  on exam.seating_plans (school_id, exam_id, room_id, plan_type);

drop trigger if exists set_updated_at_seating_plans on exam.seating_plans;
create trigger set_updated_at_seating_plans
before update on exam.seating_plans
for each row
execute function public.set_updated_at();

alter table exam.seating_plans enable row level security;

drop policy if exists seating_plans_select_scope on exam.seating_plans;
create policy seating_plans_select_scope
on exam.seating_plans
for select
to authenticated
using (public.is_platform_admin() or public.same_school_membership(school_id));

drop policy if exists seating_plans_manage_scope on exam.seating_plans;
create policy seating_plans_manage_scope
on exam.seating_plans
for all
to authenticated
using (
  public.is_platform_admin()
  or public.is_school_admin(school_id)
  or public.has_permission(school_id, 'admin_office.seating_plans')
  or public.has_permission(school_id, 'admin_office.seating_generation')
)
with check (
  public.is_platform_admin()
  or public.is_school_admin(school_id)
  or public.has_permission(school_id, 'admin_office.seating_plans')
  or public.has_permission(school_id, 'admin_office.seating_generation')
);

grant select, insert, update, delete on exam.seating_plans to authenticated, service_role;

-- Let PostgREST see the table straight away.
notify pgrst, 'reload schema';

commit;
