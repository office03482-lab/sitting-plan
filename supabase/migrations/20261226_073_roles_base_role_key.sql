-- One rule for a user's role, in the database as in the app (backend/app/utils/roles.py).
--
-- Access Control and Portal Access give every user their own role row
-- (role_key = 'managed_<id>') so each user can carry their own permissions; the role chosen
-- for them is in metadata->>'role_key'. Policies that asked "r.role_key = 'school_admin'"
-- did not see such a user as a school admin. base_role_key is the role a row stands for.
-- A managed row never stands for platform_admin: only the system platform_admin role does.

alter table public.roles
  add column if not exists base_role_key text
  generated always as (
    case
      when role_key like 'managed\_%' then
        case
          when lower(metadata ->> 'role_key') in ('school_admin', 'teacher', 'staff', 'store_manager', 'viewer', 'student', 'parent')
            then lower(metadata ->> 'role_key')
          when lower(metadata ->> 'legacy_role') = 'admin' then 'school_admin'
          when lower(metadata ->> 'legacy_role') in ('teacher', 'store_manager', 'viewer')
            then lower(metadata ->> 'legacy_role')
          else 'viewer'
        end
      else role_key
    end
  ) stored;

create index if not exists roles_base_role_key_idx on public.roles (base_role_key);

create or replace function public.is_school_admin(target_school_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.school_memberships sm
    join public.roles r on r.id = sm.role_id
    where sm.profile_id = auth.uid()
      and sm.school_id = target_school_id
      and sm.is_active = true
      and sm.status = 'active'
      and r.is_active = true
      and r.base_role_key in ('platform_admin', 'school_admin')
  );
$$;

create or replace function public.has_role(target_school_id uuid, target_role_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.school_memberships sm
    join public.roles r on r.id = sm.role_id
    where sm.profile_id = auth.uid()
      and sm.is_active = true
      and sm.status = 'active'
      and r.is_active = true
      and r.base_role_key = target_role_key
      and (
        r.is_system = true
        or sm.school_id = target_school_id
      )
      and (
        target_school_id is null
        or sm.school_id = target_school_id
        or r.role_key = 'platform_admin'
      )
  );
$$;
