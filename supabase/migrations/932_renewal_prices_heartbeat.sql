-- 932 — RENEWPRICE.1: heartbeat row for the renewal price cron
-- (Vercel, once a day at 09:40 UTC, src/app/api/cron/renewal-prices/route.js).
--
-- Stamped after every run that did not fail, with counts only. A run with no
-- studio switched on is healthy. STALE means every switched-on studio failed on
-- a daily run, or the cron stopped firing. One refused member is
-- a count and does not page: managers are told. A day, and three hours' grace.
--
-- APPLY RIGHT AFTER THE RENEWPRICE.1 CODE DEPLOYS, not before (the mig 918
-- rule): a row seeded early goes stale for a cron that does not exist yet.
-- Forward-only and idempotent. No DDL.
insert into public.cron_heartbeats (name, expected_interval_seconds, grace_seconds, last_ok_at, notes)
values (
  'renewal-prices',
  86400,
  10800,
  now(),
  'RENEWPRICE.1: sets the renewal price of new un1t.online members of the chosen memberships'
)
on conflict (name) do update
  set last_ok_at = now(),
      expected_interval_seconds = excluded.expected_interval_seconds,
      grace_seconds = excluded.grace_seconds,
      notes = excluded.notes;
