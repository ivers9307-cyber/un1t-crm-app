-- 921 OPENSOON.1 — "tell me when booking opens" (event_open_notices).
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- An event whose booking window has not opened yet showed "bookings haven't
-- opened yet" and nothing else: not when, and no way to hear about it. The
-- page now says when booking opens and takes an email address; one email goes
-- to it, once, when the window opens.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.event_open_notices: one row per (event, email). It is NOT a row
--     on event_waitlist: the waitlist is "a place came free" (offered again
--     every 24 h, claimed by a booking, counted on the staff panel and the
--     host's stats), and none of that is true of a person who only asked to
--     hear that booking has opened.
--   * It holds an address and nothing else a visitor typed (no name: the
--     form is public, and a typed name could be sent to an address its typist
--     does not own). No contact_id: asking creates no contact and writes no
--     consent, so there is nothing for merge_contacts (mig 878) to re-point
--     and no fold (c_folded) is needed.
--   * status: waiting → sending (claimed by one run of the cron, one UPDATE
--     filtered on status = 'waiting': the compare-and-set that stops two runs
--     sending the same notice) → sent | skipped (an address that may not be
--     written to, one the mail provider refused for good, or an event already
--     sold out) ; expired (the event's day passed or booking shut before it
--     was told). There is no "failed": a send that failed goes back to
--     waiting with attempts + 1 and claimed_at = when it failed, and is tried
--     again after a growing wait (10 min doubling, 6 h at most) until it goes
--     or the event is over. A row that asks again after its notice went is
--     put back to waiting by the app.
--   * RETENTION: the cron deletes every row of an event 30 days after the
--     event's date, and an ended row of an event with no date 30 days after
--     it ended (purgeOpenNotices).
--   * The send is the event-waitlist-offers cron (every 10 minutes), after its
--     offer round: src/lib/event-open-notices.js runOpenNotices. No new cron,
--     so no new cron_heartbeats row; that cron's last_outcome gains an
--     `open_notices` object.
--
-- Closed to every client session: RLS on, no policy, REVOKE ALL from anon and
-- authenticated (mig 677 already makes that the default; stated anyway). An
-- email address is personal data: it is written by the public route and read
-- only by the cron, on the service role. Staff and hosts see a COUNT only
-- (the waitlist panel), never the addresses.
--
-- APPLY BEFORE the code deploys: the cron reads this table on its first tick
-- and withholds its heartbeat when it cannot, and the public form's route
-- writes to it. Nothing reads it until the code is live, so applying early is
-- safe. Then refresh supabase/schema/snapshot.json.
--
-- Forward-only and safe to run twice (IF NOT EXISTS).
--
-- Rollback: DROP TABLE public.event_open_notices (nothing references it).
-- ===========================================================================

create table if not exists public.event_open_notices (
  id            uuid primary key default gen_random_uuid(),
  race_event_id uuid not null references public.race_events(id) on delete cascade,
  location_id   uuid not null references public.locations(id) on delete cascade,
  email         text not null check (char_length(email) between 3 and 320),
  status        text not null default 'waiting' check (status in ('waiting','sending','sent','skipped','expired')),
  attempts      int not null default 0,
  claimed_at    timestamptz,
  notified_at   timestamptz,
  outcome       text check (outcome is null or char_length(outcome) <= 120),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (race_event_id, email)
);

create index if not exists event_open_notices_status_idx on public.event_open_notices (status, created_at);
create index if not exists event_open_notices_location_idx on public.event_open_notices (location_id);

drop trigger if exists event_open_notices_updated_at on public.event_open_notices;
create trigger event_open_notices_updated_at
  before update on public.event_open_notices
  for each row execute function public.update_updated_at();

alter table public.event_open_notices enable row level security;
revoke all on public.event_open_notices from anon, authenticated;

comment on table public.event_open_notices is
  'OPENSOON.1 (mig 921): people who asked for one email when an event''s booking opens. One row per (race_event_id, email). Service role only; staff and hosts see a count, never the addresses. Not a marketing list and not the waitlist.';
comment on column public.event_open_notices.email is 'Lower-cased, trimmed by the app before insert (the unique key).';
comment on column public.event_open_notices.status is 'waiting | sending (claimed by one cron run) | sent | skipped (address may not be written to, refused for good, or event sold out; see outcome) | expired (event passed or booking shut first).';
comment on column public.event_open_notices.claimed_at is 'On a sending row: when a cron run claimed it (still sending 30 minutes later = left by a run that died, released). On a waiting row with attempts > 0: when its last send failed, which the retry wait is counted from.';
comment on column public.event_open_notices.attempts is 'Sends that failed for a passing reason. Sets how long the next try waits; never ends the row.';
comment on column public.event_open_notices.notified_at is 'When the one email went.';

-- SELF-CHECK: the table is there, closed to client sessions, with RLS on.
do $$
begin
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname = 'event_open_notices' and c.relrowsecurity) then
    raise exception 'mig 921: event_open_notices is missing or has RLS off';
  end if;
  if has_table_privilege('anon', 'public.event_open_notices', 'select')
     or has_table_privilege('authenticated', 'public.event_open_notices', 'select')
     or has_table_privilege('authenticated', 'public.event_open_notices', 'insert') then
    raise exception 'mig 921: event_open_notices is open to a client role';
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.event_open_notices'::regclass and contype = 'u') then
    raise exception 'mig 921: event_open_notices has no unique (race_event_id, email)';
  end if;
end $$;
