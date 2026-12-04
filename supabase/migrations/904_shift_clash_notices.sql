-- 904 CROSSGAP.1 — tell a studio's managers when one of their coaches is
-- double-booked from the OTHER studio.
--
-- A manager at Hatch Street who confirms a clash ("assign anyway") with a
-- coach's shift at Stillorgan has seen it; Stillorgan's managers have not.
-- Each confirmed clash with another studio's shift writes one row here, for
-- THAT studio (location_id). The write path sends it straight away inside
-- staff push hours (07:00-22:00 studio time, src/lib/staff-push-hours.js);
-- otherwise the checklist-sweep cron sends it on the first tick in band. A row
-- whose clash has gone by then (either shift removed or moved apart) is
-- settled 'resolved' and nobody is pushed. Older than 24h: 'stale'.
--
-- Both assignments cascade: a shift that is deleted takes its notice with it.
-- One row per pair (assignment, other assignment), so a retried request
-- cannot queue the same notice twice.
--
-- Service-role only: no client privilege and no policy (RLS on).

create table if not exists public.shift_clash_notices (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  from_location_id uuid not null references public.locations(id) on delete cascade,
  coach_id uuid not null references public.profiles(id),
  actor_id uuid references public.profiles(id),
  assignment_id uuid not null references public.shift_assignments(id) on delete cascade,
  other_assignment_id uuid not null references public.shift_assignments(id) on delete cascade,
  block_date date not null,
  clash text not null check (clash in ('overlap', 'travel')),
  message text not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  notified_at timestamptz,
  outcome text check (outcome in ('sent', 'nobody', 'resolved', 'stale', 'gave_up')),
  unique (assignment_id, other_assignment_id)
);

create index if not exists idx_shift_clash_notices_owed
  on public.shift_clash_notices (created_at) where notified_at is null;
create index if not exists idx_shift_clash_notices_other
  on public.shift_clash_notices (other_assignment_id);

alter table public.shift_clash_notices enable row level security;
revoke all on public.shift_clash_notices from anon, authenticated;

comment on table public.shift_clash_notices is 'CROSSGAP.1: one row per confirmed clash between a shift written at one studio (from_location_id) and the same coach''s shift at another (location_id), owed to location_id''s managers. Service role only; written by the schedule write paths, sent by src/lib/shift-clash-notices.js.';
