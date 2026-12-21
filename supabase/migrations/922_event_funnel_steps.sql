-- 922 EVENTFUNNEL.1 — event funnel steps, click ids, and two clean-ups of the
-- page-view record.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- The Signups card knew two points of a booking: the page was viewed, and a
-- place was booked. It could not say where between the two people stopped.
-- It also split Instagram into two lines ("ig" and "instagram"), counted
-- buyers coming back from the payment page as visitors from
-- "merchant.revolut.com", and threw away the ad networks' click ids.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   (1) public.event_funnel_steps: one row per (event, visitor session, step)
--       for the two steps only the browser knows, written by
--       POST /api/public/events/[slug]/step:
--         form_start       the visitor first touched the signup form
--         checkout_opened  the visitor was sent to the payment page
--       session_id is the same per-tab random id event_page_views carries (no
--       cookie, no account, nothing a person typed). "Submitted" and "paid"
--       are NOT rows here: the stats read them from race_registrations
--       (src/lib/event-stats.js). A second beacon for the same step hits the
--       unique key and is not counted. Rows older than 180 days are purged by
--       the purge-event-page-views arm, on the views' own cutoff
--       (src/lib/event-page-views-purge.js); no new cron and no new
--       cron_heartbeats row.
--   (2) event_page_views.click_ids: the click ids the visit arrived with
--       ({ fbclid, gclid, ttclid }, each a plain token of at most 200
--       characters, or NULL). Kept for the record: shown nowhere and sent to
--       nobody. The same object is stored inside race_registrations.attribution.
--   (3) DATA, at the end of this file: "ig" becomes "instagram" on existing
--       views and registrations, and the page views recorded for a buyer
--       returning from a payment provider are deleted.
--
-- grant: none — event_funnel_steps is service role only (RLS on with no
-- policy, REVOKE ALL from anon and authenticated: mig 677's default stated
-- explicitly). event_page_views has no client privilege at all (mig 821), so
-- the new click_ids column is closed with it and needs no grant decision;
-- race_registrations has no client privilege either (mig 682).
--
-- APPLY BEFORE the code deploys: the page-view beacon writes click_ids and the
-- Signups card reads event_funnel_steps, so with the code live and this file
-- unapplied every page view is lost and the card says "unavailable". Nothing
-- reads either until the code is live, so applying early is safe. Then refresh
-- supabase/schema/snapshot.json.
--
-- Forward-only and safe to run twice (IF NOT EXISTS; the data statements match
-- nothing the second time).
--
-- Rollback: DROP TABLE public.event_funnel_steps;
--           ALTER TABLE public.event_page_views DROP COLUMN click_ids;
--           (the data changes are not reversible, and need not be.)
-- ===========================================================================

create table if not exists public.event_funnel_steps (
  id             uuid primary key default gen_random_uuid(),
  race_event_id  uuid not null references public.race_events(id) on delete cascade,
  session_id     text not null,
  step           text not null check (step in ('form_start','checkout_opened')),
  created_at     timestamptz not null default now(),
  unique (race_event_id, session_id, step)
);

-- The retention purge reads the oldest rows first. (The stats read by
-- race_event_id, which the unique key's leading column already serves.)
create index if not exists event_funnel_steps_created_idx on public.event_funnel_steps (created_at);

alter table public.event_funnel_steps enable row level security;
revoke all on public.event_funnel_steps from anon, authenticated;

comment on table public.event_funnel_steps is
  'EVENTFUNNEL.1 (mig 922): one row per (event, visitor session, step) from the public signup page, for the two steps only the browser knows. Joined to event_page_views by session_id. Service role only; purged after 180 days with the views.';
comment on column public.event_funnel_steps.session_id is
  'The per-tab random id of event_page_views.session_id. No cookie, no account.';
comment on column public.event_funnel_steps.step is
  'form_start (first touch of the signup form) | checkout_opened (sent to the payment page). Submitted and paid are read from race_registrations, never written here.';

alter table public.event_page_views
  add column if not exists click_ids jsonb;
comment on column public.event_page_views.click_ids is
  'EVENTFUNNEL.1 (mig 922): the ad click ids the visit arrived with ({ fbclid, gclid, ttclid }, plain tokens of at most 200 characters), or NULL. Shown nowhere, sent to nobody. gclid and ttclid can decide `source` (google, tiktok); fbclid never does (Meta puts it on Facebook and Instagram links alike).';
comment on column public.event_page_views.source is
  'HOSTSTATS.1: host_email (a host campaign link, hc=), else the utm_source (one word per network: ig is instagram), else a known referrer''s label, else google/tiktok from a gclid/ttclid, else the referrer''s host, else direct. Never a payment provider''s host. Derived by src/lib/event-attribution.js sourceOf().';
comment on column public.race_registrations.attribution is
  'HOSTSTATS.1 (mig 821), EVENTFUNNEL.1 (mig 922): the sanitised attribution the registration arrived with ({ session_id, source, utm_source, utm_medium, utm_campaign, utm_content, host_campaign_id, referrer_host, click_ids }); NULL for staff-added and pre-feature entries. Written only by the public register route.';

-- SELF-CHECK: the table is there, closed to client sessions, with RLS on.
do $$
begin
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname = 'event_funnel_steps' and c.relrowsecurity) then
    raise exception 'mig 922: event_funnel_steps is missing or has RLS off';
  end if;
  if has_table_privilege('anon', 'public.event_funnel_steps', 'select')
     or has_table_privilege('anon', 'public.event_funnel_steps', 'insert')
     or has_table_privilege('authenticated', 'public.event_funnel_steps', 'select')
     or has_table_privilege('authenticated', 'public.event_funnel_steps', 'insert') then
    raise exception 'mig 922: event_funnel_steps is open to a client role';
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.event_funnel_steps'::regclass and contype = 'u') then
    raise exception 'mig 922: event_funnel_steps has no unique (race_event_id, session_id, step)';
  end if;
end $$;

-- ===========================================================================
-- DATA CHANGES — read these before applying.
-- ===========================================================================
-- Counted on production on 21 Dec 2026: 478 views and 66 registrations
-- labelled "ig"; 21 views whose source is "merchant.revolut.com". To see what
-- each statement will touch first:
--   select count(*) from public.event_page_views where source = 'ig';
--   select count(*) from public.race_registrations where attribution->>'source' = 'ig';
--   select source, referrer_host, count(*) from public.event_page_views
--    where source ~ '(^|\.)(revolut|stripe)\.com(:[0-9]+)?$'
--       or referrer_host ~ '(^|\.)(revolut|stripe)\.com(:[0-9]+)?$'
--    group by 1, 2;

-- (a) One Instagram label on the views. `source` is no part of the table's
--     unique key (race_event_id, session_id, day), so no row can collide.
update public.event_page_views
   set source = 'instagram'
 where source = 'ig';

-- (b) The same on the registrations' stored attribution. Only the `source`
--     key changes; utm_source keeps what the link really carried. (The
--     table's updated_at trigger stamps these rows.)
update public.race_registrations
   set attribution = jsonb_set(attribution, '{source}', '"instagram"'::jsonb)
 where attribution->>'source' = 'ig';

-- (c) A view whose source or referrer is a payment provider's host is a buyer
--     coming back from paying, not a visitor. The same hosts as
--     isPaymentProviderHost() in src/lib/event-attribution.js: revolut.com,
--     stripe.com and any host under them.
delete from public.event_page_views
 where source ~ '(^|\.)(revolut|stripe)\.com(:[0-9]+)?$'
    or referrer_host ~ '(^|\.)(revolut|stripe)\.com(:[0-9]+)?$';
