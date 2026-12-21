-- 924 — CLASSCOACH.2: heartbeat row for the class coach sync cron
-- (Vercel, every 15 minutes, src/app/api/cron/class-coach-sync/route.js).
--
-- Stamped after every run that did not fail, with counts only. A run with no
-- studio switched on is healthy. STALE means every switched-on studio failed on
-- every tick for 35 minutes, or the cron stopped firing. One refused class is a
-- count and does not page. 900 + 1200: the mig 918 sizing for this cadence.
--
-- APPLY RIGHT AFTER THE CLASSCOACH.2 CODE DEPLOYS, not before (the mig 918
-- rule): a row seeded early goes stale for a cron that does not exist yet.
-- Forward-only and idempotent. No DDL.
insert into public.cron_heartbeats (name, expected_interval_seconds, grace_seconds, last_ok_at, notes)
values (
  'class-coach-sync',
  900,
  1200,
  now(),
  'CLASSCOACH.2: sets un1t.online class coaches from the published roster'
)
on conflict (name) do update
  set last_ok_at = now(),
      expected_interval_seconds = excluded.expected_interval_seconds,
      grace_seconds = excluded.grace_seconds,
      notes = excluded.notes;
