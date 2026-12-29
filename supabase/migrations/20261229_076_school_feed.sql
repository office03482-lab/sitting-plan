-- School Feed: two scrolling feeds per school.
--   audience 'staff'    : Office Feed, seen and posted by the school's admin and staff only.
--   audience 'students' : Student Feed, posted by the office (school admin), seen by students
--                         and their parents (the posts of their child's batches).
-- Posts of one school are never shown to another school (every query filters on school_id).
-- The tables are reached only through the backend (service role), so RLS is on with no policies.

create table if not exists public.school_feed_posts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  audience text not null check (audience in ('staff', 'students')),
  category text not null default 'general',
  title text,
  body text not null default '',
  -- [{kind: image|video|pdf, storage_path, file_name, content_type}]
  media jsonb not null default '[]'::jsonb,
  -- Student Feed only: the batches that see the post; empty means every student.
  batch_ids uuid[] not null default '{}',
  -- Colour of a post without pictures (shown as a poster).
  theme text,
  is_pinned boolean not null default false,
  comments_enabled boolean not null default true,
  is_example boolean not null default false,
  created_by text,
  author_name text,
  author_role text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists school_feed_posts_feed_idx
  on public.school_feed_posts (school_id, audience, created_at desc);

create table if not exists public.school_feed_likes (
  post_id uuid not null references public.school_feed_posts(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  profile_id text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, profile_id)
);

create table if not exists public.school_feed_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.school_feed_posts(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  profile_id text not null,
  author_name text,
  author_role text,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists school_feed_comments_post_idx
  on public.school_feed_comments (post_id, created_at);

alter table public.school_feed_posts enable row level security;
alter table public.school_feed_likes enable row level security;
alter table public.school_feed_comments enable row level security;
