-- Inventory keeps its own subjects (material groups), separate from the academic
-- public.subjects used by timetable, teachers, exams and attendance.
--
-- An inventory subject is a top-level row of inventory.material_categories whose
-- category_code starts with 'SUBJ|'. Sets stay top-level rows coded
-- 'SET|<subject id>|...', volumes stay children of a set.
--
-- This migration moves existing data onto that model:
--   1. For every academic subject a set points to, create an inventory subject
--      with the same name (once per school) and point the set at it.
--   2. Materials keep their subject in metadata.subject_category_id and the
--      academic subject_id column is cleared.
-- public.subjects itself is never changed.

do $$
declare
  set_row record;
  academic_name text;
  inventory_subject_id uuid;
  rest_of_code text;
begin
  for set_row in
    select c.id, c.school_id, c.category_code, c.is_active
    from inventory.material_categories c
    where c.parent_category_id is null
      and c.category_code like 'SET|%|%'
  loop
    -- category_code = 'SET|<subject id>|<rest>'
    rest_of_code := substring(set_row.category_code from length('SET|') + 1);
    if split_part(rest_of_code, '|', 1) !~* '^[0-9a-f-]{36}$' then
      continue;
    end if;

    -- Already pointing at an inventory subject: nothing to do.
    if exists (
      select 1 from inventory.material_categories s
      where s.id = split_part(rest_of_code, '|', 1)::uuid
        and s.category_code like 'SUBJ|%'
    ) then
      continue;
    end if;

    select name into academic_name
    from public.subjects
    where id = split_part(rest_of_code, '|', 1)::uuid;

    if academic_name is null then
      continue;
    end if;

    select s.id into inventory_subject_id
    from inventory.material_categories s
    where s.school_id = set_row.school_id
      and s.parent_category_id is null
      and s.category_code like 'SUBJ|%'
      and lower(s.name) = lower(academic_name)
    limit 1;

    if inventory_subject_id is null then
      insert into inventory.material_categories (school_id, category_code, name, parent_category_id, is_active)
      values (
        set_row.school_id,
        'SUBJ|SUBJ-' || regexp_replace(lower(academic_name), '[^a-z0-9]+', '-', 'g') || '-' || substr(md5(random()::text), 1, 8),
        academic_name,
        null,
        true
      )
      returning id into inventory_subject_id;
    end if;

    update inventory.material_categories
    set category_code = 'SET|' || inventory_subject_id::text || '|' || substring(rest_of_code from position('|' in rest_of_code) + 1)
    where id = set_row.id;

    update inventory.material_items m
    set metadata = jsonb_set(coalesce(m.metadata, '{}'::jsonb), '{subject_category_id}', to_jsonb(inventory_subject_id::text)),
        subject_id = null
    where m.school_id = set_row.school_id
      and m.subject_id = split_part(rest_of_code, '|', 1)::uuid;

    inventory_subject_id := null;
    academic_name := null;
  end loop;

  -- Any material still pointing at an academic subject without a set: give it an
  -- inventory subject with the same name too.
  for set_row in
    select distinct m.school_id, m.subject_id
    from inventory.material_items m
    where m.subject_id is not null
  loop
    select name into academic_name from public.subjects where id = set_row.subject_id;
    if academic_name is null then
      continue;
    end if;

    select s.id into inventory_subject_id
    from inventory.material_categories s
    where s.school_id = set_row.school_id
      and s.parent_category_id is null
      and s.category_code like 'SUBJ|%'
      and lower(s.name) = lower(academic_name)
    limit 1;

    if inventory_subject_id is null then
      insert into inventory.material_categories (school_id, category_code, name, parent_category_id, is_active)
      values (
        set_row.school_id,
        'SUBJ|SUBJ-' || regexp_replace(lower(academic_name), '[^a-z0-9]+', '-', 'g') || '-' || substr(md5(random()::text), 1, 8),
        academic_name,
        null,
        true
      )
      returning id into inventory_subject_id;
    end if;

    update inventory.material_items m
    set metadata = jsonb_set(coalesce(m.metadata, '{}'::jsonb), '{subject_category_id}', to_jsonb(inventory_subject_id::text)),
        subject_id = null
    where m.school_id = set_row.school_id
      and m.subject_id = set_row.subject_id;

    inventory_subject_id := null;
    academic_name := null;
  end loop;
end $$;
