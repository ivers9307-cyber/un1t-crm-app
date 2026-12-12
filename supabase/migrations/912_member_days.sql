-- 912 RETAIN.2 — the daily member record (member_days, member_day_runs, member_changes).
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- Nothing kept who was a member of a studio on a past day, or on what terms.
-- So a rule for spotting a member who is about to leave could not be tested
-- against what really happened. These tables are that record. A cron writes
-- them once a day for each studio, and a backfill writes the past days.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.member_days: one row per member, per studio, per studio day. It
--     holds their standing, plan, monthly value, billing period end, the day
--     they are leaving (if they are), and their attendance counts as they
--     stood that day. `unknown` names the columns that could not be read that
--     day. A null count named there is unknown, never zero. A null date that
--     is not named there means "none". `backfilled` marks a day rebuilt
--     afterwards from history.
--   * public.member_day_runs: one row per studio and day. It says whether that
--     day's record is whole (`ok`) or was not written (`failed`). A reader
--     uses only `ok` days. `error` holds a short fixed phrase, never anything
--     about a person.
--   * public.member_changes: one row per dated change (joined, left, paused,
--     resumed, behind, cleared, notice given, notice withdrawn). Each is worked
--     out by comparing a day with the last `ok` day before it. `occurred_on`
--     is the day it happened. `run_day` is the day whose run wrote it. The
--     unique key means a re-run writes nothing twice.
--
-- Closed to every client session: RLS on, no policy, REVOKE ALL from anon and
-- authenticated (mig 677 already makes that the default; stated anyway).
-- Written and read only by service-role code, which scopes every query to the
-- studio.
--
-- merge_contacts (mig 878): contact_id on member_days and member_changes is an
-- ordinary foreign key with no trigger that freezes it, so the merge's generic
-- passes handle both. The dedupe pass removes the loser's row where the
-- survivor already holds the same key, and the re-point moves the rest. No
-- fold (c_folded) is needed. member_day_runs names no contact.
--
-- Forward-only and safe to run twice (IF NOT EXISTS). NOT APPLIED when this
-- file was written: it is applied with Supabase MCP before the code that reads
-- these tables deploys.
--
-- Rollback: DROP TABLE public.member_changes, public.member_day_runs,
-- public.member_days (nothing else references them).
-- ===========================================================================

create table if not exists public.member_days (
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  day date not null,
  platform text not null check (platform in ('glofox', 'un1t_online')),
  standing text not null check (standing in ('active', 'paused', 'behind')),
  leaving_on date,
  cancel_requested_on date,
  plan_name text,
  monthly_value_cents integer,
  cycle_months numeric,
  period_end date,
  member_since date,
  member_since_exact boolean not null default false,
  last_attended_on date,
  attended_7d integer,
  attended_30d integer,
  attended_prev_30d integer,
  attended_90d integer,
  noshow_30d integer,
  next_booking_on date,
  unknown text[] not null default '{}',
  backfilled boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (location_id, contact_id, day)
);
create index if not exists idx_member_days_location_day on public.member_days (location_id, day);

create table if not exists public.member_day_runs (
  location_id uuid not null references public.locations(id) on delete cascade,
  day date not null,
  status text not null check (status in ('ok', 'failed')),
  members integer,
  with_unknown integer,
  unrecognised integer,
  backfilled boolean not null default false,
  error text,
  ran_at timestamptz not null default now(),
  primary key (location_id, day)
);

create table if not exists public.member_changes (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  occurred_on date not null,
  kind text not null check (kind in ('joined', 'left', 'paused', 'resumed', 'behind', 'cleared', 'notice_given', 'notice_withdrawn')),
  run_day date not null,
  created_at timestamptz not null default now(),
  unique (location_id, contact_id, occurred_on, kind)
);
create index if not exists idx_member_changes_location_kind on public.member_changes (location_id, kind, occurred_on);

alter table public.member_days enable row level security;
revoke all on public.member_days from anon, authenticated;

alter table public.member_day_runs enable row level security;
revoke all on public.member_day_runs from anon, authenticated;

alter table public.member_changes enable row level security;
revoke all on public.member_changes from anon, authenticated;

comment on table public.member_days is 'RETAIN.2: one row per member, per studio, per studio day: their standing, plan, value, period end, leaving date and attendance counts as they stood that day. Service role only; written by the daily member record and its backfill.';
comment on table public.member_day_runs is 'RETAIN.2: one row per studio and day saying whether that day''s member record is whole (ok) or was not written (failed). Service role only; a reader uses only ok days.';
comment on table public.member_changes is 'RETAIN.2: one row per dated change in a member''s standing (joined, left, paused, resumed, behind, cleared, notice given or withdrawn), found by comparing a day with the last ok day before it. Service role only; written by the daily member record.';
