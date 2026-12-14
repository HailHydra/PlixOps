-- Plix Ops: make Supabase the single source of truth for the app store.
--
-- Each task is stored as its full workflow document in `data` (what the
-- workflow engine reads and writes), with the commonly filtered fields
-- mirrored into columns for SQL, RLS and reporting. `version` provides
-- optimistic concurrency between concurrent server instances.

alter table public.tasks
  add column if not exists data jsonb not null default '{}'::jsonb,
  add column if not exists version integer not null default 1;

-- The app writes tasks with the service role and mirrors only the fields it
-- has; relax columns the workflow does not always populate.
alter table public.tasks
  alter column product drop not null,
  alter column brief_type drop not null,
  alter column content_type drop not null,
  alter column created_by drop not null;

-- Values are validated by the app (zod contracts + workflow engine), and the
-- app's vocabulary is wider than these checks (e.g. R0 priority, new states).
alter table public.tasks
  drop constraint if exists tasks_brief_type_check,
  drop constraint if exists tasks_category_check,
  drop constraint if exists tasks_state_check,
  drop constraint if exists tasks_priority_check;

create index if not exists tasks_workspace_updated_idx
  on public.tasks (workspace_id, updated_at desc);

-- Notifications keep their full payload (SMS/email delivery status etc.).
alter table public.notifications
  add column if not exists data jsonb not null default '{}'::jsonb,
  drop constraint if exists notifications_target_team_check;
