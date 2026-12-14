-- 915 IPLOG.1 — the contact IP log (contact_ip_log).
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- The site reads a visitor's IP address on almost every public request, but
-- only to budget abuse. It kept one for a consent change (consent_log), a
-- contract signature and, briefly, a checkout. Richard asked (14 Dec 2026) for
-- a record of the address a person used each time they submit a form or make a
-- payment, shown on their contact page.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.contact_ip_log: one row per thing a person did on a public page
--     while the site knew who they were. `action` is one of a fixed list held
--     in code (src/lib/contact-ip-log.js, IP_LOG_ACTIONS): there is no CHECK on
--     it, because a write here is best-effort and a new action must never be
--     lost to a constraint nobody remembered to widen. `detail` is a short
--     label the operator wrote (a product, offer or event name), never
--     anything the customer typed. `source_type` and `source_id` point at the
--     row the action belongs to (a trial or offer purchase, a donation), so
--     the contact page can say whether that purchase was paid. A source is on
--     the log ONCE: the unique index on (source_type, source_id) is what the
--     writer's "insert, ignore a duplicate" lands on, so a paid donation whose
--     status page is read many times keeps one row. Rows with no source are
--     not held to it (NULLs are distinct), and the index is whole, not
--     partial, because PostgREST's on_conflict can name columns only.
--   * Rows are deleted 365 days after `created_at` by the purge-contact-ip-log
--     cron (its heartbeat row is migration 916).
--
-- Closed to every client session: RLS on, no policy, REVOKE ALL from anon and
-- authenticated (mig 677 already makes that the default; stated anyway). An IP
-- address is personal data, so it is written and read only by service-role
-- code, and the one reader hands rows only to a master or to an owner or
-- manager at the row's studio. No agent tool and no phone screen reads it.
--
-- merge_contacts (mig 878): contact_id is an ordinary foreign key with no
-- trigger that freezes it and no unique key that names it, so the merge's
-- generic re-point moves the loser's rows to the survivor. No fold (c_folded)
-- is needed.
--
-- Forward-only and safe to run twice (IF NOT EXISTS).
--
-- Rollback: DROP TABLE public.contact_ip_log (nothing references it).
-- ===========================================================================

create table if not exists public.contact_ip_log (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  action text not null,
  detail text check (detail is null or char_length(detail) <= 200),
  ip_address text not null check (char_length(ip_address) between 1 and 64),
  user_agent text check (user_agent is null or char_length(user_agent) <= 512),
  source_type text,
  source_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_contact_ip_log_contact on public.contact_ip_log (contact_id, created_at desc);
create index if not exists idx_contact_ip_log_created on public.contact_ip_log (created_at);
create index if not exists idx_contact_ip_log_location on public.contact_ip_log (location_id);
create unique index if not exists uq_contact_ip_log_source on public.contact_ip_log (source_type, source_id);

alter table public.contact_ip_log enable row level security;
revoke all on public.contact_ip_log from anon, authenticated;

comment on table public.contact_ip_log is 'IPLOG.1: the IP address a person used for a public form or payment, one row per action, kept 365 days. Service-role only; shown on the contact page to a master or an owner or manager at the row''s studio.';
