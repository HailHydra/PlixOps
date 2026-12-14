-- PlixOps Complete Schema Migration
-- Migration: 20261201000000_plix_complete_schema.sql
-- Self-contained and idempotent: creates base tables if missing and upgrades
-- existing tables to match all current workflow states, brief types, categories,
-- user roles, video versions, and notifications.

create extension if not exists pgcrypto;
create schema if not exists private;

-- 0. Base Tables (if 20261023160000 has not been run yet)
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 120),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  initials text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  team text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.tasks (
  id text primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null,
  hook_name text check (hook_name is null or length(trim(hook_name)) between 1 and 200),
  brand text default 'Plix',
  product text not null,
  campaign text,
  brief_type text not null,
  source_sheet text,
  category text,
  content_type text not null,
  priority text not null check (priority in ('P0', 'P1', 'P2', 'R0')),
  state text not null,
  summary text,
  platform text,
  script_owner_id uuid references auth.users(id) on delete set null,
  editor_id uuid references auth.users(id) on delete set null,
  publisher_id uuid references auth.users(id) on delete set null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.task_stage_durations (
  id uuid primary key default gen_random_uuid(),
  task_id text not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  stage text not null check (stage in (
    'brand_intake', 'content_scripting', 'brand_script_review',
    'video_production', 'brand_video_review', 'perf_publishing', 'published'
  )),
  team text not null check (team in ('brand', 'content', 'video', 'edit', 'performance', 'administrator', 'master_admin')),
  iteration integer not null default 1,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  duration_seconds integer generated always as (
    case
      when completed_at is not null then extract(epoch from (completed_at - started_at))::integer
      else null
    end
  ) stored,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.task_assets (
  id uuid primary key default gen_random_uuid(),
  task_id text not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  asset_type text not null check (asset_type in ('reference', 'script', 'video', 'drive_link', 'live_link')),
  label text not null,
  url text,
  status text not null default 'provided' check (status in ('provided', 'pending', 'approved', 'changes_requested', 'live')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.approvals (
  id uuid primary key default gen_random_uuid(),
  task_id text not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  approval_type text not null check (approval_type in ('script', 'video', 'publish')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'changes_requested')),
  requested_by uuid not null references auth.users(id),
  decided_by uuid references auth.users(id),
  request_comment text,
  decision_comment text,
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);

-- 1. Profiles & Workspace Members (Users & Roles)
alter table public.profiles
  add column if not exists email text,
  add column if not exists phone text,
  add column if not exists tone text default 'slate';

create unique index if not exists profiles_email_lower_idx
  on public.profiles (lower(email))
  where email is not null;

alter table public.workspace_members
  add column if not exists team_name text,
  add column if not exists is_team_lead boolean not null default false;

alter table public.workspace_members
  drop constraint if exists workspace_members_team_check;

alter table public.workspace_members
  add constraint workspace_members_team_check
  check (team in ('brand', 'content', 'video', 'edit', 'performance', 'administrator', 'master_admin'));

-- Auto-create public.profiles row when a new user is created in Supabase Auth (auth.users)
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_initials text;
begin
  v_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(coalesce(new.email, 'User'), '@', 1)
  );
  v_initials := upper(left(regexp_replace(v_name, '[^a-zA-Z]', '', 'g'), 2));
  if v_initials = '' then
    v_initials := 'U';
  end if;

  insert into public.profiles (id, full_name, email, phone, initials, tone)
  values (
    new.id,
    v_name,
    new.email,
    new.raw_user_meta_data ->> 'phone',
    v_initials,
    coalesce(nullif(new.raw_user_meta_data ->> 'tone', ''), 'slate')
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- 2. Tasks Table: Expanded Brief Types, Categories, States, and Drive/Delivery Columns
alter table public.tasks
  drop constraint if exists tasks_brief_type_check,
  drop constraint if exists tasks_category_check,
  drop constraint if exists tasks_state_check;

alter table public.tasks
  add constraint tasks_brief_type_check
    check (brief_type in ('video', 'ai', 'joyun', 'global', 'b2g2')),
  add constraint tasks_category_check
    check (category in ('Hair', 'Skin', 'Nutra', 'Joyun', 'B2G2', 'Global')),
  add constraint tasks_state_check
    check (state in (
      'draft', 'social_research', 'script_changes_requested', 'script_approval_pending',
      'editing_queue', 'editing_in_progress', 'approval_pending', 'changes_requested',
      'performance_changes_requested', 'approved', 'ready_for_performance',
      'publishing_in_progress', 'publishing_failed', 'published',
      'on_hold', 'blocked', 'cancelled'
    ));

alter table public.tasks
  add column if not exists workflow_type text not null default 'standard'
    check (workflow_type in ('standard', 'direct_to_video', 'similar_video')),
  add column if not exists script_link text,
  add column if not exists video_link text,
  add column if not exists final_video_url text,
  add column if not exists live_url text,
  add column if not exists campaign_id text,
  add column if not exists ad_set_id text,
  add column if not exists utm_source text,
  add column if not exists utm_campaign text,
  add column if not exists drive_archive jsonb,
  add column if not exists final_video_archive jsonb,
  add column if not exists brand_owner_id uuid references auth.users(id) on delete set null,
  add column if not exists editor_assigned_by_id uuid references auth.users(id) on delete set null,
  add column if not exists editor_assigned_at timestamptz,
  add column if not exists editing_started_at timestamptz,
  add column if not exists final_video_submitted_at timestamptz,
  add column if not exists published_at timestamptz;

-- 3. Task Versions Table (Review Video Cuts & 15-day Drive Archive Retention)
create table if not exists public.task_versions (
  id uuid primary key default gen_random_uuid(),
  task_id text not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version_number integer not null default 1,
  video_url text,
  aspect_ratio text not null default '9:16' check (aspect_ratio in ('9:16', '16:9', '1:1')),
  comment text,
  status text not null default 'In review',
  drive_archive jsonb,
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz not null default now(),
  last_accessed_at timestamptz not null default now(),
  local_cache_deleted_at timestamptz
);

create index if not exists task_versions_task_id_idx
  on public.task_versions (task_id, version_number desc);

-- 4. Notifications Table (Persisted In-App Workflow Alerts)
create table if not exists public.notifications (
  id text primary key,
  task_id text references public.tasks(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  target_team text not null check (target_team in ('brand', 'content', 'video', 'edit', 'performance', 'administrator', 'master_admin')),
  type text not null default 'handoff',
  title text not null,
  message text not null,
  actor_name text,
  recipient_name text,
  recipient_email text,
  read boolean not null default false,
  channels jsonb not null default '["in_app"]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists notifications_team_created_idx
  on public.notifications (target_team, created_at desc);

-- 5. Updated Team-Scoped RBAC Function & RLS Policies
create or replace function private.can_access_task_state(p_workspace_id uuid, p_state text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_team text;
begin
  select team into v_team
  from public.workspace_members
  where workspace_id = p_workspace_id
    and (select auth.uid()) is not null
    and user_id = (select auth.uid())
  limit 1;

  if v_team is null then
    return false;
  end if;

  if v_team in ('administrator', 'master_admin', 'brand') then
    return true;
  elsif v_team = 'content' then
    return p_state in ('social_research', 'script_changes_requested', 'script_approval_pending');
  elsif v_team in ('video', 'edit') then
    return p_state in (
      'editing_queue', 'editing_in_progress', 'approval_pending',
      'changes_requested', 'performance_changes_requested', 'approved'
    );
  elsif v_team = 'performance' then
    return p_state in (
      'ready_for_performance', 'publishing_in_progress',
      'publishing_failed', 'performance_changes_requested', 'published'
    );
  end if;

  return false;
end;
$$;

alter table public.tasks enable row level security;
alter table public.task_assets enable row level security;
alter table public.approvals enable row level security;
alter table public.task_stage_durations enable row level security;
alter table public.profiles enable row level security;

drop policy if exists "tasks_team_scoped" on public.tasks;
create policy "tasks_team_scoped" on public.tasks
for select to authenticated
using ((select private.can_access_task_state(workspace_id, state)));

drop policy if exists "task_assets_team_scoped" on public.task_assets;
create policy "task_assets_team_scoped" on public.task_assets
for select to authenticated
using (
  exists (
    select 1 from public.tasks t
    where t.id = task_assets.task_id
      and (select private.can_access_task_state(t.workspace_id, t.state))
  )
);
alter table public.workspace_members enable row level security;
alter table public.task_versions enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "profiles_authenticated_read" on public.profiles;
create policy "profiles_authenticated_read" on public.profiles
for select to authenticated
using (true);

drop policy if exists "workspace_members_self_or_admin_read" on public.workspace_members;
create policy "workspace_members_self_or_admin_read" on public.workspace_members
for select to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = workspace_members.workspace_id
      and wm.user_id = (select auth.uid())
      and wm.team in ('administrator', 'master_admin')
  )
);

drop policy if exists "task_versions_team_scoped" on public.task_versions;
create policy "task_versions_team_scoped" on public.task_versions
for select to authenticated
using (
  exists (
    select 1 from public.tasks t
    where t.id = task_versions.task_id
      and (select private.can_access_task_state(t.workspace_id, t.state))
  )
);

drop policy if exists "notifications_team_scoped" on public.notifications;
create policy "notifications_team_scoped" on public.notifications
for select to authenticated
using (
  exists (
    select 1 from public.workspace_members wm
    where wm.user_id = (select auth.uid())
      and (notifications.workspace_id is null or wm.workspace_id = notifications.workspace_id)
      and (
        wm.team in ('administrator', 'master_admin')
        or wm.team = notifications.target_team
        or (wm.team = 'edit' and notifications.target_team = 'video')
        or (wm.team = 'video' and notifications.target_team = 'edit')
      )
  )
);

-- 7. Schema & Table Grants for Supabase API Roles
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant select on all tables in schema public to authenticated;

-- 8. Enable Realtime Replication Safely
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.tasks; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.task_assets; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.approvals; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.task_versions; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.notifications; exception when duplicate_object then null; end;
  end if;
end $$;
